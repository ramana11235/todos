// A Task and the pure rules about which list it is in and how a list is
// laid out. Nothing here touches storage, the terminal or the network.

import {groupedByBelonging, taskBelongs, type Belonging, type Belongs} from './project.js';
import type {Reminder} from './reminder.js';
import {treeRows, type Deadline, type Ended, type Thread} from './thread.js';

// Where a Task was put. Upcoming is never set: a Task is in it because its
// Date is still ahead.
export type Place = 'inbox' | 'today' | 'anytime' | 'someday';

export const places: Place[] = ['inbox', 'today', 'anytime', 'someday'];

export type List = Place | 'upcoming';

export const lists: List[] = ['inbox', 'today', 'anytime', 'upcoming', 'someday'];

export const listNames: Record<List, string> = {
	inbox: 'Inbox',
	today: 'Today',
	anytime: 'Anytime',
	upcoming: 'Upcoming',
	someday: 'Someday',
};

// The list I put a Task in, or a day: on that day the Task moves into Today,
// and until then it is in Upcoming.
export type TaskWhen = {kind: Place} | {kind: 'on_day'; day: string};

export type StepsShown = 'open' | 'folded';

// A step inside a Task. It is in no list and has no Date.
export type Step = {id: string; title: string; done: boolean};

export type Task = {
	id: string;
	title: string;
	when: TaskWhen;
	threadId: string | null;
	// Set only on a Task with no Thread, as a Task links to one Thread,
	// project or area at most; one linked to a Thread belongs where it does.
	belongs: Belongs;
	position: number;
	// A day by which the Task must be done. It never moves the Task.
	deadline: Deadline;
	// When todos tells me about it. It never moves the Task.
	reminder: Reminder;
	notes: string;
	checklist: Step[];
	// Whether its steps show under it in a list or are folded away.
	stepsShown: StepsShown;
	ended: Ended;
	endedAt: string | null;
	createdAt: string;
};

// `today` is a day such as 2026-10-18, in my own time zone.
export function listOf(task: Task, today: string): List {
	if (task.when.kind === 'on_day') return task.when.day > today ? 'upcoming' : 'today';
	return task.when.kind;
}

// Where a Task is put by a change. A Task that belongs to a Thread, a project
// or an area has been sorted, so it never sits in the Inbox and goes to
// Anytime instead. Unlinking it, or linking a Task in another list, leaves it
// where it is.
export function whenAfter(task: Task, change: {when?: TaskWhen; threadId?: string | null; belongs?: Belongs}): TaskWhen {
	const when = change.when ?? task.when;
	const threadId = change.threadId !== undefined ? change.threadId : task.threadId;
	const belongs = change.belongs ?? task.belongs;
	return when.kind === 'inbox' && (threadId || belongs.kind !== 'none') ? {kind: 'anytime'} : when;
}

export const dayOf = (date: Date): string =>
	`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// Whether a value is a real day such as 2026-10-23.
export const isDay = (value: unknown): value is string => typeof value === 'string' && dayOf(new Date(`${value}T12:00`)) === value;

export type GroupRow = {kind: 'thread'; thread: Thread} | {kind: 'task'; task: Task};

export type TaskRow = {kind: 'belonging'; belonging: Belonging} | {kind: 'day'; day: string} | GroupRow;

// The rows of one list: Tasks that belong nowhere first, then a heading for
// each project or area in `order` with its Tasks. Within each, Tasks with no
// Thread come first, then a group under each Thread's title in tree order.
// Within a group Tasks keep their order. Upcoming instead has a heading for
// each day, in date order, and groups only by Thread within a day, so it
// still has no more than two levels of headings.
export function listRows(tasks: Task[], threads: Thread[], list: List, today: string, order: Belonging[]): TaskRow[] {
	const inList = tasks.filter(task => listOf(task, today) === list).sort((a, b) => a.position - b.position);
	if (list === 'upcoming') {
		return [...new Set(inList.map(dayIn))].sort().flatMap((day): TaskRow[] => [
			{kind: 'day', day},
			...groupedByThread(inList.filter(task => dayIn(task) === day), threads, today),
		]);
	}
	return groupedByBelonging(inList, task => taskBelongs(task, threads), order).flatMap(({heading, items}): TaskRow[] => [
		...(heading ? [{kind: 'belonging' as const, belonging: heading}] : []),
		...groupedByThread(items, threads, today),
	]);
}

// A list's Tasks under their Threads, as the terminal task panel and the
// web app both show them: those with no Thread first, then a group under
// each Thread's title in tree order. Tasks keep the order they come in. A
// Task whose Thread is not known yet, such as before the Threads have
// loaded, shows with no Thread rather than vanishing. A Thread in `also`
// gets its heading even with no Tasks, as Someday Threads do in Someday.
export function groupedByThread(tasks: Task[], threads: Thread[], today: string, also: Thread[] = []): GroupRow[] {
	const known = new Set(threads.map(thread => thread.id));
	const rows: GroupRow[] = tasks.filter(task => !task.threadId || !known.has(task.threadId)).map(task => ({kind: 'task', task}));
	for (const {thread} of treeRows(threads, {view: 'all', today})) {
		const group = tasks.filter(task => task.threadId === thread.id);
		if (group.length || also.includes(thread)) rows.push({kind: 'thread', thread}, ...group.map(task => ({kind: 'task' as const, task})));
	}
	return rows;
}

// Only Tasks with a day are in Upcoming.
const dayIn = (task: Task) => (task.when.kind === 'on_day' ? task.when.day : '');
