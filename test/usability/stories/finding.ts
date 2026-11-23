import type {Client} from '../../../src/client/client.js';
import {days, nothing, titled, type Story} from '../story.js';

const dentist = async (client: Client) => {
	const task = await client.addTask({title: 'Book the dentist', when: {kind: 'anytime'}});
	await client.editTask(task.id, {ended: 'done'});
};

// Enough Tasks that the one wanted is not in view at once.
const many = async (client: Client) => {
	const titles = ['Return the library books', 'Clean the oven', 'Sort the recycling', 'Order printer ink', 'Back up the laptop', 'Renew the car insurance', 'Descale the kettle', 'Call grandma', 'Fix the bike light', 'Buy a birthday card', 'Wash the car', 'Change the bedsheets', 'Service the boiler', 'Plan the weekly meals', 'Repot the cactus', 'Check the smoke alarm'];
	for (const title of titles) await client.addTask({title, when: {kind: 'anytime'}});
};

export const findingThingsAgain: Story = {
	name: 'finding',
	core: true,
	goal: [
		'You ticked off the task to book the dentist by mistake. Find it and bring it back.',
		'Then find the task about servicing the boiler, which is somewhere among your tasks, and make it due by Friday.',
		'Finally, note down a new task to renew your passport, with a note saying it expires in March, and leave it in your inbox to sort out later.',
	].join(' '),
	seed: async client => {
		await many(client);
		await dentist(client);
	},
	behaviours: [
		{
			name: 'The dentist Task is brought back',
			check: d => titled(d.tasks, 'dentist')?.ended === 'not_ended',
			alone: {goal: 'You ticked off the task to book the dentist by mistake. Find it and bring it back.', seed: dentist},
		},
		{
			name: 'The boiler Task is due by Friday',
			check: d => {
				const deadline = titled(d.tasks, 'boiler')?.deadline;
				return deadline?.kind === 'by_day' && deadline.day === days.friday;
			},
			alone: {goal: 'Find the task about servicing the boiler, which is somewhere among your tasks, and make it due by Friday.', seed: many},
		},
		{
			name: 'A passport Task is in the Inbox',
			check: d => titled(d.tasks, 'passport')?.when.kind === 'inbox',
			alone: {goal: 'Note down a new task to renew your passport, and leave it in your inbox to sort out later.', seed: nothing},
		},
		{
			name: "The passport Task's notes say it expires in March",
			check: d => !!titled(d.tasks, 'passport')?.notes.toLowerCase().includes('march'),
			alone: {goal: 'Add a note to the task to renew your passport, saying it expires in March.', seed: c => c.addTask({title: 'Renew passport'}).then(nothing)},
		},
	],
};
