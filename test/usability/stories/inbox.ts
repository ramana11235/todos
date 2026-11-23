import type {Client} from '../../../src/client/client.js';
import {days, inArea, titled, type Data, type Story} from '../story.js';

const home = (client: Client) => client.createArea({title: 'Home'});
const inbox = async (client: Client, ...titles: string[]) => {
	for (const title of titles) await client.addTask({title});
};
const gate = async (client: Client) => {
	const garden = await client.createProject({title: 'Garden'});
	await client.addTask({title: 'Fix the gate', belongs: {kind: 'project', id: garden.id}});
};

const plants = (d: Data) => titled(d.tasks, 'plants');
const shelf = (d: Data) => titled(d.tasks, 'shelf');

export const clearingTheInbox: Story = {
	name: 'inbox',
	core: true,
	goal: [
		'Your inbox needs sorting out. Make an area called Home for chores around the house,',
		'and move the tasks to water the plants and fix the wobbly shelf into it by dragging them there.',
		'Calling the plumber has to happen on Thursday. Reading a novel can happen any time, with no particular day.',
		'You already bought the stamps, so tick that off.',
		'The task to fix the gate is in the Garden project by mistake: move it to Home too.',
	].join(' '),
	seed: async client => {
		await inbox(client, 'Call the plumber', 'Water the plants', 'Fix the wobbly shelf', 'Buy stamps', 'Read a novel');
		await gate(client);
	},
	behaviours: [
		{
			name: 'An area called Home is made',
			check: d => d.areas.some(a => a.title.toLowerCase().includes('home')),
			alone: {goal: 'Make an area called Home, for chores around the house.', seed: async () => {}},
		},
		{
			name: 'The plants and shelf Tasks are in Home',
			check: d => inArea(d, plants(d), 'home') && inArea(d, shelf(d), 'home'),
			alone: {
				goal: 'Move the tasks to water the plants and fix the wobbly shelf into the Home area by dragging them there.',
				seed: async client => {
					await home(client);
					await inbox(client, 'Water the plants', 'Fix the wobbly shelf');
				},
			},
		},
		{
			name: 'The plumber Task is on Thursday',
			check: d => {
				const when = titled(d.tasks, 'plumber')?.when;
				return when?.kind === 'on_day' && when.day === days.thursday;
			},
			alone: {goal: 'Calling the plumber has to happen on Thursday. Schedule it for then.', seed: c => inbox(c, 'Call the plumber')},
		},
		{
			name: 'The novel Task is in Anytime',
			check: d => titled(d.tasks, 'novel')?.when.kind === 'anytime',
			alone: {goal: 'Reading a novel can happen any time, with no particular day. Put that task where it fits.', seed: c => inbox(c, 'Read a novel')},
		},
		{
			name: 'The stamps Task is ticked off',
			check: d => titled(d.tasks, 'stamps')?.ended === 'done',
			alone: {goal: 'You already bought the stamps. Tick that task off.', seed: c => inbox(c, 'Buy stamps')},
		},
		{
			name: 'The gate Task is moved from Garden to Home',
			check: d => inArea(d, titled(d.tasks, 'gate'), 'home'),
			alone: {
				goal: 'The task to fix the gate is in the Garden project by mistake. Move it to the Home area.',
				seed: async client => {
					await home(client);
					await gate(client);
				},
			},
		},
	],
};
