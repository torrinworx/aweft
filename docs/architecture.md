# Architecture

Status: living. What the stack is, what each package owns, and the decisions already taken.
Changes to a key concept need a design note in `docs/design/` before they are built.

`aweft` is a full stack JavaScript framework built on one idea: **there is one definition of
a piece of state, and it works the same on a client, on a server, and in a database.** Every
change to state is a delta, deltas group into commits, and a commit is what crosses every
boundary in the system.

---

## The shape

```
                        aweft  (batteries included, meta-package)
                                        |
        +-------------------------------+-------------------------------+
        |                                                               |
   CLIENT PLANE                                                   SERVER PLANE
   ui, icons                                                      server, jobs
   dom (+ dom/router), client                                           |
        +-------------------------------+-------------------------------+
                                        |
                                    THE ROOM
                            sandbox (+ sandbox/page, /room)      (isomorphic, over ui)
                                        |
                                  ORGANIZATION
                                     modules                     (isomorphic)
                                        |
                                   DATA PLANE
                                  sync      store                (isomorphic)
                                        |
                                    SHAPE
                                     schema                      (isomorphic)
                                        |
                                      CORE
                                      core                       (isomorphic)
                                        |
                                     ENCODING
                                      codec                      (isomorphic)
                                        |
                                       SPEC
                             format + identity + fixtures        (no code)
```

**The one rule:** a package imports from its own tier or any tier below it. Never upward,
never across the client and server planes. The tiers are in `boundaries.json`;
`packages/testing/src/boundaries.ts` enforces them and has its own tests.

**Two exceptions, both named rather than implied:**

1. **Integrators may import across planes.** `aweft`, `ssg`, `testing`, the batteries
   packages, and applications compose the whole stack by definition. They sit above the rule,
   not inside it. Nothing may import an integrator.
2. **`build` is tooling** and sits outside the runtime rule entirely.

An exception the machine knows about is enforceable. An unstated one is how a layering
violation gets built and then depended on.

---

## Repo layout

One monorepo, many published packages, npm workspaces. No extra build orchestrator; the
tooling stays as plain as the code.

```
aweft/
  spec/
    format.md              the delta and commit format, normative
    identity.md            the id scheme
    fixtures/*.json        language neutral conformance vectors
    CHANGELOG.md           append only

  packages/
    codec/                 the encoding: values, deltas, commits, ids, positions
    core/                  observers, observables, deltas, commits, scopes
    schema/                the shape a document must keep, checked before a commit lands
    sync/                  commits between documents over any channel, both ends equal
    store/                 persistence and its driver interface
    modules/               the isomorphic module system, static and dynamic
    sandbox/               isolated execution for stored module code
                           + sandbox/page and sandbox/room subpaths: the two halves of a
                             room on the page, a host act and the stage inside the frame
    dom/                   direct DOM binding, hydration, static render
                           + dom/router subpath: history and URL to state
    ui/                    components and theming
    icons/                 icon sets as modules, and one resolver
    server/                connections and requests behind a gate: the loader it builds from
                           the sources, a listener, the link and the call channel on one
                           socket, the modules' hooks
    auth/                  the first battery: the gate, sessions, sign-in, names, per-user state, the mail flows
    static/                the static battery: a directory of files served for what no route matched
    health/                the health battery: one route that says the process is up and right
    logs/                  the logs battery: what a page and the server did, per visit, in the store
    uploads/               the uploads battery: a file kept in a directory or a bucket, and served at /files/<id>
    notify/                the notify battery: one send to a person over inbox, email and push, the inbox shared live
    jobs/                  a scheduler over an array the application hands in
    ssg/                   pages from a routed site: written at build time, or rendered on request
    build/                 transforms, in two modes
    testing/               conformance runners and harnesses
    debug/                 a document or commit read back as text; the stack never imports it

  recipes/                 one per package, plus one per task
  docs/
```

**Why a monorepo.** Understanding a stack should not require learning where its pieces live.
Separate repositories produce version skew between packages that ship together, several test
runners, and documentation spread across places nobody reads. A monorepo is not a monolith:
every directory above is separately published with its own `package.json`, and all of them
version in lockstep.

---

## What each package owns

