// Runs one story: a fresh Instance on the story's clock, a fresh agent that
// knows nothing about todos using it through test/usability/browser.ts, then
// the story's checks against the data and a report in
// .scratch/todos/usability/, which stays on this laptop.
//
//   npm run usability -- birthday

import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {startInstance} from '../instance.js';
import type {Story} from './story.js';
import {birthday} from './stories/birthday.js';

const stories: Record<string, Story> = {birthday};

// Sonnet, because a weaker model's confusion is often its own, and a stronger
// one works past what would confuse a person.
const model = 'claude-sonnet-5-5';
const actions = 40;
// A stuck agent stops here at the latest, whatever it costs.
const budgetUsd = 3;

const instructions = (today: Date) => `You are trying a to-do list app in a web browser for the first time. You have never seen it and know nothing about how it works. Today is ${today.toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'})}.

You see the screen only through screenshots, and you act with the mouse and the keyboard through your tools. Every tool call is one action and gives you a screenshot of the result. You have at most ${actions} actions. Start by looking at the screen.

Do the task you are given the way a new user would, by working out from the screen what to do. While you work, notice everything a new user would find hard: anything you could not find, had to guess, did wrong at first or did not understand, and anything that looks broken, such as overlapping or cut-off text, something in the wrong place, or something that did not respond.

When you have finished, are stuck, or run out of actions, stop and reply with only a JSON object, with no other text:
{"reached": true or false, "notes": [{"action": <the number of the action it happened at>, "kind": "confusing" or "broken", "note": "<what happened and what you expected, in one or two sentences>"}]}
Give an empty list of notes if nothing was hard. Do not describe what went well.`;

type Note = {action: number; kind: 'confusing' | 'broken'; note: string};
type Outcome = {kind: 'reported'; reached: boolean; notes: Note[]} | {kind: 'unreadable'; reply: string};
type Usage = {input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number};
type Reply = {result?: string; usage?: Usage; total_cost_usd?: number; is_error?: boolean; subtype?: string};

const name = process.argv[2] ?? '';
const story = stories[name];
if (!story) throw new Error(`Name a story: ${Object.keys(stories).join(', ')}`);

const began = Date.now();
const instance = await startInstance(() => new Date(story.clock.getTime() + (Date.now() - began)));
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const report = resolve('.scratch/todos/usability', `${stamp}-${story.name}`);
const shots = join(report, 'screenshots');
mkdirSync(shots, {recursive: true});
// The agent works in an empty folder outside the repo, so nothing around it
// says what the app is.
const work = mkdtempSync(join(tmpdir(), 'story-'));

try {
	await story.seed(instance.client);
	writeFileSync(
		join(work, 'mcp.json'),
		JSON.stringify({
			mcpServers: {
				browser: {
					command: process.execPath,
					// tsx is found from the repo, as the agent's folder has no node_modules.
					args: ['--import', import.meta.resolve('tsx'), resolve(import.meta.dirname, 'browser.ts')],
					env: {TODOS_STORY_URL: instance.url, TODOS_STORY_CLOCK: String(story.clock.getTime()), TODOS_STORY_SHOTS: shots, TODOS_STORY_ACTIONS: String(actions)},
				},
			},
		}),
	);
	const reply = await agent(story.goal);
	const outcome = readOutcome(reply.result ?? '');
	const [tasks, projects, areas] = await Promise.all([instance.client.tasks(), instance.client.projects(), instance.client.areas()]);
	const checks = story.checks({tasks, projects, areas});
	writeFileSync(join(report, 'report.md'), reportText(reply, outcome, checks, readdirSync(shots).length));
	console.log(`${checks.filter(c => c.passed).length} of ${checks.length} checks passed. Report: ${join(report, 'report.md')}`);
} finally {
	await instance.stop();
	rmSync(work, {recursive: true, force: true});
}

// A fresh Claude with no settings, skills, CLAUDE.md or MCP servers of its
// own, whose only tools are the browser's.
function agent(goal: string): Promise<Reply> {
	const args = [
		'-p',
		goal,
		'--model',
		model,
		'--system-prompt',
		instructions(story!.clock),
		'--setting-sources',
		'',
		'--strict-mcp-config',
		'--mcp-config',
		join(work, 'mcp.json'),
		'--tools',
		'',
		'--allowedTools',
		'mcp__browser',
		'--disable-slash-commands',
		'--no-session-persistence',
		'--max-budget-usd',
		String(budgetUsd),
		'--output-format',
		'json',
	];
	return new Promise((done, failed) => {
		const child = spawn('claude', args, {cwd: work, stdio: ['ignore', 'pipe', 'inherit']});
		let out = '';
		child.stdout.on('data', chunk => (out += chunk));
		child.on('error', failed);
		child.on('close', () => {
			try {
				done(JSON.parse(out) as Reply);
			} catch {
				failed(new Error(`The agent's output was not JSON: ${out.slice(0, 500)}`));
			}
		});
	});
}

function readOutcome(reply: string): Outcome {
	const json = reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1);
	try {
		const parsed = JSON.parse(json) as {reached: boolean; notes: Note[]};
		if (typeof parsed.reached === 'boolean' && Array.isArray(parsed.notes)) return {kind: 'reported', reached: parsed.reached, notes: parsed.notes};
	} catch {}
	return {kind: 'unreadable', reply};
}

function reportText(reply: Reply, outcome: Outcome, checks: {behaviour: string; passed: boolean}[], taken: number): string {
	const usage = reply.usage ?? {};
	const shot = (action: number) => `screenshots/${String(action).padStart(2, '0')}.jpg`;
	const lines = [
		`# Story: ${story!.name}`,
		'',
		`> ${story!.goal}`,
		'',
		`## Checks: ${checks.filter(c => c.passed).length} of ${checks.length} passed`,
		'',
		...checks.map(c => `- ${c.passed ? 'Passed' : 'Failed'}: ${c.behaviour}`),
		'',
		'## Run',
		'',
		`- Actions: ${taken} of ${actions}`,
		`- The agent says it ${outcome.kind === 'reported' ? (outcome.reached ? 'reached the goal' : 'did not reach the goal') : 'gave no readable report'}`,
		`- Tokens: ${usage.input_tokens ?? 0} input, ${usage.cache_creation_input_tokens ?? 0} written to cache, ${usage.cache_read_input_tokens ?? 0} read from cache, ${usage.output_tokens ?? 0} output`,
		`- Cost: $${(reply.total_cost_usd ?? 0).toFixed(2)}${reply.is_error ? ` (ended early: ${reply.subtype})` : ''}`,
		'',
		'## Notes',
		'',
	];
	if (outcome.kind === 'unreadable') lines.push('The agent replied:', '', '```', outcome.reply, '```');
	else if (!outcome.notes.length) lines.push('None.');
	else for (const note of outcome.notes) lines.push(`### Action ${note.action}, ${note.kind}`, '', note.note, '', `![Action ${note.action}](${shot(note.action)})`, '');
	return `${lines.join('\n')}\n`;
}
