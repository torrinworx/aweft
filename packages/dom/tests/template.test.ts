// The hoisted template, driven directly rather than through the transform that emits it.
//
// The expectations are written from what the equivalent `h` calls do, which is the contract: an
// instance is what `h` would have returned for the same subtree (designs 089, 093, 094).

import test from 'node:test';
import assert from 'node:assert/strict';

import { mutable } from '@aweftjs/core';

import { createDocument, h, hydrate, joined, mount, parseHtml, render, template, toHtml } from '../src/index.ts';
import type { LightDocument, LightElement } from '../src/index.ts';

/**
 * The light tree, counting what it was asked to make through `createElement`. Cloning goes around
 * the factory, as it does in a browser, so the count says how many elements were built rather
 * than copied. The light tree clones on its own since design 099, so nothing here writes a second
 * `cloneNode` for the template's clone path to run on.
 */
const countingDocument = (made: { count: number } = { count: 0 }): LightDocument => {
	const document = createDocument();
	const element = document.createElement.bind(document);
	document.createElement = (tag: string): LightElement => {
		made.count += 1;
		return element(tag);
	};
	return document;
};

const markupOf = (item: unknown, make: () => LightDocument = createDocument): string => {
	const document = make();
	mount(document.body, item);
	return toHtml(document.body);
};

const row = template(
	['tr', { class: 'row' }, ['td', { class: 'a' }], ['td', { class: 'b' }, ['span', null, 'fixed']]],
	[['child', [0], -1], ['props', [1, 0]]],
);

test('an instance is the same tree the equivalent h calls make', () => {
	for (const make of [createDocument, countingDocument]) {
		const built = markupOf(row(['one', { title: 'here' }]), make);
		const written = markupOf(
			h('tr', { class: 'row' },
				h('td', { class: 'a' }, 'one'),
				h('td', { class: 'b' }, h('span', { title: 'here' }, 'fixed'))),
			make,
		);
		assert.equal(built, written);
	}
});

test('an instance with nothing reactive in it is the element itself, as h answers', () => {
	const plain = template(['p', { class: 'x' }, 'body'], []);
	const instance = plain([]) as LightElement;
	assert.equal(instance.nodeType, 1);
	assert.equal(instance.localName, 'p');
	assert.equal(toHtml(instance), '<p class="x">body</p>');
});

test('the prototype belongs to the document, not to the module', () => {
	const first = countingDocument();
	const second = countingDocument();
	const App = () => row(['x', null]);
	mount(first.body, h(App));
	mount(second.body, h(App));
	assert.equal(first.body.firstChild!.ownerDocument, first);
	assert.equal(second.body.firstChild!.ownerDocument, second);
});

test('a reactive part anywhere inside reaches mount as one bound value', () => {
	const label = mutable('first');
	const tone = mutable('warm');
	const item = template(
		['div', { class: 'card' }, ['h1', null], ['p', null, 'static']],
		[['child', [0], -1], ['props', [1]], ['props', []]],
	)([label, { class: tone }, { $title: 'set' }]);

	const document = createDocument();
	mount(document.body, item);
	assert.equal(toHtml(document.body), '<body><div class="card"><h1>first</h1><p class="warm">static</p></div></body>');
	label.set('second');
	tone.set('cool');
	assert.equal(toHtml(document.body), '<body><div class="card"><h1>second</h1><p class="cool">static</p></div></body>');
});

test('a varying child that is a node, a primitive or null lands where h puts it', () => {
	const gaps = template(['p', null, ['i', null, 'mid'], 'tail'], [
		['child', [], 0], ['child', [], 0], ['child', [], 1], ['child', [], -1],
	]);
	assert.equal(
		markupOf(gaps([h('b', {}, 'node'), 'text', null, 42])),
		markupOf(h('p', {}, h('b', {}, 'node'), 'text', h('i', {}, 'mid'), null, 'tail', 42)),
	);
});

test('a reactive child anchors on the node a later varying child put down', () => {
	const cell = mutable('first');
	const gap = template(['p', { class: 'g' }], [['child', [], -1], ['child', [], -1]]);
	assert.equal(
		markupOf(gap([cell, ' then plain'])),
		markupOf(h('p', { class: 'g' }, cell, ' then plain')),
	);
});

test('the prototype is built once per document and cloned after that', () => {
	// A page that made the prototype again per row would pay `h`'s cost per row, which is the whole
	// saving. Counting what the document was asked to make is how that is visible from outside.
	const made = { count: 0 };
	const document = countingDocument(made);

	const three = template(['ul', null, ['li', null, 'a'], ['li', null, 'b']], [['props', []]]);
	const App = () => [three([{ title: 'one' }]), three([{ title: 'two' }]), three([{ title: 'three' }])];
	mount(document.body, h(App));

	assert.equal(made.count, 3, 'three elements made: the prototype once, and nothing per instance');
	assert.equal(document.body.children.length, 3);
	assert.equal(document.body.children[2]!.getAttribute('title'), 'three');
});

// The light tree gained `cloneNode` with design 099, so a render clones like a browser does.
// What matters either way is that the markup is what the `h` calls this template replaced make.
test('rendering with no browser makes the markup the h calls it replaced make', async () => {
	const label = mutable('server');
	assert.equal(
		await render(row([label, { title: 'x' }])),
		await render(h('tr', { class: 'row' }, h('td', { class: 'a' }, label), h('td', { class: 'b' }, h('span', { title: 'x' }, 'fixed')))),
	);
});

test('a varying child that is undefined asserts, as h does', () => {
	const one = template(['p', null], [['child', [], -1]]);
	assert.throws(() => one([undefined]), /cannot mount undefined/);
});

test('an edit naming a node the template does not have asserts', () => {
	const bad = template(['p', null], [['props', [4]]]);
	assert.throws(() => bad([{ title: 'x' }]), /names a node the template does not have/);
});

