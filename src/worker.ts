// The hosted Instance's entry point. Cloudflare serves the web app's files
// itself and sends only the API's and the connector's requests here.

import {requireAccess} from './api/access.js';
import {createHandler} from './api/api.js';
import {connector, type ConnectorEnv} from './connector/connector.js';
import {Projects} from './core/projects.js';
import {PushDevices} from './core/push.js';
import {InstanceSettings} from './core/settings.js';
import {Tasks} from './core/tasks.js';
import {Thoughts} from './core/thoughts.js';
import {Threads} from './core/threads.js';
import {DurableObjectClock, type DurableObjectNamespace} from './reminders/alarm.js';
import {hostedPushKeys, type PushSecrets} from './reminders/webpush.js';
import {D1Storage, type D1Database} from './storage/d1.js';

// Cloudflare finds each item's Reminder alarm by this export's name.
export {ReminderAlarm} from './reminders/alarm.js';

type Env = PushSecrets & ConnectorEnv & {DB: D1Database; REMINDERS: DurableObjectNamespace; ACCESS_TEAM: string; ACCESS_AUD: string};

let handler: ReturnType<typeof connector> | undefined;

export default {
	fetch(given: Request, env: Env, context: unknown): Promise<Response> {
		// OAuth allows the connector only over https, which is how Cloudflare
		// serves the custom domain, so a request is read as https even where a
		// copy of the Worker on a laptop is handed http.
		const request = new Request(given.url.replace(/^http:/, 'https:'), given);
		// Made once per Worker instance, so the keys Access signs with are
		// fetched once rather than on every request. The custom domain is the
		// only way in, so the first request's origin is the connector's.
		if (!handler) {
			const storage = new D1Storage(env.DB);
			const clock = new DurableObjectClock(env.REMINDERS);
			const api = createHandler(new Threads(storage, undefined, clock), new Tasks(storage, undefined, clock), new Thoughts(storage), new Projects(storage, undefined, clock), new InstanceSettings(storage), new PushDevices(storage, hostedPushKeys(env)));
			handler = connector(new URL(request.url).origin, api, requireAccess(api, {team: env.ACCESS_TEAM, audience: env.ACCESS_AUD}));
		}
		return handler.fetch(request, env, context as never);
	},
};
