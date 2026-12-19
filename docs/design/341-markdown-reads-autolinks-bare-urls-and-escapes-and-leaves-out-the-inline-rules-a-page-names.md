# 341: Markdown reads autolinks, bare URLs and escapes, and leaves out the inline rules a page names

Supersedes the part of design 288 that keeps an autolink and an escape as text, and amends its
inline syntax with two forms. The rest of designs 288, 296 and 314 stands.

## Decision

**An autolink is a link.** `<https://example.com>` is an `<a>` on `markdown_link` whose text is
the address and whose `href` is the address as written, and `<someone@example.com>` is the same
with `mailto:` in front. The form is CommonMark's: a scheme of two to thirty-two characters, a
colon, and no space, `<` or `>` before the closing bracket; or an address of the email form. The
`href` passes the check `[text](href)` passes (design 288), so `<javascript:alert(1)>` and
`<ftp://example.com>` are text, as written. Nothing inside an autolink is read as markup.

**A bare `http://` or `https://` URL in text is a link**, on the same entry; both schemes are
ones the check passes. Where it starts and where it ends follow the GitHub Flavored Markdown
specification's extended autolink, with the second implementation's reading of parentheses:

- It starts at the beginning of a text, after a space, or after `*`, `_`, `~` or `(`. A URL
  glued to anything else is text: `href="https://..."` and `?url=https://...` stay as written.
- The scheme is followed by a letter or a digit, and the URL runs to the next space, `<`, or
  `(` with no `)` after it in the URL. One level of parentheses is kept whole; a second level
  ends the URL where it opens. The specification counts parentheses instead and keeps both, but
  the second implementation stops as this one does, so the corpus test can compare the two.
- Trailing `?`, `!`, `.`, `,`, `:`, `;`, `*`, `_`, `'`, `"` and `~` are not part of it, and
  neither is a `)` with no `(` before it in the URL, nor an entity such as `&amp;` at its end.
  The same characters inside it are kept, so `https://example.com/a_(b)` is whole.

A URL that would start inside another match (a code span, a `[text](href)`, an autolink, an image
inside a sentence) is that match's. An image inside a sentence is matched for this alone: its
address after `(` would otherwise be a bare URL, and the image is the characters written. A `www.`
address and a bare email address stay text.

**A backslash before an ASCII punctuation mark prints the mark** and stops it acting as markup:
`\*not italic\*` is `*not italic*` as text, `\[` is a bracket, `\\` one backslash. A backslash
before anything else is a backslash. Inside a code span and an autolink a backslash is itself,
because those matches start first. In a link's destination an escape is undone before the scheme
check reads it, so `[a](https://example.com/a\_b)` goes to `https://example.com/a_b` and
`[a](javascript\:alert(1))` is text. That undoing is part of reading a destination, so it holds
with `escape` left out too: the check reads the address the browser follows either way.

**No link inside a link.** The text of `[text](href)` runs the inline rules again without the
three that make a link, so `[https://example.com](https://example.com)` is one `<a>`.

**`without` leaves inline rules out.** `Markdown` takes `without`, a list of rule names: `code`,
`link` (`[text](href)`), `autolink`, `url` (a bare URL), `escape`, `bold` and `italic`. A rule
named is not run, so what it would have read is the characters written. `***both***` needs both
`bold` and `italic`. With no `without`, every rule runs. A name that is not one of the seven is
an assert naming the list, because a misspelt name would leave the rule on without a word. The
list is read when the component mounts, as `modifiers` is.

Blocks are not switched by name. A page that does not want a heading or a figure in a kind of
text already has the `block` hook (design 314), which draws that block its own way, and a second
way to do that would be two ways to do one job.

**What stays text** is unchanged apart from the three forms above: an image inside a sentence, an
HTML tag, a footnote, a reference link, a setext heading, an indented code block, a backslash at
the end of a line, a `www.` address and a bare email address.

## Why

The text these components draw is not only this repository's READMEs. A job description copied
out of an applicant tracking system, a post a member writes and an article pasted from elsewhere
hold autolinks, bare URLs and escapes, which design 288's corpus did not. Measured on 2,002 job
descriptions, 596 hold an autolink, 258 an escape and 40 a bare `https://` URL, and each showed
its markup (`<https://...>`, `\*`) or a dead address to the reader. The same descriptions read by
the second implementation show none of it.

