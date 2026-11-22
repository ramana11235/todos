# The Connector signs in with Google

Claude reaches the Connector from its own servers and signs in with OAuth, so the hosted Instance needs an authorization server Claude can register with. The Worker is that server, using `@cloudflare/workers-oauth-provider` with Dynamic Client Registration and its grants in a KV namespace, and it hands the sign-in itself to Google. A token names the Google account it was issued to by its `sub`, Google's id for an account, and only the one account the Instance names is let in. The account is named by its `sub` and not its email address, because an address can be renamed or later given to someone else, while a `sub` never changes, so it is the key accounts will have when todos serves other people. Because any app can register itself, the Worker asks on its own page whether to let the app in before it sends anyone to Google.

## Considered options

- Cloudflare Access as the sign-in, which guards the rest of the hosted Instance. Rejected because todos is built so it can one day serve other people, and Access guards an app for a known group rather than for anyone who signs up, so it would have to be replaced.
- A sign-in page of todos' own, such as a password kept as a Worker secret. Rejected because todos would then own a login form and its security, and it would be a second way in to keep safe.
- GitHub as the sign-in, which was built first and replaced by Google before it shipped.
- No sign-in, with a hard-to-guess address. Rejected because anyone who learnt the address could read and change everything.

## Consequences

- The Connector's paths, `/mcp`, `/oauth/*` and `/.well-known/*`, are let through Access, and the Worker checks its own tokens there. Everything else stays behind Access.
- The web app still signs in through Access, so for now the hosted Instance has two sign-ins. Moving the web app to the same one is part of serving other people.
- The library only runs on Cloudflare, so the Connector's tests run the Worker on the laptop with wrangler, against a fake Google, and a local Instance has no Connector.
