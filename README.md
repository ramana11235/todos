# todos

todos is a to-do app in the style of Getting Things Done (GTD).

## Install

### Requirements

Install these first:

- Node 22.13 or later
- tmux 3.3 or later, the first with the popup that capture uses. `todos` checks this when it starts.
- Claude Code, signed in, so that `claude` starts a session
- nvim 0.10 or later, which Thoughts is written in
- git

Any change to todos that adds a new requirement adds it to this list.

### Set up a local Instance

#### 1. Clone the repository

The repo on GitHub is private. A computer that only runs todos can read it with a read-only key, so it never has to sign in to GitHub. Use a deploy key over SSH. If SSH does not get through, use a token over HTTPS instead.

With a deploy key:

1. Make a key on the computer:

   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/todos_deploy -N ""
   ```

2. On GitHub, open the repo's Settings, then Deploy keys, then Add deploy key, and paste the contents of `~/.ssh/todos_deploy.pub` as the key. Leave "Allow write access" off.

3. Clone with that key, and tell git to keep using it for this repo:

   ```sh
   GIT_SSH_COMMAND='ssh -i ~/.ssh/todos_deploy -o IdentitiesOnly=yes' git clone git@github.com:<owner>/todos.git
   cd todos
   git config core.sshCommand 'ssh -i ~/.ssh/todos_deploy -o IdentitiesOnly=yes'
   ```

With a token:

1. On GitHub, make a fine-grained personal access token from your account's Settings, then Developer settings, then Personal access tokens, then Fine-grained tokens. Under Repository access choose "Only select repositories" and pick this repo, and under Permissions set Contents to read-only.

2. Clone over HTTPS. When git asks for a user name, type the user name of the GitHub account that made the token. GitHub checks only the token, so the computer does not need to be signed in to GitHub, but the user name must not be blank. Paste the token as the password:

   ```sh
   git clone https://github.com/<owner>/todos.git
   cd todos
   ```

3. So that git does not ask on every update, let it remember the token, for example with `git config credential.helper osxkeychain` on a Mac or `git config credential.helper store` elsewhere. `store` keeps the token in plain text in `~/.git-credentials`.

#### 2. Build it

```sh
npm install
npm run build
npm link
```

`npm link` puts the `todos` command on your path.

#### 3. Start it

Run `todos` from the folder you want new Sessions to start in by default. The first time, it starts the todos API in the background, starts todos' own tmux server and opens Home. Home is empty until you add a Thread, an outcome you are working towards, with `A`. "How it works" below says more about Threads.

The web app is served by the same API, at http://127.0.0.1:7316, or at the port `TODOS_PORT` names if you set it.

Data lives in `~/.todos`. Set `TODOS_HOME` to keep a separate copy somewhere else, and `TODOS_PORT` if the default port 7316 is taken. `TODOS_TMUX_SOCKET` names the tmux server todos uses, which is `todos` by default.

#### Back up

`todos backup FOLDER` copies the data into `FOLDER/todos-YYYY-MM-DD.db` and keeps the newest 30. It is safe while todos is running. Point it at a folder a cloud drive syncs, and run it once a day, for example from cron or launchd. Do not put `~/.todos` itself in a synced folder: SQLite keeps recent writes in a second file, and a sync can copy the two at different moments and corrupt the data.

### Keep it up to date

From the repo folder:

```sh
git pull && npm install && npm run build
```

A running todos picks up the new build by itself. When `npm run build` writes new code, the API restarts into it, and Home replaces itself in its pane, which also reloads the tmux config. That covers:

- migrations, because the local API applies any new files in `migrations/` when it starts
- the API
- the web app, which the API serves from the new build, so reload the page
- Home and the tmux config

Sessions in other windows are not touched. The MCP server inside a Session that is already running keeps its old code, so the Session gets new tools only when it is next started or resumed. Hooks run fresh every time, so they change at once.

Running `todos` also replaces an API or Home that is running an older build.

### Hosting

The hosted Instance runs on Cloudflare as a Worker on D1, behind Cloudflare Access. Its config lives in `wrangler.jsonc` at the repo root, which git ignores because it names your own domain, Access team, Access app and D1 database. The tests use `wrangler.example.jsonc` as it is, so they need no hosting config.

Nobody deploys from a laptop. A push to main runs the tests on GitHub Actions, and if they pass, the same workflow (`.github/workflows/test.yml`) writes `wrangler.jsonc` from `wrangler.example.jsonc`, applies any new D1 migrations to the hosted database with `npx wrangler d1 migrations apply todos --remote`, builds the web app and deploys the Worker with it. If a migration fails, nothing is deployed. The values it fills in are repository variables on GitHub: `ROUTE_PATTERN` (the custom domain), `ACCESS_TEAM`, `ACCESS_AUD`, `D1_DATABASE_ID`, and the connector's `KV_NAMESPACE_ID`, `CONNECTOR_GOOGLE_CLIENT_ID` and `CONNECTOR_GOOGLE_SUB` (see "Connector in Claude"). The Cloudflare API token and account id are the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Make the Cloudflare API token an Account API token from the "Edit Cloudflare Workers" template, and add D1 Write to it. Scope D1 and the Workers permissions to the account, and Workers Routes to the one zone the custom domain is in. A narrower token fails. With D1 scoped to a Worker or a zone, applying the migrations fails with error 7403, and with the Workers permissions scoped to one Worker, the deploy fails with "No access to the specified service".

Once the deploy has passed, run `git pull && npm install && npm run build` on each computer as usual.

#### Notifications

A due Reminder is sent as a notification to every device where you allowed it, by web push. Push services only accept notifications signed with the Instance's own key pair, so each Instance needs one. Without it, Reminders still come due in the app, and no device is asked to allow notifications.

1. Make a key pair in a terminal of your own: `npx web-push generate-vapid-keys`. It prints a public key and a private key. Never commit the private key.
2. For the hosted Instance, run these from the repo folder and paste each key when asked:

   ```sh
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   ```

3. For a local Instance, add the pair to its `settings.json`, next to what is there, and restart it by running `todos`:

   ```json
   "push": {"publicKey": "<public key>", "privateKey": "<private key>"}
   ```

4. On an iPhone, open the web app in Safari, choose Share, then Add to Home Screen, and open it from there, since iOS only lets a home-screen web app show notifications. Each device is asked the first time a Reminder is set on it, or from "Send reminders to this device" in Settings.

#### Connector in Claude

The hosted Instance can be added to Claude on the web, desktop and phone as a custom connector, which gives a conversation there the same tools a Session has. Claude's servers make every call to it, so only the hosted Instance can have one. You sign in with Google, and only the Google account you name gets in. Do these before pushing the change that adds the connector, because the deploy needs the values.

1. In the Google Cloud console (console.cloud.google.com), make a project for todos. Under Google Auth Platform, fill in the app's name and your email, and choose External as its audience. Under Data Access, add the scope `openid`, which needs no review by Google because it only says who someone is.
2. Under Clients, make a client of the type Web application, and add an authorized redirect URI made of the custom domain with `/oauth/callback` on the end, such as `https://todos.example.com/oauth/callback`. Copy its Client ID and its client secret.
3. From the repo folder, store the secret in the Worker, pasting it when asked:

   ```sh
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

4. Make the KV namespace that keeps the connector's sign-ins, and copy the id it prints:

   ```sh
   npx wrangler kv namespace create todos-oauth
   ```

5. Find your Google account's `sub`, Google's id for it, which stays the same if the account's email address changes. In Google's OAuth 2.0 Playground (developers.google.com/oauthplayground), type `openid` as the scope, choose Authorize APIs and sign in, then choose Exchange authorization code for tokens. Make a request to `https://openidconnect.googleapis.com/v1/userinfo`, and the `sub` is the number in the answer.
6. Add the repository variables `KV_NAMESPACE_ID`, `CONNECTOR_GOOGLE_CLIENT_ID` and `CONNECTOR_GOOGLE_SUB` with the KV namespace's id, the Client ID and the `sub`, and put the same values in your own `wrangler.jsonc`.
7. In Cloudflare Zero Trust, under Access, add a self-hosted application for the custom domain with the paths `mcp`, `oauth` and `.well-known`, and give it a policy whose action is Bypass for everyone. Claude's servers cannot sign in to Access, so these paths are let through and the Worker checks its own sign-in there. Every other path stays behind your existing Access application.
8. Push, and once the deploy has passed, in Claude open Settings, Connectors, add a custom connector with the address `https://todos.example.com/mcp`, and connect. Claude opens a page asking whether to let it use your todos, then Google's sign-in.