**The bare URL's trailing edge is the specification's** because a sentence that ends in a URL ends in a full stop,
and a URL in parentheses closes the parenthesis; taking either into the `href` gives a link that
does not open. **The start rule is the specification's too, not the second implementation's**, which links
a URL after any character. Of the bare URLs in those descriptions not after a space or a bracket,
every one sits in HTML (an attribute, `href="https://...`, or a tag's text) or in another URL's
query string (`?url=https://...`). HTML is text here, and a link in the middle of an attribute
would draw half a tag as a link.

**Autolinks take the email form** because it is the same construct in CommonMark, and leaving it
out would show `<someone@example.com>` with its brackets, the defect this note removes.
**`www.` and a bare email address stay text** because they read as written: a person sees the
address they would type, with no markup around it. A link from them would guess a scheme.

**An escape is a modifier** in `TextModifiers`' shape, like every inline form, so the overlap rule
already in place gives it the right reach: it starts at the backslash, before the mark it guards,
so the match that would have started at the mark loses. The emphasis patterns already refused a
delimiter behind a backslash; now the backslash is not printed either.

**An image inside a sentence stays text.** In those 2,002 descriptions, 39 hold one, and every one
is a page's decoration carried in by the copy: a background picture, a location pin, a clock, a
social network's icon, and seven paths relative to a site that is not the one showing them. Drawn,
each would be a broken image or a stray icon in the middle of a sentence, loaded from a third
party's host by every reader. The figure (design 296) is the one image form, alone on its line,
where a writer put it on purpose; a page that wants a different rule draws it with `block`.

**Raw HTML stays text** for the reason design 288 gives: nothing here sets `innerHTML`, so an
untrusted string renders without running anything. Footnotes and reference links stay out: none
of the text measured uses them.

**`without` names rules rather than listing the ones to run** so that a page that says nothing
keeps every rule, and a page that leaves out one rule does not have to repeat the other six. A
kind of text with no links at all names `link`, `autolink` and `url`; one that shows where every
link goes, as a comment box might, names `link` alone and keeps bare URLs.

## What this costs

A bare URL is now a link in every `Markdown`, which a page that drew its own link over a URL with a
modifier sees as two rules on one match: its own modifier runs first and wins a tie, so its rule
still applies, but a modifier that matched less of the URL than the new rule does now loses to
it when the new rule starts first. A bare URL glued to a word or a quote is text, where the second
implementation links it. A `www.` address and a bare email address are text, where GitHub links
them. A URL with a second level of parentheses or an open one ends early, where the specification
keeps it whole. An escape that starts where another match would have started turns that match off
and it is not looked for again, so `\**a*` is `**a*` as text where CommonMark reads a star and an
italic `a`; this is the overlap rule design 288 already states for mixed emphasis. `without` is one more prop; a name added to the seven later is a rule that is on for every
page that did not name it.

## What would reverse this

A consumer whose text writes `www.` addresses or bare email addresses as links it wants followed,
which adds them as two more rules with the same check. A corpus where bare URLs after a quote or
a colon are prose rather than markup, which moves the start rule to the second implementation's.
A consumer that needs an image inside a sentence, which makes it an `<img>` inside the paragraph
(valid there, unlike a figure) under its own rule name, so a kind of text that does not want it
leaves it out.

## Evidence

`packages/ui/tests/markdown.test.ts`: autolinks of both forms, bare URLs with their edges and an
escape compared against the second implementation, each link's address and text as well as the
paragraph's text; the corpus test comparing where each link goes, which holds one bare URL and
no autolink, so autolinks rest on the cases above; an image inside a sentence with an absolute
address as text, with `link` left out too; every ASCII punctuation mark behind a backslash, and
a backslash inside an autolink; the start rule, a `www.` address and a bare email address, where the two
implementations differ by design, asserted by hand from the GitHub Flavored Markdown
specification; a scheme that runs something behind an autolink or an escaped destination as
text; no link inside a link; every rule named in `without` left out, `***both***` needing both,
and an unknown name refused. Each of those checks was seen to fail with the rule it guards
broken. `recipes/ui/examples/markdown.example.tsx` shows the three forms and a `without` list in
both modes, and `recipes/ui/main.ts` reads their links back in Chromium.
