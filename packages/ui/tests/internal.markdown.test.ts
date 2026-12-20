// `Markdown`'s patterns read a text once and still read what they read before (design 342).
// White-box: the patterns that replaced slower ones are compared with the ones they replaced, and
// the rules that answer their own matches with their pattern's own `matchAll`, on seeded random
// text over the characters each reads. The expected value is always the old pattern or the engine's
// `matchAll`, never the code under test.

import test from 'node:test';
import assert from 'node:assert/strict';

import { randomBelow, randomFrom } from '@aweftjs/testing';
import { type Mounter, mount } from '@aweftjs/dom';
import { Markdown, TextModifiers, context, h, render } from '@aweftjs/ui';
import type { TextModifier } from '@aweftjs/ui';

import { CLOSING, DELIMITER, HARD_BREAK, HEADING, ITEM, linkWords } from '../src/markdown-blocks.ts';
import { MATCHES } from '../src/typography.tsx';

const SEEDS = 40;
const CASES = 500;

/** Seeded strings of up to `length` characters drawn from `alphabet`. */
const strings = function* (alphabet: readonly string[], length: number): Generator<[seed: number, text: string]> {
	for (let seed = 1; seed <= SEEDS; seed += 1) {
		const random = randomFrom(seed);
		for (let at = 0; at < CASES; at += 1) {
			let text = '';
			const size = randomBelow(random, length + 1);
			for (let char = 0; char < size; char += 1) text += alphabet[randomBelow(random, alphabet.length)]!;
			yield [seed, text];
		}
	}
};

const SPACES = [' ', ' ', '\t', '\u2028', '\u00a0'];

test('the heading line reads the same level and text as the pattern it replaced', () => {
	const old = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*$/;
	let read = 0;
	for (const [seed, text] of strings(['#', '#', 'a', 'b', ...SPACES, '\r'], 14)) {
		const before = old.exec(text);
		const after = HEADING.exec(text);
		assert.equal(after === null, before === null, `seed ${String(seed)}: ${JSON.stringify(text)}`);
		if (before !== null) {
			if ((before[2] ?? '') !== '') read += 1;
			assert.equal(after![1], before[1], `seed ${String(seed)}: ${JSON.stringify(text)}`);
			assert.equal(after![2] ?? '', before[2] ?? '', `seed ${String(seed)}: ${JSON.stringify(text)}`);
		}
	}
	assert.ok(read > 100, `the strings held ${String(read)} headings with text`);
});

test('a heading drops its closing run of # as the pattern it replaced did', () => {
	let dropped = 0;
	for (const [seed, text] of strings(['#', 'a', ...SPACES], 12)) {
		const before = text.replace(/\s+#+$/, '');
		if (before !== text) dropped += 1;
		assert.equal(text.replace(CLOSING, ''), before, `seed ${String(seed)}: ${JSON.stringify(text)}`);
	}
	assert.ok(dropped > 100, `the strings held ${String(dropped)} closing runs`);
});

test('a list item reads the same groups as the pattern it replaced', () => {
	const old = /^(\s*)([-+*]|\d{1,9}[.)])(\s+)(.*)$/;
	let items = 0;
	for (const [seed, text] of strings(['-', '*', '1', '.', ')', 'a', ...SPACES], 12)) {
		const before = old.exec(text)?.slice();
		if (before !== undefined) items += 1;
		assert.deepEqual(ITEM.exec(text)?.slice(), before, `seed ${String(seed)}: ${JSON.stringify(text)}`);
	}
	assert.ok(items > 100, `the strings held ${String(items)} items`);
});

test('a delimiter row is the same lines as the pattern it replaced read', () => {
	const old = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
	let rows = 0;
	for (const [seed, text] of strings(['|', '-', '-', ':', 'a', ...SPACES], 12)) {
		const before = old.test(text);
		if (before) rows += 1;
		assert.equal(DELIMITER.test(text), before, `seed ${String(seed)}: ${JSON.stringify(text)}`);
	}
	assert.ok(rows > 100, `the strings held ${String(rows)} delimiter rows, so the comparison read both answers`);
});

test('a hard break is the same lines as the pattern it replaced read', () => {
	let breaks = 0;
	for (const [seed, text] of strings(['a', ...SPACES], 6)) {
		const before = /\s{2,}$/.test(text);
		if (before) breaks += 1;
		assert.equal(HARD_BREAK.test(text), before, `seed ${String(seed)}: ${JSON.stringify(text)}`);
	}
	assert.ok(breaks > 100, `the strings held ${String(breaks)} hard breaks`);
});

test('a link in a heading id or a box name is its words, as the pattern it replaced read it', () => {
	let links = 0;
	for (const [seed, text] of strings(['[', ']', '(', ')', 'a', ' ', '\n'], 16)) {
		const before = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
		if (before !== text) links += 1;
		assert.equal(linkWords(text), before, `seed ${String(seed)}: ${JSON.stringify(text)}`);
	}
	assert.ok(links > 100, `the strings held ${String(links)} links`);
});

/** The list a `Typography` inside a `Markdown` reads, with every rule on. */
const markdownRules = async (): Promise<readonly TextModifier[]> => {
	let held: readonly TextModifier[] = [];
	const Read = (): Mounter => (elem, _item, before, own) => {
		held = TextModifiers.read(own);
		return mount(elem, null, before, own);
	};
	await render(h(Markdown, { source: 'x', block: () => h(Read) }), { context: context() });
	return held;
};

test('a rule that answers its own matches answers what its pattern\'s matchAll does', async () => {
	type Answering = TextModifier & { [MATCHES]?: (text: string) => Iterable<RegExpExecArray> };
	const answering = (await markdownRules() as readonly Answering[]).filter((rule) => rule[MATCHES] !== undefined);
	assert.equal(answering.length, 3, 'the link, the image inside a sentence and bold answer their own');
	// Pieces rather than characters, so the openings, closings and addresses the patterns need come
	// up often enough to match.
	const alphabet = ['[', ']', '[a]', '](', '(x)', ')', '(', '![', '![a]', '!', '\\', '**', '__', '*', '_', 'a', 'b', ' ', '\n', ' "', '"', 'x'];
	// A start that fails before a later one of the same form on the same line succeeds: the skip
	// must stop at the first `]`, and at the end of the line for bold.
	const named = ['[a] [b](x)', '![a] ![b](x)', '**a\n**b**', '__a\n__b__ c', '[a\n[b](x)'];
	const texts = [...named.map((text): [number, string] => [0, text]), ...strings(alphabet, 16)];
	for (const rule of answering) {
		let hits = 0;
		for (const [seed, text] of texts) {
			const expected = [...text.matchAll(rule.check as RegExp)].map((hit) => [hit.index, hit[0]]);
			hits += expected.length;
			assert.deepEqual([...rule[MATCHES]!(text)].map((hit) => [hit.index, hit[0]]), expected,
				`seed ${String(seed)}, ${String(rule.check)}: ${JSON.stringify(text)}`);
		}
		assert.ok(hits > 300, `${String(rule.check)} matched ${String(hits)} times, so the comparison read its matches as well as its misses`);
	}
});
