import {useSortable} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import {BellIcon, ChevronDownIcon, FileTextIcon, ListChecksIcon, XIcon} from 'lucide-react';
import type {CSSProperties} from 'react';
import {cn} from '@/lib/utils';
import {Checkbox} from '@/components/ui/checkbox';
import {Input} from '@/components/ui/input';
import type {Step, Task} from '../../src/core/task';
import {Deadline} from './Deadline';
import {dayName} from './days';
import {TaskTitle} from './TaskTitle';

// A Task's title reads the same whether it is shown or being edited. The
// input's own md:text-sm would otherwise make it smaller on wide screens.
export const titleClass = 'font-sans text-[0.9375rem] leading-6 md:text-[0.9375rem]';
// An open Task in Someday has a dashed box, so it reads as not in play.
export const somedayBox = (task: Task) => (task.when.kind === 'someday' && task.ended === 'not_ended' ? 'border-dashed border-foreground/60' : undefined);
export const bareInput = 'h-auto min-w-0 flex-1 rounded-none border-none bg-transparent p-0 shadow-none focus-visible:ring-0 dark:bg-transparent';

// Small marks for what an open Task would show: a Reminder, Notes,
// Checklist progress, its Date in Upcoming and its Deadline.
function Meta({task, view, onFold}: {task: Task; view: string; onFold: () => void}) {
	const folded = task.stepsShown === 'folded';
	const ticked = task.checklist.filter(s => s.done).length;
	return (
		<span className="flex shrink-0 items-center gap-3 text-muted-foreground">
			{task.reminder.kind !== 'none' && <BellIcon className="size-3.5" aria-label="Has a reminder" />}
			{task.notes && <FileTextIcon className="size-3.5" />}
			{task.checklist.length > 0 && (
				// The count folds the steps away and opens them again.
				<button
					className="-my-1 flex items-center gap-1 rounded-md px-1.5 py-1 text-xs tabular-nums hover:bg-muted hover:text-foreground"
					aria-label={folded ? 'Show steps' : 'Fold steps'}
					aria-expanded={!folded}
					onPointerDown={e => e.stopPropagation()}
					onDoubleClick={e => e.stopPropagation()}
					onClick={e => {
						e.stopPropagation();
						onFold();
					}}
				>
					<ListChecksIcon className="size-3.5" />
					{ticked}/{task.checklist.length}
					<ChevronDownIcon className={cn('size-3 transition-transform duration-[280ms] ease-out', folded && '-rotate-90')} />
				</button>
			)}
			{view !== 'upcoming' && view !== 'today' && view !== 'page' && task.when.kind === 'on_day' && <span className="text-xs">{dayName(task.when.day)}</span>}
			{task.deadline.kind === 'by_day' && task.ended === 'not_ended' && <Deadline day={task.deadline.day} />}
		</span>
	);
}

function TitleInput({value, onDone}: {value: string; onDone: (title: string | null) => void}) {
	return (
		<Input
			autoFocus
			defaultValue={value}
			className={cn(bareInput, titleClass)}
			onKeyDown={e => {
				if (e.key === 'Enter') onDone(e.currentTarget.value);
				if (e.key === 'Escape') onDone(null);
			}}
			onBlur={e => onDone(e.currentTarget.value)}
		/>
	);
}

