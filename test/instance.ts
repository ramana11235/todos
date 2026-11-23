// A todos Instance of its own for a test: a new SQLite file in a fresh
// temporary folder, on a port the system picks, serving the built web app.
// `now` is the clock its core runs on.

import {mkdtempSync, rmSync} from 'node:fs';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createApi} from '../src/api/server.js';
import {Client} from '../src/client/client.js';
import {Projects} from '../src/core/projects.js';
import {PushDevices} from '../src/core/push.js';
import {InstanceSettings} from '../src/core/settings.js';
import {Tasks} from '../src/core/tasks.js';
import {Thoughts} from '../src/core/thoughts.js';
import {Threads} from '../src/core/threads.js';
import {SqliteStorage} from '../src/storage/sqlite.js';

export type Instance = {client: Client; url: string; stop: () => Promise<void>};

export async function startInstance(now: () => Date = () => new Date()): Promise<Instance> {
	const folder = mkdtempSync(join(tmpdir(), 'todos-instance-'));
	const storage = new SqliteStorage(join(folder, 'todos.db'));
	const server = createApi(new Threads(storage, now), new Tasks(storage, now), new Thoughts(storage), new Projects(storage, now), new InstanceSettings(storage), new PushDevices(storage, {kind: 'none'}), {
		web: resolve(import.meta.dirname, '../dist/web'),
	});
	await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return {
		client: new Client(url),
		url,
		stop: async () => {
			server.closeAllConnections();
			await new Promise(done => server.close(done));
			storage.close();
			rmSync(folder, {recursive: true, force: true});
		},
	};
}
