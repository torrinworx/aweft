# 334: A take-over tells the application

Amends design 321 (a confirmed address takes over an account nobody had proved), which said
that what the account held stayed and that the application decides whether that matters.

## Decision

**`auth/Enter` grows `afterTakeOver(listener)`**, shaped as `afterSignUp` is (design 300): every
listener hears the account's id once `enterConfirmed` has taken it over, `enterConfirmed` waits
for all of them, each runs whatever another does, one that rejects rejects the admission with the
account already taken over, and the answer removes the listener.

## Why

An application cannot tell a take-over from a sign-in: both end in `verified` on the same
account. What a stranger wrote before the holder arrived (a profile with a phishing link, a handle,
follows, mail settings, the state document) was then shown as the proven holder's. The battery is
the one place that knows the account changed hands, so it says so; what to clear is the
application's.

## What this costs

One more listener set. A listener that throws fails a sign-in the battery has already completed,
and the next confirmed sign-in is a plain sign-in that does not call it again, so a listener whose
work must not be lost does its own retries.

## Evidence

`packages/auth/tests/google.test.ts`: a take-over is heard once with the account's id; a sign-in
to a proven account, a new account and a password sign-in are not heard; a rejection rejects
`enterConfirmed`; the answer removes the listener.

## What would reverse this

A provider whose word on an address is worth less than a password, as design 321 says.
