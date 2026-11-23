// What every browser test is given: a page, and a todos Instance of its own,
// on a new SQLite file in a fresh temporary folder and on a port the system
// picks. The page only ever opens that Instance's address.

import {test as base, type Page} from '@playwright/test';
import type {Client} from '../../src/client/client.js';
import {startInstance} from '../instance.js';

export type Todos = {client: Client; url: string};

export const test = base.extend<{todos: Todos}>({
	todos: async ({}, use) => {
		const instance = await startInstance();
		await use({client: instance.client, url: instance.url});
		await instance.stop();
	},
});

export {expect} from '@playwright/test';

// Waits for the one thing the page states: that no call to the API is
// running and it has drawn what the calls brought back.
export async function settled(page: Page): Promise<void> {
	await page.locator('html[data-settled="true"]').waitFor({state: 'attached'});
}

// Opens a place in the web app, such as 'today', and waits for it to settle.
export async function open(page: Page, todos: Todos, hash: string): Promise<void> {
	await page.goto(`${todos.url}/#${hash}`);
	await settled(page);
}
