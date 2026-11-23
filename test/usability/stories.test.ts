import {describe, expect, it} from 'vitest';
import type {Client} from '../../src/client/client.js';
import {startInstance} from '../instance.js';
import {birthday} from './stories/birthday.js';
import {findingThingsAgain} from './stories/finding.js';
import {clearingTheInbox} from './stories/inbox.js';
import {clock, days, read, type Behaviour, type Data, type Goal} from './story.js';

const stories = [birthday, clearingTheInbox, findingThingsAgain];

// The data a goal starts with, after `then` has done whatever it is given.
async function dataAfter(goal: Goal, then: (client: Client, data: Data) => Promise<void> = async () => {}): Promise<Data> {
	const instance = await startInstance(() => clock);
	try {
		const {client} = instance;
		await goal.seed(client);
		await then(client, await read(client));
		return await read(client);
	} finally {
		await instance.stop();
	}
}

const failing = (behaviours: Behaviour[], data: Data) => behaviours.filter(b => b.check(data)).map(b => b.name);
const id = (data: Data, word: string) => data.tasks.find(t => t.title.toLowerCase().includes(word))!.id;

// What an agent would leave if it did everything each story asks.
const done: Record<string, (client: Client, data: Data) => Promise<void>> = {
	birthday: async client => {
		const belongs = {kind: 'project' as const, id: (await client.createProject({title: "Sam's birthday"})).id};
		await client.addTask({title: 'Buy a present', belongs, deadline: {kind: 'by_day', day: days.thursday}, checklist: [{title: 'Choose it'}, {title: 'Buy it'}, {title: 'Wrap it'}]});
		await client.addTask({title: 'Book a table', belongs, when: {kind: 'today'}, notes: "Luigi's"});
		await client.addTask({title: 'Make a photo album', belongs, when: {kind: 'someday'}});
	},
	inbox: async (client, data) => {
		const belongs = {kind: 'area' as const, id: (await client.createArea({title: 'Home'})).id};
		for (const word of ['plants', 'shelf', 'gate']) await client.editTask(id(data, word), {belongs});
		await client.editTask(id(data, 'plumber'), {when: {kind: 'on_day', day: days.thursday}});
		await client.editTask(id(data, 'novel'), {when: {kind: 'anytime'}});
		await client.editTask(id(data, 'stamps'), {ended: 'done'});
	},
	finding: async (client, data) => {
		await client.editTask(id(data, 'dentist'), {ended: 'not_ended'});
		await client.editTask(id(data, 'boiler'), {deadline: {kind: 'by_day', day: days.friday}});
		await client.addTask({title: 'Renew passport', notes: 'Expires in March'});
	},
};

describe('the usability stories', () => {
	for (const story of stories) {
		it(`${story.name}: every check fails on the data it starts with`, async () => {
			expect(failing(story.behaviours, await dataAfter(story))).toEqual([]);
		});

		it(`${story.name}: every check passes once everything it asks is done`, async () => {
			const data = await dataAfter(story, done[story.name]);
			expect(story.behaviours.filter(b => !b.check(data)).map(b => b.name)).toEqual([]);
		});

		it(`${story.name}: each behaviour's own goal starts with its check failing`, async () => {
			for (const behaviour of story.behaviours) expect(failing([behaviour], await dataAfter(behaviour.alone))).toEqual([]);
		});
	}
});
