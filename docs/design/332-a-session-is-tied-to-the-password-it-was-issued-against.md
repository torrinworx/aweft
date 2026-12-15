# 332: A session is tied to the password it was issued against

Amends design 074 (the auth battery), design 321 (a confirmed address takes over an account
nobody had proved) and design 323 (ending a session closes its open connections), which ended
the sessions that existed when a password changed and left one issued a moment later alive.

## Decision

**A session document carries `mark`**, the SHA-256 of the account's stored password text as it
stood when the password was checked. `auth/Session` reads the account's password on every
`whoIs`, on the `connection` hook and on `live(token)`, and a session whose mark is not the
account's present one is over, as an expired one is. A change, a reset and a confirmed take-over
each write that text, so every session issued against the old one ends, whenever it was written.

**The sign-in hands the mark over.** `auth/Enter`'s admissions answer `mark` beside `user`: the
mark of the stored text the password was verified against, of the hash a sign-up wrote, or of
the account as `enterConfirmed` left it. `issue(user, mark?)` writes it; left out, `issue` reads
the account as it stands, which is right for a session another party vouched for and is what an
application gets that issues one of its own.

**`revokeAll(user, except)` ties the kept session to the password as it now stands.** Every
caller that keeps one has just set the password for the person who asked, as a change does, and
that session must not end with the password it set.

**A session issued before marks is given the mark of the moment it is first read.** It was
issued against the password of its day, which the store does not record, so the present one
stands in. A change that lands meanwhile either wrote first, so the read takes the new mark and
the change's own `revokeAll` ends the session, or wrote after, so the old mark no longer matches.

**`live(token)`** answers the user a token's session is live for, or null, by the same rule, for a
module that must know a session is still good at the moment it acts on it.

A user with no document, or a password that is not text, has the mark of the empty text, so a
session issued for an id with no account behaves as it did.

## Why

The sign-in route checks the password and then writes the session. A change or a reset writes
the new hash and then ends the sessions that exist. A sign-in whose check passed on the old hash
and whose write landed after the change ended the others kept a session the change was meant to
end. On Postgres, with no forced timing, from 9 to 27 of 40 sign-ins started during a change kept
one, and the same held for a stranger signing in while the address's holder confirmed it through
a provider, which then left the stranger in an account marked as the holder's. Design 321 named
this race and the queue that would close it; a queue in one process does not cover two.

Tying the session to what it was checked against closes it for any order of writes and for any
number of processes over one store, because the comparison is made when the session is used.

## What this costs

One more document read on every `whoIs` and on the `connection` hook, and one write the first
time a session from before is read. The comparison reads the user document, so an application
that rewrites `password` of its own (a rehash at sign-in with new parameters, say) ends every
session of the person.

During the overlap of two versions the one before still issues sessions without a mark, and a
session it issues in the race above is given the new mark when this version first reads it. That
window lasts as long as the overlap.

## Evidence

`packages/auth/tests/session.test.ts`: a session issued against a password ends when the
password is rewritten, whatever the order of the writes, a session from before marks is tied on
first read, `revokeAll` keeps the kept session alive across the change it follows, and `live`
answers as `whoIs` does. `packages/auth/tests/enter.test.ts`: a sign-in held between its check
and its session's write while the password changes ends with no live session, on the route,
which is red without the mark.

## What would reverse this

A store that tells a process when a document changes, so that ending sessions could follow the
write instead of the read; or an application that needs a session to outlive a password change,
which this makes impossible without keeping it through `revokeAll`.
