# Benchmarks

Nothing here is part of any package and nothing here is gated. These scripts exist so a
performance claim can be re-run instead of believed: every claim in a README or a design
note cites one of them and the
numbers it printed.

## The loop for proving a change

Follow it in order. A step skipped is how a change that did nothing gets kept.

1. **Baseline.** Run the committed script, unchanged, on the machine you are about to measure
   on. Numbers from another machine, another day or another script are not a baseline.
2. **A hypothesis with a number.** Say what you think is slow, why, and how much you expect to
   get back. "This should help" is not a hypothesis; "one system call per id is most of the
   cost of making ten thousand objects, so pooling should take the create path from 61 ms to
   about 35" is.
3. **The change on a copy.** Make it outside the repo, on a copy of the sources the script
   reads. A change measured in place is a change you have already decided to keep.
4. **The same script again.** Same script, same shapes, same machine, back to back with the
   baseline. Alternate the two if the machine is busy.
5. **Keep it only if it moved.** The move has to be larger than the noise band below, nothing
   else in the script may regress, and the root gate has to be green with it. A change that
   wins one line and loses another has not been measured yet, it has been chosen.
6. **Write both numbers down.** Before and after, naming the script. An experiment that showed
   a change was unnecessary is a good result and gets written down too: the plan loses a change
   it did not need.

## The scripts

| Script | What it answers | Run |
|---|---|---|
| `derived.ts` | What derived value propagation costs, on four graph shapes | `node bench/derived.ts` |
| `write.ts` | What a write costs before anything derived from it runs | `node bench/write.ts` |
| `store-postgres.ts` | What a write costs on the Postgres driver, in milliseconds and write-ahead log bytes, and what a declared read costs through its index at 20,000 documents | `node bench/store-postgres.ts` |
| `replicate.ts` | What replication costs: position bytes, commit bytes, distinctness | `node bench/replicate.ts` |
| `guard.ts` | What a guard costs per commit as the document grows | `node bench/guard.ts` |
| `compile.ts` | What loading a module costs per distinct source | `node --expose-gc bench/compile.ts` |
| `dom-grain.ts` | Which grain the DOM binding consumes, against a linked fake tree | `node bench/dom-grain.ts` |
| `dom-rows.ts` | The row table in Chromium: create, update, swap, remove, clear | `node bench/dom-rows.ts` |
| `dom-heap.ts` | Ten create-and-clear cycles in Chromium, heap after each, both idioms | `node bench/dom-heap.ts` |
| `dom-alloc.ts` | What creating 10,000 rows allocates in Chromium, by the function that allocated it, both idioms | `node bench/dom-alloc.ts` |
| `dom-live.ts` | What 1,000 rows still hold in Chromium once they are up, by the function that allocated it, both idioms | `node bench/dom-live.ts` |
| `hoist.ts` | What static hoisting is worth in Chromium: the benchmark row built through `h` calls against one `template` instance, inside a mount and outside one | `node bench/hoist.ts` |
| `perf-lab.ts` | The row path in Chromium at a finer grain: small operations repeated inside the timed block, the cell-of-array idiom that is the only caller of `setItems`, the same row as a hoisted template on the `compiled:` lines, and the DOM calls per row for both | `node bench/perf-lab.ts [label]` |
| `markdown.ts` | What `Markdown` costs on a server render at 10,000, 50,000, 100,000 and 200,000 characters of each hostile shape, and how much it grows when the text doubles | `node --conditions=aweft-source --import @aweftjs/build/loader bench/markdown.ts [shape]` |
| `children.ts` | What one element with 10,000 to 200,000 themed children costs on a server render, given as arguments and as the `children` prop | `node --conditions=aweft-source --import @aweftjs/build/loader bench/children.ts` |

`npm run bench` runs all of them in order. The six browser scripts, `dom-rows.ts`,
`dom-heap.ts`, `dom-alloc.ts`, `dom-live.ts`, `perf-lab.ts` and `hoist.ts`, need the Chromium the root gate installs (`npm run browser`); they emit the
packages to plain JS with `tsc` first, so they measure the sources as they stand, not a stale
build.

`dom-alloc.ts` and `dom-live.ts` read Chromium's sampling heap profiler over a CDP session. Both
are sampled, so two runs of one shape on one machine compare cleanly and one line inside a run
does not compare to another to the byte. `dom-alloc.ts` counts everything, short-lived objects
included, and `dom-live.ts` counts only what survives a collection.

`derived.ts` compares against other libraries only when they are installed, which is deliberate:
`npm i --no-save alien-signals @preact/signals-core @vue/reactivity` before running it, and
nothing in the repo depends on them.

## The noise band

Measured on this machine by running `dom-rows.ts` five times back to back with nothing else
running. Each invocation already takes the best of five inner repetitions, and these are the
spreads *between* those five invocations, as a share of the median:

| Line | Spread across five invocations |
|---|---|
| create 1,000 rows | 15% |
| replace all 1,000 rows | 16% |
| create 10,000 rows | 9% |
| clear 10,000 rows | 25% |
| append 1,000 rows to 1,000 | 74% |
| the sub-millisecond lines (update, select, swap, remove) | the timer's own resolution |

