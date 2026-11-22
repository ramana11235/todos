// The connector: the todos tools at /mcp on the hosted Instance, for Claude
// on the web, desktop and phone, whose servers make every call. Claude signs
// in with OAuth, where the Worker is the authorization server and hands the
// sign-in itself to Google (docs/adr/0009-the-connector-signs-in-with-google.md).
// A local Instance has no connector, because Claude's servers cannot reach a
// laptop, so its API answers /mcp with a 404 like any other unknown path.

import {AuthorizationError, OAuthProvider, authorizationErrorRedirect, type ConsentDescription, type OAuthHelpers} from '@cloudflare/workers-oauth-provider';
import {WebStandardStreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type {ApiHandler} from '../api/api.js';
import {Client} from '../client/client.js';
import {createMcpServer} from '../mcp/server.js';
import {pkce, signedInAccount, signInUrl, type GoogleApp} from './google.js';

export type ConnectorEnv = {
	// Where the authorization server keeps its clients, grants and tokens.
	OAUTH_KV: unknown;
	GOOGLE_AUTHORIZE_URL: string;
	GOOGLE_TOKEN_URL: string;
	GOOGLE_USERINFO_URL: string;
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
	// The one Google account let in, by its sub. todos keeps one person's
	// data, so until each account has data of its own nobody else may sign in.
	GOOGLE_SUB: string;
};

// What a token carries: the Google account it was issued to.
type Signed = {googleSub: string};

const authorizePath = '/oauth/authorize';
const callbackPath = '/oauth/callback';

// `api` is the API itself, which the connector's tools call directly once
// the token has said who is asking. `rest` answers every other request.
export function connector(origin: string, api: ApiHandler, rest: ApiHandler) {
	return new OAuthProvider<ConnectorEnv>({
		apiRoute: '/mcp',
		apiHandler: {
			fetch: (request: Request, env: ConnectorEnv, context: {props: unknown}) => {
				// A token outlives a change of who is let in, so it is checked
				// against the account let in now.
				if ((context.props as Signed).googleSub !== env.GOOGLE_SUB) return new Response(null, {status: 403});
				return serveTools(request, api);
			},
		},
		defaultHandler: {
			fetch: (request: Request, env: ConnectorEnv) => {
				const path = new URL(request.url).pathname;
				const oauth = (env as ConnectorEnv & {OAUTH_PROVIDER: OAuthHelpers}).OAUTH_PROVIDER;
				if (path === authorizePath) return authorize(request, oauth, google(env, origin));
				if (path === callbackPath) return callback(request, oauth, google(env, origin), env.GOOGLE_SUB);
				return rest(request);
			},
		},
		authorizeEndpoint: authorizePath,
		tokenEndpoint: '/oauth/token',
		clientRegistrationEndpoint: '/oauth/register',
		resourceMetadata: {resource: `${origin}/mcp`, authorization_servers: [origin]},
	});
}

const google = (env: ConnectorEnv, origin: string): GoogleApp & {redirectUri: string} => ({
	authorizeUrl: env.GOOGLE_AUTHORIZE_URL,
	tokenUrl: env.GOOGLE_TOKEN_URL,
	userinfoUrl: env.GOOGLE_USERINFO_URL,
	clientId: env.GOOGLE_CLIENT_ID,
	clientSecret: env.GOOGLE_CLIENT_SECRET,
	redirectUri: `${origin}${callbackPath}`,
});

// Each call to /mcp stands alone, so a server and transport are made for it.
async function serveTools(request: Request, api: ApiHandler): Promise<Response> {
	const client = new Client('https://todos.internal', {}, 10000, (url, init) => api(new Request(url, init)));
	const server = createMcpServer({client, caller: {kind: 'connector'}});
	const transport = new WebStandardStreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true});
	await server.connect(transport);
	return transport.handleRequest(request);
}

// A client registers itself, so before Google is asked anything the page says
// which app is asking and where access will go, and waits for Allow.
async function authorize(request: Request, oauth: OAuthHelpers, app: GoogleApp & {redirectUri: string}): Promise<Response> {
	try {
		if (request.method === 'GET') {
			const asked = await oauth.parseAuthRequest(request);
			const details = await oauth.describeConsent(asked);
			const consent = await oauth.beginConsent(asked);
			consent.headers.set('content-type', 'text/html; charset=utf-8');
			return new Response(consentPage(details, consent.handle), {headers: consent.headers});
		}
		const form = await request.formData();
		const handle = String(form.get('handle'));
		if (form.get('decision') !== 'allow') {
			const denied = await oauth.denyConsent(request, handle);
			return new Response(null, {status: 302, headers: denied.headers});
		}
		const approved = await oauth.approveConsent(request, handle);
		const {verifier, challenge} = await pkce();
		const {state, headers} = await oauth.beginUpstream(approved.request, {data: {verifier}, headers: approved.headers});
		headers.set('location', signInUrl(app, {redirectUri: app.redirectUri, state, challenge}));
		return new Response(null, {status: 302, headers});
	} catch (error) {
		return refused(error);
	}
}

// Google sends the browser back here. Only the account let in gets a token;
// anyone else goes back to the app refused.
async function callback(request: Request, oauth: OAuthHelpers, app: GoogleApp & {redirectUri: string}, allowed: string): Promise<Response> {
	try {
		const {request: asked, data, headers} = await oauth.finishUpstream<{verifier: string}>(request);
		const code = new URL(request.url).searchParams.get('code');
		// A Google that fails to say who signed in lets nobody in.
		const account = code ? await signedInAccount(app, {code, redirectUri: app.redirectUri, verifier: data.verifier}).catch(() => null) : null;
		if (!account || account.sub !== allowed) {
			headers.set('location', authorizationErrorRedirect(asked, 'access_denied'));
			return new Response(null, {status: 302, headers});
		}
		const props: Signed = {googleSub: account.sub};
		const {redirectTo} = await oauth.completeAuthorization({request: asked, userId: props.googleSub, metadata: {}, scope: asked.scope, props});
		headers.set('location', redirectTo);
		return new Response(null, {status: 302, headers});
	} catch (error) {
		return refused(error);
	}
}

// A request the authorization server could not trust is answered here, and
// goes back to the app only once the app and its address are known.
function refused(error: unknown): Response {
	if (!(error instanceof AuthorizationError)) throw error;
	if (error.redirectTo) return Response.redirect(error.redirectTo, 302);
	return new Response(escape(error.description), {status: 400, headers: {'content-type': 'text/plain; charset=utf-8'}});
}

const escape = (value: string) => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

function consentPage(details: ConsentDescription, handle: string): string {
	const name = escape(details.clientName);
	const from = details.clientDomain ? `It is published by ${escape(details.clientDomain)}.` : 'It registered itself, so its name is not checked.';
	return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect to todos</title>
<style>
	:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
	body { max-width: 28rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5; }
	button { font: inherit; padding: 0.4rem 1rem; margin-right: 0.5rem; }
</style>
<h1>Let ${name} use your todos?</h1>
<p>${from} Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
${details.redirectIsLoopback ? '<p>This sends access to an app on your computer. Allow it only if you just started connecting from it.</p>' : ''}
<p>It will be able to read and change your Threads, Tasks, projects and areas. You sign in with Google next.</p>
<form method="post">
	<input type="hidden" name="handle" value="${escape(handle)}">
	<button name="decision" value="allow">Allow</button><button name="decision" value="deny">Deny</button>
</form>`;
}
