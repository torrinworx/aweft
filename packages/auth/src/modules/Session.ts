// auth/Session: sessions as documents, the cookie, who a request is (design 074), the
// sweep that removes a session once it has been over for `keep` days (design 275), and the
// closing of a session's open connections when it ends (design 323), here or in another process
// (design 333). A session's document is named by the hash of its token, and one the version before
// wrote under the token itself is still read, and moved (design 324). A session is tied to the
// password it was issued against, and ends when the account's password is no longer that one
// (design 332).

import { codecError } from '@aweftjs/codec';
import { atomic } from '@aweftjs/core';
import type { ModuleProps } from '@aweftjs/modules';
import type { Connection, Ending, Identified, Peer } from '@aweftjs/server';

import { type AuthContext, userOf } from '../context.ts';
import { cookiesOf, setCookie } from '../cookie.ts';
import { json, storeOf } from '../props.ts';
import { markNow } from '../mark.ts';
import { hashToken, isToken, mintToken } from '../token.ts';

export const defaults = { cookie: 'session', keep: 30, sweepMs: 3_600_000, checkMs: 60_000 };

/** What a `session:<hash>` document holds. */
export interface SessionDocument extends Record<string, unknown> {
	user: string;
	/** When it stopped, or stops, being valid: the lifetime's end, the moment of revocation, or null for never. */
	expires: number | null;
	status: 'active' | 'revoked';
	createdAt: number;
	/** The mark of the password it was issued against (design 332). Absent on one issued before marks, which is given the mark of the moment it is first read. */
	mark?: string;
}

export interface Session {
	readonly public: true;
	/**
	 * Mint a session for a user, tied to the password `mark` names: the `mark` that `auth/Enter`
	 * answered for the sign-in, or, left out, the user's password as it stands now (design 332).
	 * Returns its token, which is the cookie's value.
	 */
	issue(user: string, mark?: string): Promise<string>;
	/** The user a token's session is live for: not ended, not expired, and its password still the account's. Null otherwise (design 332). */
	live(token: string): Promise<string | null>;
	/** End a session and close the connections this process holds for it. True when it was active. */
	revoke(token: string): Promise<boolean>;
	/** End every active session of a user but the one named, closing their connections. Returns how many it ended. */
	revokeAll(user: string, except?: string): Promise<number>;
	/** Keep a signed-in connection's `close` until it ends, so ending its session can call it (design 323). */
	connection(connection: Connection<AuthContext>): Promise<Ending>;
	/** Who a request is, from its cookies, and where it came from. Always a context: this gate refuses nobody at the door. */
	whoIs(request: Request, peer?: Peer): Promise<Identified<AuthContext>>;
	/** The `Set-Cookie` value that sets the cookie to a token, or clears it for null. */
	setCookie(token: string | null, request: Request): string;
	/** Who the asking connection is. The module is public, so an anonymous one hears `{ user: null }`. */
	call(args: unknown, context: unknown): { user: string | null };
	/** Remove every session that has been over for longer than `keep` days, and move any still named by its token to its hash. Returns how many it removed. */
	sweep(): Promise<number>;
	stop(): Promise<void>;
	readonly routes: Record<string, (request: Request, context: AuthContext) => Promise<Response>>;
}

const refuse = (detail: string, fix: string): Error => codecError('invalid-config', `auth/Session was given ${detail}`, fix);

// Over 2^31 - 1 milliseconds Node fires a timer after one millisecond instead.
const MAX_TIMER = 2_147_483_647;