The band is wide, and it is wider than it looks from one invocation. So:

- **Run each script five times and compare the best of the five**, never one run against one
  run. The best is the run with the least interference in it; the mean measures the machine.
- **Treat a move under 15% of the best as unproven** on the millisecond lines, and do not read
  the sub-millisecond lines at all except to see that they have not become millisecond lines.
- `append 1,000 rows to 1,000` and `clear 10,000 rows` swing far enough that only a large move
  means anything on them.

`dom-grain.ts`'s clear line swings about 40% the same way. This is why the gate does not check
speed: a guard at this spread is either flaky or toothless.

## The numbers to beat

The comparison target is **the reference page**: a page built with another library, doing the
same job, measured on the same machine in the same run. It is not in this repo and nothing here
depends on it; these are the numbers it produced.

On `bench/dom-rows.ts`'s shapes, in Chromium:

| Shape | The reference page |
|---|---|
| create 1,000 rows | 5.7 ms |
| create 10,000 rows | 64 ms |

On the framework row table, the CPU geometric mean across benchmarks 01 to 09 with the
reference page as 1.00:

| | Target |
|---|---|
| Prebuilt row elements in a list cell, the reference page's own idiom | at or under **1.00** |
| A document array with a component per row | as close as the pass gets, with the remaining gap named and its cause taken from a profile |

Both row idioms are supported and both are documented. Which one an application uses is the
application's choice, not a recommendation this file makes: the first is faster and the second
replicates.

On `bench/dom-heap.ts`, the target is a **flat** series for both idioms: the heap after the
tenth create-and-clear cycle is the heap after the first, give or take the collector's own
slack. A rising series is a leak, and it is invisible to every other script here.

### What designs 154 to 157 moved

Measured on this machine, before and after designs 154 to 157 on `core` and `dom`, each script run
three times and the best kept. The before column is the same scripts on the same machine minutes
earlier.

| Line | Before | After |
|---|---|---|
| `dom-rows.ts` create 10,000 rows | 103.3 ms | 74.8 ms |
| `dom-rows.ts` clear 10,000 rows | 17.3 ms | 13.9 ms |
| `perf-lab.ts` create 10,000 | 99.8 ms | 88.8 ms |
| `perf-lab.ts` compiled: create 10,000 | 87.6 ms | 78.3 ms |
| `dom-alloc.ts` total, a document array | 125.5 MB | 94.6 MB |
| `dom-alloc.ts` total, prebuilt elements | 46.9 MB | 38.0 MB |
| `dom-live.ts` total, a document array | 5.48 MB | 3.43 MB |
| `dom-live.ts` total, prebuilt elements | 2.29 MB | 1.59 MB |

On the framework row table, one run, medians of ten, taken with nothing else on the machine,
the reference page as 1.00. The CPU geometric mean is over benchmarks 01 to 09 on the
benchmark's `total` metric, the library's script time plus the browser's paint of the same DOM.
`script` alone is given beside it: paint does not change with the library and swings with the
order the entries run in. The result files hold per-metric statistics; read
`values.<metric>.median`, not the first value of the object, which is the minimum.

| | Before | After |
|---|---|---|
| A document array with a component per row, `total` | 1.087 | 1.076 |
| Prebuilt row elements in a list cell, `total` | 1.027 | 0.993 |
| A document array with a component per row, `script` | 1.900 | 1.765 |
| Prebuilt row elements in a list cell, `script` | 1.501 | 1.253 |
| A document array, run memory (benchmark 22) | 6.01 MB | 4.91 MB |
| Prebuilt elements, run memory (benchmark 22) | 6.52 MB | 4.40 MB |
| A document array, run and clear memory (benchmark 25) | 1.37 MB | 1.40 MB |
| Prebuilt elements, run and clear memory (benchmark 25) | 1.75 MB | 0.94 MB |

After against before in that run: the document idiom 0.990 on `total` and 0.929 on `script`, the
prebuilt idiom 0.968 and 0.835. What did not move is the document idiom's clear line, 30.2 ms
against the prebuilt idiom's 24.2: the commit's part of a clear is under a millisecond per
thousand rows, and the rest is the row teardown, which those changes did not touch.

### What design 342 moved

`markdown.ts` on this machine, a server render, each line the best of three inner runs. Before is
the best of two invocations on the sources before design 342, after the best of five, run back to
back. Milliseconds at 10,000, 50,000 and 100,000 characters, and how much the time grew from
50,000 to 100,000:

