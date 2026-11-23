// A story: a goal in everyday words for an agent that has never seen todos,
// the data it starts with, and the behaviours it covers. Each behaviour has a
// check, which reads what the agent left in the data, and a short goal of its
// own with its own starting data, so it can be tried alone when the story did
// not get it right.

import type {Client} from '../../src/client/client.js';
import type {Area, Project} from '../../src/core/project.js';
import type {Task} from '../../src/core/task.js';

export type Data = {tasks: Task[]; projects: Project[]; areas: Area[]};

export type Goal = {goal: string; seed: (client: Client) => Promise<void>};

export type Behaviour = {name: string; check: (data: Data) => boolean; alone: Goal};

export type Story = Goal & {name: string; core: boolean; behaviours: Behaviour[]};

// Every story starts on Wednesday 18 November 2026 at 10:00 on this
// computer's clock, so the days in the goals have one right answer.
export const clock = new Date(2026, 10, 18, 10, 0);
export const days = {today: '2026-11-18', thursday: '2026-11-19', friday: '2026-11-20'};

export const nothing = async () => {};

// Everything a check can look at, ended Tasks included.
export const read = async (client: Client): Promise<Data> => ({
	tasks: [...(await client.tasks()), ...(await client.logbook())],
	projects: await client.projects(),
	areas: await client.areas(),
});

// The Task whose title has any of these words, ignoring case.
export const titled = (tasks: Task[], ...words: string[]): Task | undefined =>
	tasks.find(task => words.some(word => task.title.toLowerCase().includes(word)));

export const inArea = (data: Data, task: Task | undefined, word: string): boolean => {
	const area = data.areas.find(a => a.title.toLowerCase().includes(word));
	return !!area && task?.belongs.kind === 'area' && task.belongs.id === area.id;
};
