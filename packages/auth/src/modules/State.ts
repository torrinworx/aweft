// auth/State: the user's own state document, shared on every connection of theirs. Private,
// so the gate never lets an anonymous connection this far (design 074).

import { encodeCommit, idToText, type Commit } from '@aweftjs/codec';
import { idOf } from '@aweftjs/core';
import type { ModuleProps } from '@aweftjs/modules';
import type { Connection } from '@aweftjs/server';
import { asCommit, type WireReason } from '@aweftjs/sync';

import { type AuthContext, userOf } from '../context.ts';
import { notGated, numberOf, storeOf } from '../props.ts';

export const defaults = { bytes: 65_536 };

export interface State {
	connection(connection: Connection<AuthContext>): Promise<() => Promise<void>>;
}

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
			// Every commit is kept in the history as well as the rows, so a page replacing one value
			// over and over would grow the history without bound. This is what it wrote since the
			// last trim.
			let written = 0;
			const trim = async (): Promise<void> => {
				await store.settled(handle);
				await store.truncate(name, 1);
			};

			// The user's own document: whatever they write is theirs, within the budget and outside
			// the index.
			const accept = (commit: Commit): readonly WireReason[] => {
				const adding = commit.deltas.filter((delta) => delta.type !== 'remove');
				// So a document over its budget can still be emptied.
				if (adding.length === 0) return [];
				for (const delta of adding) {
					if (delta.ref.kind !== 'object' || !indexed.has(delta.ref.key) || idToText(delta.id) !== rootId) continue;
					return [{ code: 'declared', message: `${delta.ref.key} is a path the store indexes, and a person's state may not hold it`, path: [delta.ref.key] }];
				}
				const size = encodeCommit(commit).length;
				const whole = asCommit(root);
				const held = whole === undefined ? 0 : encodeCommit(whole).length;
				if (held + size > bytes) {
					return [{ code: 'too-large', message: `state would hold ${String(held + size)} bytes, past its budget of ${String(bytes)}` }];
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
				try {
					await trim();
				} finally {
					await store.close(handle);
				}
			};
		},
	};
};
