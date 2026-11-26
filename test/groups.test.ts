import {beforeEach, describe, expect, it} from 'vitest';
import {Tasks} from '../src/core/tasks.js';
import {Threads} from '../src/core/threads.js';
import {groupedByThread, type Task} from '../src/core/task.js';
import {endedLast, leftElsewhere, pageRows, upcomingRows} from '../web/src/groups.js';
import {makeStorage} from './support.js';
import {Projects} from '../src/core/projects.js';
import {belongingOrder} from '../src/core/project.js';
import type {Storage} from '../src/storage/storage.js';

let tasks: Tasks;
let threads: Threads;

let storage: Storage;

beforeEach(async () => {
	storage = await makeStorage();
	tasks = new Tasks(storage);
	threads = new Threads(storage);
});

const shown = (rows: ReturnType<typeof upcomingRows>) =>
	rows.map(row => (row.kind === 'day' ? `## ${row.day} ##` : row.kind === 'thread' ? `-- ${row.thread.title} --` : row.kind === 'belonging' ? `[${row.belonging.path.join(' › ')}]` : row.task.title));

describe("grouping a list's Tasks under their Threads in the web app", () => {
	it('puts Tasks with no Thread first, then a group per Thread in tree order', async () => {
		const party = await threads.create({title: 'Plan a party'});
		const venue = await threads.create({title: 'Book a venue', parentId: party.id});
		const boiler = await threads.create({title: 'Fix the boiler'});
		await tasks.add({title: 'Ring the engineer', threadId: boiler.id});
		await tasks.add({title: 'Buy milk'});
		await tasks.add({title: 'Ring the pub', threadId: venue.id});
		await tasks.add({title: 'Order a cake', threadId: party.id});
		expect(shown(groupedByThread(await tasks.list(), await threads.list(), '2026-11-01'))).toEqual([
			'Buy milk',
			'-- Plan a party --',
			'Order a cake',
			'-- Book a venue --',
			'Ring the pub',
			'-- Fix the boiler --',
			'Ring the engineer',
		]);
	});

	it('gives a heading to each Thread asked for even with no Tasks, such as Someday Threads in Someday', async () => {
		const writing = await threads.create({title: 'Writing'});
		const calm = await threads.create({title: 'Write on calm software', parentId: writing.id});
		const sail = await threads.create({title: 'Learn to sail'});
		await tasks.add({title: 'Pick up the cake', when: {kind: 'someday'}});
		await tasks.add({title: 'Find a course', when: {kind: 'someday'}, threadId: sail.id});
		const all = await threads.list();
		const also = all.filter(thread => [writing.id, calm.id, sail.id].includes(thread.id));
		expect(shown(groupedByThread(await tasks.list(), all, '2026-11-01', also))).toEqual([
			'Pick up the cake',
			'-- Writing --',
			'-- Write on calm software --',
			'-- Learn to sail --',
			'Find a course',
		]);
	});

	it('shows a Task with no Thread when its Thread is not known yet', async () => {
		const boiler = await threads.create({title: 'Fix the boiler'});
		await tasks.add({title: 'Ring the engineer', threadId: boiler.id});
		expect(shown(groupedByThread(await tasks.list(), [], '2026-11-01'))).toEqual(['Ring the engineer']);
	});
});

