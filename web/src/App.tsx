import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
	closestCenter,
	DndContext,
	DragOverlay,
	MouseSensor,
	pointerWithin,
	TouchSensor,
	useDroppable,
	useSensor,
	useSensors,
	type CollisionDetection,
	type DragEndEvent,
	type DragMoveEvent,
	type DragStartEvent,
} from '@dnd-kit/core';
import {SortableContext, useSortable, verticalListSortingStrategy} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import {ArchiveIcon, BookCheckIcon, CalendarDaysIcon, ChevronRightIcon, InboxIcon, LayersIcon, NetworkIcon, PlusIcon, SearchIcon, StarIcon, Trash2Icon, type LucideIcon} from 'lucide-react';
import {toast} from 'sonner';
import {cn} from '@/lib/utils';
import {Button} from '@/components/ui/button';
import {Checkbox} from '@/components/ui/checkbox';
import {ContextMenu, ContextMenuTrigger} from '@/components/ui/context-menu';
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger} from '@/components/ui/dropdown-menu';
import {Dialog, DialogContent, DialogTitle} from '@/components/ui/dialog';
import {Toaster} from '@/components/ui/sonner';
import {TooltipProvider} from '@/components/ui/tooltip';
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	SidebarSeparator,
	SidebarTrigger,
	useSidebar,
} from '@/components/ui/sidebar';
import {useIsMobile} from '@/hooks/use-mobile';
import {ApiError, Client, type Seen} from '../../src/client/client';
import type {ReminderItem} from '../../src/core/reminder';
import {notifiedItem, onNotified, startPush} from './push';
import {belongingOrder, belongsKey, groupedByBelonging, sameBelongs, taskBelongs, threadBelongs, type Area, type Belonging, type Belongs, type Project} from '../../src/core/project';
import type {AreaEdit, ProjectEdit} from '../../src/core/projects';
import type {AccentColour} from '../../src/core/settings';
import {dayOf, groupedByThread, listNames, listOf, lists, whenAfter, type List, type Place, type Task} from '../../src/core/task';
import type {TaskEdit} from '../../src/core/tasks';
import type {MyEdit} from '../../src/core/threads';
import {isActive, shownMove, type Deadline, type Thread} from '../../src/core/thread';
import {Bell, type Reminded} from './Reminders';
import {SelectionBar, TaskMenu, type Actions} from './Actions';
import {Capture} from './Capture';
import {NewTask, type Draft} from './NewTask';
import {TaskDetail} from './TaskDetail';
import {TaskRow, titleClass} from './TaskRow';
import {moved} from './columns';
import {endedLast, leftElsewhere, pageRows, upcomingRows, type PageSection} from './groups';
import {ease, fly, ms, nothingHandled, pinned, stepBack, useMotion, type Handled} from './motion';
import {StateDot} from './StateDot';
import {ThreadsPage} from './Threads';
import {AreaGroup, belongingLabel, BelongingHeading, ConfirmEnd, faintHeading, HeadingLine, NewPage, PageItem, PageTop, ProgressOf, sortableId, sortableOf, type Page, type Progress} from './Pages';
import {areaDropped, dragEscape, projectsDropped, sidebarRows} from './sidebar';
import {addDays, dayName, today} from './days';
import {TaskFinder} from './TaskFinder';
import {TaskTitle} from './TaskTitle';
import {plainTitle} from '../../src/core/title';
import {Settings} from './Settings';
import {begin, counted, useSettledMark} from './settled';

// A phone on a slow connection can take a while to answer. Giving up early
// would report a change as failed after it was saved, and trying again
// would make it twice.
const client = counted(new Client('', {}, 15_000));
const pollMs = 1500;

// What the main column can show: one of the lists, the Logbook or the
// Threads page.
type View = List | 'logbook' | 'trash' | 'threads';

// The lists in the order every place shows them, then the Logbook and the
// Threads page.
const views: View[] = [...lists, 'logbook', 'trash', 'threads'];

// Where I am, kept in the address after the #, such as #today,
// #threads/<id>/page or #project/<id>, so Back, a reload and a saved link all
// reach the same place, and the hosted and the local Instance need nothing
// from the server. `shown` is the project or area whose page is open, or none
// for a list.
type Address = {view: View; threadId: string | null; opened: boolean; shown: Belongs};
const hashOf = ({view, threadId, opened, shown}: Address) =>
	shown.kind !== 'none' ? `#${shown.kind}/${shown.id}`
	: view !== 'threads' ? `#${view}` : `#threads${threadId ? `/${threadId}${opened ? '/page' : ''}` : ''}`;
