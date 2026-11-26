import type {Belonging, Project} from '../../src/core/project';
import {groupedByThread, listOf, type GroupRow, type Task} from '../../src/core/task';
import type {Thread} from '../../src/core/thread';

// Upcoming's rows: a heading for each day in date order, and within a day
// the Tasks grouped only by Thread, so it has no more than two levels of
// headings. A Thread that comes back on a day still ahead gets its heading
// under that day even with no Tasks, and so does a project, after them,
// with its Tasks staying under their own days. Ended Tasks sink to the bottom
// of their day unless they are in `stay`, as endedLast says.
export function upcomingRows(
	tasks: Task[],
	threads: Thread[],
	today: string,
	stay: ReadonlySet<string> = new Set(),
	projects: Project[] = [],
	order: Belonging[] = [],
): ({kind: 'day'; day: string} | {kind: 'belonging'; belonging: Belonging} | GroupRow)[] {
	const dayIn = (item: Task | Thread | Project) => (item.when.kind === 'on_day' ? item.when.day : '');
	const comingBack = <T extends Thread | Project>(all: T[]) => all.filter(one => one.ended === 'not_ended' && one.when.kind === 'on_day' && one.when.day > today);
	const back = comingBack(threads);
	const projectsBack = comingBack(projects);
	const inOrder = [...tasks].sort((a, b) => endedLast(stay)(a, b) || a.position - b.position);
	return [...new Set([...tasks, ...back, ...projectsBack].map(dayIn))].sort().flatMap(day => [
		{kind: 'day' as const, day},
		...groupedByThread(inOrder.filter(task => dayIn(task) === day), threads, today, back.filter(thread => dayIn(thread) === day)),
		...order.filter(one => one.belongs.kind === 'project' && projectsBack.some(p => dayIn(p) === day && p.id === (one.belongs as {id: string}).id)).map(belonging => ({kind: 'belonging' as const, belonging})),
	]);
}

// A Task ended in view goes below the open ones, in the order they ended,
// except one in `stay`, which keeps its place for now: one I just ended, for
// half a second so I see it done, or one a Session ended (docs/animation.md).
// Tasks this ranks the same are left to the caller's own order.
export const endedLast = (stay: ReadonlySet<string>) => (a: Task, b: Task) => {
	const sunk = (t: Task) => t.ended !== 'not_ended' && !stay.has(t.id);
	return Number(sunk(a)) - Number(sunk(b)) || (sunk(a) && sunk(b) ? (a.endedAt ?? '').localeCompare(b.endedAt ?? '') : 0);
};

// The Tasks on screen that are no longer open and were not changed here, so
// a Session or another device ended them, or they are gone altogether.
export const leftElsewhere = (onScreen: string[], open: Task[], kept: ReadonlyMap<string, Task>) => {
	const still = new Set(open.map(t => t.id));
	return onScreen.filter(id => !still.has(id) && !kept.has(id));
};

// Where a Task sits on a project's or an area's page: in Today, in Anytime
// (with a Task in the Inbox, as it can be done now), under its day, or in
// Someday, in that order, as the lists are.
export type PageSection = {kind: 'today'} | {kind: 'anytime'} | {kind: 'on_day'; day: string} | {kind: 'someday'};

const sectionOf = (task: Task, today: string): PageSection => {
	const list = listOf(task, today);
	if (list === 'upcoming' && task.when.kind === 'on_day') return {kind: 'on_day', day: task.when.day};
	return list === 'today' || list === 'someday' ? {kind: list} : {kind: 'anytime'};
};
const sectionKey = (section: PageSection) => (section.kind === 'today' ? '0' : section.kind === 'anytime' ? '1' : section.kind === 'on_day' ? `2 ${section.day}` : '3');

// A page's rows: a heading for each section that has something in it, and
// under it the Tasks grouped by Thread. `open` are the page's Threads; one
// with no Task here shows under Anytime, as it is being worked on, and one
// with Tasks shows only where they are. Ended Tasks sink to the bottom of
// their section unless they are in `stay`.
export function pageRows(tasks: Task[], threads: Thread[], today: string, open: Thread[] = [], stay: ReadonlySet<string> = new Set()): ({kind: 'section'; section: PageSection} | GroupRow)[] {
	open = open.filter(thread => !tasks.some(task => task.threadId === thread.id));
	const sections = new Map<string, {section: PageSection; tasks: Task[]}>();
	if (open.length) sections.set('1', {section: {kind: 'anytime'}, tasks: []});
	for (const task of [...tasks].sort((a, b) => endedLast(stay)(a, b) || a.position - b.position)) {
		const section = sectionOf(task, today);
		const key = sectionKey(section);
		if (!sections.has(key)) sections.set(key, {section, tasks: []});
		sections.get(key)!.tasks.push(task);
	}
	return [...sections.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.flatMap(([, {section, tasks: inSection}]) => [{kind: 'section' as const, section}, ...groupedByThread(inSection, threads, today, section.kind === 'anytime' ? open : [])]);
}