#### Use the hosted Instance from a computer

A computer that uses the hosted Instance runs Home and its Sessions as usual, but runs no API and keeps no data of its own. Clone and build todos as in steps 1 and 2 of "Set up a local Instance", then:

1. In Cloudflare Zero Trust, under Access, make a service token for this computer, and copy its Client ID and Client Secret. The secret is shown only once.

2. In the Access application for the custom domain, add a policy whose action is Service Auth and which includes that service token, so requests that carry it get through.

3. Write the settings file, `settings.json` in `~/.todos` (or in `TODOS_HOME` if you set it), with the custom domain's address and no slash at the end:

   ```sh
   mkdir -p ~/.todos
   cat > ~/.todos/settings.json <<'EOF'
   {
     "instance": "hosted",
     "url": "https://todos.example.com",
     "clientId": "<Client ID>",
     "clientSecret": "<Client Secret>"
   }
   EOF
   chmod 600 ~/.todos/settings.json
   ```

   The file holds the token, so `chmod 600` makes it readable only by you. It lives outside the repo, so it is never committed.

4. Run `todos`. It uses the hosted Instance and starts no API on this computer. The web app is at the custom domain, where Access asks you to sign in.

Every computer that uses a hosted Instance needs its own `wrangler.jsonc`, copied from `wrangler.example.jsonc` and filled in the same way, because `todos backup` runs `wrangler d1 export` with it to back up the hosted data. That computer must also be signed in to Cloudflare with `npx wrangler login`, run once from the repo folder. A computer with only a local Instance needs neither.

