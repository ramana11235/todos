// The browser a story's agent uses, as an MCP server on stdio. The agent sees
// the page only through screenshots and acts only where it sees something, as
// a person would: with the mouse and keyboard on a laptop, with a finger and
// the keyboard on a phone. It gets no text view of the page, because that
// would name every button, including the ones a person would not notice, and
// hide exactly the problems a story is looking for.
//
// Every action returns a screenshot of where it left the page, so looking
// costs no action of its own. Each screenshot is saved for the report, and
// after the last allowed action every tool refuses. It is configured by the
// environment, since the agent's MCP config starts it:
// TODOS_STORY_URL, TODOS_STORY_SIZE (laptop or phone), TODOS_STORY_CLOCK
// (milliseconds since 1970), TODOS_STORY_SHOTS (folder) and
// TODOS_STORY_ACTIONS (how many are allowed).

import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {chromium, devices, webkit, type Page} from '@playwright/test';
import {z} from 'zod';
import {down} from '../browser/touch.js';

const env = (name: string): string => {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set`);
	return value;
};

const url = env('TODOS_STORY_URL');
const size = env('TODOS_STORY_SIZE');
const clock = Number(env('TODOS_STORY_CLOCK'));
const shots = env('TODOS_STORY_SHOTS');
const allowed = Number(env('TODOS_STORY_ACTIONS'));
if (size !== 'laptop' && size !== 'phone') throw new Error('TODOS_STORY_SIZE is laptop or phone');
mkdirSync(shots, {recursive: true});

// The same two screens as the browser tests: a laptop-sized Chromium, and
// WebKit as an iPhone with touch.
const browser = size === 'phone' ? await webkit.launch() : await chromium.launch();
const page: Page = await browser.newPage(size === 'phone' ? devices['iPhone 15'] : {viewport: {width: 1280, height: 800}});
// The page's clock starts at the story's moment and then runs as usual.
await page.clock.install({time: clock});
await page.goto(url);
let taken = 0;

// The page has finished when it says it has settled and nothing on it is
// still moving, so a screenshot never catches it halfway through a change.
// A page that never settles is shown as it is after three seconds.
async function still(): Promise<void> {
	await page
		.waitForFunction(() => document.documentElement.dataset.settled === 'true' && document.getAnimations().every(a => a.playState !== 'running'), undefined, {timeout: 3000})
		.catch(() => {});
}

type Result = {content: ({type: 'text'; text: string} | {type: 'image'; data: string; mimeType: string})[]; isError?: boolean};

// Actions run one after another even when the agent sends several at once, so
// each screenshot shows the page after its own action and no other.
let queue: Promise<unknown> = Promise.resolve();
function act(what: (page: Page) => Promise<void>): Promise<Result> {
	const done = queue.then(() => perform(what));
	queue = done;
	return done;
}

async function perform(what: (page: Page) => Promise<void>): Promise<Result> {
	if (taken >= allowed) return {content: [{type: 'text', text: 'You have used every action. Stop and write your report.'}], isError: true};
	taken += 1;
	const failed = await what(page).then(
		() => null,
		(error: Error) => error.message.split('\n')[0],
	);
	await still();
	// One pixel per CSS pixel, so a phone's screenshot is as small as its screen.
	const shot = await page.screenshot({type: 'jpeg', quality: 70, scale: 'css'});
	writeFileSync(join(shots, `${String(taken).padStart(2, '0')}.jpg`), shot);
	return {
		content: [
			{type: 'text', text: `Action ${taken} of ${allowed}.${failed ? ` That did not work: ${failed}` : ''}`},
			{type: 'image', data: shot.toString('base64'), mimeType: 'image/jpeg'},
		],
	};
}

const point = {x: z.number().describe('Pixels from the left of the screenshot'), y: z.number().describe('Pixels from the top of the screenshot')};
const path = {fromX: z.number(), fromY: z.number(), toX: z.number(), toY: z.number()};

const server = new McpServer({name: 'browser', version: '0.1.0'});

server.registerTool('look', {description: 'Take a screenshot of the screen as it is now.', inputSchema: {}}, () => act(async () => {}));

if (size === 'laptop') {
	server.registerTool(
		'click',
		{
			description: 'Click at a point on the screen. Set double for a double-click, or right for a right-click.',
			inputSchema: {...point, double: z.boolean().optional(), right: z.boolean().optional()},
		},
		({x, y, double, right}) => act(p => p.mouse.click(x, y, {clickCount: double ? 2 : 1, button: right ? 'right' : 'left'})),
	);
	server.registerTool(
		'drag',
		{description: 'Press the mouse down at one point, move it to another as a hand would, and let go.', inputSchema: path},
		({fromX, fromY, toX, toY}) =>
			act(async p => {
				await p.mouse.move(fromX, fromY);
				await p.mouse.down();
				await p.mouse.move(fromX + 10, fromY, {steps: 2});
				await p.mouse.move(toX, toY, {steps: 15});
				await p.mouse.up();
			}),
	);
	server.registerTool(
		'scroll',
		{description: 'Scroll at a point on the screen. A positive amount scrolls down, a negative one up, in pixels.', inputSchema: {...point, amount: z.number()}},
		({x, y, amount}) =>
			act(async p => {
				await p.mouse.move(x, y);
				await p.mouse.wheel(0, amount);
			}),
	);
} else {
	server.registerTool(
		'tap',
		{description: 'Tap the screen with a finger at a point. Set double for a double tap.', inputSchema: {...point, double: z.boolean().optional()}},
		({x, y, double}) =>
			act(async p => {
				await p.touchscreen.tap(x, y);
				if (double) await p.touchscreen.tap(x, y);
			}),
	);
	server.registerTool(
		'press_and_hold',
		{description: 'Put a finger down at a point, hold it there for a moment, and lift it.', inputSchema: point},
		({x, y}) =>
			act(async p => {
				const finger = await down(p, x, y);
				await p.waitForTimeout(700);
				await finger.up();
			}),
	);
	server.registerTool(
		'swipe',
		{
			description: 'Put a finger down at one point, slide it to another, and lift it. Set hold to hold the finger still for a moment before sliding, as you would to pick something up and move it.',
			inputSchema: {...path, hold: z.boolean().optional()},
		},
		({fromX, fromY, toX, toY, hold}) =>
			act(async p => {
				const finger = await down(p, fromX, fromY);
				if (hold) await p.waitForTimeout(500);
				for (let step = 1; step <= 10; step++) await finger.move(fromX + ((toX - fromX) * step) / 10, fromY + ((toY - fromY) * step) / 10);
				await finger.up();
			}),
	);
	server.registerTool(
		'scroll',
		{description: 'Scroll the page at a point, as a swipe up or down would. A positive amount scrolls down, a negative one up, in pixels.', inputSchema: {...point, amount: z.number()}},
		// Mobile WebKit has no mouse wheel, and touch events sent from a page do
		// not scroll it, so the nearest scrollable area under the point is
		// scrolled directly, as the browser would for a swipe.
		({x, y, amount}) =>
			act(p =>
				p.evaluate(
					({x, y, amount}) => {
						let el: Element | null = document.elementFromPoint(x, y);
						while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
						(el ?? document.scrollingElement ?? document.documentElement).scrollBy(0, amount);
					},
					{x, y, amount},
				),
			),
	);
}

server.registerTool(
	'type',
	{description: 'Type text with the keyboard, wherever the cursor is.', inputSchema: {text: z.string()}},
	({text}) => act(p => p.keyboard.type(text)),
);

server.registerTool(
	'press',
	{description: 'Press a key or a combination, such as Enter, Escape, Tab, Backspace or Meta+A.', inputSchema: {key: z.string()}},
	({key}) => act(p => p.keyboard.press(key)),
);

// The agent's process closes stdin when it ends, and the browser goes with it.
process.stdin.on('end', () => void browser.close().finally(() => process.exit(0)));
await server.connect(new StdioServerTransport());
