import {Lexer, type Token} from 'marked';

// A Task's title is one line of Markdown: links, bold, italic and code, and
// a bare web address is a link too. Anything else, such as a heading's # or
// raw HTML, shows as the characters typed.
export type TitlePart = {text: string; bold: boolean; italic: boolean; code: boolean; link: {kind: 'none'} | {kind: 'to'; url: string}};

// Only links that open a page or an email; a javascript: link would run code.
const safe = (href: string) => /^(https?:|mailto:)/i.test(href.trim());

type Style = Omit<TitlePart, 'text'>;
const plain: Style = {bold: false, italic: false, code: false, link: {kind: 'none'}};

function parts(tokens: Token[], style: Style): TitlePart[] {
	return tokens.flatMap((token): TitlePart[] => {
		const inner = 'tokens' in token && token.tokens?.length ? token.tokens : undefined;
		if (token.type === 'strong') return parts(inner ?? [], {...style, bold: true});
		if (token.type === 'em') return parts(inner ?? [], {...style, italic: true});
		if (token.type === 'codespan') return [{...style, code: true, text: token.text}];
		if (token.type === 'link') return safe(token.href) ? parts(inner ?? [{type: 'text', raw: token.text, text: token.text}], {...style, link: {kind: 'to', url: token.href}}) : parts(inner ?? [], style);
		if (token.type === 'text' || token.type === 'escape') return inner ? parts(inner, style) : [{...style, text: token.text}];
		return [{...style, text: token.raw}];
	});
}

// The title in runs that share one look, in order.
export const titleParts = (title: string): TitlePart[] => parts(Lexer.lexInline(title, {gfm: true}), plain);

// The title as plain words, for places that cannot show Markdown, such as a
// notification: a link as its words and bold as plain text.
export const plainTitle = (title: string): string =>
	titleParts(title)
		.map(part => part.text)
		.join('');