describe("Upcoming's rows in the web app", () => {
	it('puts a heading for each day, then within the day the Tasks with no Thread and a group per Thread', async () => {
		const party = await threads.create({title: 'Plan a party'});
		const tax = await threads.create({title: 'Do the tax return', when: {kind: 'on_day', day: '2099-01-03'}});
		const passport = await threads.create({title: 'Renew passport', when: {kind: 'on_day', day: '2099-01-10'}});
		await threads.create({title: 'Went by', when: {kind: 'on_day', day: '2000-01-01'}});
		const on = (day: string) => ({kind: 'on_day' as const, day});
		await tasks.add({title: 'Take the bins out', when: on('2099-01-06')});
		await tasks.add({title: 'Collect the cake', when: on('2099-01-03'), threadId: party.id});
		await tasks.add({title: 'Find the P60', when: on('2099-01-03'), threadId: tax.id});
		await tasks.add({title: 'Water the plants', when: on('2099-01-03')});
		expect(shown(upcomingRows(await tasks.list(), await threads.list(), '2026-11-01'))).toEqual([
			'## 2099-01-03 ##', 'Water the plants', '-- Plan a party --', 'Collect the cake', '-- Do the tax return --', 'Find the P60',
			'## 2099-01-06 ##', 'Take the bins out',
			'## 2099-01-10 ##', '-- Renew passport --',
		]);
	});

	it('shows a project coming back on a day ahead under that day, after its Threads, leaving its Tasks under their own days', async () => {
		const projects = new Projects(storage);
		const garden = await projects.createProject({title: 'Redo the garden', when: {kind: 'on_day', day: '2099-01-10'}});
		const done = await projects.createProject({title: 'Paint the fence', when: {kind: 'on_day', day: '2099-01-10'}});
		await projects.editProject(done.id, {ended: 'done'});
		await threads.create({title: 'Renew passport', when: {kind: 'on_day', day: '2099-01-10'}});
		await tasks.add({title: 'Buy compost', when: {kind: 'on_day', day: '2099-01-03'}, belongs: {kind: 'project', id: garden.id}});
		const all = await projects.listProjects();
		expect(shown(upcomingRows(await tasks.list(), await threads.list(), '2026-11-01', new Set(), all, belongingOrder(all, [])))).toEqual([
			'## 2099-01-03 ##', 'Buy compost',
			'## 2099-01-10 ##', '-- Renew passport --', '[Redo the garden]',
		]);
	});

	it('leaves out a Thread that has ended, even on a day still ahead', async () => {
		const passport = await threads.create({title: 'Renew passport', when: {kind: 'on_day', day: '2099-01-10'}});
		await threads.edit(passport.id, {ended: 'done'});
		expect(shown(upcomingRows([], await threads.list(), '2026-11-01'))).toEqual([]);
	});

	it('sinks an ended Task to the bottom of its own day, unless it stays in its place', async () => {
		const pack = await tasks.add({title: 'Pack', when: {kind: 'on_day', day: '2099-01-03'}});
		await tasks.add({title: 'Print the tickets', when: {kind: 'on_day', day: '2099-01-03'}});
		await tasks.add({title: 'Go', when: {kind: 'on_day', day: '2099-01-04'}});
		const list = (await tasks.list()).map(t => (t.id === pack.id ? {...t, ended: 'done' as const, endedAt: '2026-11-01T10:00:00Z'} : t));
		expect(shown(upcomingRows(list, [], '2026-11-01'))).toEqual(['## 2099-01-03 ##', 'Print the tickets', 'Pack', '## 2099-01-04 ##', 'Go']);
		expect(shown(upcomingRows(list, [], '2026-11-01', new Set([pack.id])))).toEqual(['## 2099-01-03 ##', 'Pack', 'Print the tickets', '## 2099-01-04 ##', 'Go']);
	});
});

