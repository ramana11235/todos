import type {Locator, Page} from '@playwright/test';
import {down} from './touch.js';
import {expect, open, settled, test} from './todos.js';

const row = (page: Page, title: string) => page.locator('main [data-task]', {hasText: title});
// A Task's own title line, which is what a Task is dropped onto to make it a
// step, as opposed to its steps below.
const titleLine = (page: Page, title: string) => row(page, title).getByText(title, {exact: true}).first();

// Holds a Task and moves it, in steps as a hand does, to the middle of
// `to`. The laptop drags with the mouse and the phone with a long press.
async function dragTo(page: Page, isMobile: boolean, from: Locator, to: Locator, offset = 0) {
	const a = (await from.boundingBox())!;
	const b = (await to.boundingBox())!;
	const [x, y] = [a.x + 40, a.y + a.height / 2];
	const [toX, toY] = [b.x + 40, b.y + b.height / 2 + offset];
	if (isMobile) {
		await page.clock.install();
		await page.clock.pauseAt(Date.now() + 1000);
		const finger = await down(page, x, y);
		await page.clock.runFor(300);
		for (let i = 1; i <= 10; i++) await finger.move(x, y + ((toY - y) * i) / 10);
		await finger.up();
		await page.clock.resume();
		return;
	}
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 10, y, {steps: 2});
	await page.mouse.move(toX, toY, {steps: 10});
	await page.mouse.up();
}

test.describe("a Task's steps in a list", () => {
	test('steps show under their Task, and folding them away is kept after a reload', async ({page, todos}) => {
		await todos.client.addTask({title: 'Pack the kitchen', when: {kind: 'today'}, checklist: [{title: 'Buy boxes'}, {title: 'Wrap the plates'}]});
		await open(page, todos, 'today');
		await expect(row(page, 'Pack the kitchen').getByText('Wrap the plates')).toBeVisible();
		await row(page, 'Pack the kitchen').getByRole('button', {name: 'Fold steps'}).click();
		await settled(page);
		await page.reload();
		await settled(page);
		expect((await todos.client.tasks())[0]!.stepsShown).toBe('folded');
		await expect(row(page, 'Pack the kitchen').getByRole('button', {name: 'Show steps'})).toBeVisible();
	});

	test('ticking a step in a list ticks it on the Task', async ({page, todos}) => {
		const task = await todos.client.addTask({title: 'Pack the kitchen', when: {kind: 'today'}, checklist: [{title: 'Buy boxes'}]});
		await open(page, todos, 'today');
		await row(page, 'Pack the kitchen').getByText('Buy boxes').click();
		await settled(page);
		expect((await todos.client.task(task.id)).checklist[0]!.done).toBe(true);
	});

	test('a long step wraps onto as many lines as it needs, so it shows in full', async ({page, todos}) => {
		const long = 'Ring the council about the parking permit for the new street and ask whether the visitor passes carry over to the new address, and how long they take to arrive';
		await todos.client.addTask({title: 'Sort the parking', when: {kind: 'today'}, checklist: [{title: long}]});
		await open(page, todos, 'today');
		const step = row(page, 'Sort the parking').getByText(long).locator('xpath=..');
		const fits = await step.evaluate(el => ({lines: Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)), hidden: el.scrollWidth > el.clientWidth + 1}));
		expect(fits.hidden).toBe(false);
		expect(fits.lines).toBeGreaterThan(1);
	});
});

