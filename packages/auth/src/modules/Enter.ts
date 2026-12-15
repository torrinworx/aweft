// auth/Enter: sign in, or sign up when the email is new, and hand the browser its cookie
// (design 074), or admit an address another party confirmed (design 318). The route counts attempts, bounds the hashing in flight and the password's
// length before anything is hashed (design 275), and asks the application's sign-up rule at
// the door (design 291). The answer carries the mark of the password it was checked against, so the
// session issued for it ends with that password (design 332).

import { createId, idToText } from '@aweftjs/codec';
import { atomic } from '@aweftjs/core';
import type { ModuleProps } from '@aweftjs/modules';
import { type Refusal, sliding } from '@aweftjs/server';
import type { Store } from '@aweftjs/store';

import { type AuthContext, addressOf } from '../context.ts';
import { VERIFIED } from '../names.ts';
import { markOf } from '../mark.ts';
import { hashPassword, verifyPassword } from '../password.ts';
import { bodyOf, invalidConfig, json, numberOf, storeOf } from '../props.ts';
import { findUser, idOfUserDoc, looksLikeEmail, normalEmail, userDoc } from '../users.ts';
import type { Roles } from './Roles.ts';
import type { Session } from './Session.ts';

export const deps = ['auth/Session', 'auth/Roles'];

export const defaults = {
	attemptsPerEmail: 5,
	attemptsPerAddress: 20,
	attemptsWindowMs: 900_000,
	hashesInFlight: 8,
	passwordMin: 8,
	passwordMax: 256,
	refusePassword: null,
	refuseSignUp: null,
};

/** What `refuseSignUp` is asked about: a sign-up the route is about to make (design 291). */
export interface SignUp {
	/** The address as it will be stored, normalised; nobody holds it yet. */
	readonly email: string;
	/** Every field of the request body but `email` and `password`: an invite token, a role picked on the form. */
	readonly extra: Readonly<Record<string, unknown>>;
	/** True for a sign-up through `enterConfirmed`, whose address another party vouched for; false at the route (design 330). */
	readonly confirmed: boolean;
	/** What the gate identified for the request: `user` is null, `address` is the peer's. */
	readonly context: AuthContext;
	/** The store the battery writes the user into, for a rule that reads a document of yours. */
	readonly store: Store;
}

/** The application's sign-up rule: a refusal closes the door to that sign-up, nothing opens it. */
export type RefuseSignUp = (signUp: SignUp) => Refusal | undefined | Promise<Refusal | undefined>;

/** What `enterConfirmed` takes beside the address (design 318). */
export interface ConfirmedBy {
	/** The person's name as the other party gave it, written on a new account only. */
	readonly name?: string | null | undefined;
	/** What the gate identified for the request that brought the address, for `refuseSignUp`. */
	readonly context: AuthContext;
}

/** What a `user:<id>` document holds. `password` is the hash, never the password: empty for an account made through `enterConfirmed`, which no password signs in to. */
export interface UserDocument extends Record<string, unknown> {
	email: string;
	name: string | null;
	password: string;
	emailVerified: boolean;
	createdAt: number;
	modifiedAt: number;
}

export type Entered = { readonly user: string; readonly created: boolean } | { readonly refused: readonly Refusal[] };

/**
 * What an admission on the server answers: `Entered`, with the `mark` of the password it was checked
 * against, or of the account as a confirmed admission left it. Hand the mark to `auth/Session`'s
 * `issue`, so the session ends when that password is no longer the account's (design 332).
 */
export type Admitted = { readonly user: string; readonly created: boolean; readonly mark: string } | { readonly refused: readonly Refusal[] };

// What a confirmed admission knows beside: whether it took over an account nobody had proved.
type Confirmed = Admitted | { readonly user: string; readonly created: false; readonly mark: string; readonly tookOver: true };