| Package | Owns | Must not know about |
|---|---|---|
| `codec` | The encoding: values, refs, deltas, commits, ids, array positions | Observables, reactivity, transport, storage |
| `core` | Observers, observables, deltas, commits, scopes, identity, the seam that can refuse a commit | DOM, network, storage, schema |
| `schema` | The shape a document must keep, and whether a commit keeps it | Who made a commit, transport, storage |
| `sync` | Moving commits between documents over a channel, both ends equal | Who may write, what a commit means, DOM, storage internals |
| `store` | Persisting a document as observable rows, its commit tail, the driver interface | DOM, transport |
| `modules` | Reading module definitions from a directory, a bundle map or a document; dependency order; injection; load and unload | Whether it runs on a client or a server; storage, transport, history; who may load or run anything; which modules load or when |
| `sandbox` | The window: a loader on the far end of a link, the grants, calls as rows, and the runners that make a room; and the page halves, a host act that puts the frame on the page and shares the documents the application names, and the stage inside the frame over the tail of the page's URL | What the code it runs is for; what wall is around the room; who may load, grant or call; how many rooms and for how long; what a granted name lets a module do; whether a write from the room is acceptable |
| `dom` | Mounting, hydration, static render, URL and history, and the prototype a hoisted template is instanced from | Storage, transport, components |
| `client` | One connection to a server for the life of a page: the socket, the link and the requests attached before it opens, asks and a cell that follows one, share handles that keep one document object across reconnects, the retry | Who is on the connection, what a document means, which documents a page shares; users, sessions, cookies; components |
| `ui` | Components, theming, the stage: the acts a URL reaches, and the loader it builds over the sources it was given so an act can be a module name; and the text a page shows, looked up in the render's language where it mounts | Storage, transport, server; what a connection is, and who is on it; which language a visitor gets, and where a catalog comes from |
| `icons` | Turning an installed icon set into modules a page imports: one icon, a whole set, the standard names, and a resolver for a name known only at run time | Which sets an application installs, whether a page fetches, what an icon looks like; any icon data of its own |
| `server` | Building the loader from the sources the application names and loading every module they list; accepting connections and requests through a listener; one socket as a link and a call channel; running the modules' `connection`, `call` and `routes` hooks behind the gate the application supplies | Who is on a connection, who may reach a module, who may write a commit, what a module is for; users, sessions, storage; component internals |
| `auth` | The gate that reads `public` and `needs`, sessions as documents, sign-in and sign-up, the names a person holds (`auth/Roles`: `may`, `grant`, `revoke`, the `implies` table, `first`), the per-user state document, as server modules; a second source, `mail`, for email verification, password change, forgot and reset through `notify/Send`; the client half over a `client` connection: `user` and `names` as cells, `may`, `enter`, `leave`, `state`, `check`, `verify`, `change`, `forgot` and `reset`; and a source of four page modules, `auth/Session`, the `auth/SignIn` form, `auth/Verify` and `auth/Reset` | Which application loads it; which URL any of it is on; which names exist beyond `verified` and what they mean; who grants; who may see a page |
| `jobs` | When a row runs, over an observable array the application hands in: the timers, the cron arithmetic, `last` written onto the row | What a job does; who may add, edit or remove a row; storage; queues, retries, catch-up; modules; component internals |
| `build` | The transforms: markup and JSX to `h` calls, a static subtree to a template `dom` instances, assert calls out of a release build, the text a page shows found and answered, and the release mangle pattern | Which bundler an application uses; whether a page writes JSX, markup or `h`; what a custom `h` does; when source that arrives at run time is compiled, or by whom; whether a missing translation fails a build |
| `testing` | Conformance suites and harnesses for every layer | Nothing. It may know everything |
| `logs` | What a page and the server did, per visit, in the application's store: a client half that records the page, three server modules, and readers any process imports | Who may read a visit; whether to record; retention beyond its defaults; any URL but its one route; a typed value, a private-slot value, an IP |
| `uploads` | A file from a page or a module: the bytes in a directory or an S3-compatible bucket through an adapter, the record in the store, served at `/files/<id>` with the type from the record; a client half that posts with progress; readers any process imports | Who may upload beyond the gate and `accept`; who may read beyond `public` and `allow`; deletion over the wire; expiry; what a file means (no index, resize, transcode); a storage setting from the environment; an IP |
| `notify` | One send to a user or an address over the channels its level picks: an inbox document per user shared live on their connections, email over Resend, push over FCM, each channel's outcome recorded; a client half that hands a page the inbox and registers a device | Who may send to whom; any cap but the one per recipient; templates; whether a `url` is safe to render; any URL; a page writing the inbox; a device endpoint reaching a page |
| `debug` | Reading a running document or commit back as text | Nothing. It may know everything; no runtime package may know it |

---

## Key concepts

A change to any of these needs a design note in `docs/design/` **before** it is built.
This is the list `AGENTS.md` refers to.

1. **The delta and commit model.** What a delta is, what a commit is, and which one crosses a
   boundary.
2. **The wire format.** Anything normative in `spec/`. A change here also needs an entry in
   `spec/CHANGELOG.md`.
3. **The observable kinds.** Object, array, map, and what each guarantees.
3b. **Attach edges and aliases.** Where an observable lives, and what a second reference to
   it does and does not mean.
4. **Scopes.** How a listener narrows which part of a tree it sees.
5. **The replication model.** How commits reach another tree, and what happens when one
   cannot be applied.
6. **Identity.** How ids are made, how wide they are, and what they may not be used for.
7. **The module contract.** What a module is, how it is discovered, ordered, and injected.
8. **The sandbox boundary.** What isolated code can reach, and how a capability is granted.
9. **The mounting model.** Mount, hydrate, and static render as modes of one path.
10. **The boundary rule.** Tiers, planes, and their named exceptions.
11. **The gate.** Who may reach a module, decided outside every module by two functions the
    application supplies, and never by the module.

---

## Decisions already taken

Each has a design note in `docs/design/`, and the note carries the reasoning and the evidence.
This is the one-line summary. A superseded note stays in `docs/design/` and says what
superseded it.

