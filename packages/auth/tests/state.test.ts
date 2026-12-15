// auth/State: the user's state document, shared on their connection and let go of when it ends.

import test from 'node:test';
import assert from 'node:assert/strict';

import { atomic, createObject } from '@aweftjs/core';
import type { Accepting, GatedLink } from '@aweftjs/server';
import { createStore, memoryDriver } from '@aweftjs/store';
import type { Store } from '@aweftjs/store';
import { connect, inProcess } from '@aweftjs/sync';
import type { Refused } from '@aweftjs/sync';

import type { State } from '../src/modules/State.ts';

import { paths } from '../src/index.ts';
import { module, newStore, reasonOf, request, settle } from './helpers.ts';

const fakeLink = () => {
	const shares: { name: string; document: unknown; handlers: Accepting }[] = [];
	const link: GatedLink = {
		share: (name, document, handlers) => {
			shares.push({ name, document, handlers });
			return { document, ready: Promise.resolve(document), resync: () => {}, stop: () => {} } as never;
		},
	};
	return { link, shares };
};

test('a signed-in connection shares state:<user> from the store, and closes it at the end', async () => {
	const store = newStore();
	const { instance: state } = await module<State>('State', store);
	const { link, shares } = fakeLink();
	const end = await state.connection({ link, request: request('/ws'), context: { user: 'u_ada', session: 't' }, close: () => {} });

	assert.equal(shares.length, 1);
	assert.equal(shares[0]!.name, 'state');
	assert.deepEqual(shares[0]!.handlers.accept({ deltas: [] }), []);
	const held = await store.open('state:u_ada');
	assert.equal(held.root, shares[0]!.document, 'the shared document is the store\'s live one');
	(held.root as Record<string, unknown>).theme = 'dark';
	await store.settled(held);
	await store.close(held);

	await end();
	const reopened = await store.open('state:u_ada');
	assert.equal((reopened.root as Record<string, unknown>).theme, 'dark', 'what was written is what comes back');
	await store.close(reopened);
	await store.stop();
});

test('an anonymous connection reaching this private module is a loud error, not an empty state', async () => {
	const store = newStore();
	const { instance: state } = await module<State>('State', store);
	const { link, shares } = fakeLink();
	await assert.rejects(state.connection({ link, request: request('/ws'), context: { user: null, session: null }, close: () => {} }), /anonymous connection reached a private module/);
	assert.equal(shares.length, 0);
	await store.stop();
});

type Doc = Record<string, unknown>;

/** A page holding the person's state over a real link, and what was refused of its commits. */
const page = async (store: Store, config: Record<string, unknown> = {}) => {
	const { instance: state } = await module<State>('State', store, {}, config);
	const [near, far] = inProcess();
	const server = connect(near);
	const link: GatedLink = { share: (name, document, handlers) => server.share(name, document, handlers) };
	const end = await state.connection({ link, request: request('/ws'), context: { user: 'u_eve', session: 't' }, close: () => {} });
	const refused: string[] = [];
	const doc = await connect(far).share<Doc>('state', undefined, {
		refused: (report: Refused) => { refused.push(report.reasons.map((reason) => reason.code).join(' ')); },
	}).ready;
	return { doc, refused, end };
};

const stored = async (store: Store): Promise<Doc> => {
	const handle = await store.open('state:u_eve');
	await store.settled(handle);
	const held = { ...(handle.root as Doc) };
	await store.close(handle);
	return held;
};

// The store indexes its declared paths on every document (design 339). A page that wrote another
// person's `user`, `kind: 'visit'` and a `startedAt` into its own state was read as their visit.
test('a page may not write a key at the root that begins a path the store indexes', async () => {
	const store = createStore({ driver: memoryDriver(), declare: { ...paths, kind: ['kind'], startedAt: ['startedAt'], author: ['meta', 'author'] } });
	// A value a module wrote before, at a declared path.
	const handle = await store.open('state:u_eve');
	(handle.root as Doc).kind = 'written by a module';
	await store.settled(handle);
	await store.close(handle);

	const { doc, refused, end } = await page(store);
	assert.equal(doc.kind, 'written by a module');
	atomic(() => { doc.user = 'u_ada'; doc.startedAt = 1; });
	doc.meta = createObject<Doc>({ author: 'u_ada' });
	doc.theme = 'dark';
	doc.prefs = createObject<Doc>({ kind: 'compact', user: 'kept below the root' });
	await settle();
	assert.deepEqual(refused, ['declared', 'declared']);
	assert.deepEqual(Object.keys(await stored(store)).sort(), ['kind', 'prefs', 'theme']);
	assert.deepEqual(await store.find({ where: [{ field: 'user', op: 'eq', value: 'u_ada' }] }), [], 'nothing answers as the other person');

	// Taking a value at a declared path away is never refused.
	delete doc.kind;
	await settle();
	assert.deepEqual(refused, ['declared', 'declared']);
	assert.deepEqual(Object.keys(await stored(store)).sort(), ['prefs', 'theme']);
	await end();
	await store.stop();
});

