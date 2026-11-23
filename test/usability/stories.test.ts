import {describe, expect, it} from 'vitest';
import {birthday} from './stories/birthday.js';
import type {Data} from './story.js';
import {startInstance} from '../instance.js';

// What the agent would leave if it did everything the story asks.
async function done(): Promise<Data> {
	const instance = await startInstance(() => birthday.clock);
	try {
		const {client} = instance;
		const project = await client.createProject({title: "Sam's birthday"});
		const belongs = {kind: 'project' as const, id: project.id};
		await client.addTask({title: 'Buy a present', belongs, deadline: {kind: 'by_day', day: '2026-11-19'}, checklist: [{title: 'Choose it'}, {title: 'Buy it'}, {title: 'Wrap it'}]});
		await client.addTask({title: 'Book a table', belongs, when: {kind: 'today'}, notes: "Luigi's"});
		await client.addTask({title: 'Make a photo album', belongs, when: {kind: 'someday'}});
		return {tasks: await client.tasks(), projects: await client.projects(), areas: await client.areas()};
	} finally {
		await instance.stop();
	}
}

describe('the birthday story', () => {
	it('passes every check when everything it asks is done', async () => {
		expect(birthday.checks(await done()).filter(c => !c.passed)).toEqual([]);
	});

	it('fails every check when nothing is done', () => {
		expect(birthday.checks({tasks: [], projects: [], areas: []}).filter(c => c.passed)).toEqual([]);
	});

	it('fails only the deadline check when the present has the wrong deadline', async () => {
		const data = await done();
		const tasks = data.tasks.map(t => (t.title === 'Buy a present' ? {...t, deadline: {kind: 'by_day' as const, day: '2026-11-20'}} : t));
		expect(birthday.checks({...data, tasks}).filter(c => !c.passed).map(c => c.behaviour)).toEqual(['The present Task has a deadline of Thursday']);
	});
});