| Concept | Decided, in one line | Design notes |
|---|---|---|
| The unit that crosses a boundary | The commit. Every delta is validated, then applied, then listeners hear it once. Whether a local listener sees a torn state is a matter of `atomic`, not of which subscription it used | 001 |
| Merge rules | None. Coalescing keyed by slot is lossless, and the producer keeps a commit minimal | 003 |
| Identity and credentials | `core` mints object identity and the auth battery mints credentials, from one id source, in different modules with different call sites | 005, 074 |
| The observable array | One implementation, addressed by ordered positions that carry randomness and begin with an integer part, so appended keys stay short; no identity option | 014, 040, 082 |
| Cross-tree bridging | A supported seam, not a reach-in: apply with caller-supplied refs, insert at a position, echo suppression. Not built yet | none |
| Authority | None in the core. Who may write where is the application's rule, written into a link's `accept` or a node's own code. The auth battery, opt-in, keeps the names a person holds and reads them at its gate and through `may`; which names exist and who grants them stay the application's | 053, 057, 289; 009 superseded |
| Attach edges and aliases | One attach edge decides where an observable lives; every other reference is an alias that grants and revokes nothing. On the wire as the edge kind | 010 |
| A refused commit | Reported at both ends of the link with its commit and undo; the link picks no winner, and `reconcile` is how an end yields. A refusal never closes the link | 054; 011, 012, 043 superseded |
| A link | Two equal ends running one protocol. A channel is four functions and carries frames; each end numbers its own topics; a state moves the document rather than replacing it; nothing resumes | 053, 041, 042, 044; 045 superseded |
| Several networks on one document | Every link, store and watcher on a document hears what the others land, so a link over a socket and a store on one document work together and a node forwards between two links | 055 |
| Echo suppression | The first delivery inside an apply is the applied commit; everything after it was made here | 046 |
| A commit closes | With the mutation, or with the `atomic` block. A block that throws rolls back and emits nothing | 015 |
| The inverse | Captured where the prior value is free, in core, in both directions. Nothing on the wire | 016 |
| Scopes | A scope is a prefix of the path a delta names; a step can be a wildcard; an effect follows the depth of its scope | 017, 018, 025 |
| Scopes and values | Two surfaces of one chain: a scope's `watch` delivers commits, a derived value's delivers the value; memoized while observed, two-phase settling | 023 |
| Cells | State outside the document: `mutable`, `immutable`, `timer`, `fromEvent`, and `mutableArray`, a list whose slots hold anything and whose edits are heard one by one. Not attachable; rate limiting exists only here | 024, 026, 081 |
| Writing through a derived value | Declared, never inferred: `map` is read-only, `setter` declares the write half, one caching layer at the transform | 027, 028 |
| A snapshot | `fromSnapshot` inverts `snapshot`, holding what the document says and not what it still indexes | 029 |
| What is public | The delivery plumbing is not; the stack ships one view binding | 030, 031 |
| Style | Terse helper aliases dropped; trailing-underscore properties kept and mangled; a map carries its methods | 019, 020, 022 |
| The shape of a document | `shape`, `list` and `table` for the three kinds, any Standard Schema validator at a leaf; `check` answers whether a commit keeps the shape, `guard` runs it before every commit lands | 057; 032 to 039 superseded |
| Refusing a commit | `intercept` runs before a commit closes, after every delta applied and before any delivery; a refusal rolls back and throws with its reasons, from any source alike | 058 |
| Persistence | One row per observable and a bounded, derived commit tail; a detached observable keeps its row; a dangling alias is dropped when a document opens; a tail that cannot answer says so; nothing recorded about who wrote a commit | 047, 048, 050, 051, 056 |
| Queries | A query names a declared path and an undeclared one is refused rather than scanned | 049 |
| Giving up | "In a row" is measured in time, not in commits taken | 052 |
| Paging | Every hit carries a cursor the driver minted, naming a position in the order asked for; `after` takes it, so a page after a document that was removed or re-ranked carries on from where it was | 060 |
| Persistence on Postgres | The application hands in a pool, the driver owns its tables in that pool's schema behind a version row, and it tells nobody a document changed | 160, 163 |
| Persistence on SQLite | The application hands in a `node:sqlite` handle with its pragmas set, the driver keeps the Postgres driver's tables in it, and a write is one `BEGIN IMMEDIATE` transaction with nothing asynchronous inside | 319 |
| A durable write | One transaction under the document's row lock: the sequence, the slots merged one by one, the edges, the tail entry and the projection, or none of it | 161 |
| Declaring over stored data | `declare` carries the paths, and a driver fills in the projection for every document it already holds that lacks a declared field before it resolves; `projectionOf` ships so a driver outside the package computes the same one | 162 |
| Bytes in a slot | A slot may hold bytes and every driver hands them back as bytes; one that keeps slots as JSON tags them | 163 |
| The module contract | A module exports `deps`, `defaults`, optional `config` and `extensions`, and a default factory; an instance may return `stop`; `imports` is keyed by the last segment of a dependency's name | 061 |
| Where modules come from | Directories, a bundle map, or a document keyed by module name whose entries carry `source`; a source yields candidates and evaluates nothing until `load`; `compile` turns source into exports, plain ES module import by default | 062 |
| What `modules` does and decides | `load`, `unload`, `dependents`, `dependencies`, and `follow` as an opt-in helper; a loader is an instance; nothing decides which modules load, when, how many, or for how long | 063 |
| What `modules` refuses to know | No history, no authority, no storage, no transport: a module document is an ordinary document and everything that works for one works for it | 064 |
| Isolation | Later, behind G4, after `modules` is proven; `modules` claims none and says that loading a module runs its code | 065 |
| A room | A loader on the far end of a link; three documents cross it (`modules` read-only to the room, `room` read-only to the room, `calls` written by both), beside them the documents the application names, and nothing else; nothing inside is ambient | 066, 281 |
| A capability | A granted name on an observable list the application changes; `expose` puts an instance behind a name; inside, the name is an import carrying the instance's functions; a removed name refuses from the next call; modules in one room trust each other | 067 |
| A call | A row in the calls document, in both directions, with JSON text either side and anything that is not data refused by name; the writer deletes an answered row | 068 |
| A runner | `start` makes the room and hands back the channel, `stop` ends it; `inProcess`, `iframe` and `child` ship, bubblewrap and docker are examples; limits are parameters with no defaults; each runner says what it stops and the wall is the operator's | 069 |
| Proof of a runner | The escape suite in `testing`, two halves, append-only, run in every shipped runner and under a real browser for the frame | 070 |
| A room on the page | `Room` on `sandbox/page` runs an act in a frame and `room()` on `sandbox/room` boots a stage inside it over one loader; a factory in the room gets a `client` shaped like the page's and nothing else | 280 |
| Named documents cross | `createSandbox({ documents })` shares each under its key, writable both ways; `modules`, `room`, `calls` and `route` are reserved; the far end refuses an unlisted `share` at once; refusing a write is the application's guard on its own copy | 281 |
| The route across the wall | A `route` document the host shares; the room's stage owns the tail under the host act and nothing above it; `createRouter({ entries })` is where the URL and its entries live; `claimTail` claims a parent stage's tail for a child that is not a stage; a bare `*` act key parks the whole path as its tail and takes no parameter, so a stage under it routes and the act is not rebuilt per move | 282 |
| What leaves the room as data | Errors, rejections and the console levels the host names cross as `Report` data to `handlers.error` and `handlers.console`; a frame forwards all three, a child forwards console, an in-process room forwards nothing | 283 |
| The frame's `allow` | `iframe({ allow })` opens inline styles and images, fonts and media from named origins; `script-src` and `connect-src` never widen | 284 |
| The gate | Required and outside every module: `identify` once per connection or request answers a context or refuses, `access` runs before a module sees a connection, a call or a request; `open` is the trusted case; a module declares `public`, `needs`, or nothing and the auth gate reads it, `server` does not; the application names a `Gate` object or a module that is one, and a composed gate is a module | 071, 241, 289 |
| A connection | One socket behind a listener the application supplies: the link as binary messages, requests as text; hooks run in load order for the modules the gate allows; a share on it requires `accept` | 072, 073 |
| A document on request | A page asks for a document by sharing a name that no share on its connection is waiting for. A module's `offer` hook answers. The server asks the modules after the `connection` hooks, behind the gate, in load order. A refusal ends the page's share with its reason. A decline leaves the share waiting, as before. The client shares again on every new socket, which asks again. Nothing on the wire is new | 310 |
| The boot | `createServer({ sources, store, gate, listener })` builds its own loader and `start` loads every module every source lists; `loader` and `props` are refused; the platform hands in `store` and nothing else, so anything the application makes is a module others `deps` on; `stop` unloads in reverse load order | 240 |
| Sessions and sign-in | Documents in the application's store, tokens from the id source, identity fixed per connection from the handshake cookie; sign-in and sign-out are HTTP routes | 074 |
| Scheduling | One scheduler over an observable array the application hands in: a row says when (`at`, `every`, or `cron` with `tz`) and the application's `run` does the job; `last` is written onto the row and nothing else; nothing is caught up, resumed or retried | 075, 076 |
| The mounting model | One mounter with a host seam: `mount` creates through the page, `render` through the light tree with markers around every dynamic part, `hydrate` claims the server's nodes in place at insert time; user code runs from a queue per root | 077, 078 |
| A component's hooks | `(props, cleanup, mounted, pending)`; `pending` is what `render` waits for; the context is one opaque value threaded through `mount` and never read by the binding | 079, 080 |
| The binding's corpus | Every requirement lands but the cases only a compile step can meet and the build-only internals, which have nothing here to apply to | 083 |
| One connection to a server | `client`, on the client plane beside `dom`: an instance, never a singleton; the socket made and the link and the requests attached before it opens; `url` the page's own origin and never sniffed; `open(url)` the one seam a Node program hands in | 183 |
| Coming back after a drop | The handle keeps one document object for its whole life, every new socket re-shares that object and resyncs it, and the server's state wins over edits made while there was no socket; 500 ms doubling to 10 s, and at once on `online` or the tab becoming visible | 184 |
| Who a page is | `auth/client` hands identity as a cell: `undefined`, `null`, or the id, asked over the socket the page opens anyway, and `auth/Session` gains the `call` that answers it. `enter` and `leave` reconnect, because identity is fixed per connection, and `state()` refuses an anonymous connection instead of waiting. `names` is a second cell, following the `roles` share, and `may` runs the server's check over it, for showing and hiding only | 185, 289 |
| The security standard | ASVS 5.0 at level 2, the WCAG analogue: `docs/security/asvs.csv` gives every level 1 and 2 requirement an owner, a `stack` row names the check that proves it, and `npm run security` fails when the check does not exist | 270 |
| Proof of a server | `securityChecks()` in `testing`, append-only, one named obligation each citing its requirements, run against a server the caller starts; the auth battery and the scaffold run it against themselves | 271 |
| Before the gate | A count per address over a sliding window and the Origin rule, both in `createServer` with values, checked before `identify`; a second count per address, of calls and offer asks over every open connection, refused as `limit` with the connection left open; a call that throws anything but a refusal answers `failed` and is reported | 272, 325 |
| The listener's bounds | A body and a frame at 1 MiB unless `maxPayload` says otherwise, `Infinity` for none; `forwarded` reads the proxy's own entry, or `x-real-ip` | 273 |
| A drawing from a URL | Refused when it can run or reach out; the resolver throws `unsafe-body` naming the icon | 274 |
| Sign-in bounded | Attempts per email and per address, hashes in flight, a password of eight to 256 characters of any composition, `refusePassword` for a list; a session that ended is swept after `keep` days; the gate hands the address on | 275 |
| Whose link it is | `POST /api/verify` takes a verification link only for a request signed in as the link's account; anyone else hears 401 `sign-in` with the account's address and the link stays live; `confirm` from a module asks for no session | 322 |
| A session's connections | `auth/Session` keeps each signed-in connection's `close` through the `connection` hook, and `revoke` and `revokeAll` call it, in the process that ran them; every `checkMs` each process closes those whose session is over, wherever it ended | 323, 333 |
| A session's password | A session carries the mark of the stored password text it was checked against, and is over once the account's is another; the kept session of `revokeAll` takes the new one | 332 |
| A take-over | `enterConfirmed` tells `afterTakeOver` listeners of an account it took over; what the account kept is the application's to clear | 334 |
| One account an address | A new account looks for another with its address once written, and gives way when it finds one | 335 |
| What a token is stored as | A session or link document is named by the SHA-256 of its token; the cookie, the mail and the context carry the token; a name written before that is still read, and a session under one is moved | 324 |
| Nosniff | Every answer from static and from the server carries `X-Content-Type-Options: nosniff` | 276 |

