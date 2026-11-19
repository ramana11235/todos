# The Connector signs in with GitHub

Claude reaches the Connector from its own servers and signs in with OAuth, so the hosted Instance needs an authorization server Claude can register with. The Worker is that server, using `@cloudflare/workers-oauth-provider` with Dynamic Client Registration and its grants in a KV namespace, and it hands the sign-in itself to GitHub. A token names the GitHub account it was issued to, and only the one account the Instance names is let in. Because any app can register itself, the Worker asks on its own page whether to let the app in before it sends anyone to GitHub.

## Considered options

- Cloudflare Access as the sign-in, which guards the rest of the hosted Instance. Rejected because todos is built so it can one day serve other people, and Access guards an app for a known group rather than for anyone who signs up, so it would have to be replaced.
- A sign-in page of todos' own, such as a password kept as a Worker secret. Rejected because todos would then own a login form and its security, and it would be a second way in to keep safe.
- No sign-in, with a hard-to-guess address. Rejected because anyone who learnt the address could read and change everything.

## Consequences

- The Connector's paths, `/mcp`, `/oauth/*` and `/.well-known/*`, are let through Access, and the Worker checks its own tokens there. Everything else stays behind Access.
- The web app still signs in through Access, so for now the hosted Instance has two sign-ins. Moving the web app to the same one is part of serving other people.
- The library only runs on Cloudflare, so the Connector's tests run the Worker on the laptop with wrangler, against a fake GitHub, and a local Instance has no Connector.