| Shape | Before | After | Growth before | Growth after |
|---|---|---|---|---|
| spaces then a letter | 27.2 / 695.5 / 2,953.6 | 0.1 / 0.2 / 0.3 | 4.2 | 1.5 |
| a word, spaces, a word | 28.5 / 710.6 / 2,907.1 | 0.1 / 0.1 / 0.2 | 4.1 | 2.0 |
| `**a ` repeated | 6.7 / 172.5 / 690.9 | 0.2 / 1.0 / 1.9 | 4.0 | 1.9 |
| `__a ` repeated | 8.1 / 197.7 / 795.8 | 0.3 / 0.9 / 1.9 | 4.0 | 2.1 |
| `![a` repeated | 14.4 / 311.3 / 1,376.1 | 0.3 / 1.0 / 2.0 | 4.4 | 2.0 |
| `[` repeated | 33.4 / 820.9 / 3,267.0 | 0.5 / 2.0 / 3.5 | 4.0 | 1.8 |
| `[a` repeated | 17.1 / 418.9 / 1,629.5 | 0.3 / 1.1 / 1.8 | 3.9 | 1.6 |
| a heading, spaces, a word | 73.9 / 1,771.1 / 7,026.8 | 0.1 / 0.3 / 0.6 | 4.0 | 2.0 |
| a heading of `[` | 64.2 / 1,580.2 / 6,344.8 | 0.7 / 3.1 / 5.4 | 4.0 | 1.7 |
| a heading of `[a](` | 9.3 / 205.7 / 826.7 | 0.3 / 1.4 / 2.9 | 4.0 | 2.1 |
| a task of `[` | 63.3 / 1,628.1 / 6,475.7 | 0.6 / 2.0 / 5.2 | 4.0 | 2.6 |
| a figure caption of `[a](` | 8.4 / 204.3 / 804.5 | 0.3 / 1.2 / 2.5 | 3.9 | 2.1 |
| a table row, then spaces | 56.6 / 1,428.0 / 5,805.8 | 0.1 / 0.1 / 0.3 | 4.1 | 3.0 |
| a delimiter, then spaces | 69.3 / 1,646.4 / 6,783.4 | 0.1 / 0.2 / 0.4 | 4.1 | 2.0 |
| an item, spaces, a line separator | 66.8 / 1,592.0 / 6,401.3 | 0.1 / 0.3 / 0.5 | 4.0 | 1.7 |

The other shapes the script reads (`[a](b "`, a link to control characters, `*a `, `***a `, a
double backtick, `<a`, `<a@b.`, a long URL, `\`) grew about twice when the text doubled before and
after, and stayed where they were: `***a ` and `\` at about 110 ms and 20 ms at 100,000 characters,
the rest under 2 ms. The growth on a line under a millisecond is the timer's, not the code's.

### What designs 343 and 344 moved

`markdown.ts` and `children.ts` on this machine, a server render, each line the best of three inner
runs, before and after run back to back. Before is the sources before designs 343 and 344, after
is with both. Milliseconds at 10,000, 50,000, 100,000 and 200,000 characters (children for
`children.ts`), and how much the time grew from 100,000 to 200,000:

| Shape | Before | After | Growth before | Growth after |
|---|---|---|---|---|
| `# a` lines | 35.2 / 333.4 / 897.9 / 2,681.0 | 35.2 / 212.2 / 428.5 / 897.1 | 3.0 | 2.1 |
| `- a` lines | 46.0 / 380.8 / 997.0 / 2,799.9 | 42.0 / 244.4 / 509.4 / 953.9 | 2.8 | 1.9 |
| `**a** ` repeated | 18.6 / 123.6 / 329.8 / throws | 17.5 / 92.7 / 199.7 / 360.8 | | 1.8 |
| `` `a` `` repeated | 15.8 / 126.4 / 437.8 / throws | 13.3 / 88.7 / 207.6 / 392.5 | | 1.9 |
| `\*` repeated | 1.9 / 14.2 / 47.7 / throws | 1.6 / 7.5 / 22.1 / 41.0 | | 1.9 |
| `\` repeated | 1.8 / 8.4 / 25.9 / throws | 1.5 / 7.6 / 18.9 / 50.6 | | 2.7 |
| 100 columns over rows of `\|` | throws / out of memory / out of memory / out of memory | 337.8 / 824.8 / 1,479.1 / 2,885.9 | | 2.0 |
| 20 columns over rows of `\|` | throws / throws / throws / throws | 344.3 / 793.8 / 1,572.4 / 2,815.7 | | 1.8 |
| 10,000 to 100,000 children as arguments | 49.3 / 282.0 / throws | 30.5 / 215.4 / 396.3 | | |
| 10,000 to 200,000 children as the prop | 196.6 / 3,658.3 / 12,919.9 / 45,940.3 | 32.6 / 188.9 / 313.6 / 771.5 | 3.6 | 2.5 |

Out of memory is the process ending on a 4 GB heap: the 100 columns are 100 cells for every two
characters. With the column cap alone, before the 10,000 filled cells, the 20 column shape drew
99,200 cells at 10,000 characters in 2.1 s on a 1.5 GB heap and ran out of memory at 40,000
(design 343). The tables still cost the most per character of any shape here, about one element
per character, which is what drawing an element costs on a server render: about 13 KB of heap and
20 microseconds each. The arguments stop at 100,000 because a spread of more is past the engine's
stack at the call itself. The other shapes the script reads stayed where they were, except `***a `
at 200,000 characters, 327.6 ms before and 211.9 after, growing 2.9 times from 100,000 before and
1.9 after.

