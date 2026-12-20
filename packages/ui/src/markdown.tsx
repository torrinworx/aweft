// A markdown string as themed blocks, the inline syntax as modifiers (design 288), a figure and a
// nested list among the blocks (design 296), autolinks, bare URLs and escapes among the inline
// forms, any of which a page leaves out by name (design 341).
//
// The blocks are `markdown-blocks.ts`; this file turns each one into elements and runs the text
// through `Typography`, under a `TextModifiers` list that is the application's own modifiers
// followed by the markdown ones. What a modifier returns is rendered with no modifiers below it
// (design 181), so the ones that hold text run the list again over their own text.

import { type Mounter, mount } from '@aweftjs/dom';
import { mutable } from '@aweftjs/core';

import { assert } from './assert.ts';
import { Checkbox } from './checkbox.tsx';
import { elementFor } from './control.ts';
import { h } from './h.ts';
import { isSafeHref, linkWords, parseBlocks, toggled } from './markdown-blocks.ts';
import type { Align, Block, FigureBlock, ListBlock, ListItem } from './markdown-blocks.ts';
import { isSource, isWritable, through } from './source.ts';
import { MATCHES, TextModifiers, Typography, splitByModifiers } from './typography.tsx';
import type { TextModifier } from './typography.tsx';

/** What `Markdown` takes. Everything not named here goes to the element. */
export interface MarkdownProps {
	/** The markdown, a string or a cell holding one. A cell re-renders on change. */
	readonly source?: unknown;
	/** Modifiers run ahead of the markdown's own, so an application's patterns work inside it. Absent, the render's `TextModifiers` list. A cell is read when the component mounts. */
	readonly modifiers?: unknown;
	/** Inline rules left out, so what each would read is the characters written: `code`, `link` (`[text](href)`), `autolink` (`<https://...>`), `url` (a bare URL), `escape`, `bold`, `italic`. Absent, every rule runs. Read when the component mounts. */
	readonly without?: readonly ('code' | 'link' | 'autolink' | 'url' | 'escape' | 'bold' | 'italic')[];
	/** What a fenced block's body becomes. Absent, the text as it stands. */
	readonly code?: (text: string, language: string | null) => unknown;
	/** What a block becomes, in its place with nothing around it. `null` draws nothing, and `undefined` keeps the block as drawn here. */
	readonly block?: (block: Block) => unknown;
	/** Decorate this node instead of building one. */
	readonly element?: unknown;
	/** Extra theme segments, appended to this component's own. */
	readonly theme?: unknown;
	readonly [prop: string]: unknown;
}

type Rule = NonNullable<MarkdownProps['without']>[number];
const RULES: ReadonlySet<string> = new Set<Rule>(['code', 'link', 'autolink', 'url', 'escape', 'bold', 'italic']);