describe("a project's or an area's page in the web app", () => {
	const shownPage = (rows: ReturnType<typeof pageRows>) =>
		rows.map(row => (row.kind === 'section' ? `## ${row.section.kind === 'on_day' ? row.section.day : row.section.kind} ##` : row.kind === 'thread' ? `-- ${row.thread.title} --` : row.task.title));

	it('puts Today first, then Anytime, then a heading for each day in date order, then Someday', async () => {
		const on = (day: string) => ({kind: 'on_day' as const, day});
		await tasks.add({title: 'Buy a rug', when: {kind: 'someday'}});
		await tasks.add({title: 'Hand back the keys', when: on('2026-11-10')});
		await tasks.add({title: 'Collect the keys', when: on('2026-11-05')});
		await tasks.add({title: 'Measure the hallway', when: {kind: 'anytime'}});
		await tasks.add({title: 'Pack the kitchen', when: {kind: 'today'}});
		await tasks.add({title: 'Ring the agent', when: on('2026-11-01')});
		expect(shownPage(pageRows(await tasks.list(), await threads.list(), '2026-11-01'))).toEqual([
			'## today ##', 'Pack the kitchen', 'Ring the agent',
			'## anytime ##', 'Measure the hallway',
			'## 2026-11-05 ##', 'Collect the keys',
			'## 2026-11-10 ##', 'Hand back the keys',
			'## someday ##', 'Buy a rug',
		]);
	});

	it("leaves out a section with nothing in it, and shows the page's Threads with no Tasks under Anytime", async () => {
		await threads.create({title: 'Book a venue'});
		await tasks.add({title: 'Learn to make bread', when: {kind: 'someday'}});
		const all = await threads.list();
		expect(shownPage(pageRows(await tasks.list(), all, '2026-11-01', all))).toEqual(['## anytime ##', '-- Book a venue --', '## someday ##', 'Learn to make bread']);
	});

	it("shows a Thread's heading only where its Tasks are, not again under Anytime", async () => {
		const party = await threads.create({title: 'Plan a party'});
		await tasks.add({title: 'Order a cake', when: {kind: 'today'}, threadId: party.id});
		await tasks.add({title: 'Buy a rug', when: {kind: 'someday'}});
		const all = await threads.list();
		expect(shownPage(pageRows(await tasks.list(), all, '2026-11-01', all))).toEqual(['## today ##', '-- Plan a party --', 'Order a cake', '## someday ##', 'Buy a rug']);
	});

	it('sinks an ended Task to the bottom of its own section', async () => {
		const books = await tasks.add({title: 'Pack the books', when: {kind: 'today'}});
		await tasks.add({title: 'Pack the kitchen', when: {kind: 'today'}});
		await tasks.add({title: 'Measure the hallway', when: {kind: 'anytime'}});
		const list = (await tasks.list()).map(t => (t.id === books.id ? {...t, ended: 'done' as const, endedAt: '2026-11-01T10:00:00Z'} : t));
		expect(shownPage(pageRows(list, await threads.list(), '2026-11-01'))).toEqual(['## today ##', 'Pack the kitchen', 'Pack the books', '## anytime ##', 'Measure the hallway']);
	});
});

describe('where ended Tasks sit in a list in the web app', () => {
	const task = (title: string, position: number, ended: Task['ended'] = 'not_ended', endedAt: string | null = null) =>
		({id: title, title, position, ended, endedAt}) as Task;
	const order = (list: Task[], stay: string[] = []) =>
		[...list].sort((a, b) => endedLast(new Set(stay))(a, b) || a.position - b.position).map(t => t.title);

	it('puts ended Tasks below the open ones, in the order they ended', () => {
		const list = [task('Milk', 0), task('Bread', 1, 'done', '2026-11-01T10:00:02Z'), task('Eggs', 2), task('Jam', 3, 'dropped', '2026-11-01T10:00:01Z')];
		expect(order(list)).toEqual(['Milk', 'Eggs', 'Jam', 'Bread']);
	});

	it('keeps an ended Task that stays in its place among the open ones', () => {
		const list = [task('Milk', 0), task('Bread', 1, 'done', '2026-11-01T10:00:00Z'), task('Eggs', 2)];
		expect(order(list, ['Bread'])).toEqual(['Milk', 'Bread', 'Eggs']);
	});
});

describe('Tasks ended elsewhere in the web app', () => {
	const task = (id: string) => ({id}) as Task;

	it('finds the Tasks on screen that are no longer open and were not changed here', () => {
		const kept = new Map([['ticked here', task('ticked here')]]);
		expect(leftElsewhere(['open', 'ticked here', 'ended by a Session'], [task('open')], kept)).toEqual(['ended by a Session']);
	});
});
