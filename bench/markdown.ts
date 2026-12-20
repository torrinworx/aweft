// What `Markdown` costs on a server render as its text grows, on the shapes that read a line to its
// end from every start (design 342).
//
// Each shape is a text an untrusted writer could hand a page: a member's article, a comment. A
// rule that is linear in the text takes about twice as long at 100,000 characters as at 50,000;
// one that reads to the end from every start takes about four times as long. The last column is
// that ratio.
//
// Run: node --conditions=aweft-source --import @aweftjs/build/loader bench/markdown.ts [shape]

import { Markdown, context, h, render } from '@aweftjs/ui';

const SIZES = [10_000, 50_000, 100_000];
const RUNS = 3;

/** A unit repeated to `size` characters, with `head` in front and `tail` behind. */
const repeated = (unit: string, head = '', tail = '') => (size: number): string =>
	head + unit.repeat(Math.max(1, Math.floor((size - head.length - tail.length) / unit.length))) + tail;

const SHAPES: readonly (readonly [string, (size: number) => string])[] = [
	['spaces then a letter', repeated(' ', '', 'a')],
	['a word, spaces, a word', repeated(' ', 'a', 'b')],
	['`**a ` repeated', repeated('**a ')],
	['`__a ` repeated', repeated('__a ')],
	['`![a` repeated', repeated('![a')],
	['`[` repeated', repeated('[')],
	['`[a` repeated', repeated('[a')],
	['`[a](b "` repeated', repeated('[a](b "')],
	['a link to control characters', repeated('\u0001', '[a](', 'x)')],
	['a heading, spaces, a word', repeated(' ', '# a', 'b')],
	['a heading of `[`', repeated('[', '# ')],
	['a heading of `[a](`', repeated('[a](', '# ')],
	['a task of `[`', repeated('[', '- [ ] ')],
	['a figure caption of `[a](`', repeated('[a](', '![', '](x)')],
	['a table row, then spaces', repeated(' ', 'a|b\n', 'x')],
	['a delimiter, then spaces', repeated(' ', 'a|b\n|-', 'x')],
	['an item, spaces, a line separator', repeated(' ', '- ', 'a\u2028')],
	['`*a ` repeated', repeated('*a ')],
	['`***a ` repeated', repeated('***a ')],
	['``` `` ``` then letters', repeated('a', '``')],
	['`<a` repeated', repeated('<a')],
	['`<a@b.` repeated', repeated('<a@b.')],
	['a URL of `a.`', repeated('a.', 'https://')],
	['`\\` repeated', repeated('\\')],
];

const only = process.argv[2];
const time = async (source: string): Promise<number> => {
	let best = Infinity;
	for (let run = 0; run < RUNS; run += 1) {
		const start = performance.now();
		await render(h(Markdown, { source }), { context: context() });
		best = Math.min(best, performance.now() - start);
	}
	return best;
};

// Warm the renderer once, so the first shape does not pay for compiling it.
await time(repeated('a ')(10_000));

const cell = (text: string, width: number): string => text.padStart(width);
console.log(`${'shape'.padEnd(40)}${SIZES.map((size) => cell(`${String(size / 1000)}k ms`, 11)).join('')}${cell('100k/50k', 10)}`);
for (const [name, make] of SHAPES) {
	if (only !== undefined && !name.includes(only)) continue;
	const times: number[] = [];
	for (const size of SIZES) times.push(await time(make(size)));
	const ratio = times[2]! / times[1]!;
	console.log(`${name.padEnd(40)}${times.map((ms) => cell(ms.toFixed(1), 11)).join('')}${cell(ratio.toFixed(1), 10)}`);
}