export default async ({ config, ...props }: ModuleProps): Promise<Session> => {
	const store = storeOf(props);
	const cookie = String(config.cookie);
	// Configuration is typed by hand in a same-named file, so a lifetime that is not a positive
	// number is a mistake to stop here rather than a session that quietly never expires.
	if (config.sessionMs !== undefined
		&& !(typeof config.sessionMs === 'number' && Number.isFinite(config.sessionMs) && config.sessionMs > 0)) {
		throw refuse(`sessionMs ${JSON.stringify(config.sessionMs)}`, 'Set sessionMs to a positive number of milliseconds, or leave it out.');
	}
	const sessionMs = config.sessionMs as number | undefined;
	if (typeof config.keep !== 'number' || !(config.keep > 0) || !Number.isFinite(config.keep)) {
		throw refuse(`keep ${JSON.stringify(config.keep)}`, 'Set keep to a positive number of days.');
	}
	if (typeof config.sweepMs !== 'number' || !(config.sweepMs > 0) || config.sweepMs > MAX_TIMER) {
		throw refuse(`sweepMs ${JSON.stringify(config.sweepMs)}`, 'Set sweepMs to a positive number of milliseconds, at most 2147483647.');
	}
	if (typeof config.checkMs !== 'number' || !(config.checkMs > 0) || config.checkMs > MAX_TIMER) {
		throw refuse(`checkMs ${JSON.stringify(config.checkMs)}`, 'Set checkMs to a positive number of milliseconds, at most 2147483647.');
	}
	const keep = config.keep;
	const sweepMs = config.sweepMs;
	const checkMs = config.checkMs;
	const doc = (token: string): string => `session:${hashToken(token)}`;
	// What the version before design 324 named a session by. Read for the move, never written.
	const plain = (token: string): string => `session:${token}`;

	// A document that was never written has no commits, and `open` would create it. Nothing
	// in the store says whether a document exists without opening it, so the head stands in.
	const read = async (name: string): Promise<SessionDocument | undefined> => {
		if (await store.head(name) === 0) return undefined;
		const handle = await store.open(name);
		const held = { ...(handle.root as SessionDocument) };
		await store.close(handle);
		return held;
	};

	const live = (session: SessionDocument | undefined): session is SessionDocument =>
		session !== undefined && session.status === 'active' && (session.expires === null || session.expires > Date.now());

	// Every signed-in connection this process holds, beside its session's token and that token's
	// hash. One set, walked on a revoke and by the check, so a session with no connection left has
	// nothing left here either (designs 323, 333).
	const open = new Set<{ readonly token: string; readonly session: string; close(): void }>();
	const drop = (session: string): void => {
		for (const held of [...open]) if (held.session === session) held.close();
	};

	// Copy a plain session to its hashed name as it stands, and remove the plain one. The plain
	// document stays open across the write and is looked at again after it, so a revoke that
	// lands on it meanwhile is copied too; and a hashed document already there is left alone,
	// since it is the newer of the two. Either way nothing that was over comes back (design 324).
	const move = async (token: string): Promise<void> => {
		if (await store.head(doc(token)) === 0) {
			const from = await store.open(plain(token));
			const to = await store.open(doc(token));
			const old = from.root as SessionDocument;
			const next = to.root as SessionDocument;
			let copied: unknown;
			do {
				copied = old.status;
				atomic(() => { Object.assign(next, { ...old }); });
				await store.settled(to);
			} while (copied !== old.status);
			await store.close(to);
			await store.close(from);
		}
		await store.remove(plain(token));
	};

	// The session a token names: by its hash, or under the token itself when the version before
	// wrote it, and that one is moved the first time it is seen live.
	const sessionOf = async (token: string): Promise<SessionDocument | undefined> => {
		const held = await read(doc(token));
		if (held !== undefined) return held;
		const old = await read(plain(token));
		if (!live(old)) return old;
		await move(token);
		return read(doc(token));
	};

	// The session a token names, when it is live and still tied to the account's password. One
	// issued before marks is tied now, to the password as it stands: a change that lands meanwhile
	// either wrote first, and this reads the new mark and the change's revoke ends the session, or
	// wrote after, and the old mark no longer matches (design 332).
	const current = async (token: string): Promise<SessionDocument | undefined> => {
		const session = await sessionOf(token);
		if (!live(session)) return undefined;
		const now = await markNow(store, session.user);
		if (session.mark === undefined) {
			const handle = await store.open(doc(token));
			const held = handle.root as SessionDocument;
			if (held.mark === undefined) atomic(() => { held.mark = now; });
			const mark = held.mark;
			await store.settled(handle);
			await store.close(handle);
			return mark === now ? session : undefined;
		}
		return session.mark === now ? session : undefined;
	};

	const issue = async (user: string, mark?: string): Promise<string> => {
		const token = mintToken();
		const tied = mark ?? await markNow(store, user);
		const handle = await store.open(doc(token));
		const now = Date.now();
		atomic(() => {
			Object.assign(handle.root, {
				user, expires: sessionMs === undefined ? null : now + sessionMs, status: 'active', createdAt: now, mark: tied,
			} satisfies SessionDocument);
		});
		await store.settled(handle);
		await store.close(handle);
		return token;
	};

	// End the session one document holds, whichever way it is named. True when it was active.
	const end = async (name: string): Promise<boolean> => {
		if (await store.head(name) === 0) return false;
		const handle = await store.open(name);
		const held = handle.root as SessionDocument;
		// The sweep can remove the document between the head and the open, and the open then
		// makes an empty one; a session with no user was never issued, and nothing is written.
		if (held.user === undefined) {
			await store.close(handle);
			await store.remove(name);
			return false;
		}
		const was = held.status === 'active';
		// `expires` becomes the moment it ended, so one declared path says when any session was
		// last valid and the sweep needs no second one.
		if (was) {
			atomic(() => {
				held.status = 'revoked';
				held.expires = Date.now();
			});
		}
		await store.settled(handle);
		await store.close(handle);
		return was;
	};

	// The plain document first: a move in flight copies what it says until the move removes it,
	// and by then the hashed one is written and is ended here.
	const revoke = async (token: string): Promise<boolean> => {
		const wasPlain = await end(plain(token));
		const was = await end(doc(token));
		drop(hashToken(token));
		return was || wasPlain;
	};

	// The `user` path is declared for every document, so the answer is filtered to this
	// battery's own sessions; `end` says which of them were still active. A stored name is a
	// hash, or a token when the version before wrote it, and `except` is a token either way. The
	// kept session is tied to the password as it now stands, since every caller that keeps one
	// has just set it (design 332).
	const revokeAll = async (user: string, except?: string): Promise<number> => {
		const kept = except === undefined ? undefined : hashToken(except);
		let ended = 0;
		for (const { doc: name } of await store.find({ where: [{ field: 'user', op: 'eq', value: user }] })) {
			if (!name.startsWith('session:')) continue;
			const held = name.slice('session:'.length);
			if (isToken(held)) {
				if (hashToken(held) !== kept && await revoke(held)) ended += 1;
				continue;
			}
			if (held === kept) continue;
			if (await end(name)) ended += 1;
			drop(held);
		}
		const keptOne = except === undefined ? undefined : await sessionOf(except);
		if (except !== undefined && live(keptOne) && keptOne.user === user) {
			const handle = await store.open(doc(except));
			const mark = await markNow(store, user);
			atomic(() => { (handle.root as SessionDocument).mark = mark; });
			await store.settled(handle);
			await store.close(handle);
		}
		return ended;
	};

	// Every cookie of the name, in order: the first that is a token naming a live session wins,
	// and none is anonymous. A value that is not a token is skipped rather than refused, since
	// a cookie of the same name from another path or another application is not tampering, and
	// refusing would lock the client out of the one route that clears it (design 074).
	const whoIs = async (request: Request, peer?: Peer): Promise<Identified<AuthContext>> => {
		const address = peer?.address;
		for (const token of cookiesOf(request, cookie)) {
			if (!isToken(token)) continue;
			const session = await current(token);
			if (session === undefined) continue;
			return { context: { user: session.user, session: token, address } };
		}
		// A fresh object each time: the server hands the same reference to every hook and event
		// of one connection, and a module keys connections apart by it (design 260).
		return { context: { user: null, session: null, address } };
	};

	const removeEnded = async (): Promise<number> => {
		const cutoff = Date.now() - keep * 86_400_000;
		let removed = 0;
		for (const { doc: name, fields } of await store.find({ where: [{ field: 'expires', op: 'lt', value: cutoff }] })) {
			// The path is declared for every document, so the answer is filtered to this
			// battery's own; a session with no end carries null, which is never under the cutoff.
			if (!name.startsWith('session:') || typeof fields.expires !== 'number' || fields.expires >= cutoff) continue;
			await store.remove(name);
			removed += 1;
		}
		return removed;
	};

	// Every session still under its token is moved to its hash, so one `sweepMs` after a
	// process starts no stored name is a working token (design 324). Every document with a
	// `user` is asked for, because nothing else finds a session whatever its end.
	const sweep = async (): Promise<number> => {
		const removed = await removeEnded();
		for (const { doc: name } of await store.find({ where: [{ field: 'user', op: 'gte', value: '' }] })) {
			if (name.startsWith('session:') && isToken(name.slice('session:'.length))) await move(name.slice('session:'.length));
		}
		return removed;
	};

	// Loud at load rather than at the first sweep an hour in: the sweep queries a declared
	// path, and a store that has not declared it refuses the query.
	try {
		await store.find({ where: [{ field: 'expires', op: 'lt', value: 0 }], limit: 1 });
	} catch {
		throw codecError(
			'undeclared', 'the store does not declare the paths this battery queries',
			'Spread paths from @aweftjs/auth into the store\'s declare.',
		);
	}
	// Not the whole sweep: during a deploy the version before may still be serving, and it
	// finds a session only under its token, so nothing is moved until the timer's first run.
	await removeEnded();
	const timer = setInterval(() => { void sweep().catch(() => undefined); }, sweepMs);
	timer.unref?.();

	// A session can end in another process over the same store, or when its account's password
	// changes there, and nothing tells this one. So every `checkMs` each connection held here is
	// read again, and one whose session is over is closed (design 333). One walk at a time.
	let checking = false;
	const check = async (): Promise<void> => {
		if (checking) return;
		checking = true;
		try {
			for (const held of [...open]) {
				if (open.has(held) && await current(held.token).catch(() => undefined) === undefined) held.close();
			}
		} finally {
			checking = false;
		}
	};
	const checker = setInterval(() => { void check(); }, checkMs);
	checker.unref?.();

	return {
		public: true,
		issue,
		live: async (token) => (isToken(token) ? (await current(token))?.user ?? null : null),
		revoke,
		revokeAll,
		whoIs,
		setCookie: (token, request) => setCookie(cookie, token, request, sessionMs),
		// The only moment a page can learn who it is comes after its socket opens, because
		// identity is fixed at the handshake (design 185).
		call: (_args, context) => ({ user: userOf(context) }),
		connection: async ({ context, close }) => {
			if (context.session === null) return undefined;
			const held = { token: context.session, session: hashToken(context.session), close };
			open.add(held);
			// The session can end between the handshake that read it and this hook. Kept first and
			// read second, so either the revoke finds the connection or this read finds the revoke.
			// A read that throws ends the connection in the server, which is handed no ending to run.
			const still = await current(context.session).then((session) => session !== undefined, (error: unknown) => {
				open.delete(held);
				throw error;
			});
			if (!still) {
				open.delete(held);
				close();
				return undefined;
			}
			return () => { open.delete(held); };
		},
		sweep,
		stop: async () => { clearInterval(timer); clearInterval(checker); },
		routes: {
			'DELETE /api/session': async (request, context) => {
				if (context.session !== null) await revoke(context.session);
				return json(200, { user: null }, { 'set-cookie': setCookie(cookie, null, request) });
			},
		},
	};
};
