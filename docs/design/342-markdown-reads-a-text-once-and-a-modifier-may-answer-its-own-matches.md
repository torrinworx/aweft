# 342: Markdown reads a text once, and a modifier may answer its own matches

Amends design 181 (how `TextModifiers` finds its matches) and design 288 (the patterns `Markdown`
reads with, as designs 296 and 341 extended them). What either reads is unchanged: every block,
id, box name, link, image and run of bold is the one it was.

Amended by design 343: what a table draws grows with the text too, because a table holds 20 columns
and a text fills at most 10,000 cells.

## Decision

**Every pattern `Markdown` runs reads a text in time that grows with its length, not with its
square.** A text an untrusted writer hands a page, a comment or an article, cannot hold a server
render for seconds.

**A modifier may answer its own matches.** Inside `ui`, the pass of design 181 asks a modifier for
a function kept under a symbol the package does not export, and runs `check` as before when there
is none. The function answers what `text.matchAll(check)` would: the same matches at the same
places, in the same order. `check` stays the pattern, so a reader of the list sees the rule it
always saw, and the overlap rule is untouched.

`Markdown`'s link, image-inside-a-sentence and bold rules carry one. Each of those patterns reads,
from a start, up to a boundary before it can fail: a link's words and an image's alt text up to the
next `]` or line end, a bold run up to the end of its line looking for its closing marks. Every
later start of the same form before that boundary reads up to the same place and goes on from there
the same way, so when one start fails, all of them do. The function runs the pattern at one start;
when it fails, it does not try the starts of that form before the boundary, and the pattern alone
tries each of them again, reading the same stretch once per start. Where the pattern matches, the
pattern decides the match: the function only decides which starts not to try.

**The block patterns are rewritten to read the same strings.** The heading line, the end of a
heading (`\s+#+$`), the table's delimiter row, a list item, the two spaces of a hard break, and the
link inside a heading's id or a box's name each held two quantifiers that could share the same run
of characters, so a failed line was read once per way to split that run. Each is now written so
that a run is taken whole, and each matches the same strings with the same groups.

## Why

Measured with `bench/markdown.ts` on one machine, a server render, at 50,000 and 100,000 characters:
spaces then a letter 696 ms and 2,954 ms; a heading, spaces and a word 1,771 ms and 7,027 ms; `[`
repeated 821 ms and 3,267 ms; `![a` repeated 311 ms and 1,376 ms; `**a ` repeated 173 ms and 691 ms;
a delimiter row, then spaces, 1,646 ms and 6,783 ms. Each grew four times when the text doubled. An
application that renders members' articles of up to 100,000 characters on every cache miss is held
that long by one of them.

**The output does not move** because a page sees it. A narrower pattern, one that ends a link's
words at the next `[`, is linear too, but `[a [b](x)` would then link `b` where it links `a [b`
today, and a writer's text would render differently after an upgrade with nothing changed in it.

**The pattern stays the definition** because a second matcher written by hand beside it is a
second grammar, and two grammars drift. Here the engine still reads every match; what is added is
one fact per form, where its failure carries to, and a property test holds each function to its
pattern's own `matchAll` over seeded random text.

**The symbol is not exported** because `Markdown` is its one user. An application's own pattern
that reads to the end from every start has the same cost, and its fix is the application's
pattern.

## What this costs

Three rules find their matches through a loop in this package rather than inside the engine: a
regex call per start that the pattern could match at, where `matchAll` makes one call. A change to
one of those three patterns has to keep its forms true: what a match starts with and what it reads
before its boundary. The property test fails when it does not. A pattern rewritten for speed reads
worse than the one it replaced; each says why in a comment.

The timed tests in the gate bound how the time grows, not how fast a render is: 200,000 characters
under 500 ms, where each old pattern put back took from 3 to 17 seconds and the new ones take under
20 ms. A machine slow enough to cross that bound would fail many other tests first.

## What would reverse this

An application whose own modifier needs the same, which would export the symbol as a documented
part of `TextModifier`. A rule whose failure at one start does not carry to the next, which cannot
use the function and needs its pattern rewritten instead.

## Evidence

`bench/markdown.ts`: each shape at 10,000, 50,000 and 100,000 characters, before and after, in
`bench/README.md`. `packages/ui/tests/internal.markdown.test.ts`: the three functions against their
patterns' `matchAll`, and each rewritten block pattern against the one it replaced, on seeded
random text over the characters each reads. `packages/ui/tests/markdown.test.ts`: each hostile
shape rendered on a server under a bound, each seen to fail with the old pattern back.
