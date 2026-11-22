import {mkdirSync} from 'node:fs';
import {createServer, type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {createTestHarness, type TestHarness} from 'wrangler';
import {emptyD1} from './support.js';

// The hosted Instance as Cloudflare runs it: the Worker from
// wrangler.example.jsonc in workerd, on a local D1 and KV, signing in to a
// fake Google on this laptop. Requests use the hosted address, so the Worker
// sees the origin it would in production.
const origin = 'https://todos.example.com';
const owner = {sub: 'owner-sub'};
const stranger = {sub: 'stranger-sub'};
// The redirect address Claude's apps register.
const claudeCallback = 'https://claude.ai/api/mcp/auth_callback';

// Google's sign-in, as the connector uses it: a code names the account that
// signed in, the code is swapped for a token, and the token says who it is.
let google: Server;
let googleUrl: string;
const tokens = new Map<string, typeof owner>();
const codes: Record<string, typeof owner> = {'code-for-owner': owner, 'code-for-stranger': stranger};

let harness: TestHarness;

beforeAll(async () => {
	google = createServer(async (request, response) => {
		let body = '';
		for await (const chunk of request) body += chunk;
		const url = new URL(request.url ?? '/', 'http://localhost');
		response.setHeader('content-type', 'application/json');
		if (url.pathname === '/token') {
			const form = new URLSearchParams(body);
			const account = form.get('grant_type') === 'authorization_code' ? codes[form.get('code') ?? ''] : undefined;
			if (!account) {
				response.statusCode = 400;
				return response.end(JSON.stringify({error: 'invalid_grant'}));
			}
			const token = `token-${account.sub}`;
			tokens.set(token, account);
			return response.end(JSON.stringify({access_token: token, token_type: 'bearer'}));
		}
		if (url.pathname === '/userinfo') {
			const account = tokens.get((request.headers.authorization ?? '').replace('Bearer ', ''));
			response.statusCode = account ? 200 : 401;
			return response.end(JSON.stringify(account ?? {error: 'invalid_token'}));
		}
		response.statusCode = 404;
		response.end('{}');
	});
	await new Promise<void>(resolve => google.listen(0, '127.0.0.1', resolve));
	googleUrl = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
	// The Worker serves the built web app beside it, which the unit tests do
	// not build, so an empty folder stands in for it.
	mkdirSync('dist/web', {recursive: true});
	harness = createTestHarness({
		workers: [
			{
				configPath: 'wrangler.example.jsonc',
				vars: {
					GOOGLE_AUTHORIZE_URL: `${googleUrl}/auth`,
					GOOGLE_TOKEN_URL: `${googleUrl}/token`,
					GOOGLE_USERINFO_URL: `${googleUrl}/userinfo`,
					GOOGLE_CLIENT_ID: 'test-client-id',
					GOOGLE_CLIENT_SECRET: 'test-client-secret',
					GOOGLE_SUB: owner.sub,
				},
			},
		],
	});
	await harness.listen();
});

afterAll(async () => {
	await harness?.close();
	await new Promise(resolve => google?.close(resolve));
});

beforeEach(async () => {
	await emptyD1(((await harness.getWorker().getEnv()) as {DB: never}).DB);
});

const send = (path: string, init: RequestInit = {}) => harness.fetch(`${origin}${path}`, {redirect: 'manual', ...init});

// The cookies a response sets, as a browser would send them back.
const cookiesOf = (response: Response) =>
	response.headers
		.getSetCookie()
		.map(cookie => cookie.split(';')[0])
		.join('; ');

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

// Claude connecting: it registers itself, the person allows it and signs in
// with Google, and Claude swaps the code it gets back for a token. Gives the
// final redirect to Claude, and the token if there is one.
async function connect(code: string): Promise<{redirect: URL; token: string | null}> {
	const registered = await send('/oauth/register', {
		method: 'POST',
		headers: {'content-type': 'application/json'},
		body: JSON.stringify({client_name: 'Claude', redirect_uris: [claudeCallback], token_endpoint_auth_method: 'none'}),
	});
	expect(registered.status).toBe(201);
	const {client_id: clientId} = (await registered.json()) as {client_id: string};

	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
	const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
	const query = new URLSearchParams({
		response_type: 'code',
		client_id: clientId,
		redirect_uri: claudeCallback,
		state: 'claude-state',
		code_challenge: challenge,
		code_challenge_method: 'S256',
		resource: `${origin}/mcp`,
	});
	const consent = await send(`/oauth/authorize?${query}`);
	expect(consent.status).toBe(200);
	const page = await consent.text();
	expect(page).toContain('Let Claude use your todos?');
	expect(page).toContain('claude.ai');
	const handle = page.match(/name="handle" value="([^"]+)"/)![1]!;

	const allowed = await send('/oauth/authorize', {
		method: 'POST',
		headers: {'content-type': 'application/x-www-form-urlencoded', cookie: cookiesOf(consent)},
		body: new URLSearchParams({handle, decision: 'allow'}),
	});
	expect(allowed.status).toBe(302);
	const toGoogle = new URL(allowed.headers.get('location')!);
	expect(toGoogle.origin + toGoogle.pathname).toBe(`${googleUrl}/auth`);
	expect(toGoogle.searchParams.get('redirect_uri')).toBe(`${origin}/oauth/callback`);
	expect(toGoogle.searchParams.get('scope')).toBe('openid');

	const back = await send(`/oauth/callback?${new URLSearchParams({code, state: toGoogle.searchParams.get('state')!})}`, {headers: {cookie: cookiesOf(allowed)}});
	expect(back.status).toBe(302);
	const redirect = new URL(back.headers.get('location')!);
	const given = redirect.searchParams.get('code');
	if (!given) return {redirect, token: null};

	const exchanged = await send('/oauth/token', {
		method: 'POST',
		headers: {'content-type': 'application/x-www-form-urlencoded'},
		body: new URLSearchParams({grant_type: 'authorization_code', code: given, redirect_uri: claudeCallback, client_id: clientId, code_verifier: verifier, resource: `${origin}/mcp`}),
	});
	expect(exchanged.status).toBe(200);
	return {redirect, token: ((await exchanged.json()) as {access_token: string}).access_token};
}

