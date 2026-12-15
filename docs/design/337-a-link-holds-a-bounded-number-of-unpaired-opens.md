# 337: A link holds a bounded number of unpaired opens

Amends design 310 (an open the link holds until a share pairs with it) and design 325, which
counted the cost of the link's frames as bounded by rules that already stood.

## Decision

**A link holds at most 64 opens that no share pairs with, and none whose name is longer than 256
bytes of UTF-8.** An open past either bound is answered with `fault` naming the other end's number
for the topic, as `refuse` answers one, and nothing is held for it:

- `too-many-waiting` when the link already holds 64. An open for a name the link already holds
  takes that one's place, as before, and is not counted twice.
- `name-too-long` when the name is longer than 256 bytes.

`unshared` is not called for an open answered this way. An open that pairs with a share at once
is never refused by either bound: the link holds nothing for it that the share did not already
make. Both numbers are `LinkOptions`, `waiting` and `nameBytes`, with those defaults.

**The bounds guard an end from an other end it does not trust.** The server's connections take the
defaults, because a page is anyone. A page's link in `@aweftjs/client` and a room's link in
`@aweftjs/sandbox` set both to `Infinity`: the page trusts its server, and the room trusts its
host, which opens every document it names at once while the room shares each only when a module
asks for it.

## Why

The other end chooses how many names it opens and how long each is, and every open no share here
pairs with stayed in the link's map until the link ended. A page with no account, on one socket,
opened 20,000 names of 10 KB each, and the server's heap went from 12 MB to 207 MB with the socket
still open. Where a module declares `offer`, the count of design 325 refused the asks past it, but
the ones it let through and every module declined stayed held: 12 MB to 67 MB. A frame can be
close to the listener's `maxPayload`, so one name can be most of a megabyte.

Sixty-four is above what a page shares before the server shares anything: the client shares a
handful of names, and an application's page waits on fewer than ten. A name is a document's name,
which is short; the longest the stack makes is a prefix and an id.

**Refused rather than dropping the oldest,** because a dropped open would leave the other end's
share waiting with nothing said, which is the silence design 310 exists to remove. A `fault` ends
that share and rejects its `ready`, so the page hears why.

**At the link, not the server,** because the map is the link's, and a link between two processes
of one application has the same exposure as a socket from a page. Both ends run the same rule
(design 053); which numbers an end gives it is that end's trust in the other.

The fault reasons are new words for the reason a `fault` carries. `spec/replication.md` does not
close that list, as design 310 records, so nothing in the spec changes.

## What this costs

A page that shares more than 64 names the server does not share yet has the 65th refused. Raising
`waiting` on a link the application makes is one option; the server offers no setting for it.

## Evidence

`packages/sync/tests/unshared.test.ts`: the 65th open is refused with `too-many-waiting` while 64
stay held, an open again of a held name is not refused, an open that pairs at once is never
refused, a 257-byte name is refused with `name-too-long` while a 256-byte one of multi-byte
characters is held, and a link given its own numbers holds by them.
`packages/server/tests/offer.test.ts`: a socket with no account that opens more names than that is
answered with `too-many-waiting`, and a call on it still answers.
`packages/client/tests/client.test.ts` and `packages/sandbox/tests/documents.test.ts`: a server that
shares 70 long names on the connection, and a host that names 70 documents, reach every one.

## What would reverse this

An application whose pages share more than 64 names before the server does, which would make the
default the setting to raise.
