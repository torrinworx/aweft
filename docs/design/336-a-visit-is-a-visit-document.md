# 336: A visit is a visit document

Amends design 261 (the logs battery).

## Decision

**`visits()` answers only documents named `visit:`.** The query still selects by `kind`, `user`
and `startedAt`, and a hit under any other name is skipped; when skipped hits leave the page
short, the reader asks for the next page, so the limit counts visits only.

## Why

The paths the battery queries are declared for every document in the store. A document a person
may write, such as `auth/State`'s, could carry `kind: 'visit'`, another person's `user` and a
`startedAt`, and `visits()` answered it as that person's visit: an administrator's list of
accounts showed visits that never happened. `errors()` and `prune()` already kept to the battery's
own names.

## What this costs

Another query for each page of skipped hits.

## Evidence

`packages/logs/tests/readers.test.ts`: a state document dressed as another person's visit is not
answered, and the limit is filled by real visits past it.