export function TaskRow({
	task,
	view,
	away,
	dimmed,
	selected,
	renaming,
	draggable,
	sortable,
	onSelect,
	onOpen,
	onTick,
	onRename,
	onFold,
	onSteps,
	into = false,
}: {
	task: Task;
	view: string;
	// How it steps back while another Task is open.
	away: CSSProperties;
	dimmed: boolean;
	selected: boolean;
	renaming: boolean;
	// Whether it can be dragged at all, and whether the list makes room for
	// it as it moves. Upcoming is in date order, so its rows only go to the
	// sidebar.
	draggable: boolean;
	sortable: boolean;
	onSelect: (e: React.MouseEvent) => void;
	onOpen: () => void;
	onTick: () => void;
	onRename: (title: string | null) => void;
	onFold: () => void;
	onSteps: (checklist: Step[]) => void;
	// Whether a Task held over it would become one of its steps.
	into?: boolean;
}) {
	const ended = task.ended !== 'not_ended';
	const {attributes, listeners, setNodeRef, transform, transition, isDragging} = useSortable({id: task.id, disabled: !draggable || renaming});
	return (
		<div
			ref={setNodeRef}
			// While dragged, the drag places it; otherwise it steps back as asked,
			// keeping its own dimming when it does not.
			style={sortable && transform ? {transform: CSS.Translate.toString(transform), transition} : {...away, opacity: away.opacity === 1 ? undefined : away.opacity}}
			{...attributes}
			{...listeners}
			data-task={task.id}
			data-row={task.id}
			data-selected={selected || undefined}
			onClick={onSelect}
			onDoubleClick={onOpen}
			// Right-clicking a Task outside the selection acts on that Task alone.
			onContextMenu={e => !selected && onSelect(e)}
			className={cn(
				'cursor-default touch-manipulation rounded-lg px-2 py-1.5 outline-none select-none transition-[box-shadow,background-color] duration-200',
				selected ? 'bg-accent' : 'hover:bg-muted/50',
				(dimmed || isDragging) && 'opacity-40',
				// Shows it will take a Task dropped on it as a step.
				into && 'bg-(--icon-bright)/10 ring-2 ring-(--icon-bright)/60',
			)}
		>
			<div className="flex items-center gap-3">
			{task.ended === 'dropped' ? (
				<button
					onPointerDown={e => e.stopPropagation()}
					className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border text-muted-foreground"
					onClick={e => {
						e.stopPropagation();
						onTick();
					}}
					aria-label="Open again"
				>
					<XIcon className="size-3" />
				</button>
			) : (
				<Checkbox
					className={somedayBox(task)}
					checked={ended}
					onCheckedChange={onTick}
					onClick={e => e.stopPropagation()}
					onPointerDown={e => e.stopPropagation()}
					aria-label={ended ? 'Open again' : 'Done'} />
			)}
			{renaming ? (
				<TitleInput value={task.title} onDone={onRename} />
			) : (
				<span className={cn('min-w-0 flex-1 truncate', titleClass, ended && 'text-muted-foreground line-through')}>
					<TaskTitle title={task.title} />
				</span>
			)}
			<Meta task={task} view={view} onFold={onFold} />
			</div>
			{task.checklist.length > 0 && <Steps task={task} open={task.stepsShown === 'open'} onSteps={onSteps} />}
		</div>
	);
}

// A Task's steps under its title, each with a box to tick. Folding closes the
// gap smoothly and the rows below glide up, as unfolding opens it.
function Steps({task, open, onSteps}: {task: Task; open: boolean; onSteps: (checklist: Step[]) => void}) {
	return (
		<div className={cn('grid transition-[grid-template-rows,opacity] duration-[280ms] ease-out', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')} aria-hidden={!open}>
			<div className="overflow-hidden">
				<div className="flex flex-col gap-1 pt-1.5 pb-0.5 pl-7">
					{task.checklist.map(step => (
						<label key={step.id} className="flex items-start gap-2.5 text-sm" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
							<Checkbox
								className="mt-[3px] size-3.5 rounded-full"
								checked={step.done}
								tabIndex={open ? 0 : -1}
								onCheckedChange={() => onSteps(task.checklist.map(s => (s.id === step.id ? {...s, done: !s.done} : s)))}
							/>
							<span className={cn('min-w-0 break-words', step.done && 'text-muted-foreground line-through')}>
								<TaskTitle title={step.title} />
							</span>
						</label>
					))}
				</div>
			</div>
		</div>
	);
}