// One MCP call to the connector, as Claude makes it.
async function call(token: string, method: string, params: unknown = {}) {
	const response = await send('/mcp', {
		method: 'POST',
		headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream'},
		body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
	});
	expect(response.status).toBe(200);
	return ((await response.json()) as {result: any}).result;
}

describe('the hosted API', () => {
	it('turns away an API request without an Access token', async () => {
		expect((await send('/api/threads')).status).toBe(403);
	});

	it('turns away an API request with a token Access did not sign', async () => {
		expect((await send('/api/threads', {headers: {'Cf-Access-Jwt-Assertion': 'not.a.token'}})).status).toBe(403);
	});
});

describe('the connector', () => {
	it('asks Claude to sign in, pointing it at where to learn how', async () => {
		const response = await send('/mcp', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'});
		expect(response.status).toBe(401);
		const challenge = response.headers.get('www-authenticate')!;
		expect(challenge).toContain('resource_metadata=');
		const metadataUrl = challenge.match(/resource_metadata="([^"]+)"/)![1]!;
		const metadata = (await (await send(new URL(metadataUrl).pathname)).json()) as {resource: string; authorization_servers: string[]};
		expect(metadata).toMatchObject({resource: `${origin}/mcp`, authorization_servers: [origin]});
		const server = (await (await send('/.well-known/oauth-authorization-server')).json()) as Record<string, unknown>;
		expect(server).toMatchObject({registration_endpoint: `${origin}/oauth/register`, code_challenge_methods_supported: ['S256']});
	});

	it('lets the owner connect and use the tools on their todos', async () => {
		const {token} = await connect('code-for-owner');
		const tools = await call(token!, 'tools/list');
		expect(tools.tools.map((tool: {name: string}) => tool.name)).toContain('add_task');
		const added = await call(token!, 'tools/call', {name: 'add_task', arguments: {title: 'Buy milk'}});
		expect(added.isError).toBeFalsy();
		const found = await call(token!, 'tools/call', {name: 'find_tasks', arguments: {query: 'milk'}});
		expect(JSON.parse(found.content[0].text)).toEqual([expect.objectContaining({title: 'Buy milk', list: 'inbox'})]);
	});

	it('refuses a Google account that is not the owner', async () => {
		const {redirect, token} = await connect('code-for-stranger');
		expect(token).toBeNull();
		expect(redirect.origin + redirect.pathname).toBe(claudeCallback);
		expect(redirect.searchParams.get('error')).toBe('access_denied');
	});

	it('turns away a call with a token it did not issue', async () => {
		const response = await send('/mcp', {method: 'POST', headers: {authorization: 'Bearer made-up', 'content-type': 'application/json'}, body: '{}'});
		expect(response.status).toBe(401);
	});

	it('keeps the web app\'s API behind Access for a connector token', async () => {
		const {token} = await connect('code-for-owner');
		expect((await send('/api/threads', {headers: {authorization: `Bearer ${token}`}})).status).toBe(403);
	});
});