---

## `testing` is a shipped package, not a folder

Test discipline decays at the layer boundary where the person who set it stops being the
primary author. A convention will not prevent that. A dependency will.

`@aweftjs/testing` exports today:

- the **conformance runner** for `spec/fixtures`, so any implementation of the format proves
  it rather than claiming it, together with the **document model** it checks against, which is
  a second reading of the format written from the prose rather than from the implementation
- the **boundary checker**, which decides whether an import edge is legal and is run over the
  real import graph by the root gate
- the **seeded generator** for property tests, so a failure prints a seed that reproduces it,
  and one implementation of it rather than one per suite
- the **driver conformance suite**, so a new `store` driver is correct by passing it rather
  than by inspection. Its load-bearing check runs writers concurrently against slots that do
  not overlap and asserts every one survives, because a suite that tests two writers
  sequentially on one field encodes the lost update as the specification
- the **module harness** (`loadModule`), so an application tests its own modules with the
  tools the stack tests itself with
- the **room escape suite** (`roomChecks`), so a `sandbox` runner proves the window holds
  behind it
- the **listener conformance suite** (`listenerChecks`), so a `server` listener written for
  another runtime is correct by passing it
- the **recording host** (`recordingDocument`), a light document from `dom` that writes down
  every node operation, so a test asserts what a mount did and not only what the tree looks
  like after. It is the DOM mock: nothing pulls in a browser emulation
