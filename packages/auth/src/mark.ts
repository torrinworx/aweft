// What a session is tied to: the account's stored password text as it stood when the session was
// issued (design 332). A change, a reset and a confirmed take-over each write that text, so a
// session issued against the old one no longer matches, whenever it was written.

import { createHash } from 'node:crypto';

import type { Store } from '@aweftjs/store';

import { userDoc } from './users.ts';

/** The mark of a stored password text: its SHA-256 in base64url, and the mark of the empty text for none. */
export const markOf = (password: unknown): string =>
	createHash('sha256').update(typeof password === 'string' ? password : '').digest('base64url');

/** The mark of the user's password as it stands. A user with no document has the empty text's, and `open` would create one. */
export const markNow = async (store: Store, user: string): Promise<string> => {
	if (await store.head(userDoc(user)) === 0) return markOf('');
	const handle = await store.open(userDoc(user));
	const password = (handle.root as { password?: unknown }).password;
	await store.close(handle);
	return markOf(password);
};
