// Signing in with GitHub, which is how the connector learns who is asking.
// todos asks GitHub only who the person is, so it requests no scopes and keeps
// no GitHub token once it knows.

export type GitHubApp = {
	// GitHub's own addresses, https://github.com and https://api.github.com.
	// Tests point them at a fake GitHub.
	web: string;
	api: string;
	clientId: string;
	clientSecret: string;
};

export type GitHubUser = {id: number; login: string};

// Where the browser goes to sign in to GitHub. PKCE ties the code GitHub hands
// back to this sign-in.
export function signInUrl(app: GitHubApp, {redirectUri, state, challenge}: {redirectUri: string; state: string; challenge: string}): string {
	const query = new URLSearchParams({
		client_id: app.clientId,
		redirect_uri: redirectUri,
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		allow_signup: 'false',
	});
	return `${app.web}/login/oauth/authorize?${query}`;
}

// The person GitHub signed in, from the code it sent back.
export async function signedInUser(app: GitHubApp, {code, redirectUri, verifier}: {code: string; redirectUri: string; verifier: string}): Promise<GitHubUser> {
	const token = await fetch(`${app.web}/login/oauth/access_token`, {
		method: 'POST',
		headers: {accept: 'application/json'},
		body: new URLSearchParams({client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: redirectUri, code_verifier: verifier}),
	});
	const {access_token: accessToken} = (await token.json()) as {access_token?: string};
	if (!accessToken) throw new Error('GitHub did not sign anyone in');
	const user = await fetch(`${app.api}/user`, {
		headers: {authorization: `Bearer ${accessToken}`, accept: 'application/vnd.github+json', 'user-agent': 'todos'},
	});
	if (!user.ok) throw new Error(`GitHub answered ${user.status} when asked who signed in`);
	const {id, login} = (await user.json()) as GitHubUser;
	return {id, login};
}

// The verifier and its S256 challenge, as PKCE defines them.
export async function pkce(): Promise<{verifier: string; challenge: string}> {
	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
	const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
	return {verifier, challenge};
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
