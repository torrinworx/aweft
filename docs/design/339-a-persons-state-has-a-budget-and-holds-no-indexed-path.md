# 339: A person's state has a budget and holds no indexed path

Amends design 074 (`auth/State` shares the person's own document and accepts what they write).

## Decision

**`auth/State` refuses three kinds of commit from the page, and trims the document's history and
rows.**

- A commit that writes a key at the root of `state:<user>` that begins a path the store declares
  is refused with `declared`, naming the key. The store says what it declares: `store.declared` is
  the declaration `createStore` was given, read-only.
- A commit that would take the document past `bytes` is refused with `too-large`. `bytes` is the
  module's setting, 65,536 unless configured. The size counted is the document's bytes said as one
  commit when last measured, plus the bytes of every commit written to it since, from any writer,
  plus the commit's own. That can only overstate. When a commit would pass the budget, the
  document is measured again first, if the page has sent at least as many bytes as the last
  measure found since it was taken, or 100 ms have passed; then the commit is refused only if the
  fresh count still passes.
- A commit that attaches again an observable a trim has swept is refused with `swept`. The ids a
  trim sweeps are kept with the open document, shared by the person's connections, the newest
  10,000.
- A commit that only removes is never refused, so a document over its budget can always be
  emptied.
- When the connection ends, and whenever the commits that connection's page wrote since the last
  trim pass `bytes`, the history is trimmed to its last entry and what the document no longer
  attaches is swept from the rows.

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

**A budget on the document and a trim of its history and rows, rather than a rate.** A page may
write as often as it likes; what it cannot do is make the store keep more than a few times the
budget. What the document attaches is held to the budget. What a commit replaced or removed stays
in the rows until a sweep (design 048) and every commit stays in the history, and each is bounded
by what the page wrote since the last trim, which is about the budget. Measuring only what is
attached first let a page replace a 30 KB object 50 times and leave 1.5 MB of rows behind. The
history of a state document answers nothing the stack asks: nothing resumes a share from it
(design 184). One entry is kept so the stored head still says the document exists.

**Swept here, and a re-attach refused here,** because the store's own answer to attaching a swept
observable is to stop the document saving (design 338), which a page would reach by undoing a
removal after a trim. Every later write of that page would then be lost while it was told nothing;
refused, it is told `swept` and the document goes on saving.

**Measured again on a count, not on every commit,** because encoding a 63 KB document for every
25-byte commit a page sent took 12.5 s for 5,000 of them, and the link counts no frames. Measured
again once the page has sent as many bytes as the document held, the walk costs no more than
reading what the page sent; the 100 ms floor keeps a small document near its budget from being
refused for long. The same 5,000 commits now take about 0.45 s.

**65,536 bytes** is about a thousand times what one application on the stack keeps there in
production (a name and a picture: 68 bytes over two documents), and room for a page's settings
and drafts. A page that needs more keeps it in a document of the application's own, with its own
rules.

## What this costs

An encoding of the whole document at most once per document's worth of bytes the page sends, or
per 100 ms. A commit near the budget can be refused though what it leaves would fit, until the
document is measured again. A page cannot attach again something it removed once a trim has swept
it. A store interface written by hand needs `declared`.

## Evidence

`packages/auth/tests/state.test.ts`: a page's commit writing `kind`, `user` or `startedAt` at the
root is refused while the same key in a nested object and a key the store does not declare land;
commits past the budget are refused and one that only removes lands; the count between measures
stands until the page has sent as much as the document holds or 100 ms pass; the history holds one
entry after the connection ends and stays near the budget while a page keeps replacing one value;
the rows hold at most a budget's worth of replaced objects and none once the connection ends; a
re-attach of something swept is refused and the document goes on saving; a module's own write is
not refused. `packages/store/tests/store.test.ts`: `declared` is what
`createStore` was given, a frozen copy that refuses a change.

## What would reverse this

An application whose pages need more than the budget in the state document, which would make the
default the number to raise; or a reader of the state document's history, which would make the
trim lose something.
