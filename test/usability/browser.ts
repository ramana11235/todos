// The browser a story's agent uses, as an MCP server on stdio. The agent sees
// the page only through screenshots and acts only where it sees something,
// with the mouse and the keyboard, as a person would. It gets no text view of
// the page, because that would name every button, including the ones a person
// would not notice, and hide exactly the problems a story is looking for.
//
// Every action returns a screenshot of where it left the page, so looking
// costs no action of its own. Each screenshot is saved for the report, and
// after the last allowed action every tool refuses. It is configured by the
// environment, since the agent's MCP config starts it:
// TODOS_STORY_URL, TODOS_STORY_CLOCK (milliseconds since 1970),
// TODOS_STORY_SHOTS (folder) and TODOS_STORY_ACTIONS (how many are allowed).

import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {chromium, type Page} from '@playwright/test';
import {z} from 'zod';

export const laptop = {width: 1280, height: 800};

const env = (name: string): string => {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set`);
	return value;
};

const url = env('TODOS_STORY_URL');
const clock = Number(env('TODOS_STORY_CLOCK'));
const shots = env('TODOS_STORY_SHOTS');
const allowed = Number(env('TODOS_STORY_ACTIONS'));
mkdirSync(shots, {recursive: true});

const browser = await chromium.launch();
const page: Page = await browser.newPage({viewport: laptop});
// The page's clock starts at the story's moment and then runs as usual.
await page.clock.install({time: clock});
await page.goto(url);
let taken = 0;

// The page has finished when it says it has settled and nothing on it is
// still moving, so a screenshot never catches it halfway through a change.
async function still(): Promise<void> {
	await page
		.waitForFunction(() => document.documentElement.dataset.settled === 'true' && document.getAnimations().every(a => a.playState !== 'running'), undefined, {timeout: 3000})
		.catch(() => {});
}

type Result = {content: ({type: 'text'; text: string} | {type: 'image'; data: string; mimeType: string})[]; isError?: boolean};

async function act(what: (page: Page) => Promise<void>): Promise<Result> {
	if (taken >= allowed) return {content: [{type: 'text', text: 'You have used every action. Stop and write your report.'}], isError: true};
	taken += 1;
	const failed = await what(page).then(
		() => null,
		(error: Error) => error.message.split('\n')[0],
	);
	await still();
	const shot = await page.screenshot({type: 'jpeg', quality: 70});
	writeFileSync(join(shots, `${String(taken).padStart(2, '0')}.jpg`), shot);
	return {
		content: [
			{type: 'text', text: `Action ${taken} of ${allowed}.${failed ? ` That did not work: ${failed}` : ''}`},
			{type: 'image', data: shot.toString('base64'), mimeType: 'image/jpeg'},
		],
	};
}

const point = {x: z.number().describe('Pixels from the left of the screenshot'), y: z.number().describe('Pixels from the top of the screenshot')};

const server = new McpServer({name: 'browser', version: '0.1.0'});

server.registerTool('look', {description: 'Take a screenshot of the screen as it is now.', inputSchema: {}}, () => act(async () => {}));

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
	{
		description: 'Press the mouse down at one point, move it to another as a hand would, and let go.',
		inputSchema: {fromX: z.number(), fromY: z.number(), toX: z.number(), toY: z.number()},
	},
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
	'type',
	{description: 'Type text with the keyboard, wherever the cursor is.', inputSchema: {text: z.string()}},
	({text}) => act(p => p.keyboard.type(text)),
);

server.registerTool(
	'press',
	{description: 'Press a key or a combination, such as Enter, Escape, Tab, Backspace or Meta+A.', inputSchema: {key: z.string()}},
	({key}) => act(p => p.keyboard.press(key)),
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

// The agent's process closes stdin when it ends, and the browser goes with it.
process.stdin.on('end', () => void browser.close().finally(() => process.exit(0)));
await server.connect(new StdioServerTransport());
