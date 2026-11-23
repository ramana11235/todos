// A story: a goal in everyday words for an agent that has never seen todos,
// the moment its clock starts at, the data it starts with, and a check for
// each behaviour it covers, which reads what the agent left in the data.

import type {Client} from '../../src/client/client.js';
import type {Area, Project} from '../../src/core/project.js';
import type {Task} from '../../src/core/task.js';

export type Data = {tasks: Task[]; projects: Project[]; areas: Area[]};

export type Check = {behaviour: string; passed: boolean};

export type Story = {
	name: string;
	clock: Date;
	goal: string;
	seed: (client: Client) => Promise<void>;
	checks: (data: Data) => Check[];
};

// The Task whose title has any of these words, ignoring case.
export const titled = (tasks: Task[], ...words: string[]): Task | undefined =>
	tasks.find(task => words.some(word => task.title.toLowerCase().includes(word)));
