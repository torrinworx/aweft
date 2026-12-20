# 344: A mount takes each job once, and an element any number of children

Amends design 077 (the one mount path) in how its queue is read and how a reactive child finds its
place, and design 107 (`ui`'s `h`) in how it hands children on. Nothing a page renders moves: the
jobs run in the order they ran, and an element holds the nodes it held.

## Decision

**The mount's queue is read with an index.** A drain runs the job at the index and moves the index
on, so taking a job costs the same however long the queue is, where `shift()` moved every job behind
it. Jobs queued during a drain go on the end and run in the order they were queued, as before. The
array is emptied of the jobs that ran once, when the drain ends.

**A reactive child stops looking for its place at a sibling not yet mounted.** A child that is a
cell, a component or a list goes before the first node of the reactive siblings after it, so each
one looked through every sibling after it. Siblings mount in order, so during a first mount every
sibling after the one mounting has nothing yet, and the look ends there. Once all are mounted it
looks as before, past the siblings that hold nothing.

**No list a page or a text decides the length of is spread into a call** where these renders
threw. `ui`'s `h` hands its children on to `dom`'s `h` as the `children` prop, which `dom` reads as
it reads the rest arguments. Folding the claims of a themed child, collecting a bound child's
signals in `h` and in a template's hole, and gathering a slot's children for `categories` and
`Switch`'s default, append in a loop. `Markdown` and `Typography` hand a block's children, a paragraph's runs
and a table's rows to `h` as `children`.

**`ui`'s `h` reads the `children` prop as it reads the rest arguments**, as `dom`'s does: a themed
child in either folds into the element's own bracket. Children given both ways are an assert, with
the words `dom` uses.

## Why

A spread puts each value on the engine's stack as an argument. Node holds about 120,000; a call
that spreads into a call that spreads again holds about half that. Measured on a server render
before this change: 200,000 characters of `**a** `, of `` `a` `` or of `\*` threw, one paragraph of
about 70,000 runs spread by `Typography` into `h` and by `h` into `dom`'s `h`; a table of 20 columns
over rows of `|` threw from 10,000 characters, at `claims.push(...inner.claims)` in the fold; a
`<ul>` of 100,000 themed items threw. Each is a text an untrusted writer hands a page, or a list a
page renders.

`shift()` on a long array moves the rest of it, so a drain of n jobs cost n squared moves. A mount of
200,000 components took 11.8 s, against 0.2 s read with an index; 200,000 characters of `# a`
lines, 50,000 headings, took 2.7 s on a server render and grew three times when the text doubled. A
`<p>` of 100,000 cells took 9.3 s to mount, the place of each found through all the siblings after
it, against 0.1 s.

**The prop form folds** because otherwise the two forms of one element render differently: given as
`children`, each themed child kept a bracket of its own, two comments per child in a server render,
where the rest arguments fold them into one. `Markdown` moves its children to the prop and has to
render what it rendered, and an application that writes the prop gets what the rest arguments give.

**An index rather than a ring** because the queue only grows during a drain and is emptied at its
end: there is no slot to reuse while it runs.

## What this costs

The queue keeps each job until its drain ends, where `shift()` let a job go as it ran: a drain of n
jobs holds n closures at its peak. Measured on a table of 48,740 cells rendered on a server, the
heap's peak moved from 739 MB to 759 MB; the nodes those jobs made are held anyway.

An application's own spread, `h('ul', {}, ...items)`, still puts its items on the stack at its own
call, and past about 120,000 the engine throws before `h` runs. The `children` prop takes a list of
any length; the READMEs of `dom` and `ui` say so.

A page that gave `ui`'s `h` themed children as the prop now renders one bracket around them, not one
each, and a plain element given them that way is a mounter, where it was the node: code that used it
as a node, which neither this repository nor the application built on it does, has to mount it. A
server render and the hydration that reads it come from the same version, so the two agree. A
`children` prop that is not a list is the assert `dom` gives, now given by `ui`'s `h` first; with
asserts stripped it throws where it rendered nothing. A mark given children both ways is that
assert too, where the rest arguments won.

A sibling whose handle went because its element is being taken down ends a look, as one not yet
mounted does, where before the look went on past it. Nothing mounts into an element while it is
taken down.

## What would reverse this

A drain long enough that holding its finished jobs matters, which would drop them as it goes. A
mount that does not run siblings in order, which would need the look to go on past a sibling with
no handle. A reason for the prop form to keep a bracket per child, which no test in this repository
holds.

## Evidence

`bench/children.ts` and `bench/markdown.ts`, before and after, in `bench/README.md`.
`packages/dom/tests/mount.test.ts`: 200,000 components mount under a bound the queue read with
`shift()` takes five times over; a job runs once when a later change drains the same mount; a `<p>`
of 200,000 cells mounts under a bound, and inside a `<div>` mounts at all; a cell that empties and
fills comes back between its siblings. `packages/dom/tests/template.test.ts`: a hole takes a child
of 200,000 cells. `packages/ui/tests/mark.test.ts`: a slot and `Switch`'s default each take 200,000
children. `packages/dom/tests/component.test.ts`: jobs queued during a
drain run after the ones before them. `packages/ui/tests/h.test.ts`: the prop and the rest arguments
render the same HTML, and 100,000 themed children as arguments and 200,000 as the prop render.
`packages/ui/tests/markdown.test.ts`: each paragraph shape that threw renders at 200,000 characters,
`\*` at 400,000, and a text of 130,000 rules renders.
