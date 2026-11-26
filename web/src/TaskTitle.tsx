import {cn} from '@/lib/utils';
import {titleParts} from '../../src/core/title';

// A Task's title with its Markdown shown. A link opens in a new tab, and a
// click anywhere else on the title does what a click on the row does. Where
// the title sits inside a button, a link would be a button inside a button,
// so `links` is off there and a link shows as its underlined words.
export function TaskTitle({title, links = true}: {title: string; links?: boolean}) {
	return (
		<>
			{titleParts(title).map((part, i) => {
				const look = cn(part.bold && 'font-semibold', part.italic && 'italic', part.code && 'rounded bg-muted px-1 font-mono text-[0.85em]');
				if (part.link.kind === 'none') return <span key={i} className={look || undefined}>{part.text}</span>;
				if (!links) return <span key={i} className={cn(look, 'underline decoration-foreground/40 underline-offset-2')}>{part.text}</span>;
				return (
					<a
						key={i}
						href={part.link.url}
						target="_blank"
						rel="noopener noreferrer"
						className={cn(look, 'text-(--icon-bright) underline decoration-(--icon-bright)/40 underline-offset-2 hover:decoration-(--icon-bright)')}
						// The link opens and nothing else: the row is not selected, opened or picked up to drag.
						onClick={e => e.stopPropagation()}
						onDoubleClick={e => e.stopPropagation()}
						onPointerDown={e => e.stopPropagation()}
					>
						{part.text}
					</a>
				);
			})}
		</>
	);
}