const addressOf = (hash: string): Address => {
	const [view, threadId, page] = hash.replace(/^#/, '').split('/');
	if ((view === 'project' || view === 'area') && threadId) return {view: 'anytime', threadId: null, opened: false, shown: {kind: view, id: threadId}};
	if (!views.includes(view as View)) return {view: 'today', threadId: null, opened: false, shown: {kind: 'none'}};
	return {view: view as View, threadId: view === 'threads' ? threadId || null : null, opened: page === 'page', shown: {kind: 'none'}};
};

const icons: Record<View, [LucideIcon, string]> = {
	inbox: [InboxIcon, 'var(--icon-bright)'],
	today: [StarIcon, 'var(--icon-bright)'],
	upcoming: [CalendarDaysIcon, 'var(--icon-mid)'],
	anytime: [LayersIcon, 'var(--icon-mid)'],
	someday: [ArchiveIcon, 'var(--icon-faint)'],
	logbook: [BookCheckIcon, 'var(--icon-faint)'],
	trash: [Trash2Icon, 'var(--icon-faint)'],
	threads: [NetworkIcon, 'var(--icon-bright)'],
};

const viewNames: Record<View, string> = {...listNames, logbook: 'Logbook', trash: 'Trash', threads: 'Threads'};

// The Logbook lists Done Tasks and the Trash Dropped ones, each in the order
// they ended.
const endedViews = {logbook: 'done', trash: 'dropped'} as const;
const showsEnded = (view: View): view is keyof typeof endedViews => view in endedViews;


const sectionName = (section: PageSection) => (section.kind === 'on_day' ? dayName(section.day) : listNames[section.kind]);

type Row = {kind: 'header'; label: string} | {kind: 'belonging'; belonging: Belonging; underDay?: boolean} | {kind: 'thread'; thread: Thread; nested?: boolean} | {kind: 'task'; task: Task};

// Puts a heading over each run of Tasks that share a label, such as a day.
function withHeadings(tasks: Task[], label: (task: Task) => string): Row[] {
	const rows: Row[] = [];
	let last: string | null = null;
	for (const task of tasks) {
		if (label(task) !== last) rows.push({kind: 'header', label: (last = label(task))});
		rows.push({kind: 'task', task});
	}
	return rows;
}

// A Task as it will be once the API has made the change, so the page can
// show it at once. Opening a Task again keeps when it ended, so it keeps its
// place in the Logbook until the view changes.
function applied(task: Task, patch: TaskEdit): Task {
	const next = {...task, ...patch, when: whenAfter(task, patch)} as Task;
	if (patch.ended !== undefined && patch.ended !== 'not_ended') next.endedAt = new Date().toISOString();
	return next;
}

// A message offering Undo stays up for 10 seconds, against the library's
// default of 4, so there is time to read it and reach the button on the phone.
const undoToast = (message: string, onUndo: () => void) =>
	toast(message, {duration: 10_000, action: {label: 'Undo', onClick: onUndo}});

// The change that puts back what `patch` replaces. The API keeps no history,
// so undoing sends this. Linking can also move the Task out of the Inbox, so
// its list is put back too.
function reverseOf(task: Task, patch: TaskEdit): TaskEdit {
	const keys = new Set([...Object.keys(patch), ...(applied(task, patch).when === task.when ? [] : ['when'])]);
	return Object.fromEntries([...keys].map(key => [key, task[key as keyof Task]])) as TaskEdit;
}

const byPosition = (a: {position: number}, b: {position: number}) => a.position - b.position;

const count = (n: number) => (n === 1 ? 'task' : `${n} tasks`);

function ViewItem({view, current, count, onPick}: {view: View; current: View | 'page'; count: number; onPick: (view: View) => void}) {
	const {setOpenMobile} = useSidebar();
	// Tasks dragged onto a list move there, onto the Logbook are ticked off,
	// and onto the Trash are dropped. A project dragged onto Someday is parked there. Upcoming needs a Date and the Threads page is not a list, so
	// nothing can be dropped on them.
	const {setNodeRef, isOver} = useDroppable({id: `list:${view}`, disabled: view === 'upcoming' || view === 'threads' || view === current});
	const [Icon, colour] = icons[view];
	return (
		<SidebarMenuItem ref={setNodeRef} data-list={view}>
			<SidebarMenuButton
				isActive={current === view}
				className={cn(isOver && 'ring-2 ring-primary')}
				onClick={() => {
					onPick(view);
					setOpenMobile(false);
				}}
			>
				<Icon style={{color: colour}} />
				<span>{viewNames[view]}</span>
			</SidebarMenuButton>
			{count > 0 && <SidebarMenuBadge className="text-muted-foreground">{count}</SidebarMenuBadge>}
		</SidebarMenuItem>
	);
}

// A heading in a list moves with the rows around it while a Task is dragged,
// so the gap for the Task always opens inside one group.
function Shift({id, children}: {id: string; children: React.ReactNode}) {
	const {setNodeRef, transform, transition} = useSortable({id, disabled: {draggable: true, droppable: false}});
	return (
		<div ref={setNodeRef} style={{transform: CSS.Translate.toString(transform), transition}}>
			{children}
		</div>
	);
}

export function App() {
	useSettledMark();
	const [tasks, setTasks] = useState<Task[]>([]);
	const [ended, setEnded] = useState<Task[]>([]);
	const [threads, setThreads] = useState<Thread[]>([]);
	const [projects, setProjects] = useState<Project[]>([]);
	const [doneTasks, setDoneTasks] = useState<Record<string, number>>({});
	const [areas, setAreas] = useState<Area[]>([]);
	const [accentColour, setAccentColour] = useState<AccentColour>('blue');
	const [shown, setShown] = useState<Belongs>(() => addressOf(window.location.hash).shown);
	// Ending a project or area with open work inside asks first.
	const [ending, setEnding] = useState<{page: Page; how: 'done' | 'dropped'; open: string[]} | null>(null);
	const [naming, setNaming] = useState<Page['kind'] | null>(null);
	const [view, setViewState] = useState<View>(() => addressOf(window.location.hash).view);
	const [selected, setSelected] = useState<string[]>([]);
	// Where a Shift-click selection runs from.
	const [anchor, setAnchor] = useState<string | null>(null);
	const [renaming, setRenaming] = useState<string | null>(null);
	const [openId, setOpenId] = useState<string | null>(null);
	// / opens Find. On the Threads page / finds a Thread instead, with the
	// page's own finder, which the phone's search button asks for by a count.
	const [finding, setFinding] = useState(false);
	const [threadFind, setThreadFind] = useState(0);
	const startFind = () => (view === 'threads' ? setThreadFind(n => n + 1) : setFinding(true));
	const [adding, setAdding] = useState(false);
	const [capturing, setCapturing] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [dragging, setDragging] = useState<string[]>([]);
	// Projects picked in the sidebar with shift- or cmd-click, and the one a
	// shift-click runs from, as for Tasks.
	const [picked, setPicked] = useState<string[]>([]);
	const pickedFrom = useRef<string | null>(null);
	// What is being dragged in the sidebar, apart from Tasks.
	const [sidebarDrag, setSidebarDrag] = useState<{kind: 'none'} | {kind: 'projects'; ids: string[]} | {kind: 'area'; id: string}>({kind: 'none'});
	// On a phone a tap opens a Task, so picking several is a mode of its own.
	const phone = useIsMobile();
	const [picking, setPicking] = useState(false);
	// Tasks ticked off, dropped or opened again here stay in view until the
	// view changes, so a second click undoes it.
	const [kept, setKept] = useState<Map<string, Task>>(new Map());
	// Kept Tasks that have ended but keep their place for now, as endedLast
	// says.
	const [stay, setStay] = useState<ReadonlySet<string>>(new Set());
	// Each entry puts back one change, the latest last.
	const undoes = useRef<(() => void)[]>([]);
	// The Thread picked on the Threads page, kept while I visit a list.
	const [threadId, setThreadId] = useState<string | null>(() => addressOf(window.location.hash).threadId);
	const [opened, setOpened] = useState(() => addressOf(window.location.hash).opened);
	const seen = useRef<Seen>({kind: 'nothing'});

	// Each poll is one request, which answers with nothing when nothing has
	// changed, to spare the hosted Instance's requests and rows read.
	const refresh = useCallback(async () => {
		try {
			const changes = await client.changes(seen.current);
			if (changes.kind === 'same') return;
			seen.current = {kind: 'number', number: changes.number};
			// A Task on screen that a Session or another device ends greys
			// where it is and stays there until the view changes.
			const left = leftElsewhere(onScreen.current, changes.tasks, keptNow.current);
			const endedThere = (await Promise.all(left.map(id => client.task(id).catch(() => null)))).filter((t): t is Task => t !== null && t.ended !== 'not_ended');
			if (endedThere.length) {
				setKept(k => new Map([...k, ...endedThere.map(t => [t.id, t] as const)]));
				setStay(s => new Set([...s, ...endedThere.map(t => t.id)]));
			}
			setTasks(changes.tasks);
			setThreads(changes.threads);
			setProjects(changes.projects);
			setDoneTasks(changes.doneTasksByProject);
			setAreas(changes.areas);
			setAccentColour(changes.settings.accentColour);
			if (showsEnded(view)) setEnded(await client.logbook());
		} catch (error) {
			// Once the Cloudflare Access sign-in runs out, Access answers with a
			// redirect to its sign-in page, which reaches here as status 0.
			// Loading the page again goes through that sign-in and back here.
			if (error instanceof ApiError && error.status === 0) window.location.reload();
			// Otherwise the API may be restarting for a new build; the next poll
			// catches up.
		}
	}, [view]);

	// The Logbook is read when it opens, as well as after each change.
	useEffect(() => {
		if (showsEnded(view)) void client.logbook().then(setEnded, () => {});
	}, [view]);

	// Only a page on screen asks for changes, since the hosted Instance counts
	// every request, and coming back to the page catches up at once.
	useEffect(() => {
		void refresh();
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void refresh();
		}, pollMs);
		const onShow = () => {
			if (document.visibilityState === 'visible') void refresh();
		};
		document.addEventListener('visibilitychange', onShow);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onShow);
		};
	}, [refresh]);

	// Every Task the page knows, as it is shown. A ref, so Undo in a message
	// shown earlier still sees them as they are now.
	const known = useRef(new Map<string, Task>());
	known.current = new Map([...tasks, ...ended, ...kept.values()].map(t => [t.id, t]));

	const now = today();
	const order = useMemo(() => belongingOrder(projects, areas), [projects, areas]);
	const rows = useMemo((): Row[] => {
		// A page shows what is in it from every list, list by list.
		if (shown.kind !== 'none') {
			const here = [...tasks.filter(t => !kept.has(t.id)), ...kept.values()].filter(t => sameBelongs(taskBelongs(t, threads), shown));
			const open = threads.filter(t => t.ended === 'not_ended' && t.parentId === null && sameBelongs(t.belongs, shown));
			return pageRows(here, threads, now, open, stay).map((row): Row => (row.kind === 'section' ? {kind: 'header', label: sectionName(row.section)} : row));
		}
		if (showsEnded(view)) {
			const shown = [...ended.filter(t => !kept.has(t.id) && t.ended === endedViews[view]), ...kept.values()];
			shown.sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''));
			return withHeadings(shown, t => (t.endedAt ? dayName(dayOf(new Date(t.endedAt))) : ''));
		}
		const inList = [...tasks.filter(t => !kept.has(t.id) && listOf(t, now) === view), ...kept.values()];
		if (view === 'upcoming') return upcomingRows(inList, threads, now, stay, projects, order).map((row): Row => (row.kind === 'day' ? {kind: 'header', label: dayName(row.day)} : row.kind === 'belonging' ? {...row, underDay: true} : row));
		// Going into Someday is looking, so the Threads parked there show too.
		const parked = view === 'someday' ? threads.filter(t => t.ended === 'not_ended' && t.when.kind === 'someday') : [];
		const parkedProjects: Belongs[] = view === 'someday' ? projects.filter(p => p.ended === 'not_ended' && p.when.kind === 'someday').map(p => ({kind: 'project', id: p.id})) : [];
		const items: ({kind: 'task'; task: Task} | {kind: 'thread'; thread: Thread})[] = [
			...inList.sort((a, b) => endedLast(stay)(a, b) || a.position - b.position).map(task => ({kind: 'task' as const, task})),
			...parked.map(thread => ({kind: 'thread' as const, thread})),
		];
		const belongsOf = (item: (typeof items)[number]) => (item.kind === 'task' ? taskBelongs(item.task, threads) : threadBelongs(item.thread, threads));
		return groupedByBelonging(items, belongsOf, order, parkedProjects).flatMap(({heading, items: group}): Row[] => [
			...(heading ? [{kind: 'belonging' as const, belonging: heading}] : []),
			// Under a project or area a Thread's heading is a level below, so it
			// loses its rule.
			...groupedByThread(group.flatMap(i => (i.kind === 'task' ? [i.task] : [])), threads, now, group.flatMap(i => (i.kind === 'thread' ? [i.thread] : [])))
				.map(row => (row.kind === 'thread' && heading ? {...row, nested: true} : row)),
		]);
	}, [tasks, ended, kept, stay, view, now, threads, shown, order, projects]);
	// Upcoming itself, not a page opened while it was the list.
	const inUpcoming = view === 'upcoming' && shown.kind === 'none';
	const shownTasks = rows.flatMap(r => (r.kind === 'task' ? [r.task] : []));
	const ids = shownTasks.map(t => t.id);
	const rowKey = (row: Row) => (row.kind === 'header' ? `h-${row.label}` : row.kind === 'belonging' ? `b-${belongsKey(row.belonging.belongs)}` : row.kind === 'thread' ? `t-${row.thread.id}` : row.task.id);
	const sortItems = rows.map(rowKey);
	// Each Task's group: the heading it sits under, if any.
	const groupOf = useMemo(() => {
		const map = new Map<string, string>();
		let group = '';
		for (const row of rows) {
			if (row.kind === 'header') group = `h-${row.label}`;
			else if (row.kind === 'belonging') group = `b-${belongsKey(row.belonging.belongs)}`;
			else if (row.kind === 'thread') group = `t-${row.thread.id}`;
			else map.set(row.task.id, group);
		}
		return map;
	}, [rows]);
	// The Task a drop on a heading lands beside, which gives the dropped Tasks
	// their group. As in any sorted list, a Task carried down onto a heading
	// lands under it, first in its group, and one carried up lands above it,
	// last in the group before.
	const besideHeading = (moving: string, heading: string) => {
		const at = sortItems.indexOf(heading);
		const others = sortItems.filter(id => id !== moving && known.current.has(id));
		const below = others.find(id => groupOf.get(id) === heading);
		const above = others.filter(id => sortItems.indexOf(id) < at).at(-1);
		return {host: (sortItems.indexOf(moving) > at ? above : below) ?? below, before: below ?? null};
	};
	// The selected Tasks still in view, in the order they are shown.
	const chosen = ids.filter(id => selected.includes(id));
	// What a poll compares with, as the page now shows it. The Logbook shows
	// only ended Tasks, so nothing there can be ended elsewhere.
	const onScreen = useRef<string[]>([]);
	onScreen.current = showsEnded(view) ? [] : ids;
	const keptNow = useRef(kept);
	keptNow.current = kept;

	const counts = useMemo(() => {
		const c: Record<View, number> = {inbox: 0, today: 0, upcoming: 0, anytime: 0, someday: 0, logbook: 0, trash: 0, threads: 0};
		for (const t of tasks) c[listOf(t, now)]++;
		return c;
	}, [tasks, now]);

	const setView = (next: View) => {
		setViewState(next);
		setShown({kind: 'none'});
		setSelected([]);
		setRenaming(null);
		setOpenId(null);
		setAdding(false);
		setKept(new Map());
		setStay(new Set());
		setPicking(false);
		setOpened(false);
	};

	// Each place I go is a step in the browser's history, so Back and the
	// phone's back swipe go back one place. Picking a Thread in the laptop's
	// columns only replaces the address, so Back does not step through every
	// Thread I passed.
	const hash = hashOf({view, threadId, opened, shown});
	const lastHash = useRef(hash);
	useEffect(() => {
		const last = lastHash.current;
		lastHash.current = hash;
		if (window.location.hash === hash) return;
		const picking = !phone && view === 'threads' && last.startsWith('#threads') && !last.endsWith('/page') && !opened;
		if (!window.location.hash || picking) return void window.history.replaceState(null, '', hash);
		// Safari's back swipe shows a picture of the page as it was when the
		// step was added, so on the phone the step waits for the sidebar to
		// finish closing.
		const push = () => window.location.hash !== hash && window.history.pushState(null, '', hash);
		if (!document.querySelector('[data-mobile="true"][data-slot="sidebar"]')) return void push();
		window.addEventListener('sidebar-closed', push, {once: true});
		return () => window.removeEventListener('sidebar-closed', push);
	}, [hash]);
	useEffect(() => {
		const onBack = () => {
			const place = addressOf(window.location.hash);
			setView(place.view);
			if (place.view === 'threads') setThreadId(place.threadId);
			setOpened(place.opened);
			setShown(place.shown);
		};
		window.addEventListener('popstate', onBack);
		return () => window.removeEventListener('popstate', onBack);
	}, []);

	// Rows that change place glide there, as on the Threads page. Each list
	// and page is a view of its own, so switching between them moves nothing.
	const body = useRef<HTMLElement>(null);
	const handled = useRef<Handled>(nothingHandled());
	// An open Task's card grows out of its row, and shrinks back into the row
	// when closed, while the rest steps back. The rows below move with it, so
	// nothing else glides. This runs before the glides, so it can say so.
	const openShown = openId && rows.some(row => row.kind === 'task' && row.task.id === openId) ? openId : null;
	const away = (id?: string) => stepBack(capturing || settingsOpen || (openShown !== null && id !== openShown));
	const card = useRef<{id: string; copy: HTMLElement; rect: DOMRect; space: number} | null>(null);
	const rowHeights = useRef(new Map<string, number>());
	const rowOf = (id: string) => body.current?.querySelector<HTMLElement>(`[data-row="${id}"]`) ?? null;
	// Notes the open card as it is, at its full height even while it grows,
	// so closing can shrink it from there. A key or click can change the card
	// without the page drawing again, so it is noted then too.
	const noteCard = () => {
		const open = openShown && rowOf(openShown);
		if (!open || !openShown) return void (card.current = null);
		const {marginTop, marginBottom} = getComputedStyle(open);
		const {left, top, width} = open.getBoundingClientRect();
		const height = open.scrollHeight + open.offsetHeight - open.clientHeight;
		card.current = {id: openShown, copy: open.cloneNode(true) as HTMLElement, rect: new DOMRect(left, top, width, height), space: height + parseFloat(marginTop) + parseFloat(marginBottom)};
	};
	useEffect(() => {
		window.addEventListener('keydown', noteCard, true);
		window.addEventListener('pointerdown', noteCard, true);
		return () => {
			window.removeEventListener('keydown', noteCard, true);
			window.removeEventListener('pointerdown', noteCard, true);
		};
	});
	useLayoutEffect(() => {
		const was = card.current;
		noteCard();
		if ((was?.id ?? null) !== openShown) {
			handled.current.settled = true;
			const row = was && rowOf(was.id);
			if (was && row) {
				const to = row.getBoundingClientRect();
				const copy = pinned(was.copy, was.rect, 40);
				void copy.animate([{top: `${was.rect.top}px`, height: `${was.rect.height}px`, opacity: 1}, {top: `${to.top}px`, height: `${to.height}px`, opacity: 0}], {duration: ms, easing: ease})
					.finished.then(() => copy.remove());
				const closed = begin();
				void row.animate([{marginBottom: `${was.space - to.height}px`}, {marginBottom: '0px'}], {duration: ms, easing: ease}).finished.then(closed, closed);
			}
			const from = openShown && rowHeights.current.get(openShown);
			if (card.current && from) {
				const grown = rowOf(card.current.id)!;
				const {marginTop, marginBottom} = getComputedStyle(grown);
				// The card and the rows below it are still moving while it grows or
				// closes, so the page is not settled until they stop. A motion cut
				// short ends it too.
				const grew = begin();
				void grown.animate([{height: `${from}px`, marginTop: '0px', marginBottom: '0px', overflow: 'hidden'}, {height: `${card.current.rect.height}px`, marginTop, marginBottom, overflow: 'hidden'}], {duration: ms, easing: ease}).finished.then(grew, grew);
			}
		}
		rowHeights.current = new Map([...(body.current?.querySelectorAll<HTMLElement>('[data-task]') ?? [])].map(el => [el.dataset.task!, el.offsetHeight]));
	});
	// A captured line waiting for its Task's row to be drawn, as capture says.
	const landing = useRef<(() => boolean) | null>(null);
	useLayoutEffect(() => void landing.current?.());
	useMotion(body, hash, view, handled);
	// Switching to another list or page fades it in without travelling,
	// because nothing moved.
	const shownHash = useRef(hash);
	useLayoutEffect(() => {
		if (shownHash.current === hash) return;
		shownHash.current = hash;
		body.current?.animate([{opacity: 0}, {opacity: 1}], {duration: ms, easing: ease});
	}, [hash]);

	// Shows the changes at once, then saves them. Ending a Task or opening it
	// again keeps it in view, as it now is. A message offers Undo.
	const change = (patches: [string, TaskEdit][], message?: string, undoable = true) => {
		if (!patches.length) return;
		const mine = patches.filter(([id]) => known.current.has(id));
		if (undoable) {
			const back = mine.map(([id, patch]): [string, TaskEdit] => [id, reverseOf(known.current.get(id)!, patch)]);
			undoes.current.push(() => change(back, undefined, false));
		}
		const updated = new Map(mine.map(([id, patch]) => [id, applied(known.current.get(id)!, patch)]));
		const swap = (t: Task) => updated.get(t.id) ?? t;
		setTasks(ts => ts.map(swap));
		setEnded(ts => ts.map(swap));
		setKept(k => {
			const next = new Map(k);
			for (const [id, patch] of mine) if (patch.ended !== undefined || k.has(id)) next.set(id, updated.get(id)!);
			return next;
		});
		// A Task I end greys at once and stays where it is for half a second,
		// so I see it done, before it glides to the bottom.
		const ending = showsEnded(view) ? [] : mine.flatMap(([id, patch]) => (patch.ended !== undefined && patch.ended !== 'not_ended' ? [id] : []));
		if (ending.length) {
			setStay(s => new Set([...s, ...ending]));
			setTimeout(() => setStay(s => new Set([...s].filter(id => !ending.includes(id)))), 500);
		}
		if (message) undoToast(message, undo);
		// A change that did not save goes back to how it was, because a poll
		// that finds nothing changed would leave it looking saved.
		const before = new Map(mine.map(([id]) => [id, known.current.get(id)!]));
		void Promise.allSettled(patches.map(([id, patch]) => client.editTask(id, patch))).then(results => {
			const failed = new Map(patches.flatMap(([id], i) => (results[i]!.status === 'rejected' && before.has(id) ? [[id, before.get(id)!] as const] : [])));
			if (failed.size) {
				const back = (t: Task) => failed.get(t.id) ?? t;
				setTasks(ts => ts.map(back));
				setEnded(ts => ts.map(back));
				setKept(k => new Map([...k].map(([id, t]) => [id, back(t)])));
				toast(failed.size === 1 ? 'Could not save the change' : `Could not save ${count(failed.size)}`);
			}
			return refresh();
		});
	};

	const undo = () => {
		undoes.current.pop()?.();
	};

	const edit = (some: string[], patch: TaskEdit, message?: string) =>
		change(
			some.map(id => [id, patch]),
			message,
		);

	// Ticks the Tasks off, or opens them again when none is open.
	const tick = (some: string[]) => {
		const ending = some.some(id => known.current.get(id)?.ended === 'not_ended');
		edit(some, {ended: ending ? 'done' : 'not_ended'}, some.length > 1 ? `${ending ? 'Ticked off' : 'Opened again'} ${count(some.length)}` : undefined);
	};

	const drop = (some: string[]) => {
		const open = some.filter(id => known.current.get(id)?.ended === 'not_ended');
		if (!open.length) return;
		setOpenId(null);
		edit(open, {ended: 'dropped'}, `Dropped ${count(open.length)}`);
	};

	// Where a list is in the sidebar, while the sidebar is on screen.
	const listInSidebar = (list: View) => {
		const at = document.querySelector(`[data-list="${list}"]`)?.getBoundingClientRect();
		return at && at.width > 0 && at.right > 0 ? at : null;
	};

	// Gives the Tasks a list or a Date, and says where they went when that
	// takes them out of view. Unless they were dragged there, those that
	// leave travel into their list in the sidebar, and the gap closes. An
	// ended Task stays in view until the view changes, so it does not leave.
	const when = (some: string[], patch: TaskEdit, travel = true) => {
		const first = known.current.get(some[0]!);
		const to = first && listOf(applied(first, patch), now);
		const into = travel && to && to !== view && shown.kind === 'none' ? listInSidebar(to) : null;
		for (const id of into ? some.filter(id => !kept.has(id)) : []) {
			const row = rowOf(id);
			if (!row) continue;
			const from = row.getBoundingClientRect();
			handled.current.gone.add(id);
			void fly(row, from, new DOMRect(into!.left, into!.top, Math.min(from.width, into!.width), into!.height), true);
		}
		edit(some, patch, to && to !== view ? `Moved ${count(some.length)} to ${listNames[to]}` : undefined);
	};

	const deadline = (some: string[], given: Deadline) =>
		edit(some, {deadline: given}, some.length > 1 ? `${given.kind === 'by_day' ? 'Set a deadline on' : 'Cleared the deadline of'} ${count(some.length)}` : undefined);

	// Tasks move only among those of the same Thread, and the same project or
	// area, as they are grouped.
	const sameGroup = (a: string, b: string) => {
		const [one, other] = [known.current.get(a), known.current.get(b)];
		return !!one && !!other && one.threadId === other.threadId && sameBelongs(taskBelongs(one, threads), taskBelongs(other, threads));
	};
	// A page mixes Tasks from every list, so nothing is reordered there.
	// Tasks are dragged within and between the groups of every list and
	// page. The Logbook and the Trash are in the order Tasks ended, and the
	// Threads page is not a list.
	const sortable = !showsEnded(view) && view !== 'threads';

	// Puts the moving Tasks, in the order shown, just before `before`, or at
	// the end. They take over the positions the list already uses, so Tasks
	// in other lists keep theirs.
	const reorder = (moving: string[], before: string | null) => {
		const rest = ids.filter(id => !moving.includes(id));
		const at = before ? rest.indexOf(before) : rest.length;
		const order = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
		const slots = shownTasks.map(t => t.position).sort((a, b) => a - b);
		change(order.flatMap((id, i): [string, TaskEdit][] => (known.current.get(id)!.position === slots[i] ? [] : [[id, {position: slots[i]!}]])));
	};

	// Moves the selected Tasks one place up or down.
	const nudge = (by: 1 | -1) => {
		if (!sortable || !chosen.length) return;
		const rest = ids.filter(id => !chosen.includes(id));
		if (!chosen.every(id => sameGroup(id, chosen[0]!))) return;
		if (by < 0) {
			const above = ids[ids.indexOf(chosen[0]!) - 1];
			if (above && sameGroup(above, chosen[0]!)) reorder(chosen, above);
		} else {
			const below = ids[ids.indexOf(chosen.at(-1)!) + 1];
			if (below && sameGroup(below, chosen[0]!)) reorder(chosen, rest[rest.indexOf(below) + 1] ?? null);
		}
	};

	const actions = (some: string[]): Actions => ({
		when: patch => when(some, patch),
		deadline: day => deadline(some, day),
		reminder: given => edit(some, {reminder: given}, some.length > 1 ? `${given.kind === 'set' ? 'Set a reminder on' : 'Cleared the reminder of'} ${count(some.length)}` : undefined),
		// A Task links to one Thread, project or area at most, so linking one
		// takes it out of the other.
		thread: id => edit(some, id ? {threadId: id, belongs: {kind: 'none'}} : {threadId: id}, some.length > 1 ? `${id ? 'Linked' : 'Unlinked'} ${count(some.length)}` : undefined),
		belongs: belongs =>
			edit(some, belongs.kind === 'none' ? {belongs} : {belongs, threadId: null}, some.length > 1 ? `${belongs.kind === 'none' ? 'Took' : 'Put'} ${count(some.length)} ${belongs.kind === 'none' ? 'out of their project or area' : `in ${belongingLabel(belongs, order)}`}` : undefined),
		tick: () => tick(some),
		drop: () => drop(some),
	});

	const rename = (task: Task, title: string | null) => {
		setRenaming(null);
		if (title === null || !title.trim() || title.trim() === task.title) return;
		edit([task.id], {title: title.trim()});
	};

	// Saves a new Task where its details put it, in one request, so it is
	// either added whole or not at all. Whatever it was typed into has
	// already closed, so a failure is said out loud.
	const addTask = async (draft: Draft) => {
		const {title} = draft;
		try {
			return await client.addTask(draft);
		} catch {
			toast(`Could not add "${title}"`);
		} finally {
			await refresh();
		}
	};

	// A captured line travels into the Inbox: into its place once the Task is
	// made when the Inbox is shown, and into the Inbox in the sidebar
	// otherwise. With neither on screen it fades where it is.
	const capture = async (title: string, copy: HTMLElement) => {
		setCapturing(false);
		const from = copy.getBoundingClientRect();
		const go = (to: DOMRect, fade: boolean) => {
			copy.remove();
			return fly(copy, from, to, fade);
		};
		const here = view === 'inbox' && shown.kind === 'none';
		if (!here) void go(listInSidebar('inbox') ?? from, true);
		const task = await addTask({title, notes: '', when: {kind: 'inbox'}, deadline: {kind: 'none'}, threadId: null, belongs: {kind: 'none'}});
		if (!here) return;
		if (!task) return void go(from, true);
		// The Task's row may be drawn before or after this, so whichever
		// comes second lands the line.
		landing.current = () => {
			const row = rowOf(task.id);
			if (!row) return false;
			landing.current = null;
			handled.current.arrived.add(task.id);
			// The line becomes the row, so the row does not also fade in.
			for (const fade of row.getAnimations()) fade.cancel();
			const hidden = row.animate([{opacity: 0}, {opacity: 0}], {duration: 1, fill: 'forwards'});
			void go(row.getBoundingClientRect(), false).then(() => hidden.cancel());
			return true;
		};
		landing.current();
	};

	// A new Task starts where I am: in this list, or tomorrow in Upcoming,
	// which needs a Date ahead.
	const add = async (draft: Draft | null) => {
		setAdding(false);
		if (!draft) return;
		const task = await addTask(draft);
		if (!task) return;
		setSelected([task.id]);
		setAnchor(task.id);
	};
	const startDraft = (): Draft => ({
		title: '',
		notes: '',
		when: view === 'upcoming' ? {kind: 'on_day', day: addDays(today(), 1)} : {kind: showsEnded(view) || view === 'threads' ? 'anytime' : view},
		deadline: {kind: 'none'},
		threadId: null,
		belongs: shown,
	});

	// A click selects one Task, Cmd-click adds or removes one, and
	// Shift-click selects the run from the last one clicked.
	const select = (id: string, e: {metaKey: boolean; ctrlKey: boolean; shiftKey: boolean}) => {
		if (phone && !picking) {
			setSelected([id]);
			setOpenId(id);
			return;
		}
		if (picking || e.metaKey || e.ctrlKey) {
			setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
			setAnchor(id);
		} else if (e.shiftKey && anchor && ids.includes(anchor)) {
			const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
			setSelected(ids.slice(a, b! + 1));
		} else {
			setSelected([id]);
			setAnchor(id);
		}
		if (openId !== id) setOpenId(null);
	};

	const step = (by: number, extend: boolean) => {
		if (!ids.length) return;
		const from = chosen.length ? ids.indexOf(chosen[by > 0 ? chosen.length - 1 : 0]!) : by > 0 ? -1 : ids.length;
		const next = ids[Math.min(ids.length - 1, Math.max(0, from + by))]!;
		if (extend) setSelected(s => (s.includes(next) ? s : [...s, next]));
		else {
			setSelected([next]);
			setAnchor(next);
		}
		document.querySelector(`[data-task="${next}"]`)?.scrollIntoView({block: 'nearest'});
	};

	// A tap or click anywhere outside the open Task closes it, which is the
	// only way to close it on the phone. That click does nothing else, so a
	// Task clicked below never slides away from under the pointer as the card
	// shrinks; the next click selects it. Its pickers, menus and dialogs sit
	// outside it in the page, so they do not count as outside.
	useEffect(() => {
		if (!openId) return;
		const swallow = (e: MouseEvent) => {
			e.stopPropagation();
			e.preventDefault();
		};
		const onDown = (e: PointerEvent) => {
			const target = e.target as Element;
			if (target.closest(`[data-task="${openId}"], [role=dialog], [role=menu], [role=listbox], [data-radix-popper-content-wrapper], [data-sonner-toaster]`)) return;
			setOpenId(null);
			document.addEventListener('click', swallow, {capture: true, once: true});
			// A press that never becomes a click, such as a drag, must not eat a later one.
			document.addEventListener('pointerdown', () => document.removeEventListener('click', swallow, true), {capture: true, once: true});
		};
		document.addEventListener('pointerdown', onDown, true);
		return () => document.removeEventListener('pointerdown', onDown, true);
	}, [openId]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.altKey && e.code === 'KeyC') {
				e.preventDefault();
				setCapturing(true);
				return;
			}
			if (capturing || (e.target as HTMLElement).closest('input, textarea, [role=dialog], [role=menu]')) return;
			// The Threads page has keys of its own; only Tab moves between views.
			if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && view !== 'threads') {
				e.preventDefault();
				setFinding(true);
				return;
			}
			if (view === 'threads' && e.key !== 'Tab') return;
			if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
				e.preventDefault();
				undo();
				return;
			}
			if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
				e.preventDefault();
				setSelected(ids);
				return;
			}
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			const one = chosen.length === 1 ? chosen[0] : undefined;
			// Shift with a letter can arrive in either case, so it is read as upper case.
			const key = e.shiftKey && e.key.length === 1 ? e.key.toUpperCase() : e.key;
			if (key === 'ArrowDown' || key === 'j') step(1, e.shiftKey);
			else if (key === 'ArrowUp' || key === 'k') step(-1, e.shiftKey);
			else if (key === 'J') nudge(1);
			else if (key === 'K') nudge(-1);
			else if (key === 'Enter' && chosen.length) tick(chosen);
			else if (key === 'r' && one) setRenaming(one);
			else if (key === ' ' && one) setOpenId(o => (o ? null : one));
			else if ((key === 'Backspace' || key === 'Delete') && chosen.length) drop(chosen);
			else if (key === 'a') {
				if (showsEnded(view)) setCapturing(true);
				else setAdding(true);
			} else if (key === 'Tab') setView(views[(views.indexOf(view) + (e.shiftKey ? views.length - 1 : 1)) % views.length]!);
			else if (key === 'Escape') {
				if (openId) setOpenId(null);
				else setSelected([]);
			} else return;
			e.preventDefault();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	const sensors = useSensors(
		// The mouse sensor ignores fingers, so on a phone only a long press
		// starts a drag and a swipe always scrolls.
		useSensor(MouseSensor, {activationConstraint: {distance: 6}}),
		useSensor(TouchSensor, {activationConstraint: {delay: 300, tolerance: 8}}),
	);
	const dragOn = useRef(false);
	dragOn.current = dragging.length > 0 || sidebarDrag.kind !== 'none';
	const [escape] = useState(() => dragEscape(() => dragOn.current));
	useEffect(() => {
		window.addEventListener('keydown', escape.watch, true);
		return () => window.removeEventListener('keydown', escape.watch, true);
	}, [escape]);
	// A project lands on Someday when the pointer is over it, as its When
	// button would park it, and otherwise among the projects and area rows.
	// An area lands among the areas. For a Task, over the sidebar the list, project or area under
	// the pointer wins; within the list, the nearest row.
	const collisions: CollisionDetection = args => {
		const dragged = sortableOf(String(args.active.id)).kind;
		const among = (keep: (kind: ReturnType<typeof sortableOf>['kind']) => boolean) =>
			args.droppableContainers.filter(c => keep(sortableOf(String(c.id)).kind));
		if (dragged === 'project') {
			const someday = pointerWithin({...args, droppableContainers: args.droppableContainers.filter(c => c.id === 'list:someday')});
			return someday.length ? someday : closestCenter({...args, droppableContainers: among(kind => kind === 'project' || kind === 'head')});
		}
		if (dragged === 'area') return closestCenter({...args, droppableContainers: among(kind => kind === 'area')});
		const tasks = among(kind => kind === 'other');
		const places = [...tasks.filter(c => String(c.id).startsWith('list:')), ...among(kind => kind === 'project' || kind === 'head')];
		const inSidebar = pointerWithin({...args, droppableContainers: places});
		return inSidebar.length ? inSidebar : closestCenter({...args, droppableContainers: tasks});
	};
	const sidebar = sidebarRows(projects, areas, now);
	// A plain click opens a project or area. On a project, cmd-click adds or
	// takes it away from those picked, and shift-click picks every project
	// from the one last clicked to this one.
	const clickPage = (page: Page, e: {metaKey: boolean; ctrlKey: boolean; shiftKey: boolean}) => {
		const from = pickedFrom.current;
		if (page.kind === 'project' && (e.metaKey || e.ctrlKey)) {
			const start = picked.length ? picked : from ? [from] : [];
			setPicked(start.includes(page.id) ? start.filter(id => id !== page.id) : [...start, page.id]);
			pickedFrom.current = page.id;
			return;
		}
		const order = sidebar.flatMap(row => (row.kind === 'project' ? [row.id] : []));
		if (page.kind === 'project' && e.shiftKey && from && order.includes(from)) {
			const [a, b] = [order.indexOf(from), order.indexOf(page.id)].sort((x, y) => x - y);
			setPicked(order.slice(a, b + 1));
			return;
		}
		setPicked([]);
		pickedFrom.current = page.kind === 'project' ? page.id : null;
		openPage(page);
	};
	const dropInSidebar = (activeId: string, overId: string) => {
		const [dragged, over] = [sortableOf(activeId), sortableOf(overId)];
		if (sidebarDrag.kind === 'projects' && overId === 'list:someday') {
			const parked = new Set(sidebarDrag.ids);
			setProjects(ps => ps.map(p => (parked.has(p.id) ? {...p, when: {kind: 'someday'}} : p)));
			void Promise.all(sidebarDrag.ids.map(id => client.editProject(id, {when: {kind: 'someday'}}))).then(refresh, refresh);
		} else if (sidebarDrag.kind === 'projects' && dragged.kind === 'project' && (over.kind === 'project' || over.kind === 'head')) {
			const target = {kind: over.kind === 'head' ? 'area' : 'project', id: over.id} as const;
			const changed = projectsDropped(sidebar, projects, sidebarDrag.ids, dragged.id, target);
			const byId = new Map(changed.map(c => [c.id, c]));
			setProjects(ps => ps.map(p => {
				const c = byId.get(p.id);
				return c ? {...p, area: c.area, position: c.position} : p;
			}));
			void Promise.all(changed.map(c => client.editProject(c.id, {area: c.area, position: c.position}))).then(refresh, refresh);
		} else if (sidebarDrag.kind === 'area' && over.kind === 'area') {
			const changed = new Map(areaDropped(areas, sidebarDrag.id, over.id).map(c => [c.id, c.position]));
			setAreas(as => as.map(a => (changed.has(a.id) ? {...a, position: changed.get(a.id)!} : a)));
			void Promise.all([...changed].map(([id, position]) => client.editArea(id, {position}))).then(refresh, refresh);
		}
	};
	// While a Task is held over the middle of another, `into` is that Task,
	// which would take it as a step. Over another group, `overGroup` is it.
	const [into, setInto] = useState<string | null>(null);
	const [overGroup, setOverGroup] = useState<string | null>(null);
	// Tasks made into steps here, which leave the list at once.
	const [merged, setMerged] = useState<ReadonlySet<string>>(new Set());
	const [merging, setMerging] = useState<{moving: string[]; into: string; lost: string[]} | null>(null);
	// Where a held Task would go, worked out from the drag library's own
	// event, so the drop never depends on the last move having been drawn.
	const aimOf = ({active, over}: DragMoveEvent | DragEndEvent): {into: string | null; overGroup: string | null} => {
		const none = {into: null, overGroup: null};
		if (sidebarDrag.kind !== 'none') return none;
		const target = over ? String(over.id) : '';
		const dragged = active.rect.current.translated;
		const own = groupOf.get(String(active.id)) ?? '';
		if (over && groupOf.size && !known.current.has(target) && /^[hbt]-/.test(target)) {
			// Over a heading: no step, and the group the Task would land in shows.
			const {host} = besideHeading(String(active.id), target);
			const group = host ? (groupOf.get(host) ?? '') : '';
			return {into: null, overGroup: host && group !== own ? group : null};
		}
		if (!over || !known.current.has(target) || dragging.includes(target) || !dragged) return none;
		const middle = dragged.top + dragged.height / 2;
		// The middle of the Task's title line, which is 36px tall, not of its open steps.
		const inside = Math.abs(middle - (over.rect.top + 18)) < 11;
		const group = groupOf.get(target) ?? '';
		return {into: inside ? target : null, overGroup: !inside && group !== own ? group : null};
	};
	const onDragMove = (event: DragMoveEvent) => {
		const aim = aimOf(event);
		setInto(aim.into);
		setOverGroup(aim.overGroup);
	};
	// What a Task loses by becoming a step, which has only a title.
	const lostBy = (t: Task) => [
		...(t.notes.trim() ? ['its Notes'] : []),
		...(t.when.kind === 'on_day' ? ['its date'] : []),
		...(t.deadline.kind === 'by_day' ? ['its Deadline'] : []),
		...(t.reminder.kind !== 'none' ? ['its Reminder'] : []),
		...(t.checklist.length ? [`its ${t.checklist.length} steps`] : []),
	];
	const mergeInto = (moving: string[], target: string) => {
		const host = known.current.get(target)!;
		const gone = moving.map(id => known.current.get(id)!);
		setMerged(m => new Set([...m, ...moving]));
		setTasks(ts => ts.map(t => (t.id === target ? {...t, stepsShown: 'open', checklist: [...t.checklist, ...gone.map(g => ({id: g.id, title: g.title, done: false}))]} : t)));
		// One at a time, so the steps land in the order the Tasks were shown.
		// The page stays unsettled for the whole run, not each call in it.
		const making = begin();
		const made = gone.reduce<Promise<unknown>>((before, g) => before.then(() => client.makeStep(g.id, target)), Promise.resolve());
		void made.finally(making);
		// Undo makes each Task again as it was, with its own id and place, and
		// gives the other Task back the steps and fold it had. A Reminder that
		// already went off is set again for its moment, which saves it as due.
		undoes.current.push(() => {
			const undoing = begin();
			void made
				.catch(() => {})
				.then(() => Promise.all(gone.map(g => client.addTask({id: g.id, title: g.title, when: g.when, threadId: g.threadId, belongs: g.belongs, deadline: g.deadline, reminder: g.reminder.kind === 'due' ? {kind: 'set', at: g.reminder.at} : g.reminder, notes: g.notes, checklist: g.checklist}).then(() => client.editTask(g.id, {position: g.position})))))
				.then(() => client.editTask(target, {checklist: host.checklist, stepsShown: host.stepsShown}))
				.then(() => setMerged(m => new Set([...m].filter(id => !moving.includes(id)))), () => toast('Could not undo'))
				.then(refresh)
				.finally(undoing);
		});
		undoToast(`Made ${moving.length === 1 ? `"${plainTitle(gone[0]!.title)}"` : count(moving.length)} ${moving.length === 1 ? 'a step' : 'steps'} of "${plainTitle(host.title)}"`, undo);
		void made.then(refresh, () => {
			setMerged(m => new Set([...m].filter(id => !moving.includes(id))));
			toast('Could not make it a step');
			return refresh();
		});
	};

	const onDragStart = ({active}: DragStartEvent) => {
		const id = String(active.id);
		const dragged = sortableOf(id);
		// Dragging a picked project takes all those picked with it.
		if (dragged.kind === 'project') return setSidebarDrag({kind: 'projects', ids: picked.includes(dragged.id) ? [dragged.id, ...picked.filter(other => other !== dragged.id)] : [dragged.id]});
		if (dragged.kind === 'area') return setSidebarDrag({kind: 'area', id: dragged.id});
		// Dragging a selected Task takes the whole selection with it.
		setDragging(chosen.includes(id) ? chosen : [id]);
		if (!chosen.includes(id)) setSelected([id]);
		setOpenId(null);
	};
	const onDragEnd = (event: DragEndEvent) => {
		const {active, over} = event;
		const stepOf = aimOf(event).into;
		setInto(null);
		setOverGroup(null);
		if (stepOf && sidebarDrag.kind === 'none') {
			const moving = dragging;
			setDragging([]);
			const lost = moving.flatMap(id => lostBy(known.current.get(id)!));
			if (lost.length) return setMerging({moving, into: stepOf, lost: [...new Set(lost)]});
			return mergeInto(moving, stepOf);
		}
		if (sidebarDrag.kind !== 'none') {
			if (over) dropInSidebar(String(active.id), String(over.id));
			return setSidebarDrag({kind: 'none'});
		}
		const moving = dragging;
		setDragging([]);
		if (!over) return;
		const target = String(over.id);
		// Onto a project or area, as its menu would put them there.
		const place = sortableOf(target);
		if (place.kind === 'project' || place.kind === 'head') return actions(moving).belongs({kind: place.kind === 'head' ? 'area' : 'project', id: place.id});
		if (target.startsWith('list:')) {
			const to = target.slice('list:'.length) as View;
			if (to === 'logbook') edit(moving, {ended: 'done'}, `Ticked off ${count(moving.length)}`);
			else if (to === 'trash') drop(moving);
			else when(moving, {when: {kind: to as Place}}, false);
			return;
		}
		if (!sortable || moving.includes(target)) return;
		// Dropped on a heading, the Tasks land beside it in the group they showed in.
		if (!known.current.has(target) && /^[hbt]-/.test(target)) {
			const {host: beside, before} = besideHeading(String(active.id), target);
			if (!beside) return;
			const host = known.current.get(beside)!;
			const sameWhen = (t: Task) => (shown.kind === 'none' && view !== 'upcoming') || JSON.stringify(t.when) === JSON.stringify(host.when);
			edit(moving, {
				...(moving.every(id => sameWhen(known.current.get(id)!)) ? {} : {when: host.when}),
				...(moving.every(id => sameGroup(id, beside)) ? {} : {threadId: host.threadId, belongs: host.belongs}),
			});
			return reorder(moving, before);
		}
		// Dropped in another group, the Tasks take on what the group stands for:
		// the target's day or list on a page or in Upcoming, and its Thread,
		// project or area.
		const host = known.current.get(target);
		if (host && !moving.every(id => groupOf.get(id) === groupOf.get(target))) {
			const sameWhen = (t: Task) => (shown.kind === 'none' && view !== 'upcoming') || JSON.stringify(t.when) === JSON.stringify(host.when);
			const patch: TaskEdit = {
				...(moving.every(id => sameWhen(known.current.get(id)!)) ? {} : {when: host.when}),
				...(moving.every(id => sameGroup(id, target)) ? {} : {threadId: host.threadId, belongs: host.belongs}),
			};
			if (Object.keys(patch).length) edit(moving, patch);
		}
		// The drag has already put every row where it goes.
		handled.current.settled = true;
		const down = ids.indexOf(target) > ids.indexOf(String(active.id));
		const rest = ids.filter(id => !moving.includes(id));
		reorder(moving, down ? (rest[rest.indexOf(target) + 1] ?? null) : target);
	};
	const lifted = dragging.length ? known.current.get(dragging[0]!) : undefined;

	// An open Task, the same in a list and in a Thread on the Threads page.
	const detail = (task: Task) => (
		<TaskDetail
			key={task.id}
			task={task}
			threads={threads}
			order={order}
			onTurnIntoThread={parentId => void turnIntoThread(task, parentId)}
			onEdit={patch => (patch.when !== undefined ? when([task.id], patch) : edit([task.id], patch))}
			onTick={() => tick([task.id])}
			onDrop={() => drop([task.id])}
			onClose={() => setOpenId(null)}
		/>
	);

	// Shows a change to a Thread at once, then saves it.
	const editThread = (id: string, edit: MyEdit) => {
		setThreads(ts => ts.map(t => (t.id === id ? {...t, ...edit} : t)));
		void client.edit(id, edit).then(refresh, refresh);
	};

	const createThread = async (title: string, parentId: string | null, afterId: string | null) => {
		try {
			return await client.create(title, parentId, afterId);
		} catch {
			toast(`Could not add "${title}"`);
		} finally {
			await refresh();
		}
	};

	// Shows a move at once, then makes it.
	const moveThread = (id: string, parentId: string | null, index: number) => {
		setThreads(ts => moved(ts, id, parentId, index));
		void client.move(id, parentId, index).then(refresh, refresh);
	};

	// The Task becomes the Thread and leaves the list at once. A message says
	// so and offers to show the Thread.
	// Picking a Task in Find goes to its list, which fades in as switching
	// lists does, then opens the Task out of its row (docs/animation.md).
	const findTask = (task: Task) => {
		setFinding(false);
		const to = listOf(task, today());
		const moves = to !== view || shown.kind !== 'none';
		if (moves) setView(to);
		else setOpenId(null);
		setSelected([task.id]);
		setAnchor(task.id);
		setTimeout(() => {
			setOpenId(task.id);
			document.querySelector(`[data-task="${task.id}"]`)?.scrollIntoView({block: 'center'});
		}, moves ? ms : 0);
	};

	const turnIntoThread = async (task: Task, parentId: string | null) => {
		setOpenId(null);
		setTasks(ts => ts.filter(t => t.id !== task.id));
		try {
			const thread = await client.turnIntoThread(task.id, parentId);
			setThreads(ts => [...ts, thread]);
			toast(`Turned "${plainTitle(task.title)}" into a Thread`, {action: {label: 'Show', onClick: () => showThread(thread.id)}});
		} catch {
			toast(`Could not turn "${plainTitle(task.title)}" into a Thread`);
		}
		await refresh();
	};

	const showThread = (id: string) => {
		setView('threads');
		setThreadId(id);
	};

	// A page takes the place of a list, and going back to a list closes it.
	// Everything with a Reminder that is still open, for the bell.
	const reminded: Reminded[] = [
		...tasks.map(t => ({kind: 'task' as const, id: t.id, title: t.title, reminder: t.reminder})),
		...threads.filter(t => t.ended === 'not_ended').map(t => ({kind: 'thread' as const, id: t.id, title: t.title, reminder: t.reminder})),
		...projects.filter(p => p.ended === 'not_ended').map(p => ({kind: 'project' as const, id: p.id, title: p.title, reminder: p.reminder})),
	].filter(one => one.reminder.kind !== 'none');
	const clearReminder = (item: Reminded) => {
		const reminder = {kind: 'none'} as const;
		if (item.kind === 'task') edit([item.id], {reminder});
		else if (item.kind === 'thread') editThread(item.id, {reminder});
		else editProject(item.id, {reminder});
	};
	// Opening an item from the bell uses up its Reminder if it was due.
	const openFromBell = (item: Reminded) => {
		if (item.reminder.kind === 'due') clearReminder(item);
		if (item.kind === 'project') return openPage({kind: 'project', id: item.id});
		if (item.kind === 'thread') {
			setView('threads');
			setThreadId(item.id);
			setOpened(true);
			return;
		}
		const task = tasks.find(t => t.id === item.id);
		if (!task) return;
		setView(listOf(task, now));
		setOpenId(task.id);
	};
	const bell = <Bell items={reminded} onOpen={openFromBell} onClear={clearReminder} />;

	// Tapping a notification opens its item as the bell does. One that opened
	// the app waits for the first load, and then leaves the address.
	const notified = useRef(notifiedItem());
	const openNotified = (item: ReminderItem) =>
		openFromBell(reminded.find(one => one.kind === item.kind && one.id === item.id) ?? {...item, title: '', reminder: {kind: 'none'}});
	const openNotifiedNow = useRef(openNotified);
	openNotifiedNow.current = openNotified;
	useEffect(() => {
		if (!notified.current || seen.current.kind === 'nothing') return;
		openNotified(notified.current);
		notified.current = null;
		history.replaceState(history.state, '', window.location.pathname + window.location.hash);
	});
	useEffect(() => onNotified(item => openNotifiedNow.current(item)), []);
	useEffect(() => {
		void startPush(client).catch(() => {});
	}, []);

	const openPage = (page: Page) => {
		setView(view === 'threads' || showsEnded(view) ? 'anytime' : view);
		setShown(page);
	};

	// Shows a change to a project or area at once, then saves it.
	const editProject = (id: string, edit: ProjectEdit) => {
		setProjects(ps => ps.map(p => (p.id === id ? {...p, ...edit} : p)));
		void client.editProject(id, edit).then(refresh, refresh);
	};
	const editArea = (id: string, edit: AreaEdit) => {
		setAreas(as => as.map(a => (a.id === id ? {...a, ...edit} : a)));
		void client.editArea(id, edit).then(refresh, refresh);
	};
	const endedAs = (page: Page, how: 'done' | 'dropped' | 'not_ended') =>
		page.kind === 'project' ? editProject(page.id, {ended: how}) : editArea(page.id, {ended: how === 'done' ? 'dropped' : how});
	const titleOf = (page: Page) => (page.kind === 'project' ? projects : areas).find(one => one.id === page.id)?.title ?? '';

	// The open projects, Threads and Tasks inside a project or area, which
	// ending it leaves as they are.
	const openInside = (page: Page): string[] => {
		const inProjects = page.kind === 'area' ? projects.filter(p => p.ended === 'not_ended' && p.area.kind === 'in' && p.area.id === page.id) : [];
		const homes: Belongs[] = [page, ...inProjects.map(p => ({kind: 'project' as const, id: p.id}))];
		const inside = (belongs: Belongs) => homes.some(home => sameBelongs(home, belongs));
		return [
			...inProjects.map(p => p.title),
			...threads.filter(t => t.ended === 'not_ended' && inside(threadBelongs(t, threads))).map(t => t.title),
			...tasks.filter(t => t.ended === 'not_ended' && inside(taskBelongs(t, threads))).map(t => plainTitle(t.title)),
		];
	};
	const finishEnding = (page: Page, how: 'done' | 'dropped') => {
		setEnding(null);
		endedAs(page, how);
		undoToast(`${how === 'done' ? 'Marked' : 'Dropped'} "${titleOf(page)}"${how === 'done' ? ' Done' : ''}`, () => endedAs(page, 'not_ended'));
	};
	// Asks first when something inside is still open. Opening it again needs
	// no asking.
	const endPage = (page: Page, how: 'done' | 'dropped' | 'not_ended') => {
		if (how === 'not_ended') return endedAs(page, how);
		const open = openInside(page);
		if (open.length) setEnding({page, how, open});
		else finishEnding(page, how);
	};

	const createPage = async (kind: Page['kind'], title: string | null) => {
		setNaming(null);
		if (!title) return;
		try {
			const made = kind === 'project' ? await client.createProject({title}) : await client.createArea({title});
			await refresh();
			openPage({kind, id: made.id});
		} catch {
			toast(`Could not add "${title}"`);
		}
	};

	const [Icon, colour] = icons[view];
	// No list is picked in the sidebar while a page is open.
	const current: View | 'page' = shown.kind !== 'none' ? 'page' : view;
	const isShown = (kind: Page['kind'], id: string) => shown.kind === kind && shown.id === id;
	// The bar takes the place of the + button, which a phone has no room for beside it.
	const bar = !showsEnded(view) && (chosen.length > 1 || (picking && chosen.length > 0));

	// How far along each project is: its Done Tasks, from the API, out of
	// those and the open ones on screen. A Task just ticked counts once the
	// API has it.
	const progressOf = useMemo(() => {
		const open = new Map<string, number>();
		for (const t of tasks) {
			const belongs = taskBelongs(t, threads);
			if (t.ended === 'not_ended' && belongs.kind === 'project') open.set(belongs.id, (open.get(belongs.id) ?? 0) + 1);
		}
		const byId = new Map(projects.map(p => [p.id, p]));
		return (id: string): Progress => {
			const done = doneTasks[id] ?? 0;
			const all = done + (open.get(id) ?? 0);
			const project = byId.get(id);
			return {share: all ? done / all : 0, ended: project?.ended ?? 'not_ended', inSomeday: project?.when.kind === 'someday'};
		};
	}, [tasks, threads, projects, doneTasks]);

	return (
		<ProgressOf.Provider value={progressOf}>
		<TooltipProvider>
			<DndContext sensors={sensors} collisionDetection={collisions} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd} onDragCancel={() => {
				setInto(null);
				setOverGroup(null);
				setDragging([]);
				setSidebarDrag({kind: 'none'});
			}}>
				<Dialog open={merging !== null} onOpenChange={open => !open && setMerging(null)}>
					<DialogContent className="max-w-sm">
						<DialogTitle>Make {merging && merging.moving.length > 1 ? 'them steps' : 'it a step'}?</DialogTitle>
						<p className="text-sm text-muted-foreground">A step has only a title, so this loses {merging?.lost.join(', ')}.</p>
						<div className="flex justify-end gap-2">
							<Button variant="outline" onClick={() => setMerging(null)}>Cancel</Button>
							<Button onClick={() => (merging && mergeInto(merging.moving, merging.into), setMerging(null))}>Make a step</Button>
						</div>
					</DialogContent>
				</Dialog>
				<SidebarProvider>
					<Sidebar escapeEndsDrag={escape.endsDrag}>
						<SidebarHeader className="px-4 pt-5" style={away()}>
							<span className="shimmer font-mono text-lg font-bold tracking-tight">todos</span>
						</SidebarHeader>
						<SidebarContent style={away()}>
							<SidebarGroup>
								<SidebarMenu>
									<ViewItem view="inbox" current={current} count={counts.inbox} onPick={setView} />
								</SidebarMenu>
							</SidebarGroup>
							<SidebarGroup>
								<SidebarMenu>
									{lists.filter(v => v !== 'inbox').map(v => (
										// Only Today counts its Tasks, as Inbox does, since those
										// are the lists that ask for something now.
										<ViewItem key={v} view={v} current={current} count={v === 'today' ? counts.today : 0} onPick={setView} />
									))}
								</SidebarMenu>
							</SidebarGroup>
							<SidebarGroup>
								<SidebarMenu>
									<ViewItem view="logbook" current={current} count={0} onPick={setView} />
									<ViewItem view="trash" current={current} count={0} onPick={setView} />
								</SidebarMenu>
							</SidebarGroup>
							<SidebarGroup>
								<SidebarMenu>
									<ViewItem view="threads" current={current} count={0} onPick={setView} />
								</SidebarMenu>
							</SidebarGroup>
							{/* Sets the projects and areas apart from the lists and Threads above. */}
							<SidebarSeparator className="mx-4" />
							{/* Every project and area row makes room as a project is dragged
							    past, so each group lists all of them; the areas make room for
							    an area. */}
							<SortableContext items={sidebar.map(row => sortableId(row.kind === 'area' ? 'head' : 'project', row.id))} strategy={verticalListSortingStrategy}>
								<SidebarGroup>
									<SidebarMenu>
										{projects.filter(p => p.area.kind === 'none' && isActive(p, now)).sort(byPosition).map(p => (
											<PageItem key={p.id} page={{kind: 'project', id: p.id}} title={p.title} deadline={p.deadline} active={isShown('project', p.id)} picked={picked.includes(p.id)} onClick={clickPage} />
										))}
									</SidebarMenu>
								</SidebarGroup>
							</SortableContext>
							<SortableContext items={areas.filter(a => a.ended === 'not_ended').sort(byPosition).map(a => sortableId('area', a.id))} strategy={verticalListSortingStrategy}>
								{areas.filter(a => a.ended === 'not_ended').sort(byPosition).map(a => (
									<AreaGroup key={a.id} id={a.id}>
										{handle => (
											<SortableContext items={sidebar.map(row => sortableId(row.kind === 'area' ? 'head' : 'project', row.id))} strategy={verticalListSortingStrategy}>
												<PageItem page={{kind: 'area', id: a.id}} title={a.title} active={isShown('area', a.id)} onClick={clickPage} handle={handle} />
												{projects.filter(p => p.area.kind === 'in' && p.area.id === a.id && isActive(p, now)).sort(byPosition).map(p => (
													<PageItem key={p.id} page={{kind: 'project', id: p.id}} title={p.title} deadline={p.deadline} active={isShown('project', p.id)} picked={picked.includes(p.id)} onClick={clickPage} />
												))}
											</SortableContext>
										)}
									</AreaGroup>
								))}
							</SortableContext>
							<SidebarGroup>
								<SidebarMenu>
									<SidebarMenuItem>
										<DropdownMenu>
											<DropdownMenuTrigger render={<SidebarMenuButton className="text-muted-foreground" />}>
												<PlusIcon />
												<span>New</span>
											</DropdownMenuTrigger>
											<DropdownMenuContent align="start">
												<DropdownMenuItem onClick={() => setNaming('project')}>Project</DropdownMenuItem>
												<DropdownMenuItem onClick={() => setNaming('area')}>Area</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									</SidebarMenuItem>
								</SidebarMenu>
							</SidebarGroup>
						</SidebarContent>
						<SidebarFooter className="px-3 pb-3" style={away()}>
							<Settings
								open={settingsOpen}
								onOpen={() => setSettingsOpen(true)}
								onClose={() => setSettingsOpen(false)}
								accentColour={accentColour}
								onPickColour={colour => {
									setAccentColour(colour);
									void client.editSettings({accentColour: colour}).catch(() => toast('Could not save the colour'));
								}}
							/>
						</SidebarFooter>
					</Sidebar>
					<SidebarInset className={cn(view === 'threads' && 'h-svh')}>
						<header className="flex items-center justify-between px-3 pt-3 md:hidden">
							<SidebarTrigger />
							<div className="flex items-center gap-1">
							{bell}
							{/* The phone has no Alt+C, so capture is a button on every page. */}
							<Button variant="ghost" size="icon-sm" onClick={() => setCapturing(true)} aria-label="Capture into the Inbox">
								<InboxIcon />
							</Button>
							<Button variant="ghost" size="icon-sm" onClick={startFind} aria-label="Find">
								<SearchIcon />
							</Button>
							{!showsEnded(view) && view !== 'threads' && (
								<Button
									variant="ghost"
									size="sm"
									onClick={() => {
										setPicking(p => !p);
										setSelected([]);
										setOpenId(null);
									}}
								>
									{picking ? 'Done' : 'Select'}
								</Button>
							)}
							</div>
						</header>
						{view === 'threads' ? (
							<ThreadsPage threads={threads} tasks={tasks} selectedId={threadId} onSelect={setThreadId} opened={opened} onOpened={setOpened} onTick={id => tick([id])} onEdit={editThread} onCreate={createThread} onMove={moveThread} onAddTask={draft => void addTask(draft)} order={order} findRequest={threadFind} openTask={{id: openId, open: setOpenId, detail}} />
						) : (
							<main
								ref={body}
								className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pt-4 pb-32 md:px-12 md:pt-14"
								onClick={e => e.target === e.currentTarget && setSelected([])}
							>
								{shown.kind !== 'none' ? (
									<div style={away()}><PageTop page={shown} areas={areas} projects={projects} onOpen={openPage} onEditProject={editProject} onEditArea={editArea} onEnd={how => endPage(shown, how)} /></div>
								) : (
									<h1 style={away()} className="mb-6 flex items-center gap-3 font-heading text-2xl font-semibold tracking-tight">
										<Icon className="size-[0.9em]" style={{color: colour}} />
										{viewNames[view]}
									</h1>
								)}
								{rows.length === 0 && !adding && (
									<p className="mt-16 text-center text-sm text-muted-foreground">
										{shown.kind !== 'none' ? 'Nothing in it yet.' : view === 'inbox' ? 'Nothing to sort. Alt+C captures a task.' : 'Nothing here.'}
									</p>
								)}
								{/* The Logbook only opens Tasks again, so it has no menu or bar. On a
								phone a long press drags, so there is no menu there either. */}
								<ContextMenu disabled={showsEnded(view) || phone}>
									<ContextMenuTrigger data-column="list" className="flex flex-col">
										<SortableContext items={sortItems} strategy={into ? () => null : verticalListSortingStrategy}>
											{rows.map(row =>
												row.kind === 'header' ? (
													<Shift key={`h-${row.label}`} id={`h-${row.label}`}>
													<h2 key={`h-${row.label}`} data-row={`h-${row.label}`} style={away()} className={cn(faintHeading, 'mt-8 mb-1 first:mt-0 transition-colors duration-200', overGroup === `h-${row.label}` && 'text-(--icon-bright)')}>
														{row.label}
														<HeadingLine bright={overGroup === `h-${row.label}`} />
													</h2>
													</Shift>
												) : row.kind === 'belonging' ? (
													<Shift key={`b-${belongsKey(row.belonging.belongs)}`} id={`b-${belongsKey(row.belonging.belongs)}`}>
													<BelongingHeading row={`b-${belongsKey(row.belonging.belongs)}`} style={away()} belonging={row.belonging} underDay={row.underDay} onOpen={openPage} bright={overGroup === `b-${belongsKey(row.belonging.belongs)}`} />
													</Shift>
												) : row.kind === 'thread' ? (
													<Shift key={`t-${row.thread.id}`} id={`t-${row.thread.id}`}>
													<h2
														data-row={`t-${row.thread.id}`}
														style={away()}
														className={cn(
															'mb-1 text-sm font-semibold first:mt-0 transition-colors duration-200',
															overGroup === `t-${row.thread.id}` && 'text-(--icon-bright)',
															// Under a day the day's heading sets the group apart, so a Thread's
															// heading has no line and sits closer when straight under it.
															inUpcoming ? 'mt-6 [h2+&]:mt-3' : row.nested || shown.kind !== 'none' ? 'mt-4' : cn(faintHeading, 'mt-8'),
														)}
													>
														<button className="group flex items-center gap-2 hover:text-(--icon-bright)" onClick={() => showThread(row.thread.id)}>
															<StateDot shown={shownMove(row.thread)} dimmed={!isActive(row.thread, today())} />
															<span className={cn(shownMove(row.thread) === 'working' && 'shimmer')}>{row.thread.title}</span>
															{row.thread.when.kind === 'someday' && row.thread.ended === 'not_ended' && !inUpcoming && <span className="text-xs font-normal text-muted-foreground">someday</span>}
															<ChevronRightIcon className="size-3.5 text-muted-foreground opacity-0 group-hover:opacity-100" />
														</button>
														{!inUpcoming && !row.nested && shown.kind === 'none' && <HeadingLine bright={overGroup === `t-${row.thread.id}`} />}
													</h2>
													</Shift>
												) : merged.has(row.task.id) ? null : openId === row.task.id ? (
													detail(row.task)
												) : (
													<TaskRow
														key={row.task.id}
														task={row.task}
														view={shown.kind !== 'none' ? 'page' : view}
														away={away(row.task.id)}
														dimmed={(!showsEnded(view) && row.task.ended !== 'not_ended') || (dragging.includes(row.task.id) && dragging[0] !== row.task.id)}
														selected={chosen.includes(row.task.id)}
														renaming={renaming === row.task.id}
														draggable={!showsEnded(view)}
														sortable={sortable}
														onSelect={e => select(row.task.id, e)}
														onOpen={() => setOpenId(row.task.id)}
														onTick={() => tick([row.task.id])}
														onRename={title => rename(row.task, title)}
														onFold={() => edit([row.task.id], {stepsShown: row.task.stepsShown === 'open' ? 'folded' : 'open'})}
														onSteps={checklist => edit([row.task.id], {checklist})}
														into={into === row.task.id}
													/>
												),
											)}
										</SortableContext>
										{adding && <NewTask start={startDraft()} threads={threads} onDone={draft => void add(draft)} />}
									</ContextMenuTrigger>
									{chosen.length > 0 && <TaskMenu actions={actions(chosen)} threads={threads} order={order} onTurnIntoThread={chosen.length === 1 && known.current.get(chosen[0]!) ? parentId => void turnIntoThread(known.current.get(chosen[0]!)!, parentId) : undefined} />}
								</ContextMenu>
							</main>
						)}
						{!bar && view !== 'threads' && (
							<Button
								size="icon-lg"
								style={away()}
								className="fixed right-6 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] rounded-full shadow-lg"
								onClick={() => (showsEnded(view) ? setCapturing(true) : setAdding(true))}
								aria-label="New task"
							>
								<PlusIcon />
							</Button>
						)}
						{bar && <SelectionBar count={chosen.length} actions={actions(chosen)} threads={threads} order={order} onClear={() => setSelected([])} />}
						<div className="fixed top-3 right-4 z-40 max-md:hidden">{bell}</div>
					</SidebarInset>
				</SidebarProvider>
				<DragOverlay>
					{sidebarDrag.kind !== 'none' && (
						<div className="flex items-center gap-2 rounded-md border bg-sidebar px-2 py-1.5 text-sm shadow-xl">
							<span className={cn(sidebarDrag.kind === 'area' && 'font-semibold')}>
								{sidebarDrag.kind === 'area' ? areas.find(a => a.id === sidebarDrag.id)?.title : projects.find(p => p.id === sidebarDrag.ids[0])?.title}
							</span>
							{sidebarDrag.kind === 'projects' && sidebarDrag.ids.length > 1 && (
								<span className="rounded-full bg-primary px-2 text-xs text-primary-foreground tabular-nums">{sidebarDrag.ids.length}</span>
							)}
						</div>
					)}
					{lifted && (
						<div className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2 shadow-xl">
							<Checkbox disabled aria-hidden />
							<span className={titleClass}>
								<TaskTitle title={lifted.title} links={false} />
							</span>
							{dragging.length > 1 && (
								<span className="rounded-full bg-primary px-2 text-xs text-primary-foreground tabular-nums">{dragging.length}</span>
							)}
						</div>
					)}
				</DragOverlay>
			</DndContext>
			<ConfirmEnd
				ending={ending && {title: titleOf(ending.page), how: ending.how, open: ending.open}}
				onCancel={() => setEnding(null)}
				onConfirm={() => ending && finishEnding(ending.page, ending.how)}
			/>
			<NewPage kind={naming} onDone={title => naming && void createPage(naming, title)} />
			<Dialog open={finding} onOpenChange={setFinding}>
				<DialogContent showCloseButton={false} className="top-[30%] p-2">
					<DialogTitle className="sr-only">Find a Task</DialogTitle>
					<TaskFinder tasks={tasks} threads={threads} order={order} onPick={findTask} />
				</DialogContent>
			</Dialog>
			<Capture open={capturing} onClose={() => setCapturing(false)} onSave={(title, copy) => void capture(title, copy)} />
			{/* Raised so a message never covers the bar at the bottom. */}
			<Toaster position="bottom-center" offset={88} mobileOffset={{bottom: 'calc(88px + env(safe-area-inset-bottom))'}} />
		</TooltipProvider>
		</ProgressOf.Provider>
	);
}