test('one element\'s child edits are one run wherever the list puts them', () => {
	// The values arrive in the order the source evaluates them, so a nested element's own edits sit
	// between two of its parent's child edits. Both of the parent's are still one run, which is
	// what works out each varying child's anchor.
	const split = template(['p', null, ['i', null], 'tail'], [
		['child', [], 0], ['child', [0], -1], ['child', [], 1],
	]);
	assert.equal(
		markupOf(split(['head', 'inner', 'middle'])),
		markupOf(h('p', {}, 'head', h('i', {}, 'inner'), 'middle', 'tail')),
	);
});

test('an element\'s properties run after its children and after everything below it', () => {
	// `$textContent` rewrites what the children put there, so the order the values arrive in is not
	// the order they are applied in: the root's properties come first in the list and last onto the
	// tree (design 093).
	const wipe = template(['div', null, ['span', null]], [
		['props', []], ['props', [0]], ['child', [], -1],
	]);
	assert.equal(
		markupOf(wipe([{ $textContent: 'written' }, { class: 'gone' }, 'overwritten'])),
		markupOf(h('div', { $textContent: 'written' }, h('span', { class: 'gone' }), 'overwritten')),
	);
	assert.equal(markupOf(wipe([{ $textContent: 'written' }, { class: 'gone' }, 'overwritten'])), '<body><div>written</div></body>');
});

test('a properties edit takes an object', () => {
	const bad = template(['p', null], [['props', []]]);
	assert.throws(() => bad(['not an object']), /takes an object of properties/);
	assert.equal(toHtml(bad([null]) as LightElement), '<p></p>');
});

test('joined concatenates plain parts and derives when one part is a cell', () => {
	assert.equal(joined(['note ', 'warm', ' big']), 'note warm big');

	const tone = mutable('warm');
	const derived = joined(['note ', tone]) as { get(): unknown };
	assert.equal(derived.get(), 'note warm');
	tone.set('cool');
	assert.equal(derived.get(), 'note cool');
});

test('a path is resolved against the untouched instance, before anything is put in', () => {
	// This is the shape `h('ul', { class: 'u' }, plain, h('li', { class: 'x' }, cell))` compiles
	// to. The first step puts a child in front of the `li`, which moves the `li` from index 0 to
	// index 1. Resolve the second step's path when that step runs and it finds the new child
	// instead, and the `li` comes out empty.
	const both = template(['ul', { class: 'u' }, ['li', { class: 'x' }]], [['child', [], 0], ['child', [0], -1]]);
	for (const make of [createDocument, countingDocument]) {
		assert.equal(markupOf(both(['P', 'B']), make), '<body><ul class="u">P<li class="x">B</li></ul></body>');
	}
});

test('hydration adopts the server nodes, and an instance made outside the mount is inserted instead', async () => {
	// `hydrate` takes what makes the item, so a template instance a hydration will claim is
	// always built inside the hydrating mount, where `template` takes its build path and marks
	// every node (design 157). One made outside is the application's and is inserted whole.
	const plain = template(['p', { class: 'c' }, ['b', null, 'fixed']], []);
	const written = (): unknown => h('p', { class: 'c' }, h('b', {}, 'fixed'));

	const outsideAMount = (document: LightDocument): unknown => {
		const global = globalThis as { document?: unknown };
		global.document = document;
		try {
			return plain([]);
		} finally {
			delete global.document;
		}
	};

	for (const [where, maker] of [
		['written with h', written],
		['made from a template', (): unknown => plain([])],
	] as const) {
		const markup = await render(h(maker));
		const document = countingDocument();
		for (const node of parseHtml(markup, document)) document.body.appendChild(node as LightElement);
		const sent = document.body.children[0]!;
		hydrate(document.body, maker);
		assert.equal(document.body.children[0], sent, `${where}: the server node was not adopted`);
		assert.match(toHtml(document.body), /<p class="c"><b>fixed<\/b><\/p>/, where);
	}

	// An instance made before the call could claim nothing, so it is refused before anything is
	// inserted and the refusal says which form to hand `hydrate` instead.
	const markup = await render(h(written));
	const document = countingDocument();
	for (const node of parseHtml(markup, document)) document.body.appendChild(node as LightElement);
	const sent = document.body.children[0]!;
	const built = outsideAMount(document);
	assert.throws(() => hydrate(document.body, built), /hand hydrate what makes the item/);
	assert.equal(document.body.children.length, 1, 'nothing was inserted beside the server markup');
	assert.equal(document.body.children[0], sent, 'and the server node is the one still there');
});

test('a hoisted <svg> is an HTML element too, and says so as h does', () => {
	const said: string[] = [];
	const real = console.warn;
	console.warn = (...args: unknown[]): void => { said.push(args.map(String).join(' ')); };
	try {
		const icon = template(['svg', { viewBox: '0 0 10 10' }, ['path', { d: 'M0 0' }]], []);
		const one = icon([]) as LightElement;
		icon([]);
		assert.equal(one.namespaceURI, 'http://www.w3.org/1999/xhtml');
		assert.equal(said.length, 1, `once: ${said.join(' | ')}`);
		assert.match(said[0]!, /SVG namespace/);
	} finally {
		console.warn = real;
	}
});

// A bound child's signals were spread into the call that collects them, which threw past about
// 120,000 (design 344).
test('a hole takes a child holding 200,000 cells, more than a call takes as arguments', () => {
	const box = template(['div', null], [['child', [], -1]]);
	const markup = markupOf(box([h('p', { children: Array.from({ length: 200_000 }, () => mutable('a')) })]));
	assert.equal(markup, `<body><div><p>${'a'.repeat(200_000)}</p></div></body>`);
});