export interface Enter {
	readonly public: true;
	/**
	 * Sign in, or sign up when nobody has the email. Refuses a wrong password, and answers busy when
	 * another process made an account for the email at the same moment (design 335). The `mark` it
	 * answers is what `auth/Session`'s `issue` takes (design 332).
	 */
	enter(email: string, password: string): Promise<Admitted>;
	/**
	 * The reasons a password is refused: not text, outside the configured length, or refused by
	 * `refusePassword`. Empty when it is taken. What the sign-in route checks, for a route that
	 * sets a password elsewhere (design 290).
	 */
	checkPassword(password: unknown): Promise<readonly Refusal[]>;
	/**
	 * Sign in, or sign up, the holder of an address another party has confirmed, such as Google
	 * (design 318). A known address is signed in and marked confirmed: `emailVerified` is written
	 * and `verified` granted. If nobody had confirmed it before, its password is emptied and its
	 * sessions end first, since a stranger may have made the account (design 321), and the
	 * `afterTakeOver` listeners hear of it (design 334). A new one is asked of `refuseSignUp` with an empty `extra` and `confirmed` true, then made
	 * with no password, `emailVerified` true and `verified` granted, and the `afterSignUp`
	 * listeners hear of it. No password is asked: call it only with an address the other party
	 * vouched for.
	 *
	 * Params:
	 *   email: the confirmed address
	 *   by: the name the other party gave, and the request's context
	 *
	 * Returns: `{ user, created, mark }`, or `{ refused }` with the one reason `refuseSignUp` answered,
	 * or `busy` when another process made an account for the address at the same moment (design 335).
	 *
	 * Example:
	 *   const outcome = await Enter.enterConfirmed('ada@example.com', { name: 'Ada', context });
	 */
	enterConfirmed(email: string, by: ConfirmedBy): Promise<Admitted>;
	/**
	 * Hear of every account this module makes, by the route or by `enter()`, once its document is
	 * settled and `auth/Roles` has made its first grant (design 300). `enter()` waits for every
	 * listener before it answers. Every listener runs whatever another does, and one that rejects
	 * rejects `enter()`, the account already made.
	 *
	 * Params:
	 *   listener: called with the new account's id
	 *
	 * Returns: a function that removes the listener.
	 *
	 * Example:
	 *   const off = Enter.afterSignUp(async (user) => { await welcome(user); });
	 */
	afterSignUp(listener: (user: string) => unknown): () => void;
	/**
	 * Hear of every account `enterConfirmed` takes over from whoever made it: one nobody had proved,
	 * whose password and sessions it has just ended (designs 321, 334). What the account holds of the
	 * one who made it (a profile, settings, anything written to its state) is the application's to
	 * clear. `enterConfirmed` waits for every listener before it answers; every listener runs whatever
	 * another does, and one that rejects rejects `enterConfirmed`, the account already taken over.
	 *
	 * Params:
	 *   listener: called with the account's id
	 *
	 * Returns: a function that removes the listener.
	 *
	 * Example:
	 *   const off = Enter.afterTakeOver(async (user) => { await clearProfile(user); });
	 */
	afterTakeOver(listener: (user: string) => unknown): () => void;
	readonly routes: Record<string, (request: Request, context: AuthContext) => Promise<Response>>;
}

const MODULE = 'auth/Enter';
const refuse = (detail: string, fix: string): Error => invalidConfig(MODULE, detail, fix);

