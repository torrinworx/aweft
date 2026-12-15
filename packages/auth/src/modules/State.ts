// auth/State: the user's own state document, shared on every connection of theirs. Private,
// so the gate never lets an anonymous connection this far (design 074).

import { encodeCommit, idToText, isReference, type Commit } from '@aweftjs/codec';
import { idOf, observer } from '@aweftjs/core';
import type { ModuleProps } from '@aweftjs/modules';
import type { Connection } from '@aweftjs/server';
import { asCommit, type WireReason } from '@aweftjs/sync';

import { type AuthContext, userOf } from '../context.ts';
import { notGated, numberOf, storeOf } from '../props.ts';

export const defaults = { bytes: 65_536 };

export interface State {
	connection(connection: Connection<AuthContext>): Promise<() => Promise<void>>;
}

// Between two measures of the whole document, the bytes of every commit written to it are
// counted on top of the last measure. A commit that would take that count past the budget has the
// document measured again when the page has sent at least as many bytes as the last measure found
// since it was taken, or this many milliseconds have passed. So a page sending small commits to a
// document near its budget cannot make each one cost a walk of the whole document.
const MEASURE_MS = 100;

// The ids each open document's trims swept, by its root, which every connection of the person
// shares. A page that attached one of them again would stop the document saving (the store's
// rule for a swept observable), so the commit is refused instead. The oldest are forgotten past
// this many.
const SWEPT = 10_000;
const sweptBy = new WeakMap<object, Set<string>>();

export default ({ config, ...props }: ModuleProps): State => {
	const store = storeOf(props);
	const bytes = numberOf('auth/State', config, 'bytes');
	// A key at the root that begins a declared path would put the person's document in the
	// answers to a query for another kind of document (design 339).
	const indexed = new Set(Object.values(store.declared).map((path) => path[0]!));
	return {
		connection: async ({ link, context }) => {
			const user = userOf(context);
			if (user === null) {
				// Only a gate that is not the auth gate lets an anonymous connection reach a private
				// module. Loud, because sharing nothing in silence would look like an empty state.
				throw notGated();
			}
			const name = `state:${user}`;
			const handle = await store.open(name);
			const root = handle.root;
			const rootId = idToText(idOf(root));
			let swept = sweptBy.get(root);
			if (swept === undefined) sweptBy.set(root, swept = new Set());

			const measure = (): number => {
				const whole = asCommit(root);
				return whole === undefined ? 0 : encodeCommit(whole).length;
			};
			let measured = measure();
			let measuredAt = Date.now();
			let since = 0;
			let offered = 0;
			const counting = observer(root).watch((change) => { since += encodeCommit(change).length; });

			// Every commit is kept in the history as well as the rows, and what a commit replaces or
			// removes stays in the rows until it is swept, so a page replacing one value over and over
			// would grow both without bound. This is what it wrote since the last trim.
			let written = 0;
			const trim = async (): Promise<void> => {
				await store.settled(handle);
				await store.truncate(name, 1);
				const gone = store.orphans(handle);
				await store.sweep(handle);
				for (const id of gone) swept.add(id);
				for (const id of swept) {
					if (swept.size <= SWEPT) break;
					swept.delete(id);
				}
			};

			// The user's own document: whatever they write is theirs, within the budget and outside
			// the index.
			const accept = (commit: Commit): readonly WireReason[] => {
				const adding = commit.deltas.filter((delta) => delta.type !== 'remove');
				// So a document over its budget can still be emptied.
				if (adding.length === 0) return [];
				for (const delta of adding) {
					const value = delta.value;
					if (value !== undefined && isReference(value) && value.edge === 'attach' && swept.has(idToText(value.id))) {
						return [{ code: 'swept', message: 'the commit attaches again something removed from state and since let go of; attach a new one' }];
					}
					if (delta.ref.kind !== 'object' || !indexed.has(delta.ref.key) || idToText(delta.id) !== rootId) continue;
					return [{ code: 'declared', message: `${delta.ref.key} is a path the store indexes, and a person's state may not hold it`, path: [delta.ref.key] }];
				}
				const size = encodeCommit(commit).length;
				offered += size;
				if (measured + since + size > bytes && (offered >= measured || Date.now() - measuredAt >= MEASURE_MS)) {
					measured = measure();
					measuredAt = Date.now();
					since = 0;
					offered = 0;
				}
				if (measured + since + size > bytes) {
					return [{ code: 'too-large', message: `state would hold about ${String(measured + since + size)} bytes, past its budget of ${String(bytes)}` }];
				}
				written += size;
				if (written > bytes) {
					written = 0;
					// After the commit has landed, so the entry kept is the newest.
					queueMicrotask(() => { void trim().catch(() => undefined); });
				}
				return [];
			};
			link.share('state', root, { accept });
			return async () => {
				counting();
				try {
					await trim();
				} finally {
					await store.close(handle);
				}
			};
		},
	};
};
