// Runs stories: each on a fresh Instance on the stories' clock, used by a
// fresh agent that knows nothing about todos through test/usability/browser.ts,
// at laptop and phone size. Each behaviour is then checked against the data,
// and any behaviour a story did not get right is tried again as a short goal
// of its own. One report for the whole run goes to .scratch/todos/usability/,
// which stays on this laptop.
//
//   npm run usability -- core              every core story, at both sizes
//   npm run usability -- birthday          one story, at both sizes
//   npm run usability -- birthday phone    one story, at one size

import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {startInstance} from '../instance.js';
import {birthday} from './stories/birthday.js';
import {findingThingsAgain} from './stories/finding.js';
import {clearingTheInbox} from './stories/inbox.js';
import {clock, read, type Behaviour, type Goal, type Story} from './story.js';

const stories: Story[] = [birthday, clearingTheInbox, findingThingsAgain];
const sizes = ['laptop', 'phone'] as const;
type Size = (typeof sizes)[number];

// Sonnet, because a weaker model's confusion is often its own, and a stronger
// one works past what would confuse a person.
const model = 'claude-sonnet-5-5';
// A story covers several behaviours, and a goal tried alone covers one.
const storyActions = 40;
const aloneActions = 25;
// A stuck agent stops here at the latest, whatever it costs.
const budgetUsd = 3;
// How many agents run at once.
const together = 3;

const instructions = (actions: number) => `You are trying a to-do list app in a web browser for the first time. You have never seen it and know nothing about how it works. Today is ${clock.toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'})}.

You see the screen only through screenshots, and you act through your tools. Every tool call is one action and gives you a screenshot of the result. Take one action at a time and look at its screenshot before the next. You have at most ${actions} actions. Start by looking at the screen.

Do the task you are given the way a new user would, by working out from the screen what to do. While you work, notice everything a new user would find hard: anything you could not find, had to guess, did wrong at first or did not understand, and anything that looks broken, such as overlapping or cut-off text, something in the wrong place, or something that did not respond.

When you have finished, are stuck, or run out of actions, stop and reply with only a JSON object, with no other text:
{"reached": true or false, "notes": [{"action": <the number of the action it happened at>, "kind": "confusing" or "broken", "note": "<what happened and what you expected, in one or two sentences>"}]}
Give an empty list of notes if nothing was hard. Do not describe what went well.`;

type Note = {action: number; kind: 'confusing' | 'broken'; note: string};
type Outcome = {kind: 'reported'; reached: boolean; notes: Note[]} | {kind: 'unreadable'; reply: string};
type Usage = {input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number};
type Reply = {result?: string; usage?: Usage; total_cost_usd?: number; is_error?: boolean; subtype?: string};
type Check = {behaviour: string; passed: boolean};
// One agent's go at a goal, with its screenshots in `folder` beside the report.
type Attempt = {title: string; folder: string; checks: Check[]; outcome: Outcome; reply: Reply; taken: number; actions: number};

const [name = '', only] = process.argv.slice(2);
const chosen = name === 'core' ? stories.filter(s => s.core) : stories.filter(s => s.name === name);
if (!chosen.length) throw new Error(`Name a story or core: ${stories.map(s => s.name).join(', ')}`);
if (only && !sizes.includes(only as Size)) throw new Error(`The size is ${sizes.join(' or ')}`);
const runSizes: readonly Size[] = only ? [only as Size] : sizes;

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const report = resolve('.scratch/todos/usability', `${stamp}-${name}`);
mkdirSync(report, {recursive: true});

const runs = chosen.flatMap(story => runSizes.map(size => ({story, size})));
const results = await pool(runs, async ({story, size}) => {
	const whole = await attempt(`${story.name}, ${size}`, `${story.name}-${size}`, story, story.behaviours, size, storyActions);
	const retries: Attempt[] = [];
	for (const [i, behaviour] of story.behaviours.entries()) {
		if (whole.checks[i]!.passed) continue;
		retries.push(await attempt(`${behaviour.name} (alone), ${size}`, `${story.name}-${size}-alone-${i + 1}`, behaviour.alone, [behaviour], size, aloneActions));
	}
	return {story, size, whole, retries};
});
writeFileSync(join(report, 'report.md'), reportText(results));
for (const r of results) console.log(`${r.story.name}, ${r.size}: ${passed(r.whole.checks)} of ${r.whole.checks.length} checks passed, ${passedRetries(r.retries)} of ${r.retries.length} retries passed`);
console.log(`Report: ${join(report, 'report.md')}`);

