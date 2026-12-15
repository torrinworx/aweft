# 334: A take-over tells the application

Amends design 321 (a confirmed address takes over an account nobody had proved), which said
that what the account held stayed and that the application decides whether that matters.

## Decision

**`auth/Enter` grows `afterTakeOver(listener)`**, shaped as `afterSignUp` is (design 300): every
listener hears the account's id once `enterConfirmed` has ended its password and sessions, each runs
whatever another does, and the answer removes the listener.

**The listeners are heard before the account is marked confirmed.** One that rejects rejects
`enterConfirmed` and leaves the account unproved: the stranger is already out, and the next
confirmed sign-in takes the account over again and calls every listener again. So a cleanup that
fails once is done by the holder's next try, not lost.

## Why

An application cannot tell a take-over from a sign-in: both end in `verified` on the same
account. What a stranger wrote before the holder arrived (a profile with a phishing link, a handle,
follows, mail settings, the state document) was then shown as the proven holder's. The battery is
the one place that knows the account changed hands, so it says so; what to clear is the
application's.

## What this costs

One more listener set. A listener that throws fails the holder's sign-in, and they sign in again;
a listener is heard again on that try, so it must be safe to run twice.

## Evidence

`packages/auth/tests/google.test.ts`: a take-over is heard once with the account's id; a sign-in
to a proven account, a new account and a password sign-in are not heard; the answer removes the
listener; a rejection rejects `enterConfirmed` and leaves the account unproved, and the next
confirmed sign-in takes it over again and every listener hears it again.

## What would reverse this

A provider whose word on an address is worth less than a password, as design 321 says.