- the **page checks** (`audit` and `walk` on the `/browser` subpath), axe-core over the page a
  test drives and a Tab walk over its controls, so an application's drive fails on what only
  the rendered page shows (design 267). The page is structural and the package imports no
  browser driver

It grows these as the packages that need them arrive.

One test runner and one assertion library everywhere. Gates are the conformance suite,
per-package branch coverage, and a rule that a package publishes only if a harness exercises
its public exports. There is no test-line-count measure of any kind, and it is banned rather
than merely absent: it measures padding, not proof.

---

## `spec/` is not code

`spec/` holds the normative format, the identity scheme, and JSON conformance fixtures. No
JavaScript.

A format that exists only as one function's behavior cannot be implemented in a second
language, because there is nothing to implement against. Fixtures are what keeps that door
open, and they only cost something while there is one implementation to generate them from.
Retrofitting them later is the expensive version.

---

## Routing

Routing is not its own package. It ships as `@aweftjs/dom/router`, a subpath export, because
history is a browser API and `dom` is the browser package. A subpath tree-shakes to nothing
for an application that never routes.

Two concerns stay separate inside `ui`: a component that renders content, and a context
component that wires browser history to it. Mixing them produces a component that does
template selection, URL routing, static-generation guards and child coordination at once,
which is a file nobody can change safely.

**The principle that matters more than the packaging:** routes are declarable as data,
separately from the components that render them. Some routes are data dependent and can only
be known by running the application, so static generation must be able to walk what it can
and render what it must.

---

## How a future package fits

A new package declares its tier. The tier tells it what it may import. That is the whole
onboarding rule.

| Future package | Tier | Why |
|---|---|---|
| `auth` | integrator | Sessions and identity are state, but a vertical slice crosses both planes |
| `files` | built as `uploads` | An integrator like the other batteries (design 262): the `ui` half is `FileDrop`, the storage half is an adapter behind the keeper, not a `store` driver |
| `agent` | above `schema` | A language model writes state, and `schema` is what keeps the document well formed while it does |
| `crdt` | data plane, beside `sync` | An alternative merge strategy behind the same commit interface |
| `native` | client plane, beside `dom` | A different render target, parallel to the DOM binding |

The agentic goal is not a package. It is what `core`, `schema`, `store` and `sandbox` are
for. `schema` keeps what an agent writes well formed, and what an agent may write at all is
the application's rule, checked where the application chooses.

---

## Recipes

Everything that works lives in `recipes/`, and `AGENTS.md` holds the rule about what a recipe
is. Every package owes one, and this is what each has to demonstrate. Task recipes, which are
indexed by the job rather than the package, are not in this table.

