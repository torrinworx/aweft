# 335: One address holds one account across processes

Amends design 074 (the auth battery), which queued sign-ups for one address inside one process.

## Decision

**After writing a new account, an admission looks for another account with the address.** One
that finds another removes its own, before anything is granted, and answers `busy`: the sign-in
route says 503 with `Retry-After: 1`, and `enterConfirmed` answers the refusal. Whichever process
looked first may keep its account, and two that both find the other both give up, so at most one
account holds an address. Trying again finds the one that stayed, or none.

## Why

The per-address queue is per process. During a deploy's overlap two sign-ups for one address, one
on each version, both missed and made two `user:` documents. A later confirmed sign-in took over
only one of them, and the other kept a stranger's password with the holder's address. The store
has no write that fails when a document exists, so the check comes after the write.

## What this costs

One query on the email path per new account. In the race, both sign-ups can be refused once.

## Evidence

`packages/auth/tests/enter.test.ts`: two `auth/Enter` over one store, each made to write before
either looks, leave one account or none for the address, never two, and answer `busy` for each
one they removed; a sign-up with no rival is unchanged.

## What would reverse this

A store with a conditional create, which would make the write itself the check.