## How it works

todos keeps two kinds of thing. A Task is a single action, such as "Call the landlord". Tasks sit in lists such as Inbox, Today and Anytime, and a Task can have a Date on which it moves into Today. A Thread is an outcome being worked towards, such as "Set up the domain". Threads form a tree. Each Thread has a Summary, a Next step and notes, and says whose move it is.

A Thread can have a Session. A Session is a Claude Code session that works on the Thread in a folder on disk. todos gives every Session tools to read and update its Thread, so the Thread always says where the work stands.

There are two ways to use todos. In the terminal, `todos` opens Home, a screen that shows the tree of Threads you are working on now. From Home you go into a Thread's Session, and you come back to Home to go to another one. Each Session runs in its own window of a tmux server that belongs to todos. In a browser, the web app shows the same Threads and Tasks.

One todos, with its own data and its own API, is called an Instance. An Instance runs in one of two ways. A local Instance runs on your computer and keeps its data in a SQLite file. A hosted Instance runs on Cloudflare as a Worker on a D1 database. The two work the same way and never share data.

`CONTEXT.md` explains the words used here, and `docs/adr/` explains the main decisions.

### Home

| Key | What it does |
| --- | --- |
| `j` `k` or `↑` `↓` | Move through the tree |
| `[` `]` | Jump to the previous or next On me Thread |
| `e` | Switch the Thread between On me and Waiting |
| `s` | Park an Active Thread in Someday, or bring it back into Active |
| `x` `X` | Mark the Thread Done or Dropped; the same key again reopens it |
| `a` | Add a Thread under the selected one, typed in place in the tree |
| `A` | Add a top-level Thread after the one you are in, typed in place |
| `J` `K` | Move the Thread down or up among its siblings |
| `z` | Fold or unfold the selected Thread; on a Thread with no children, fold its parent |
| `Z` | Unfold everything if anything is folded, otherwise fold everything |
| `f` | Focus on the Thread and everything under it; `f` again or `Esc` leaves |
| `/` | Search titles; `n` `N` go to the next or previous match, `Esc` clears it |
| `.` | Also show the Someday Threads and the ones waiting for a day, which you could bring in |
| `,` | Show the Done and Dropped Threads |
| `Enter` | Go into the Thread's Session, starting or resuming it if needed |
| `q` | Leave todos running and go back to the terminal |

Inside a Thread, `Alt+h` goes back to Home. On Home and in every Thread, `Alt+x` opens the task panel, `Alt+g` opens Thoughts, one page of free text along the bottom, written in nvim and saved by itself, and `Alt+c` opens a small box to capture a Task into the Inbox. Pressing `Alt+x` or `Alt+g` again puts it away. These keys also work on a Mac whose terminal does not send Option as Meta.

### Develop

```sh
npm run watch      # rebuild on every change, so a running todos updates live
npm test
npm run typecheck
npm run test:browser
```

`npm run test:browser` builds the web app and drives it in Chromium at a laptop size and in WebKit as an iPhone with touch. Each test starts its own Instance on a new temporary SQLite file and a port of its own, so it never touches your data. The browsers are installed once with `npx playwright install chromium webkit`, and only developing todos needs them.
