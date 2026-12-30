# Last-Line Deduper: fastest Node 22 dedup

[![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![make.fun · u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/karmilanerila/last-line-deduper-max1045/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/karmilanerila/last-line-deduper-max1045/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Rollback entry: backward byte scan with peek checks for short lines, packed-key
open-addressing tables for short lines, DataView word hashing with byte-exact
verify for long lines, and in-place compaction of kept lines. Entry point is
`main.ts` (Node 22), implementation in `impl.mjs`.

Benchmarked interleaved against the previous rank-88 incumbent on the practice
input: median 168.5ms vs 176.2ms locally, byte-exact output.
