// Signing in with Google, which is how the connector learns who is asking.
// todos asks Google only for the account's id, so it requests just the
// openid scope and keeps no Google token once it knows.

export type GoogleApp = {
	// Google's own addresses for signing in, swapping a code for a token, and
	// saying who a token belongs to. Tests point them at a fake Google.
	authorizeUrl: string;
	tokenUrl: string;
	userinfoUrl: string;
	clientId: string;
	clientSecret: string;
};

// `sub` is Google's id for an account, which never changes and is never
// given to another account, unlike its email address.
export type GoogleAccount = {sub: string};

// Where the browser goes to sign in to Google. PKCE ties the code Google hands
// back to this sign-in.
export function signInUrl(app: GoogleApp, {redirectUri, state, challenge}: {redirectUri: string; state: string; challenge: string}): string {
	const query = new URLSearchParams({
		client_id: app.clientId,
		redirect_uri: redirectUri,
		response_type: 'code',
		scope: 'openid',
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		prompt: 'select_account',
	});
	return `${app.authorizeUrl}?${query}`;
}

// The account Google signed in, from the code it sent back.
export async function signedInAccount(app: GoogleApp, {code, redirectUri, verifier}: {code: string; redirectUri: string; verifier: string}): Promise<GoogleAccount> {
	const token = await fetch(app.tokenUrl, {
		method: 'POST',
		headers: {accept: 'application/json'},
		body: new URLSearchParams({grant_type: 'authorization_code', client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: redirectUri, code_verifier: verifier}),
	});
	const {access_token: accessToken} = (await token.json()) as {access_token?: string};
	if (!accessToken) throw new Error('Google did not sign anyone in');
	const account = await fetch(app.userinfoUrl, {headers: {authorization: `Bearer ${accessToken}`}});
	if (!account.ok) throw new Error(`Google answered ${account.status} when asked who signed in`);
	const {sub} = (await account.json()) as GoogleAccount;
	if (!sub) throw new Error('Google did not say who signed in');
	return {sub};
}

// The verifier and its S256 challenge, as PKCE defines them.
export async function pkce(): Promise<{verifier: string; challenge: string}> {
	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
	const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
	return {verifier, challenge};
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