export default ({ imports, config, ...props }: ModuleProps): Enter => {
	const store = storeOf(props);
	const Session = imports.Session as Session;
	const Roles = imports.Roles as Roles;
	const windowMs = numberOf(MODULE, config, 'attemptsWindowMs');
	const perEmail = sliding({ count: numberOf(MODULE, config, 'attemptsPerEmail'), windowMs });
	const perAddress = sliding({ count: numberOf(MODULE, config, 'attemptsPerAddress'), windowMs });
	const hashesInFlight = numberOf(MODULE, config, 'hashesInFlight');
	const passwordMin = numberOf(MODULE, config, 'passwordMin');
	const passwordMax = numberOf(MODULE, config, 'passwordMax');
	if (passwordMax < passwordMin) throw refuse(`passwordMax ${String(passwordMax)} under passwordMin ${String(passwordMin)}`, 'Give passwordMax at least passwordMin.');
	if (config.refusePassword !== null && typeof config.refusePassword !== 'function') {
		throw refuse(`refusePassword ${JSON.stringify(config.refusePassword)}`, 'Give refusePassword a function of the password answering true to refuse it, or null.');
	}
	const refusePassword = config.refusePassword as ((password: string) => boolean | Promise<boolean>) | null;
	if (config.refuseSignUp !== null && typeof config.refuseSignUp !== 'function') {
		throw refuse(`refuseSignUp ${JSON.stringify(config.refuseSignUp)}`, 'Give refuseSignUp a function of the sign-up answering a refusal to refuse it and nothing to allow it, or null.');
	}
	const refuseSignUp = config.refuseSignUp as RefuseSignUp | null;
	let hashing = 0;
	const listeners = new Set<(user: string) => unknown>();
	const takeOvers = new Set<(user: string) => unknown>();
	const BUSY: Refusal = { code: 'busy', message: 'an account for this address was being made at the same moment; try again' };

	// Two processes over one store each queue only their own admissions, so both can miss an address
	// and make an account for it. Each looks again once its own is written. One that finds another
	// removes its own, before anything is granted, and answers busy: whichever looked first may stay,
	// so at most one account holds the address (design 335).
	const sole = async (email: string, id: string): Promise<boolean> => {
		const hits = await store.find({ where: [{ field: 'email', op: 'eq', value: normalEmail(email) }] });
		if (!hits.some((hit) => hit.doc.startsWith('user:') && hit.doc !== userDoc(id))) return true;
		await store.remove(userDoc(id));
		return false;
	};

	// The two checks that cost nothing, before anything is counted or hashed.
	const shapeOf = (password: unknown): Refusal | undefined => {
		if (typeof password !== 'string' || password === '') return { code: 'password', message: 'password is text' };
		const length = [...password].length;
		if (length < passwordMin || length > passwordMax) {
			return { code: 'password', message: `password is ${String(passwordMin)} to ${String(passwordMax)} characters` };
		}
		return undefined;
	};

	const notAllowed = (): Refusal => ({ code: 'password', message: 'that password is not allowed here' });

	const checkPassword = async (password: unknown): Promise<readonly Refusal[]> => {
		const shape = shapeOf(password);
		if (shape !== undefined) return [shape];
		return refusePassword !== null && await refusePassword(password as string) ? [notAllowed()] : [];
	};

	const confirmAlone = async (email: string, by: ConfirmedBy): Promise<Confirmed> => {
		const found = await findUser(store, email);
		if (found === undefined) {
			if (refuseSignUp !== null) {
				const refusal = await refuseSignUp({ email: normalEmail(email), extra: {}, confirmed: true, context: by.context, store });
				if (refusal !== undefined) return { refused: [refusal] };
			}
			const id = idToText(createId());
			const handle = await store.open(userDoc(id));
			const now = Date.now();
			atomic(() => {
				Object.assign(handle.root, {
					email: normalEmail(email), name: by.name ?? null, password: '', emailVerified: true, createdAt: now, modifiedAt: now,
				} satisfies UserDocument);
			});
			await store.settled(handle);
			await store.close(handle);
			if (!(await sole(email, id))) return { refused: [BUSY] };
			await Roles.first(id);
			await Roles.grant(id, VERIFIED);
			return { user: id, created: true, mark: markOf('') };
		}
		const handle = await store.open(found);
		const root = handle.root as UserDocument;
		const user = idOfUserDoc(found);
		// Nobody had proved this address, so whoever made the account may not be its holder. The
		// password and the sessions it had go before the confirmed person is let in (design 321).
		// The account is marked confirmed last: a failure part way leaves it unproved, so the next
		// confirmed sign-in does all of it again, and tells the listeners again (design 334).
		const tookOver = root.emailVerified !== true;
		if (tookOver) {
			atomic(() => {
				root.password = '';
				root.modifiedAt = Date.now();
			});
			await store.settled(handle);
			await Session.revokeAll(user);
			atomic(() => { root.emailVerified = true; });
			await store.settled(handle);
		}
		const mark = markOf(root.password);
		await store.close(handle);
		await Roles.grant(user, VERIFIED);
		return tookOver ? { user, created: false, mark, tookOver } : { user, created: false, mark };
	};

	const admitAlone = async (email: string, password: string): Promise<Admitted> => {
		const found = await findUser(store, email);
		if (found === undefined) {
			const id = idToText(createId());
			const hash = await hashPassword(password);
			const handle = await store.open(userDoc(id));
			const now = Date.now();
			atomic(() => {
				Object.assign(handle.root, {
					email: normalEmail(email), name: null, password: hash, emailVerified: false, createdAt: now, modifiedAt: now,
				} satisfies UserDocument);
			});
			await store.settled(handle);
			await store.close(handle);
			if (!(await sole(email, id))) return { refused: [BUSY] };
			await Roles.first(id);
			return { user: id, created: true, mark: markOf(hash) };
		}
		const handle = await store.open(found);
		// The text checked is the text the session is tied to: one a change writes meanwhile is not it.
		const stored = (handle.root as UserDocument).password;
		const ok = await verifyPassword(password, stored);
		await store.close(handle);
		if (!ok) return { refused: [{ code: 'password', message: 'the password is wrong' }] };
		return { user: idOfUserDoc(found), created: false, mark: markOf(stored) };
	};

	// Every listener runs whatever another does, so one that rejects cannot keep the mail from going.
	const hear = async (user: string, from = listeners): Promise<void> => {
		const settled = await Promise.allSettled([...from].map(async (listener) => listener(user)));
		const failed = settled.find((one) => one.status === 'rejected');
		if (failed !== undefined) throw failed.reason;
	};

	// One admission per email at a time. `admitAlone` looks the email up, hashes, then creates, so two
	// sign-ups for one address in flight together would both miss and make two accounts.
	const admitting = new Map<string, Promise<void>>();
	const queued = <T extends Confirmed>(email: string, admitOne: () => Promise<T>): Promise<T> => {
		const key = normalEmail(email);
		const turn = (admitting.get(key) ?? Promise.resolve()).then(admitOne);
		const done = turn.then(() => undefined, () => undefined);
		admitting.set(key, done);
		void done.then(() => { if (admitting.get(key) === done) admitting.delete(key); });
		return turn;
	};
	const admit = (email: string, password: string): Promise<Admitted> => queued(email, () => admitAlone(email, password));

	const enter = async (email: string, password: string): Promise<Admitted> => {
		const outcome = await admit(email, password);
		if ('created' in outcome && outcome.created) await hear(outcome.user);
		return outcome;
	};

	const tooMany = (retryAfter: number): Response =>
		json(429, { reasons: [{ code: 'attempts', message: 'too many sign-in attempts; wait and try again' }] }, { 'retry-after': String(retryAfter) });

	const enterConfirmed = async (email: string, by: ConfirmedBy): Promise<Admitted> => {
		if (typeof email !== 'string' || !looksLikeEmail(normalEmail(email))) return { refused: [{ code: 'email', message: 'email is an address' }] };
		const outcome = await queued(email, () => confirmAlone(email, by));
		if ('refused' in outcome) return outcome;
		if (outcome.created) await hear(outcome.user);
		if ('tookOver' in outcome) await hear(outcome.user, takeOvers);
		return { user: outcome.user, created: outcome.created, mark: outcome.mark };
	};

	return {
		public: true,
		enter,
		enterConfirmed,
		checkPassword,
		afterSignUp: (listener) => {
			// Wrapped, so one function added twice is heard twice and each removal takes its own.
			const own = (user: string): unknown => listener(user);
			listeners.add(own);
			return () => { listeners.delete(own); };
		},
		afterTakeOver: (listener) => {
			const own = (user: string): unknown => listener(user);
			takeOvers.add(own);
			return () => { takeOvers.delete(own); };
		},
		routes: {
			'POST /api/session': async (request, context) => {
				const body = await bodyOf(request);
				const email = body?.email;
				const password = body?.password;
				if (typeof email !== 'string' || !looksLikeEmail(normalEmail(email))) {
					return json(400, { reasons: [{ code: 'email', message: 'email is an address' }] });
				}
				const shape = shapeOf(password);
				if (shape !== undefined) return json(400, { reasons: [shape] });
				// Counted before anything is hashed, so a flood buys no hashing. The email's count
				// is cleared on success below; the address's is not, since it counts requests.
				const key = normalEmail(email);
				const byAddress = perAddress.take(addressOf(context) ?? 'unknown');
				if (!byAddress.ok) return tooMany(byAddress.retryAfter);
				const byEmail = perEmail.take(key);
				if (!byEmail.ok) return tooMany(byEmail.retryAfter);
				if (refusePassword !== null && await refusePassword(password as string)) return json(400, { reasons: [notAllowed()] });
				// The application's rule, asked of a sign-up only: a known email is a sign-in and there
				// is no door to close. After the password rule, so a refused password spends no invite.
				if (refuseSignUp !== null && await findUser(store, key) === undefined) {
					const extra = Object.fromEntries(Object.entries(body ?? {}).filter(([name]) => name !== 'email' && name !== 'password'));
					const refusal = await refuseSignUp({ email: key, extra, confirmed: false, context, store });
					if (refusal !== undefined) return json(403, { reasons: [refusal] });
				}
				if (hashing >= hashesInFlight) {
					return json(503, { reasons: [{ code: 'busy', message: 'too many sign-ins are being checked; try again in a moment' }] }, { 'retry-after': '1' });
				}
				hashing += 1;
				let outcome: Admitted;
				try {
					outcome = await admit(email, password as string);
				} finally {
					hashing -= 1;
				}
				// Outside the hashing count, so a slow mailer never turns someone else's sign-in away as busy.
				if ('created' in outcome && outcome.created) await hear(outcome.user);
				if ('refused' in outcome) {
					return outcome.refused[0] === BUSY ? json(503, { reasons: outcome.refused }, { 'retry-after': '1' }) : json(401, { reasons: outcome.refused });
				}
				perEmail.clear(key);
				const token = await Session.issue(outcome.user, outcome.mark);
				return json(outcome.created ? 201 : 200, { user: outcome.user, created: outcome.created }, {
					'set-cookie': Session.setCookie(token, request),
				});
			},
		},
	};
};
