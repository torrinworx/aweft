# 340: Roles answers from what is stored

Amends design 289 (the names a person holds, kept in `roles:<user>` and read live).

## Decision

**`auth/Roles` reads a person's names from what is stored whenever another process wrote them
since this one opened the document.** `may` and `names` compare the stored head with the head of
the document this process holds open. When they differ, the commits written since are laid over
what the open document holds, slot by slot, the way the store writes rows: an add or a replace
sets a slot, a remove clears it, whatever was there. The names come from that. When the heads
agree, the open document is what is stored, and is read as before.

**A grant or revoke made while the open document is behind writes the list whole**, from what is
stored with the change made to it, rather than adding or removing one slot. After it, the open
document says what is stored again, so the next check lays newer commits over it.

**Grants and revokes for one person run one at a time in a process.**

## Why

The connection hook keeps `roles:<user>` open for as long as the person has a socket, so that the
page reads its names live (design 289). The store opens a document once per process and hands
every caller that one copy, and it is told nothing of another process's write. An administrator
taken away by a script, or by the other version during a deploy, went on answering `may = true` in
the process that held their page until their last socket closed.

`auth/Session` never holds a session open between reads, so it always reads what is stored. Roles
cannot do the same without closing the person's page, so it compares heads: one read of the head
per check, and a read of the history only when the head moved.

**The list whole when behind,** because a copy behind the store does not know the slots another
process wrote. A revoke through it would remove only the slots it knows, and a name the other
process granted would survive the revoke. Written whole, the list replaces the slot at the root,
and the last write is the list. A copy that is current keeps the slot-by-slot write, so a grant and
a revoke made at once in two processes both land.

**From the commits since, not from rows,** because the store reads rows only to open a document,
and this document is open. **Laid over slot by slot, not applied,** because a commit written from a
copy that was behind can add a slot the stored document already holds, or remove one it no longer
does, and the store's rows take both while `apply` refuses them. Applied, two processes that each
granted once from a document opened before it had names made every later check in one of them
throw, and so did a check in one process alone made while its own write was stored and not yet
answered.

**One write at a time per person,** because two made at once from a copy that was behind would
each write the whole list from the same read, and the later would undo the earlier: a revoke and
a grant started together brought the revoked name back.

The history of `roles:` documents is never trimmed by the stack. An application that trims it past
what a process holds makes a stale check, grant or revoke for that person throw `truncated` until
the person's sockets close, which refuses whatever asked and is the safer of the two ways to be
wrong.

## What this costs

One more read of the head on every check, and a read of the commits since on a check after another
process wrote. A write while behind replaces the list, which leaves the old list's rows as orphans
until a sweep.

The page's own copy of the names is not changed by a check: it follows the open document, which
catches up at the next grant or revoke in this process, or when the person's sockets close.

One window is left. A write here that lands just after another process's write, between this
one's check of the head and its own write, moves the head past the other write, and the open
document does not hold it until the person's sockets close or the next write while behind. Two
processes have to change one person's names within the same few milliseconds.

## Evidence

`packages/auth/tests/roles.test.ts`: two `auth/Roles` over one driver stand for two processes, and
the first holds the person's document open for a connection. A revoke and a grant through the
second are answered by the first at once; a revoke made through the first after the second granted
removes the name; a grant through the first after the second revoked a name the first had granted
does not bring it back, and leaves the open document equal to what is stored, so a later write
through the second is read on top of it; a revoke and a grant started together while behind both
land; two processes that each held the document before it had names and each granted both go on
answering; a check made while this process's own write is stored and not yet answered reads it
once.

## What would reverse this

A store that tells an open document when another process writes it, so the copy each process holds
stays current and every check reads it as before.