test.describe('dragging a Task onto another', () => {
	test("dropping a Task on the middle of another's title makes it that Task's last step, and the Task is gone", async ({page, todos, isMobile}) => {
		const kitchen = await todos.client.addTask({title: 'Pack the kitchen', when: {kind: 'today'}, checklist: [{title: 'Buy boxes'}]});
		const plates = await todos.client.addTask({title: 'Wrap the plates', when: {kind: 'today'}});
		await open(page, todos, 'today');
		await dragTo(page, isMobile, titleLine(page, 'Wrap the plates'), titleLine(page, 'Pack the kitchen'));
		await settled(page);
		expect((await todos.client.task(kitchen.id)).checklist.map(s => s.title)).toEqual(['Buy boxes', 'Wrap the plates']);
		expect((await todos.client.tasks()).map(t => t.id)).not.toContain(plates.id);
		await expect(page.locator(`main [data-task="${plates.id}"]`)).toHaveCount(0);
	});

	test('Undo after making a step brings the Task back as it was and takes the step off', async ({page, todos, isMobile}) => {
		test.skip(isMobile, 'The drag on the phone is checked above; Undo is the same button');
		const kitchen = await todos.client.addTask({title: 'Pack the kitchen', when: {kind: 'today'}});
		const plates = await todos.client.addTask({title: 'Wrap the plates', when: {kind: 'today'}});
		await open(page, todos, 'today');
		await dragTo(page, false, titleLine(page, 'Wrap the plates'), titleLine(page, 'Pack the kitchen'));
		await settled(page);
		await page.getByRole('button', {name: 'Undo'}).click();
		await settled(page);
		// Made again, so only when it was made differs.
		expect(await todos.client.task(plates.id)).toEqual({...plates, createdAt: expect.any(String)});
		expect((await todos.client.task(kitchen.id)).checklist).toEqual([]);
		await expect(row(page, 'Wrap the plates')).toBeVisible();
	});

	test('Undo brings back a Task whose Reminder already went off, still due', async ({page, todos, isMobile}) => {
		test.skip(isMobile, 'Same Undo on the phone');
		await todos.client.addTask({title: 'Pack the kitchen', when: {kind: 'today'}});
		const call = await todos.client.addTask({title: 'Call the movers', when: {kind: 'today'}, reminder: {kind: 'set', at: '2020-01-01T09:00:00.000Z'}});
		expect(call.reminder.kind).toBe('due');
		await open(page, todos, 'today');
		await page.clock.install();
		await dragTo(page, false, titleLine(page, 'Call the movers'), titleLine(page, 'Pack the kitchen'));
		// The drag library takes a click within 50ms of a drop as the end of
		// the drag, so the clock moves past that before the click.
		await page.clock.runFor(100);
		await page.getByRole('button', {name: 'Make a step'}).click();
		await settled(page);
		await page.getByRole('button', {name: 'Undo'}).click();
		await settled(page);
		expect((await todos.client.task(call.id)).reminder).toEqual({kind: 'due', at: '2020-01-01T09:00:00.000Z'});
	});

	test('a Task with Notes asks first, because a step has only a title', async ({page, todos, isMobile}) => {
		test.skip(isMobile, 'Same dialog on the phone');
		await todos.client.addTask({title: 'Pack the kitchen', when: {kind: 'today'}});
		const labels = await todos.client.addTask({title: 'Label the boxes', when: {kind: 'today'}, notes: 'Room names'});
		await open(page, todos, 'today');
		await dragTo(page, false, titleLine(page, 'Label the boxes'), titleLine(page, 'Pack the kitchen'));
		await expect(page.getByText('A step has only a title, so this loses its Notes.')).toBeVisible();
		// Escape, as the drag library takes a click straight after a drop as
		// the end of the drag, which no hand is quick enough to do.
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await settled(page);
		expect((await todos.client.task(labels.id)).ended).toBe('not_ended');
	});
});

test.describe('dragging a Task into another group', () => {
	test.skip(({isMobile}) => isMobile, 'The phone drags the same way, checked above');

	test("dropping a Task among another day's Tasks on a project's page moves it to that day", async ({page, todos}) => {
		const project = await todos.client.createProject({title: 'Move into the new flat'});
		const keys = await todos.client.addTask({title: 'Collect the keys', when: {kind: 'on_day', day: '2099-01-02'}, belongs: {kind: 'project', id: project.id}});
		const bank = await todos.client.addTask({title: 'Change my address', when: {kind: 'anytime'}, belongs: {kind: 'project', id: project.id}});
		await open(page, todos, `project/${project.id}`);
		await dragTo(page, false, titleLine(page, 'Change my address'), titleLine(page, 'Collect the keys'), 14);
		await settled(page);
		expect((await todos.client.task(bank.id)).when).toEqual((await todos.client.task(keys.id)).when);
	});

	test("dropping a Task among another project's Tasks in Anytime puts it in that project", async ({page, todos}) => {
		const talk = await todos.client.createProject({title: 'Give the talk'});
		const flat = await todos.client.createProject({title: 'Move flat'});
		await todos.client.addTask({title: 'Make the slides', when: {kind: 'anytime'}, belongs: {kind: 'project', id: talk.id}});
		const bank = await todos.client.addTask({title: 'Change my address', when: {kind: 'anytime'}, belongs: {kind: 'project', id: flat.id}});
		await open(page, todos, 'anytime');
		await dragTo(page, false, titleLine(page, 'Change my address'), titleLine(page, 'Make the slides'), 14);
		await settled(page);
		expect((await todos.client.task(bank.id)).belongs).toEqual({kind: 'project', id: talk.id});
	});
});