test('a commit past the budget is refused, and one that only removes always lands', async () => {
	const store = newStore();
	const { doc, refused, end } = await page(store, { bytes: 3000 });
	doc.one = 'x'.repeat(1500);
	await settle();
	doc.two = 'y'.repeat(1500);
	await settle();
	assert.deepEqual(refused, ['too-large']);
	assert.deepEqual(Object.keys(await stored(store)), ['one']);

	// A module may put the document past the budget; the page can still empty it.
	const handle = await store.open('state:u_eve');
	(handle.root as Doc).big = 'z'.repeat(5000);
	await store.settled(handle);
	await store.close(handle);
	await settle();
	doc.small = 1;
	await settle();
	assert.deepEqual(refused, ['too-large', 'too-large']);
	atomic(() => { delete doc.one; delete doc.big; });
	await settle();
	// A refused commit stays on the page that made it (which end yields is the application's), so
	// the page writes a key the server never refused. The count of what was written since the last
	// measure still holds the big value, and the document is measured again once 100 ms have passed.
	await new Promise((done) => { setTimeout(done, 110); });
	doc.after = 2;
	await settle();
	assert.deepEqual(refused, ['too-large', 'too-large'], 'removing landed, and made room');
	assert.deepEqual(await stored(store), { after: 2 });
	await end();
	await store.stop();
});

// A page sending small commits to a document near its budget made every commit encode the whole
// document, which a free account could use to hold the server up.
test('between measures the bytes written are counted on top, and the document is measured again once the page has sent as much as it holds, or 100 ms on', async () => {
	const store = newStore();
	const module = async (write: (root: Doc) => void): Promise<void> => {
		const handle = await store.open('state:u_eve');
		write(handle.root as Doc);
		await store.settled(handle);
		await store.close(handle);
		await settle();
	};
	await module((root) => { root.base = 'a'.repeat(1500); });
	const { doc, refused, end } = await page(store, { bytes: 3000 });
	const churn = () => module((root) => { root.big = 'b'.repeat(2500); delete root.big; });
	await new Promise((done) => { setTimeout(done, 110); });
	await churn();
	doc.one = 'o'.repeat(300);
	await settle();
	assert.deepEqual(refused, [], 'the count passed the budget, the document was measured again, and it fits');

	await churn();
	doc.two = 't';
	await settle();
	assert.deepEqual(refused, ['too-large'], 'within 100 ms of a measure, and with less sent than the document holds, the count stands though the document would fit');

	await new Promise((done) => { setTimeout(done, 110); });
	doc.three = 3;
	await settle();
	assert.deepEqual(refused, ['too-large']);
	assert.deepEqual(Object.keys(await stored(store)).sort(), ['base', 'one', 'three']);
	await end();
	await store.stop();
});

// What a commit replaces or removes stays in the rows until it is swept; the budget measures only
// what the document still holds.
test('what a page replaces is let go of at each trim, so the rows stay near the budget', async () => {
	const store = newStore();
	const { doc, refused, end } = await page(store, { bytes: 4000 });
	for (let n = 0; n < 20; n += 1) {
		doc.draft = createObject<Doc>({ text: `${String(n)} ${'d'.repeat(1000)}` });
		await settle();
	}
	assert.deepEqual(refused, []);
	const handle = await store.open('state:u_eve');
	assert.ok(store.orphans(handle).length <= 4, `at most a budget's worth is held unswept: ${String(store.orphans(handle).length)}`);
	await store.close(handle);
	await end();
	const reopened = await store.open('state:u_eve');
	assert.deepEqual(store.orphans(reopened), [], 'nothing replaced is left once the connection ends');
	await store.close(reopened);
	await store.stop();
});

test('a page attaching again something a trim let go of is refused, and the document goes on saving', async () => {
	const store = newStore();
	const { doc, refused, end } = await page(store, { bytes: 4000 });
	const kept = createObject<Doc>({ text: 'kept on the page' });
	doc.kept = kept;
	await settle();
	delete doc.kept;
	await settle();
	for (let n = 0; n < 5; n += 1) {
		doc.filler = `${String(n)} ${'f'.repeat(1000)}`;
		await settle();
	}
	doc.kept = kept;
	await settle();
	assert.deepEqual(refused, ['swept']);
	doc.after = 1;
	await settle();
	assert.equal((await stored(store)).after, 1, 'the document still saves');
	await end();
	await store.stop();
});

/** How many history entries the document holds: `since` refuses to reach past the oldest kept. */
const kept = async (store: Store): Promise<number> => {
	const head = await store.head('state:u_eve');
	let count = 0;
	while (count < head) {
		try { await store.since('state:u_eve', head - count - 1); } catch (error) { if (reasonOf(error) === 'truncated') break; throw error; }
		count += 1;
	}
	return count;
};

test('the history stays near the budget while a page replaces one value, and keeps one entry once the connection ends', async () => {
	const store = newStore();
	const { doc, refused, end } = await page(store, { bytes: 4000 });
	for (let n = 0; n < 40; n += 1) {
		doc.draft = `${String(n)} ${'d'.repeat(1000)}`;
		await settle();
	}
	assert.deepEqual(refused, []);
	assert.equal(await store.head('state:u_eve'), 40);
	assert.ok(await kept(store) <= 6, `at most the budget's worth of commits stays: ${String(await kept(store))}`);
	doc.small = 1;
	await settle();
	assert.ok(await kept(store) > 1);
	await end();
	assert.equal(await kept(store), 1);
	assert.equal(((await stored(store)).draft as string).slice(0, 3), '39 ', 'the document is whole');
	await store.stop();
});

test('a budget that is not a number above zero is refused when the module is made', async () => {
	const store = newStore();
	await assert.rejects(module<State>('State', store, {}, { bytes: 0 }), /invalid-config: auth\/State was given bytes 0/);
	await store.stop();
});
