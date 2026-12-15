# 338: A document that stops saving is reported by name

Adds to the store's rule that a failed write is terminal for its document, and keeps that rule.

## Decision

**`createStore` takes `handlers.failed(doc, error)`, called once for a document whose write
failed, the moment it fails.** From then on that document saves nothing, as before: every later
commit is skipped, and `settled`, `receive`, `sweep`, `close` and `stop` throw the failure. The
handler is how the application hears it without asking. It is called once for each time a
document is opened and then fails, not once per skipped commit, and it is called for every way a
document stops saving: a write the driver refused, and a re-attach of an observable `sweep`
already freed.

Without a handler the store writes the document's name and the error with `console.error`. A
handler that throws is raised on a fresh task, as the server's and the scheduler's are.

## Why

A document held open for the life of a process stopped saving after one slow moment of its
database, and nothing said so until something next called `settled` on it. An application that
keeps a job list or a send's progress in one long-lived document changed it in memory for days and
lost every change at the next restart. The only trace was a line from the application's own catch,
written whenever it next happened to ask.

The latch stays, because what it guards still holds: the commits behind the failure were skipped,
so what is stored is not what the document says, and only opening it again from what is stored
makes the two agree. What was missing was hearing about it, and only the store knows the moment.

**A handler on `createStore`, in the shape the server and the scheduler use** (`handlers.failed`),
rather than a listener a module registers on the store. The store is made where the application
boots, which is where its reports go already; a module that holds a document open hears it through
whatever the application builds there. One way per job: a second, per-module way to hear failures
would overlap this one.

**`console.error` by default rather than raising,** because a failed write is a database having a
bad moment, and ending the process for it would take every other document down too. The server
writes a call that threw to the console for the same reason.

## What this costs

Nothing for a document whose writes succeed. An application that wants a document back has to
close every handle on it and open it again; the store does not reopen anything itself, because it
cannot know which holders are ready for a new root.

## Evidence

`packages/store/tests/regressions.test.ts`: a failed write calls the handler once with the
document's name and the driver's error, before anyone calls `settled`, and not again for the
commits after it; a re-attach of a swept observable reports the same way; with no handler the name
is written with `console.error`; a handler that throws is raised on a fresh task and the store goes
on; a document opened again after its failure saves, and a second failure reports again.

## What would reverse this

A store that reopens a failed document by itself, which would need a way to hand every holder the
new root.
