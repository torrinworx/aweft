// auth/Roles: the names a person holds, kept in `roles:<user>` and read live (design 289).

import { codecError, comparePositions, idToText, isReference, type Position } from '@aweftjs/codec';
import { atomic, createArray, idOf, positionsOf } from '@aweftjs/core';
import type { ModuleProps } from '@aweftjs/modules';
import type { Connection, Offer } from '@aweftjs/server';
import type { Handle } from '@aweftjs/store';

import { type AuthContext, userOf } from '../context.ts';
import { type Implies, holds, isName } from '../names.ts';
import { notGated, storeOf } from '../props.ts';

export const defaults = { implies: {}, first: [] };

/** What a `roles:<user>` document holds. */
export interface RolesDocument extends Record<string, unknown> {
	names: string[];
	modifiedAt: number;
}

export interface Roles {
	/**
	 * Does the person hold the name: granted, covered by a granted name, or implied by one. Reads
	 * the store. False for text that is not a name, since nobody holds one, and false for a `null`
	 * user, which is how the context names a connection nobody signed in on.
	 */
	may(user: string | null, name: string): Promise<boolean>;
	/** Give the person these names. A name already held is left as it is. */
	grant(user: string, ...names: string[]): Promise<void>;
	/** Take these names away. A name not held is nothing. */
	revoke(user: string, ...names: string[]): Promise<void>;
	/** What the person was granted, and nothing implied. */
	names(user: string): Promise<string[]>;
	/** Grant the configured `first` names when nobody signed up before this person. True when they were the first. */
	first(user: string): Promise<boolean>;
	/** The table, for a page that runs the same check. */
	call(args: unknown, context: unknown): { implies: Implies };
	connection(connection: Connection<AuthContext>): Promise<() => Promise<void>>;
	/** The `roles` topic for every share after the first on a socket. */
	offer(name: string, context: unknown): Promise<Offer | undefined>;
}

const refuse = (detail: string, fix: string): Error => codecError('invalid-config', `auth/Roles was given ${detail}`, fix);

const NAME_FIX = 'A name is non-empty text with no whitespace: admin, verified, products.abc123.';
const LIST_FIX = 'Give first, and each entry of implies, a list of names: non-empty text with no whitespace.';

const namesOf = (value: unknown, what: string): readonly string[] => {
	if (!Array.isArray(value) || !value.every(isName)) throw refuse(`${what} ${JSON.stringify(value)}`, LIST_FIX);
	return value as string[];
};

const impliesOf = (value: unknown): Implies => {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		throw refuse(`implies ${JSON.stringify(value)}`, 'Give implies an object from a name to the list of names it implies.');
	}
	// No prototype, so a key such as `__proto__` is a name in the table and not a write to Object.
	const table: Record<string, readonly string[]> = Object.create(null) as Record<string, readonly string[]>;
	for (const [key, listed] of Object.entries(value as Record<string, unknown>)) {
		if (!isName(key)) throw refuse(`the implies key ${JSON.stringify(key)}`, NAME_FIX);
		table[key] = namesOf(listed, `implies.${key}`);
	}
	return table;
};

const invalidName = (name: unknown): Error =>
	codecError('invalid-name', `auth/Roles was handed the name ${JSON.stringify(name)}`, NAME_FIX);

const invalidUser = (user: unknown): Error =>
	codecError('invalid-user', `auth/Roles was handed the user ${JSON.stringify(user)}`, 'Hand it the id the gate put on the context, which is text.');

/** The one document this module keeps that is nobody's: whether a first sign-up has been seen. */
const FIRST = 'auth:first';

/** The page's write, refused: the names are the server's to give. */
const READ_ONLY = { accept: () => [{ code: 'read-only', message: 'names are granted by the server; a page reads them' }] };

/** A position as text, to key a map by. */
const textOf = (at: Position): string => Array.from(at, (byte) => byte.toString(16).padStart(2, '0')).join('');