| Package | The recipe must demonstrate |
|---|---|
| codec | a stored commit log validates: every frame re-encodes to the bytes it was read from, and every single byte of damage to it is either refused or accepted as the one spelling of what it decoded to |
| core | a headless app model with cross-field invariants: mutation bursts, commit atomicity observed through watch, undo and redo by commit inversion |
| schema | a real document under a guard: the good change applied, the bad local write thrown and rolled back, the bad arriving commit refused before anything lands, a subtree checked at the path it lands on, and `check` used alone at a boundary |
| sync | two live documents over a real channel converge under concurrent edits; the same protocol runs over a second channel unchanged; a conflict is left swapped and then resolved by a handler that yields; a chain of three converges; a document shared over a link and persisted by a store at once |
| store | write, kill the process, reopen, verify; find-or-create under concurrent open |
| modules | an app assembled from all three sources (a directory, a bundle map, a document), with dependency order and injection asserted; a module document shared over a link loads on the far end; `follow` reloads a changed module and its dependents; `unload` calls `stop`; nothing inside the package touches store or sync |
| sandbox | a hostile module runs the escape suite and stays contained, while a benign module does real work through granted capabilities; and, as the task recipe `recipes/room`, an act module stored on the server runs in a frame on the page: the board it shares reaches the server, its ask carries the page's identity, its navigation is the page's URL under the host act, and what goes wrong inside reaches the page as data |
| dom | mount and hydrate a page with a dynamic list; edits assert exact DOM operations against the mock |
| ui | an interactive page composed from components, driven and asserted against the mock (plus a manual browser page, outside CI) |
| icons | a page naming icons three ways (written out, a standard name, a name fetched when the page runs), with the bundle weighed: the icons it named and not the one it looked up |
| server | a full-stack app on the rail (`sources`, `store`, a named gate, a listener): an authenticated connection syncs state through the application's rules to store and back; an anonymous one reaches only what the gate allows; `gate: open` reaches everything; a gate with no session in it works in its place |
| client | a page against a real listener: a share and an ask made before the socket opens both arrive, the server is restarted underneath it, and the page comes back on its own with the same state document object holding what the server wrote while it was down, with an ask made while it was down answered on the new socket |
| auth | inside the server recipe: sign up over HTTP, connect with the cookie, the state document shared and persisted, sign out and the old cookie is anonymous; in the backend recipe, the first to sign up holds `admin`, a module declaring `needs` refuses the second until a grant made inside the process reaches them with no reconnect, a per-product name covers one product and not another, a verification link mailed through notify grants `verified`, and a reset link sets the password and ends every session; and, in the client recipe, a page whose every part is a module signs up through `auth/SignIn`, reads `user`, opens `state` and signs out, asks for a reset link on `auth/Reset` and sets the password from the link's page, and takes a verification link on `auth/Verify` with `verified` reaching `names` with no reload, the three forms audited and walked in both modes |
| jobs | a scheduled job runs, persists an effect, and survives a restart |
| ssg | a real multi-page site generates, serves, and hydrates without wiping the DOM; and a site written in one language is written in three, with a stored act compiled where it runs, and hydrates in each |
| static | a generated site is served by the stack's own server in one process: a deep link hydrates in place, an unknown URL is 404 with the fallback page, the same URL under the shell setting is 200 and mounts live, and HEAD, the ETag and a climbing path answer as the rule says |
| health | a deploy's verification: the endpoint polled until the shipped build is the one answering, then the two states a poll must not mistake for health, a store that stopped answering and a check that threw |
| logs | a page recorded end to end in a browser and the visit read back: a page error, a rejection, a console error, a failed call on both sides, a commit's shape with a private slot absent, a typed character never stored, a non-character key kept, a refused write, sign-in mid-visit, and the browser facts |
| uploads | a page under the gate uploads a picture from a drop zone with progress and it paints from `/files/<id>` with the type, the tag, `immutable`, `nosniff` and `sandbox`; an anonymous post is 403 before its body is read; a wrong type, wrong bytes, an oversized file and the application's own `accept` each refuse with their status and reason on the page; a module makes a file of its own; the readers list them; `remove` takes bytes and record; the static battery behind it answers unknown URLs and never a file |
| notify | two pages of one signed-in user hear a module's send live and mark it read for each other, a device registered from the page, email and push against two fake services with the record on the item, a dead device forgotten, a failed mail kept, a forged write refused, the per-recipient cap, a restart over the same driver, and a server with no store doing a contact form's job |
| build | the transforms build a real page; assert stripping is verified in the output |
| testing | consumed by every other package's suite; its recipe is everyone else's |
| debug | a bug found in a document the reader did not write, using only what the package prints |

---

## Build order

Do not start a phase until the previous phase's packages are foundational-complete, as
defined in `AGENTS.md`.

1. `spec` + `codec` + `testing`. Nothing else compiles without these, and the fixture suite
   has to exist before there is a second consumer of the format.
2. `core`.
3. `schema`. The shape a document must keep, checked before a commit lands.
4. `store` + `sync`.
5. `modules`.
5b. `sandbox` (design 070), the compute room.
6. `dom` + `build`, with hydration and route data designed in rather than bolted on.
7. `ui`, `icons`, `ssg`.
7b. The page halves of `sandbox` (design 280), which sit over `ui`, `dom` and `client`, so the
    package is tier 7 and its compute room still imports nothing above `modules`.
8. `server`, `jobs`, `client`, the batteries. `server`, `auth` and `jobs` were built ahead of 6
   and 7, after a re-read of the eight packages then built; `client` and the `auth` client half
   followed. The other batteries wait their turn here.

---

## Naming and API conventions

Conventional names are what humans and agents already have models for. Rename nothing that a
neighbouring library already names well; name distinctively only where the conventional word
is wrong or missing.

**Standard vocabulary, kept:** `Observer`, `mount`, `.watch`, `.effect`, `.map`.

**Deliberate choices:**

| Name | Why this word |
|---|---|
| `scope` | What it does is narrow which parts of a tree a listener sees. `.path()`, `.ignore()` and `.shallow()` read as scope builders. The nearest neighbours in other libraries are selector and lens |
| `add` / `replace` / `remove` | The same three words as JSON Patch. The format is specified for cross-language use, so an implementer reading `replace` already knows the semantics |
| `watch` delivers commits | The safe thing is the default. A subscription that hands out mid-transaction state should have to be asked for by name. `dom`'s `watch(value, fn)` keeps the rule: it is `effect` over a value that may or may not be reactive, and a cell's `watch` delivers that cell's changes |
| `replica` | Replication topology and delta replay are one concern with one name |

**Two underscore conventions, and they are never conflated.** A leading underscore is a
*behavioral* rule: runtime-private from wildcard observers. A trailing underscore is a
*build* rule: an internal surface that release builds mangle. Both are documented at their
definition sites. An internal surface another package legitimately needs goes behind an
exported symbol or a documented subpath export, never a naming convention.

---

## Modules as documents

The most important capability in the stack: **a module stored as data, transmitted, compiled,
and run.** This is the primitive that lets a program write a program, and later, with
`sandbox`, run it safely.

A module document is an ordinary document. Everything that already works for a document works
for a module, and `modules` does nothing to make that so:

- **Stored** by opening the document through `store`. `modules` never sees a store.
- **Sent** by sharing the document over a link. `modules` never sees a link.
- **Versioned** by the document's commit history, which `store` keeps and `truncate` bounds;
  undo is core's inverse. `modules` adds nothing and requires nothing of the history.
- **Run** by handing the document to a loader as one of its sources. The loader reads each
  entry's `source`, turns it into exports through `compile`, and instantiates it through the
  same graph a module from a directory goes through (design 062).

What `modules` does not decide: which modules load, when, how many, for how long, in which
process, or at what rate; and who may read, write, load or run one. Those are the
application's, above the library, and a loader is an instance so an application makes as many
as its tenancy needs (design 063, 064).