// The double form exists to hold a backtick, so one may sit inside it; the single form holds none.
const CODE_SPAN = /``(?:[^`\n]|`(?!`))+?``|`[^`\n]+`/g;
// A URL may hold one level of parentheses, as a wiki link does. An image is `!`, unless that `!`
// was escaped.
const LINK = /(?<!(?<!\\)!)\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g;
// An image inside a sentence, which stays the characters written (design 341). It is matched only
// so that nothing inside it is read: its address after `(` would otherwise be a bare URL.
const IMAGE = /!\[[^\]\n]*\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g;
// CommonMark's two forms: a scheme and no space or bracket, or an email address.
const AUTOLINK = /<[a-z][a-z0-9+.-]{1,31}:[^\s\u0000-\u001f<>]*>|<[\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*>/gi;
// The GitHub Flavored Markdown specification's extended autolink: after a space, `*`, `_`, `~`,
// `(` or nothing, and ending on a character a sentence does not end on. A trailing mark, a `)`
// with no `(` in the URL, and an entity at the end are the sentence's, so the URL is runs of marks
// each followed by more URL. An open `(` ends it, as the second implementation reads it.
const SOLID = String.raw`[^\s<?!.,:;*_'"~()&]|\([^\s<()]*\)|&(?![a-z0-9]+;)`;
const SOFT = String.raw`[?!.,:;*_'"~)]|&[a-z0-9]+;`;
const BARE_URL = new RegExp(String.raw`(?<![^\s*_~(])https?:\/\/(?=[a-z0-9])(?:(?:${SOFT})*(?:${SOLID}))+`, 'gi');
// CommonMark's ASCII punctuation.
const ESCAPE = /\\[!-/:-@[-`{-~]/g;
const BOLD_ITALIC = /(?<!\\)\*\*\*(?!\s)[^*\n]+?(?<![\s\\])\*\*\*|(?<![\w\\])___(?!\s)[^_\n]+?(?<![\s\\])___(?!\w)/g;
const BOLD = /(?<!\\)\*\*(?!\s)[^\n]+?(?<![\s\\])\*\*|(?<![\w\\])__(?!\s)[^\n]+?(?<![\s\\])__(?!\w)/g;
const ITALIC = /(?<![\w*\\])\*(?!\s)[^*\n]+?(?<![\s\\])\*(?![\w*])|(?<![\w_\\])_(?!\s)[^_\n]+?(?<![\s\\])_(?![\w_])/g;

const link = (href: string, children: unknown[]): unknown => h('a', { theme: 'markdown_link', href, children });

/**
 * What `text.matchAll(pattern)` answers, without trying a start an earlier failure already ruled
 * out (design 342).
 *
 * A form is what a match starts with and what it reads from there before it can fail: the words
 * of a link up to the next `]` or line end, a bold run to the end of its line. Every later start of
 * the same form before the end of that read reads up to the same place and goes on from it the same
 * way, so once one start fails, those fail too. The pattern alone tries each of them again, which
 * reads a line of `[` once per `[`.
 */
const once = (pattern: RegExp, forms: readonly (readonly [head: RegExp, run: RegExp])[]) => function* (text: string): Generator<RegExpExecArray> {
	const whole = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}y`);
	const heads = forms.map(([head]) => new RegExp(head.source, 'y'));
	const runs = forms.map(([, run]) => new RegExp(run.source, 'y'));
	const starts = new RegExp(forms.map(([head]) => head.source).join('|'), 'g');
	const failsTo = forms.map(() => 0);
	for (let start = starts.exec(text); start !== null; start = starts.exec(text)) {
		const at = start.index;
		starts.lastIndex = at + 1;
		const form = heads.findIndex((head) => { head.lastIndex = at; return head.test(text); });
		if (at < failsTo[form]!) continue;
		whole.lastIndex = at;
		const hit = whole.exec(text);
		if (hit !== null) {
			starts.lastIndex = whole.lastIndex;
			yield hit;
			continue;
		}
		runs[form]!.lastIndex = heads[form]!.lastIndex;
		runs[form]!.test(text);
		failsTo[form] = runs[form]!.lastIndex;
	}
};

// A link's start is a `[` not after an image's `!`, with a word in it; an image's is `![`. Either
// reads its words up to the first `]` or line end, the only place its `]` can be.
const LINK_MATCHES = once(LINK, [[/(?<!(?<!\\)!)\[(?=[^\]\n])/, /[^\]\n]*/]]);
const IMAGE_MATCHES = once(IMAGE, [[/!\[/, /[^\]\n]*/]]);
// Bold's two forms each look for their closing marks to the end of the line: a later opening of the
// same form finds no closing mark the earlier one did not already pass over.
const BOLD_MATCHES = once(BOLD, [[/(?<!\\)\*\*(?=\S)/, /[^\n]*/], [/(?<![\w\\])__(?=\S)/, /[^\n]*/]]);

/**
 * The markdown modifiers a page did not leave out, over a list that already holds the
 * application's own.
 *
 * Each one that holds text runs a list again over it, which is the whole list including itself:
 * the outer match has consumed its own delimiters, so the inner text cannot match it again at
 * the same place. A link's text runs a second list with no rule that makes a link, because an
 * `<a>` inside an `<a>` is not markup a browser keeps.
 */
const withMarkdown = (own: readonly TextModifier[], without: ReadonlySet<string>): TextModifier[] => {
	const build = (linkText: readonly TextModifier[] | null): TextModifier[] => {
		const list: TextModifier[] = [...own];
		const on = (rule: Rule): boolean => !without.has(rule);
		const inner = (text: string): unknown[] => splitByModifiers(text, list);
		list.push({ check: IMAGE, return: (match) => match, [MATCHES]: IMAGE_MATCHES });
		if (on('code')) list.push({
			check: CODE_SPAN,
			return: (match) => {
				const twin = match.startsWith('``');
				const text = twin ? match.slice(2, -2) : match.slice(1, -1);
				return h('code', { theme: 'markdown_inline' }, twin ? text.replace(/^ (.*) $/, '$1') : text);
			},
		});
		if (linkText !== null && on('link')) list.push({
			check: LINK,
			[MATCHES]: LINK_MATCHES,
			return: (match) => {
				const parts = /^\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)$/.exec(match)!;
				// An escape in the destination is undone first, so the check reads the address the
				// page will follow.
				const href = parts[2]!.replace(/\\([!-/:-@[-`{-~])/g, '$1');
				// Where it says, unless where it says is a scheme that runs something: then the
				// characters written, because a markdown string is not trusted to run script on a click.
				if (!isSafeHref(href)) return match;
				return link(href, splitByModifiers(parts[1]!, linkText));
			},
		});
		if (linkText !== null && on('autolink')) list.push({
			check: AUTOLINK,
			return: (match) => {
				const address = match.slice(1, -1);
				const href = /^[a-z][a-z0-9+.-]{1,31}:/i.test(address) ? address : `mailto:${address}`;
				return isSafeHref(href) ? link(href, [address]) : match;
			},
		});
		if (linkText !== null && on('url')) list.push({ check: BARE_URL, return: (match) => link(match, [match]) });
		if (on('escape')) list.push({ check: ESCAPE, return: (match) => match.slice(1) });
		// With one of the two left out, `***both***` is the characters written, rather than the
		// other rule taking two of the three marks and leaving a stray one.
		if (on('bold') || on('italic')) list.push({
			check: BOLD_ITALIC,
			return: (match) => (on('bold') && on('italic')
				? h('strong', { theme: 'markdown_bold' }, h('em', { theme: 'markdown_italic', children: inner(match.slice(3, -3)) }))
				: match),
		});
		if (on('bold')) list.push({
			check: BOLD,
			[MATCHES]: BOLD_MATCHES,
			return: (match) => h('strong', { theme: 'markdown_bold', children: inner(match.slice(2, -2)) }),
		});
		if (on('italic')) list.push({
			check: ITALIC,
			return: (match) => h('em', { theme: 'markdown_italic', children: inner(match.slice(1, -1)) }),
		});
		return list;
	};
	return build(build(null));
};

const alignSegment = (align: Align): string | null => (align === 'center' || align === 'right' ? align : null);

/** The words of an item with its marks dropped, for the box's name, and of a figure's alt text. */
const wordsOf = (text: string): string => linkWords(text)
	.replace(/[`*_]/g, '')
	.trim();

const defaultCode = (text: string): unknown => h('code', {}, text);

/**
 * A markdown string as themed blocks.
 *
 * Params:
 *   props: `source`, `modifiers`, `without`, `code`, `block`, `element`, `theme`, and anything
 *          else, which goes to the element
 *
 * Returns: a `<div>` on the `markdown` entry holding one element per block. A heading is a
 * `Typography` `h1` to `h6` on `markdown_heading` with an `id` in GitHub's scheme; a paragraph
 * is `p1` on `markdown_paragraph`; a fenced block is a `<pre>` on `markdown_code` with the
 * language on `data-language`, holding what `code` answers; a list is a `<ul>` or `<ol>` on
 * `markdown_list` of `<li>` on `markdown_item`, a task item with a `Checkbox` that follows the
 * source and writes it back when the source is a writable cell, an indented item a child list
 * inside the `<li>` with the `nested` segment, three levels deep; a table is a `<table>` on
 * `markdown_tabular` in the `table_scroll` box with the `table_*` parts; a blockquote is on
 * `markdown_quote`; a rule is an `<hr>` on `markdown_rule`; a paragraph that is one image line,
 * `![alt](src)` or `![alt](src =WxH)`, is a `<figure>` on `markdown_figure` holding an `<img>` on
 * `markdown_image`, or a `<video controls>` on `markdown_video` when the source ends in `.mp4`,
 * `.webm` or `.mov`, with `width` and `height` when written, and a `<figcaption>` holding `p2`
 * on `markdown_caption` when the alt text is not empty.
 *
 * Inline, a code span is `<code>` on `markdown_inline`, bold `<strong>` on `markdown_bold`,
 * italic `<em>` on `markdown_italic`, a link `<a>` on `markdown_link` with the `href` as
 * written, unless its scheme is not `http`, `https`, `mailto` or `tel`, in which case the link
 * is text. An autolink, `<https://...>` or `<someone@example.com>`, and a bare `http` or `https`
 * URL after a space, `*`, `_`, `~` or `(` are links on the same entry with the same check, a bare
 * URL without the punctuation that ends a sentence. A backslash before an ASCII punctuation mark
 * prints the mark. Each is a modifier in the render's `TextModifiers` shape, listed after
 * `modifiers`, so an application's own patterns run inside markdown, and `without` leaves any of
 * them out by name (design 341). A fourth list level, an image inside a sentence or whose source's
 * scheme would run something, a footnote, an HTML tag, a `www.` address and a bare email address
 * are text, as written.
 *
 * `block` is handed each block `parseBlocks` reads, in order, and what it returns is put in that
 * block's place with no element around it, under the same modifiers. `null` draws nothing there,
 * `undefined` keeps the block as drawn here, and `code` still draws a fenced block `block` left
 * alone (design 314).
 *
 * Throws: the assert for a `source` that is neither a string, a number nor a cell holding one,
 * and for a `without` that is not a list of the seven rule names.
 *
 * Example:
 *   <Markdown source={readme} />
 *   <Markdown source={note} modifiers={[{ check: /@\w+/g, return: (who) => <Mention name={who} /> }]} />
 *   <Markdown source={comment} without={['link']} />
 *   <Markdown source={doc} code={(text, language) => <Highlighted text={text} language={language} />} />
 *   <Markdown source={post} block={(held) => held.kind === 'code' && held.language === 'scene' ? <Scene text={held.text} /> : undefined} />
 */
export const Markdown = (props: MarkdownProps): Mounter => (elem, _item, before, context) => {
	const { source, modifiers, without = [], code, block: pageBlock, element, theme, ...rest } = props;
	assert(Array.isArray(without) && without.every((rule) => RULES.has(rule)),
		`Markdown's without names rules from ${[...RULES].join(', ')}, and ${JSON.stringify(without)} is not a list of those; name the rules to leave out`);
	const own = modifiers === undefined || modifiers === null
		? TextModifiers.read(context)
		: (isSource(modifiers) ? modifiers.get() : modifiers) as readonly TextModifier[];
	const list = withMarkdown(own, new Set(without));
	const renderCode = code ?? defaultCode;

	const listOf = (held: ListBlock, nested: boolean): unknown => h(held.ordered ? 'ol' : 'ul', {
		theme: ['markdown_list', held.ordered ? 'ordered' : null, nested ? 'nested' : null],
		start: held.ordered && held.start !== 1 ? held.start : undefined,
		children: held.items.map(item),
	});

	const item = (held: ListItem): unknown => {
		const children = held.children.map((child) => listOf(child, true));
		if (held.task === null) {
			return h('li', { theme: 'markdown_item', children: [h(Typography, { type: 'p1', label: held.text }), ...children] });
		}
		const done = mutable(held.task === 'done');
		const writable = isWritable(source);
		return h('li', { theme: ['markdown_item', 'task'], children: [
			h(Checkbox, {
				value: done,
				disabled: !writable,
				'aria-label': wordsOf(held.text),
				onChange: (next: boolean) => {
					if (writable) source.set(toggled(String(source.get() ?? ''), held.line, next));
				},
			}),
			h(Typography, { type: 'p1', label: held.text }),
			...children,
		] });
	};

	const figure = (held: FigureBlock): unknown => {
		const size = { width: held.width ?? undefined, height: held.height ?? undefined };
		const media = held.media === 'video'
			? h('video', { theme: 'markdown_video', controls: true, src: held.src, ...size })
			: h('img', { theme: 'markdown_image', src: held.src, alt: wordsOf(held.alt), ...size });
		return h('figure', { theme: 'markdown_figure' },
			media,
			held.alt === '' ? null : h('figcaption', {}, h(Typography, { type: 'p2', theme: 'markdown_caption', label: held.alt })));
	};

	const block = (held: Block): unknown => {
		switch (held.kind) {
			case 'heading':
				return h(Typography, { type: `h${String(held.level)}`, theme: 'markdown_heading', id: held.id, label: held.text });
			case 'paragraph':
				return h(Typography, { type: 'p1', theme: 'markdown_paragraph', label: held.text });
			case 'code':
				// Focusable, because a block that scrolls sideways and cannot be focused is unreachable
				// from a keyboard, as the table's scroll box is.
				return h('pre', { theme: 'markdown_code', tabindex: '0', 'data-language': held.language ?? undefined }, renderCode(held.text, held.language));
			case 'list':
				return listOf(held, false);
			case 'figure':
				return figure(held);
			case 'table':
				return h('div', { theme: 'table_scroll', tabindex: '0' },
					h('table', { theme: ['table', 'markdown_tabular'] },
						h('thead', { theme: 'table_head' },
							h('tr', { children: held.header.map((cell, at) =>
								h('th', { theme: ['table_heading', alignSegment(held.align[at] ?? null)], scope: 'col' },
									h(Typography, { type: 'sm_inline', label: cell }))) })),
						h('tbody', { children: held.rows.map((row) =>
							h('tr', { theme: 'table_line', children: row.map((cell, at) =>
								h('td', { theme: ['table_cell', alignSegment(held.align[at] ?? null)] },
									h(Typography, { type: 'sm_inline', label: cell }))) })) })));
			case 'quote':
				return h('blockquote', { theme: 'markdown_quote' }, h(Typography, { type: 'p1', label: held.text }));
			case 'rule':
				return h('hr', { theme: 'markdown_rule' });
		}
	};

	const drawn = (held: Block): unknown => {
		const replaced = pageBlock?.(held);
		return replaced === undefined ? block(held) : replaced;
	};

	const node = h(
		element === null || element === undefined ? 'div' : elementFor(element),
		{ ...rest, theme: ['markdown', theme] },
		through(source, (text) => {
			assert(text === null || text === undefined || typeof text === 'string' || typeof text === 'number',
				`Markdown source must be a string, or a cell holding one, and this one is ${typeof text}; hand it the markdown text`);
			return h(TextModifiers, { value: list, children: parseBlocks(String(text ?? '')).map(drawn) });
		}),
	);
	return mount(elem, node, before, context);
};
