# 339: A person's state has a budget and holds no indexed path

Amends design 074 (`auth/State` shares the person's own document and accepts what they write).

## Decision

**`auth/State` refuses two kinds of commit from the page, and trims the document's history.**

- A commit that writes a key at the root of `state:<user>` that begins a path the store declares
  is refused with `declared`, naming the key. The store says what it declares: `store.declared` is
  the declaration `createStore` was given, read-only.
- A commit that would take the document past `bytes` is refused with `too-large`. `bytes` is the
  module's setting, 65,536 unless configured. The size is the document's bytes said as one commit
  now, plus the commit's own bytes, which can only overstate what a replacement leaves. A commit
  that only removes is never refused by either rule, so a document over its budget can always be
  emptied.
- When the connection ends, the document's history is trimmed to its last entry. It is trimmed
  the same way whenever the commits that connection's page wrote since the last trim pass `bytes`.

A refused commit is answered with `refused`, as any `accept` answers one. Nothing is closed. What
a module writes into the document through the store is not a page's commit, and neither rule
applies to it.

## Why

The module accepted every commit, and a link's frames are counted against no limit. One account
with a free sign-up wrote 60 commits of 900 KB in 1.8 s, none refused, each kept in the rows and
again in the history, and the document is read whole every time that account connects. The
database disk and the server's heap were the only bounds.

The store indexes its declared paths on every document, the person's own included. An account
wrote `kind: 'visit'`, another person's `user` and a `startedAt` into its state, and a reader that
selects by those fields answered the document as that person's visit. Design 336 made that one
reader check the document's name. Refusing the paths at the one document a page may write closes
the class: no reader has to know that a person's state could be dressed as its kind of document.

**The store's own declaration, not a list in the module's config,** because the application
declares paths for every battery it loads, and a list kept here would fall behind the day one was
added. The first step of each declared path is refused at the root, which is the whole path for
every path the batteries declare. A deeper path is refused at its first step, so a page cannot
create the object it would cross.

**A budget on the document and a trim of its history, rather than a rate.** A page may write as
often as it likes; what it cannot do is make the store keep more than the budget in rows, or more
than about the budget in history per connection. The history of a state document answers nothing
the stack asks: nothing resumes a share from it (design 184). One entry is kept so the stored head
still says the document exists.

**65,536 bytes** is about a thousand times what one application on the stack keeps there in
production (a name and a picture: 68 bytes over two documents), and room for a page's settings
and drafts. A page that needs more keeps it in a document of the application's own, with its own
rules.

## What this costs

One encoding of the whole document for every commit a page sends, which the budget bounds. A
replacement near the budget can be refused though what it leaves would fit. A store interface
written by hand needs `declared`.

## Evidence

`packages/auth/tests/state.test.ts`: a page's commit writing `kind`, `user` or `startedAt` at the
root is refused while the same key in a nested object and a key the store does not declare land;
commits past the budget are refused and one that only removes lands; the history holds one entry
after the connection ends and stays near the budget while a page keeps replacing one value; a
module's own write is not refused. `packages/store/tests/store.test.ts`: `declared` is what
`createStore` was given, a frozen copy that refuses a change.

## What would reverse this

An application whose pages need more than the budget in the state document, which would make the
default the number to raise; or a reader of the state document's history, which would make the
trim lose something.
