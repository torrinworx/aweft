// What one element with many children costs on a server render (design 344).
//
// A `<ul>` holding N themed `<li>`, given to `ui`'s `h` the two ways it takes children: as the
// rest arguments and as the `children` prop. A render that is linear in N takes about twice as
// long at 200,000 as at 100,000. A spread of 150,000 or so values into one call is past what the
// engine's stack holds, whatever `h` does, so the rest arguments stop at 100,000. A size that
// throws prints `throws`.
//
// Run: node --conditions=aweft-source --import @aweftjs/build/loader bench/children.ts

import { context, h, render } from '@aweftjs/ui';

const RUNS = 3;

const items = (count: number): unknown[] =>
	Array.from({ length: count }, (_, at) => h('li', { theme: 'markdown_item' }, String(at)));

const WAYS: readonly (readonly [string, readonly number[], (count: number) => unknown])[] = [
	['as the rest arguments', [10_000, 50_000, 100_000], (count) => h('ul', { theme: 'markdown_list' }, ...items(count))],
	['as the `children` prop', [10_000, 50_000, 100_000, 200_000], (count) => h('ul', { theme: 'markdown_list', children: items(count) })],
];

const time = async (make: () => unknown): Promise<number> => {
	let best = Infinity;
	for (let run = 0; run < RUNS; run += 1) {
		const start = performance.now();
		try {
			await render(make(), { context: context() });
		} catch {
			return NaN;
		}
		best = Math.min(best, performance.now() - start);
	}
	return best;
};

await time(() => h('ul', { theme: 'markdown_list' }, ...items(1_000)));

const cell = (text: string, width: number): string => text.padStart(width);
const shown = (ms: number | undefined): string => (ms === undefined ? '' : Number.isNaN(ms) ? 'throws' : ms.toFixed(1));
console.log(`${'children'.padEnd(28)}${['10k', '50k', '100k', '200k'].map((size) => cell(`${size} ms`, 11)).join('')}`);
for (const [name, sizes, make] of WAYS) {
	const times: number[] = [];
	for (const size of sizes) times.push(await time(() => make(size)));
	console.log(`${name.padEnd(28)}${[0, 1, 2, 3].map((at) => cell(shown(times[at]), 11)).join('')}`);
}