**Isolation is a separate package.** `sandbox` runs a loader on the far end of a link inside a
room a runner made, and `modules` needed no change for it (design 066 to 070). `modules`
still claims no isolation and says so: loading a module runs its code. The room's window is
the sandbox package's; the wall around the room is the operator's.

---

## Default modules, the batteries

A full stack application should not start from nothing. The stack ships default module areas:
`auth`, `geo`, `health`, `logs`, `moderation`, `notify`, `posts`, `state`, `static`, `uploads`,
`users`. (`files` and `uploads` were one area, and are `uploads`. Email is a channel of `notify`,
not an area of its own.)

The loader gives an application's own directory precedence over the library's, so an
application overrides a default module by writing one with the same name, configures one
without forking, and disables one outright.

A default area is a **vertical slice**: server modules, client components, and a schema. That
crosses the plane boundary, so these are integrators, not members of either plane.

```
@aweftjs/auth        server modules + client views + schema
@aweftjs/uploads     upload and serve + a client half + storage adapters (built)
@aweftjs/notify      one send over inbox, email and push + the inbox on the page (built)
@aweftjs/users       profiles and validation
@aweftjs/posts       the generic content module
@aweftjs/geo         geocoding and map components
@aweftjs/moderation  image and text moderation
```

`aweft`, the meta-package, bundles the common set, so `npm i aweft` gets auth, users, notify
and uploads working. `auth`'s server half is built (design 074), its client half on
`@aweftjs/client` (design 183, 185), and its views ship as page modules a stage loads by name
(design 245): a battery's view is a module like any other, and the application puts it on a URL
by naming it in its acts map. No battery picks a URL. Names are `auth/Roles` (design 289): a
person holds names, dotted and covering what is under them, a table in configuration says
which imply others, the gate reads `needs` off a module against them live, and the page reads
the same document. The mail flows are a second source, `mail` (design 290), that names
`notify/Send` in its `deps`: a verification link grants `verified`, to a request signed in as
the account it was mailed to (design 322), a reset link sets the password and ends every
session, and a change ends every other one; either ends the account's other reset links
(design 328). Ending a session closes the connections the
process holds for it (design 323), and each process closes within `checkMs` those of a session
that ended elsewhere (design 333). A session is tied to the password it was checked against
(design 332), and a session or a link is stored under the hash of its token (design 324).

The static battery is built (design 249). `@aweftjs/static` is a source of one server module,
`static/Files`, which answers every HTTP request no route matched with a file from a directory:
the exact path, then `<path>/index.html`, then `404.html` or, when its configuration says so,
`shell.html`. A segment that begins with a dot is never a file and never reaches the disk. It
carries `public` from its configuration, so one word makes a site private, and it makes the
process that runs an application the host that serves its generated pages.

The health battery is built (design 258). `@aweftjs/health` is a source of one server module,
`health/Check`, which answers `GET /api/health` (and HEAD) with `ok`, `time`, `started`, the
application's `info` and its named `checks`: 200 when the process and, when there is one, the
store answer, 503 when the store does not, and never the error. A check adds detail and never
decides `ok`.

The logs battery is built (design 261). `@aweftjs/logs` is a source of three server modules and
a client half. The page's `createLog` wraps its client and records the page's errors, console,
commits (as shape, through the `skip(Infinity)` wildcard of design 259, so a private slot's
value never leaves the page), asks, status, URL and input; the server's `logs/Observe` records
its calls, requests, refusals and failures through the `observe` hook of design 260, into the
same visit. Batches go over HTTP to `logs/Record`, `logs/Visits` keeps the documents and prunes,
and the readers (`visit`, `visits`, `errors`, `prune`) plus a Metabase view read them back. It
records no typed value, no IP, and no private-slot value, and it decides nothing about who may
read a visit.