// Runs at most `together` of the jobs at once, keeping their order.
async function pool<T, R>(jobs: T[], run: (job: T) => Promise<R>): Promise<R[]> {
	const out: R[] = new Array(jobs.length);
	let next = 0;
	const worker = async () => {
		while (next < jobs.length) {
			const i = next++;
			out[i] = await run(jobs[i]!);
		}
	};
	await Promise.all(Array.from({length: Math.min(together, jobs.length)}, worker));
	return out;
}

async function attempt(title: string, folder: string, goal: Goal, behaviours: Behaviour[], size: Size, actions: number): Promise<Attempt> {
	const began = Date.now();
	const instance = await startInstance(() => new Date(clock.getTime() + (Date.now() - began)));
	const shots = join(report, folder);
	// The agent works in an empty folder outside the repo, so nothing around
	// it says what the app is.
	const work = mkdtempSync(join(tmpdir(), 'story-'));
	try {
		await goal.seed(instance.client);
		writeFileSync(
			join(work, 'mcp.json'),
			JSON.stringify({
				mcpServers: {
					browser: {
						command: process.execPath,
						// tsx is found from the repo, as the agent's folder has no node_modules.
						args: ['--import', import.meta.resolve('tsx'), resolve(import.meta.dirname, 'browser.ts')],
						env: {TODOS_STORY_URL: instance.url, TODOS_STORY_SIZE: size, TODOS_STORY_CLOCK: String(clock.getTime()), TODOS_STORY_SHOTS: shots, TODOS_STORY_ACTIONS: String(actions)},
					},
				},
			}),
		);
		const reply = await agent(goal.goal, work, actions);
		const data = await read(instance.client);
		const checks = behaviours.map(b => ({behaviour: b.name, passed: b.check(data)}));
		return {title, folder, checks, outcome: readOutcome(reply.result ?? ''), reply, taken: existsSync(shots) ? readdirSync(shots).length : 0, actions};
	} finally {
		await instance.stop();
		rmSync(work, {recursive: true, force: true});
	}
}

// A fresh Claude with no settings, skills, CLAUDE.md or MCP servers of its
// own, whose only tools are the browser's.
function agent(goal: string, work: string, actions: number): Promise<Reply> {
	const args = [
		'-p',
		goal,
		'--model',
		model,
		'--system-prompt',
		instructions(actions),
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

function passed(checks: Check[]): number {
	return checks.filter(c => c.passed).length;
}

function passedRetries(retries: Attempt[]): number {
	return retries.filter(a => a.checks[0]!.passed).length;
}

function attemptText(a: Attempt): string[] {
	const usage = a.reply.usage ?? {};
	const lines = [
		`### ${a.title}: ${passed(a.checks)} of ${a.checks.length} checks passed`,
		'',
		...a.checks.map(c => `- ${c.passed ? 'Passed' : 'Failed'}: ${c.behaviour}`),
		'',
		`Actions: ${a.taken} of ${a.actions}. The agent says it ${a.outcome.kind === 'reported' ? (a.outcome.reached ? 'reached the goal' : 'did not reach the goal') : 'gave no readable report'}. Tokens: ${usage.input_tokens ?? 0} input, ${usage.cache_creation_input_tokens ?? 0} written to cache, ${usage.cache_read_input_tokens ?? 0} read from cache, ${usage.output_tokens ?? 0} output. Cost: $${(a.reply.total_cost_usd ?? 0).toFixed(2)}${a.reply.is_error ? ` (ended early: ${a.reply.subtype})` : ''}.`,
		'',
	];
	if (a.outcome.kind === 'unreadable') lines.push('The agent replied:', '', '```', a.outcome.reply, '```');
	else for (const note of a.outcome.notes) lines.push(`- **Action ${note.action}, ${note.kind}:** ${note.note} ([screenshot](${a.folder}/${String(note.action).padStart(2, '0')}.jpg))`);
	return [...lines, ''];
}

function reportText(results: {story: Story; size: Size; whole: Attempt; retries: Attempt[]}[]): string {
	const all = results.flatMap(r => [r.whole, ...r.retries]);
	const cost = all.reduce((sum, a) => sum + (a.reply.total_cost_usd ?? 0), 0);
	const lines = [
		`# Usability run: ${name}`,
		'',
		`${results.length} story runs and ${all.length - results.length} retries, $${cost.toFixed(2)} in all.`,
		'',
		'| Story | Size | Checks passed | Retries passed |',
		'| --- | --- | --- | --- |',
		...results.map(r => `| ${r.story.name} | ${r.size} | ${passed(r.whole.checks)} of ${r.whole.checks.length} | ${passedRetries(r.retries)} of ${r.retries.length} |`),
		'',
	];
	for (const r of results) lines.push(`## ${r.story.name}, ${r.size}`, '', `> ${r.story.goal}`, '', ...attemptText(r.whole), ...r.retries.flatMap(attemptText));
	return `${lines.join('\n')}\n`;
}
