# 333: A process closes the connections whose session ended elsewhere

Amends design 323 (ending a session closes its open connections), which closed only the
connections of the process that ran the revoke.

## Decision

**Every `checkMs` (a minute) `auth/Session` reads again the session of each signed-in connection
it holds, and closes one whose session is over**: revoked, expired, or no longer tied to the
account's password (design 332). One walk runs at a time. The setting sits beside `sweepMs` and is
refused when it is not a positive number of milliseconds a timer can hold.

`revoke` and `revokeAll` still close this process's connections at once; the walk is for what
another process ended, a lifetime that ran out, and a password changed with no revoke.

## Why

Two processes over one store each keep their own connections, and the store tells neither of
them that a document changed. During a deploy's overlap, a socket held by one version outlived a
password change, a reset and the account's removal made through the other, and went on acting as
the person until it closed for another reason. The version that kept running after the deploy
kept such a socket for good.

## What this costs

Two document reads per signed-in connection per minute. A socket of a session ended elsewhere
stays open for up to `checkMs`.

## Evidence

`packages/auth/tests/session.test.ts`: a connection whose session is revoked through a second
`auth/Session` over the same store is closed by the first within `checkMs`, and one whose
account's password changed with no revoke is closed too; a live one is left open.

## What would reverse this

A store that tells a process when a document changes, so each process follows the sessions it
holds connections for and closes on the write.
