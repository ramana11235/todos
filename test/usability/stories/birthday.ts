import type {Story} from '../story.js';
import {titled} from '../story.js';

// Wednesday 18 November 2026 at 10:00 on this computer's clock, so Thursday is
// the 19th and today is the 18th.
const clock = new Date(2026, 10, 18, 10, 0);

export const birthday: Story = {
	name: 'birthday',
	clock,
	goal: [
		"Your friend Sam's birthday is this Saturday, and you want to plan for it.",
		'Make a project for the birthday. In it, add a task to buy a present, which has to be done by Thursday,',
		'a task to book a table, which you want to do today, and a task to maybe make a photo album some day.',
		"The restaurant is called Luigi's, so write that in the booking task's notes.",
		'Break the present task into steps: choose it, buy it, wrap it.',
	].join(' '),
	seed: async () => {},
	checks: ({tasks, projects}) => {
		const present = titled(tasks, 'present', 'gift');
		const table = titled(tasks, 'table', 'restaurant', 'book');
		const album = titled(tasks, 'album', 'photo');
		const project = projects.find(p => [present, table, album].some(t => t?.belongs.kind === 'project' && t.belongs.id === p.id));
		const inProject = (task: typeof present) => !!project && task?.belongs.kind === 'project' && task.belongs.id === project.id;
		const steps = present?.checklist.map(step => step.title.toLowerCase()) ?? [];
		return [
			{behaviour: 'A project is made', passed: projects.length > 0},
			{behaviour: 'All three Tasks are in the project', passed: inProject(present) && inProject(table) && inProject(album)},
			{behaviour: 'The present Task has a deadline of Thursday', passed: present?.deadline.kind === 'by_day' && present.deadline.day === '2026-11-19'},
			{behaviour: 'The booking Task is in Today', passed: table?.when.kind === 'today' || (table?.when.kind === 'on_day' && table.when.day <= '2026-11-18')},
			{behaviour: 'The album Task is in Someday', passed: album?.when.kind === 'someday'},
			{behaviour: "The booking Task's notes name Luigi's", passed: !!table?.notes.toLowerCase().includes('luigi')},
			{
				behaviour: 'The present Task has the steps choose, buy and wrap, in that order',
				passed: steps.length === 3 && ['choose', 'buy', 'wrap'].every((word, i) => steps[i]!.includes(word)),
			},
		];
	},
};
