# 343: A markdown table holds twenty columns, and a text fills 10,000 cells

Amends design 288 (what a table is) and design 342 (what a text costs). Every table of twenty
columns or fewer, in a text that fills fewer cells than it has characters and fewer than 10,000,
renders as it did, and `parseBlocks` answers it as it did, except that a delimiter row of more than
20 cells gives 20 alignments.

## Decision

**A table holds its first 20 columns.** A header with more than 20 cells keeps the first 20, and a
cell past the 20th in the header, the delimiter row or a row is dropped: it is not drawn and
`parseBlocks` does not answer it.

**A text fills no more cells than it has characters, and 10,000 at most.** A short row is filled
out with empty cells to the header's width, as GitHub draws it, so a row of 3 cells under a header
of 8 draws 8. The cells filled are counted over the whole text, every table in it, and a row whose
filling would take the count past the text's allowance draws the cells it has and fills none. A
later row whose filling still fits is filled.

## Why

A table fills each short row out to the header's width, the GFM rule (`marked` does it too). So a
header of W cells over R rows of one `|` each is about 4W + 2R characters of text and W x R cells,
and the cells grow with the square of the text: a header of 200 columns over 400 rows of `|`, 1,602
characters, is 80,000 cells and threw on a server render; 802 characters (100 over 200) took 932 ms
and wrote 1.5 MB of HTML. An untrusted writer, a member's comment, holds a render that long or fails
the page. No reading of the text makes that linear with the same output, because the output itself
is quadratic.

**The column cap alone is linear and still too much.** With W at 20, a row adds at most 20 cells and
a row is at least two characters, so a table draws up to 10 cells per character of text. Measured on
a server render with the cap alone, a header of 20 over rows of `|`: 10,000 characters drew 99,200
cells in 2.1 s on a 1.5 GB heap, 20,000 drew 199,200 cells in 5.4 s on 2.6 GB, and 40,000 ran a
4 GB heap out of memory and ended the process. A cell costs about what any element costs, roughly
13 KB of heap and 20 microseconds on a server render; what is wrong is the count. A table whose rows
are written out in full draws about one cell per two characters.

**With 10,000 fills** the filled cells are bounded by a number and the rest are cells the writer
wrote, one per character at most (`||||`). The same shape at 100,000 characters draws 59,954 cells
in 1.6 s, and at 200,000, 109,954 in 3.0 s: what any text of one element per character costs.

**And no more than its characters**, because a page renders many texts. A fixed 10,000 alone let a
text of 1,136 characters, 20 columns over 527 rows of `|`, fill 10,541 cells, so a page of short
comments drew about ten cells per character on it. With the allowance at the text's length, a text
draws at most about two cells per character, filled and written together, on any page.

**Columns and fills, not rows.** A cap on rows ends a long table written in full, which is ordinary
data. A cap on columns is visible in the source, the header's 21st cell, and touches no table a
document in this repository holds: the widest is 5 columns. Twenty is four times that, and a writer
who needs more columns has data, not prose, and a data grid is `Table`.

**A row past the fills draws what it has**, a ragged edge, where cmark-gfm, which bounds the same
thing (`MAX_AUTOCOMPLETED_CELLS`, 524,288), stops reading the line as a row and ends the table, so
the rest of it is a paragraph of pipes. Both are linear; the ragged row keeps a reader's table a
table. The count is per text and not per table, because a text of many small tables would otherwise
fill 10,000 cells each.

## What this costs

A table wider than 20 columns loses its columns past the 20th, silently: no marker says a column was
dropped. A text whose short rows leave out more cells than it has characters, or more than 10,000,
draws its later short rows ragged: a header of 20 short cells over a dozen or so rows of one cell. The corpus test against `marked` holds neither; a document that has one renders differently
from GitHub.

A text of one cell per character, rows of `|` past the fills or rows of `||||`, still costs what
that many elements cost on a server render: about 1.1 GB of heap at 100,000 characters. That is the
cost of an element, the same for a list of 50,000 items, and outside what this note decides.

## What would reverse this

A real document that needs more than 20 columns, or more than 10,000 cells filled, which would raise
the number; the bound on growth holds for any fixed number. An element that costs a page much less
on a server render, which would let both numbers rise.

## Evidence

`bench/markdown.ts`: a header of 100 columns and one of 20, each over rows of `|`, at 10,000 to
200,000 characters, before and after, in `bench/README.md`. `packages/ui/tests/markdown.test.ts`:
a table of 21 columns draws 20 and `parseBlocks` answers 20 for its header and rows; a table of 20
is unchanged; a short row under a header of 8 draws 8 cells; the fills stop at 10,000 over two
tables, a row that fits after one that did not is filled; a short text fills no more cells than its
characters; the hostile shape at 200,000 characters draws 10,000 cells more than its rows write,
counted on the blocks and on a render.