The uploads battery is built (design 262). `@aweftjs/uploads` is a source of three server
modules, two adapters and a client half. `uploads/Receive` answers `POST /api/uploads` with one
file as the body, checked against the configured types and caps and the first bytes, streamed
into storage through an adapter (`directory`, or `s3` signed with no dependency), then handed to
the application's `accept` before the record is written; `uploads/Serve` answers `GET
/files/<id>` from the record with a strong tag, `immutable`, `nosniff` and `sandbox`, behind
`public` and an `allow` rule; `uploads/Files` is the keeper a module names in `deps` for `put`,
`open` and `remove`. It is listed before `static` in `sources`, because the load order follows
the listing (design 263) and `static/Files` answers everything it is asked. No delete route, no
expiry, no IP: those stay with the application.
The notify battery is built (design 268). `@aweftjs/notify` is a source of three server modules
and a client half. `notify/Send` is the broker any module names in `deps`: one `send` to
`{ user }` or `{ email }`, over the channels its level picks (the inbox; push; email) unless the
send names them, with what each channel did written into the answer and onto the item, and a
channel that fails never losing the message or throwing out of the send. `notify/Inbox` keeps
`inbox:<user>`, the last two hundred items, shared live on every connection of theirs and
written only by the server; the page marks items read through the one call. `notify/Devices`
keeps `devices:<user>`, never shared, for push. Email is Resend and push is FCM v1, both over
`fetch` with no dependency, chosen by configuration, and the application's own sender or pusher
is a function in the same configuration. One cap ships, per recipient per hour. Who may send to
whom, every per-sender cap and every template stay in the module that calls `send`.

They split per area rather than shipping as one package because an application that wants
auth and not posts should not carry posts, and an agent reading `@aweftjs/auth` should find
only auth.

---

## Module history is the document's history

A module document's source is a slot, so every edit is a commit, and the commit tail `store`
keeps is the version history: undo by inversion, any earlier version by replay, replication of
the history over the same protocol, with no machinery in `modules` (design 064).

Two things that follow:

1. **How much history to keep is the application's policy**, set with `truncate` on the
   document, the same as for any document. Nothing in `modules` discards a version or refuses
   a write because a history grew. An application that wants versions readable as data rather
   than by replay keeps them as state in the module document, which is its shape to choose.
2. **Granularity.** Agents rewrite whole files, so whole-source commits match the real edit
   pattern. Do not reach for a structured source tree to get finer deltas.

---

## Rendering, hydration and SEO

Later phases, but they constrain `dom` from the start, so they are recorded now.

The goal is server and build-time rendering inside a single-page model: a page renders on a
server at request time, or is baked at build time, or runs purely in the browser, from one
source.

`@aweftjs/ssg` does the first two. `createSite` writes a site's pages at build time. `createPages`
renders each page when it is requested: it asks the page's reads as a visitor nobody knows and
writes their answers into the page. In the browser, `replay` gives those answers to the page's
client, so the hydration asks the server for nothing (design 304).

Constraints on `dom`, holding from the phase it is built in:

- static render, hydration and normal mounting are **one code path with a mode**, not three
  implementations that drift
- rendering must work with no DOM present
- the same component source runs in all three modes
- there is an async settling primitive, because generation must wait for content before
  serializing
- server-rendered nodes are **adopted in place**. An application that wipes the DOM and
  remounts has a visible flash, and hydration is what removes it

**The head system is part of the rendering design**, not components that happen to write
tags. Two requirements fall out of that:

- **No module-level singleton state.** A head registry at module scope is correct in a browser
  with one document and a correctness bug on a server rendering several pages at once. It
  becomes per-render context.
- **Output snapshot tests.** The whole job of a head component is producing correct output for
  crawlers, and the failure is silent: the page looks fine and the tag is wrong. Render a
  page, assert on the emitted markup.

---

## Contexts

Contexts maintain a real tree: a node knows its parent and its live children. Anything that
needs the shape of that tree must be able to ask for it, rather than rebuild it from
something else.

Three requirements:

1. **Introspection.** A supported way to enumerate nodes, walk from a node to its parent or
   children, and read a node's resolved value from outside a consumer. Static generation needs
   it today, developer tools need it later.
2. **Stable identity.** Context state that is valid only for one mount cycle cannot be
   indexed. A node needs a key that survives a remount.
3. **Per-render registries.** A registry at module scope is the same singleton bug as the
   head system, and it fails the moment two renders share a process.

Sequence this with the rendering work. Server rendering forces the registry question anyway,
and the two fixes overlap.

---

## One transform, two modes

`@aweftjs/build` exposes one transform implementation with two entry points:

- **build mode**, `aweft()`, a bundler plugin, the normal path for application code
- **runtime mode**, `transform()`, callable in a browser, for compiling source that did not
  exist at build time

One implementation, shared conformance tests proving both modes produce identical output for
identical input. That equality is testable and is a fixture suite, not an assumption:
`packages/build/tests/modes.test.ts` runs every equivalence fixture through both and compares
the code and the map byte for byte.

Four passes, in the order a node reaches them: markup in a template literal becomes `h` calls,
JSX becomes `h` calls resolved by ordinary scope, a static subtree becomes a template `dom`
instances per document (design 089, 093, 094), and a release build loses its assert calls
(design 097). Hoisting happens only where `h` is provably `dom`'s in that file (design 092).
A fifth, off unless asked for: every literal a page shows becomes a `text()` call from `ui`,
looked up in the render's language where it mounts, and the keys are answered so a build can
write the catalog (design 277, 278).

The transform's own risk is changing what a program means, so the package's suite is an
equivalence suite: each fixture runs as written and transformed, mounted, rendered and
hydrated, over a document whose nodes clone and one whose nodes do not.

**Why it is not optional.** If the transform that *validates* stored module source differs
from the transform that *executes* it, then a module validates, is stored, and breaks at
render. Three consumers need the runtime mode: validating serialized modules before storage,
compiling inside the sandbox, and the playground in the documentation site.

The build-mode half stays development-only, so a browser bundle carries a parser only when a
page actually compiles code.

---

## Proving the stack works

Three tiers, because each catches failures the others structurally cannot.

**Tier 1, one recipe per package.** A small real program per package, public exports only,
running in the root gate and asserting its own outcome. Catches a broken API. The table of
what each must demonstrate is above.

**Tier 2, integration recipes.** Task recipes that deliberately span packages. They catch two
packages disagreeing, and catch a design being unpleasant to use, neither of which a
per-package program can see. Several small ones rather than one large application, so each
names the seam it covers and a failure says which seam broke. The documentation site lives in
its own repository and proves nothing here.

**Tier 3, real applications**, ordered by what each exercises rather than by size, so a
failure lands somewhere recoverable.

| Application | What it proves |
|---|---|
| A small static site | static generation, head and SEO, hydration, routing |
| A second static site | the same surfaces again, confirming the first was not a fluke |
| A content site with a backend | server modules, scheduled jobs, a data pipeline, database access |
| A live collaborative app | sync under load, agent-written modules, the sandbox, high-rate mutation |
| A multi-tenant platform | serialized modules, capability grants, resident processes, isolation |

---

## Publishing

- **`aweft`**: the unscoped meta-package, batteries included. What someone installs to get
  the whole stack. Not built: it bundles batteries that do not exist yet.
  Until then the name holds a stub at `0.0.1`, published once from outside the workspace,
  whose README points to `@aweftjs/*`.
- **`@aweftjs/*`**: the individual packages. Published.
- Site: `aweft.dev`.

All packages version in lockstep.

A published package carries compiled JavaScript in `dist/` and the declarations beside it,
because Node refuses to strip types from a file under `node_modules`. This repo, and an
application carrying it as a submodule, read the TypeScript in `src/` instead and build nothing.
One `exports` map serves both, through the `aweft-source` condition (design 256).

`npm run build` writes every package's `dist/`, each package's `prepack` writes its own, and
`npm run publishing` reads the manifests for every way a publish would carry the wrong thing.