export default async ({ config, ...props }: ModuleProps): Promise<Roles> => {
	const store = storeOf(props);
	const implies = impliesOf(config.implies);
	const first = namesOf(config.first, 'first');
	const doc = (user: string): string => `roles:${user}`;

	const checked = (user: unknown, names: readonly unknown[]): string[] => {
		if (typeof user !== 'string' || user === '') throw invalidUser(user);
		for (const name of names) if (!isName(name)) throw invalidName(name);
		return names as string[];
	};

	const writeFirst = async (granted: string | null): Promise<boolean> => {
		const marker = await store.open(FIRST);
		const root = marker.root as { granted?: string | null };
		// Two sign-ups in flight open the same live document, so the first to get here writes
		// it and the second reads it written.
		const mine = root.granted === undefined;
		if (mine) atomic(() => { Object.assign(root, { granted, at: Date.now() }); });
		await store.settled(marker);
		await store.close(marker);
		return mine;
	};

	// The marker says whether a first sign-up has been seen. Where people exist and no marker
	// does, this module was added to a store that already had them, and the next stranger to
	// sign up is not the first: the index is read once, here, and the marker written for nobody.
	if (await store.head(FIRST) === 0) {
		const hits = await store.find({ where: [{ field: 'email', op: 'gt', value: '' }] });
		if (hits.some((hit) => hit.doc.startsWith('user:'))) await writeFirst(null);
	}

	// The names as stored. A document this process holds open for a connection is not told of
	// another process's write, so what was written since is laid over what the open document holds,
	// slot by slot, the way the store writes rows: a commit made from a copy that was behind can add
	// a slot that is there already or remove one that is gone, and the rows take both (design 340).
	const stored = async (handle: Handle): Promise<string[]> => {
		const root = handle.root as Partial<RolesDocument>;
		const rootId = idToText(idOf(root));
		// Each list by its id, its names by position.
		const lists = new Map<string, Map<string, { at: Position; name: unknown }>>();
		const slotsOf = (id: string): Map<string, { at: Position; name: unknown }> => {
			let slots = lists.get(id);
			if (slots === undefined) lists.set(id, slots = new Map());
			return slots;
		};
		let current = root.names === undefined ? undefined : idToText(idOf(root.names));
		if (root.names !== undefined) {
			const held = root.names;
			positionsOf(held).forEach((at, n) => { slotsOf(current!).set(textOf(at), { at, name: held[n] }); });
		}
		for (const { commit } of await store.since(handle.doc, handle.seq)) {
			for (const delta of commit.deltas) {
				const value = delta.value;
				if (idToText(delta.id) === rootId && delta.ref.kind === 'object' && delta.ref.key === 'names') {
					current = delta.type !== 'remove' && value !== undefined && isReference(value) ? idToText(value.id) : undefined;
				} else if (delta.ref.kind === 'array') {
					const slots = slotsOf(idToText(delta.id));
					if (delta.type === 'remove') slots.delete(textOf(delta.ref.key));
					else slots.set(textOf(delta.ref.key), { at: delta.ref.key, name: value });
				}
			}
		}
		if (current === undefined) return [];
		return [...slotsOf(current).values()]
			.sort((a, b) => comparePositions(a.at, b.at))
			.flatMap((slot) => (typeof slot.name === 'string' ? [slot.name] : []));
	};

	// Undefined when the open document is what is stored.
	const behind = async (handle: Handle): Promise<string[] | undefined> =>
		await store.head(handle.doc) === handle.seq ? undefined : stored(handle);

	// `open` creates a document, and a check must not write one per person it asks about.
	const granted = async (user: string): Promise<string[]> => {
		if (await store.head(doc(user)) === 0) return [];
		const handle = await store.open(doc(user));
		try {
			return await behind(handle) ?? [...((handle.root as Partial<RolesDocument>).names ?? [])];
		} finally {
			await store.close(handle);
		}
	};

	const writeNow = async (user: string, change: (names: string[]) => void): Promise<void> => {
		const handle = await store.open(doc(user));
		try {
			const root = handle.root as Partial<RolesDocument>;
			const fresh = await behind(handle);
			atomic(() => {
				// A copy behind the store does not know the slots another process wrote, and a revoke
				// through it would miss a name granted there. So the list goes whole, from what is
				// stored, and the open document says what is stored again.
				if (fresh !== undefined) root.names = createArray(fresh) as string[];
				else if (root.names === undefined) root.names = createArray<string>() as string[];
				change(root.names);
				root.modifiedAt = Date.now();
			});
			await store.settled(handle);
		} finally {
			await store.close(handle);
		}
	};

	// One write at a time for each person in this process. Two made at once from a copy that was
	// behind would each write the whole list from the same read, and the later would undo the
	// earlier: a revoke and then a grant would bring the revoked name back.
	const writing = new Map<string, Promise<void>>();
	const write = async (user: string, change: (names: string[]) => void): Promise<void> => {
		const mine = (writing.get(user) ?? Promise.resolve()).then(() => writeNow(user, change));
		const settled = mine.catch(() => undefined);
		writing.set(user, settled);
		try {
			await mine;
		} finally {
			if (writing.get(user) === settled) writing.delete(user);
		}
	};

	const grant = async (user: string, ...names: string[]): Promise<void> => {
		const wanted = checked(user, names);
		if (wanted.length === 0) return;
		await write(user, (held) => {
			for (const name of wanted) if (!held.includes(name)) held.push(name);
		});
	};

	const firstOf = async (user: string): Promise<boolean> => {
		checked(user, []);
		if (await store.head(FIRST) !== 0) return false;
		if (!(await writeFirst(user))) return false;
		await grant(user, ...first);
		return true;
	};

	return {
		// A name built from a client's input can come out as no name at all, and the answer to
		// "does anyone hold that" is no, not a fault. Nobody signed in holds nothing either.
		may: async (user, name) => {
			if (user === null) return false;
			checked(user, []);
			return isName(name) && holds(await granted(user), implies, name);
		},
		grant,
		revoke: async (user, ...names) => {
			const unwanted = checked(user, names);
			if (unwanted.length === 0 || await store.head(doc(user)) === 0) return;
			await write(user, (held) => {
				for (let at = held.length - 1; at >= 0; at -= 1) if (unwanted.includes(held[at]!)) held.splice(at, 1);
			});
		},
		names: async (user) => { checked(user, []); return granted(user); },
		first: firstOf,
		call: () => ({ implies }),
		connection: async ({ link, context }) => {
			const user = userOf(context);
			if (user === null) throw notGated();
			const handle = await store.open(doc(user));
			link.share('roles', handle.root, READ_ONLY);
			return async () => { await store.close(handle); };
		},
		// The share above answers one ask per socket, and a page that reconnects asks twice: the
		// client shares its old handle again on the new socket, then the auth client stops it and
		// shares a fresh one. Every ask after the first is answered here.
		offer: async (name, context) => {
			const user = userOf(context);
			if (name !== 'roles' || user === null) return undefined;
			const handle = await store.open(doc(user));
			return { document: handle.root, ...READ_ONLY, fault: () => { void store.close(handle); } };
		},
	};
};
