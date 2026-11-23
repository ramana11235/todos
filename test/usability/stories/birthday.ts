import type {Client} from '../../../src/client/client.js';
import {days, nothing, titled, type Data, type Story} from '../story.js';

const present = (d: Data) => titled(d.tasks, 'present', 'gift');
const table = (d: Data) => titled(d.tasks, 'table', 'restaurant', 'book');
const album = (d: Data) => titled(d.tasks, 'album', 'photo');

const project = (client: Client) => client.createProject({title: "Sam's birthday"});
const inProject = async (client: Client, title: string) => client.addTask({title, belongs: {kind: 'project', id: (await project(client)).id}});

export const birthday: Story = {
	name: 'birthday',
	core: true,
	goal: [
		"Your friend Sam's birthday is this Saturday, and you want to plan for it.",
		'Make a project for the birthday. In it, add a task to buy a present, which has to be done by Thursday,',
		'a task to book a table, which you want to do today, and a task to maybe make a photo album some day.',
		"The restaurant is called Luigi's, so write that in the booking task's notes.",
		'Break the present task into steps: choose it, buy it, wrap it.',
	].join(' '),
	seed: nothing,
	behaviours: [
		{
			name: 'A project is made',
			check: d => d.projects.length > 0,
			alone: {goal: "Make a project called Sam's birthday.", seed: nothing},
		},
		{
			name: 'All three Tasks are in the project',
			check: d => {
				const ids = [present(d), table(d), album(d)].map(t => (t?.belongs.kind === 'project' ? t.belongs.id : null));
				return ids[0] !== null && ids.every(id => id === ids[0]);
			},
			alone: {
				goal: "Put the three tasks about Sam's birthday into the project called Sam's birthday.",
				seed: async client => {
					await project(client);
					for (const title of ['Buy a present', 'Book a table', 'Make a photo album']) await client.addTask({title});
				},
			},
		},
		{
			name: 'The present Task has a deadline of Thursday',
			check: d => present(d)?.deadline.kind === 'by_day' && (present(d)!.deadline as {day: string}).day === days.thursday,
			alone: {goal: 'The present for Sam has to be bought by Thursday at the latest. Make sure the task says so.', seed: c => inProject(c, 'Buy a present').then(nothing)},
		},
		{
			name: 'The booking Task is in Today',
			check: d => {
				const when = table(d)?.when;
				return when?.kind === 'today' || (when?.kind === 'on_day' && when.day <= days.today);
			},
			alone: {goal: 'You want to book the table today. Make sure that task shows up as something to do today.', seed: c => inProject(c, 'Book a table').then(nothing)},
		},
		{
			name: 'The album Task is in Someday',
			check: d => album(d)?.when.kind === 'someday',
			alone: {goal: 'You might make a photo album some day, but not soon. Put that task away for some day.', seed: c => inProject(c, 'Make a photo album').then(nothing)},
		},
		{
			name: "The booking Task's notes name Luigi's",
			check: d => !!table(d)?.notes.toLowerCase().includes('luigi'),
			alone: {goal: "The restaurant is called Luigi's. Write that in the notes of the task to book a table.", seed: c => inProject(c, 'Book a table').then(nothing)},
		},
		{
			name: 'The present Task has the steps choose, buy and wrap, in that order',
			check: d => {
				const steps = present(d)?.checklist.map(step => step.title.toLowerCase()) ?? [];
				return steps.length === 3 && ['choose', 'buy', 'wrap'].every((word, i) => steps[i]!.includes(word));
			},
			alone: {goal: 'Break the task to buy a present into steps: choose it, buy it, wrap it.', seed: c => inProject(c, 'Buy a present').then(nothing)},
		},
	],
};
