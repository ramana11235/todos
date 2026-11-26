import {describe, expect, it} from 'vitest';
import {plainTitle, titleParts} from '../src/core/title.js';

const looks = (title: string) =>
	titleParts(title).map(p => [p.text, [p.bold && 'bold', p.italic && 'italic', p.code && 'code', p.link.kind === 'to' && p.link.url].filter(Boolean).join(' ')]);

describe("a Task's title as Markdown", () => {
	it('reads links, bold, italic and code, and leaves the rest as typed', () => {
		expect(looks('Read [the lease](https://example.com/lease) before **Friday**, *maybe* `npm ci`')).toEqual([
			['Read ', ''],
			['the lease', 'https://example.com/lease'],
			[' before ', ''],
			['Friday', 'bold'],
			[', ', ''],
			['maybe', 'italic'],
			[' ', ''],
			['npm ci', 'code'],
		]);
	});

	it('makes a bare web address a link', () => {
		expect(looks('See https://example.com/page')).toEqual([
			['See ', ''],
			['https://example.com/page', 'https://example.com/page'],
		]);
	});

	it('shows a link that would run code as its words only', () => {
		expect(looks('[Click](javascript:alert(1))')).toEqual([['Click', '']]);
	});

	it('shows Markdown a title does not support, and raw HTML, as typed', () => {
		expect(plainTitle('# Not a heading <b>bold</b> ~~struck~~ Tom & Jerry')).toBe('# Not a heading <b>bold</b> ~~struck~~ Tom & Jerry');
	});

	it('gives the plain words for places that cannot show Markdown', () => {
		expect(plainTitle('Read [the lease](https://example.com/lease) before **Friday**')).toBe('Read the lease before Friday');
		expect(plainTitle('Ring 0330 100 0548 - ask for **billing**')).toBe('Ring 0330 100 0548 - ask for billing');
	});
});
