# Concepts considered

Scoring is lowest total CPU over the hidden tests (0.8–4 MB each, one fresh
`node main.ts` run per test), so every candidate was timed process-per-run
(cold JIT, like grading), not in a warmed loop. Full numbers in BENCH.md.

## Candidates

1. **latin1 split + Map + sort all distinct** (the reference shape):
   `readFileSync(..., 'latin1')`, `split(/[^a-z]+/)`, `Map` counting,
   full sort. Simple and native, but allocates a string per token and
   hashes it again in the Map. Slowest of the serious candidates.
2. **split/match variants + Map + top-10 scan**: `split(/[ \t\r\n]+/)`,
   `match(/[a-z]+/g)`, `replace(/[\t\r\n]+/g,' ').split(' ')`,
   `split(/[^a-z]/)`, ascii vs latin1 decode, index loop vs for-of.
   Top-10 scan instead of full sort helps; tokenising choice barely
   matters. All within noise of each other, all well behind the byte table.
3. **Plain object / `Object.create(null)` counters** (plain object seeded
   with `{constructor: 0}` — the only all-lowercase `Object.prototype`
   name, so counting is exact): dictionary-mode property access is slower
   than Map here. Rejected.
4. **Sort all tokens, count runs**: native sort, but 200k+ string
   comparisons. Slow. Rejected.
5. **Packed-key table**: words of ≤10 letters pack exactly into a base-32
   integer (< 2^50, exact in a double), padded so numeric order is
   lexicographic order (free tie-breaking); open addressing over
   `Float64Array` keys + `Int32Array` counts; words over 10 letters go to
   a second byte table. No byte comparison on hits. Fastest in steady
   state (big-repeat inputs) and on insert-dominated inputs (almost every
   word distinct, all-tie fields), but slower cold on prose-like inputs
   (the majority of the hidden tests), where the byte table's cheaper hit
   path wins. Variants tried: top-bits / high-bits / imul-mix / rolling
   head / FNV index derivation, cap 64K–256K, grow at load 0.5 vs 0.7,
   interleaved key+count slots, last-word cache, sentinel-byte read
   (manual fd + `allocUnsafe`), unpadded keys, int32 head/tail packing,
   `Map<number>` counting. None beat the byte table cold overall.
6. **Trie / radix counting** (direct tables for the first two letters,
   sibling lists below): node count explodes on many-distinct and
   long-word inputs (prefixes ≫ distinct words); slowest and largest.
   Rejected.
7. **Hybrid**: sample the first 16 KiB, estimate distinct ratio and mean
   word length, dispatch to packed table when insert-dominated
   (ratio > 0.88, mean length < 12) else byte table. The sample cleanly
   separates the regimes, but sample + double code size ate the gain
   under cold timing; not reliably better than the byte table alone.
   Rejected in favour of the simpler single design.
8. **Byte hash table (shipped)**: FNV-1a accumulated while scanning the
   raw `Buffer` once; open addressing over four `Int32Array`s
   (hash/start/length/count) plus an occupied-slot list; exact byte
   comparison on hash+length match (never trust the hash — the hidden
   tests contain engineered FNV collisions); table doubles at load 0.5;
   top-10 scan over distinct words only, materialising a word string
   only when its count can reach the top 10. No string allocation per
   token, no decode pass, Int32 counts (exact past 65,535), long words
   handled by the same path.

## Rejected micro-optimisations (measured, not assumed)

- `Buffer.allocUnsafe` views for counts/occupied arrays: saves zeroing
  but pays random page faults on first touch; slower.
- Sentinel byte + manual fd read to drop bounds checks: slower.
- Interleaved key/count slots, last-word cache, single-pass state
  machine, grow-at-0.7, cap-by-file-size, smaller occupied array,
  byte-wise top-10 tie comparison: all within noise or worse cold.
- Hash variants (×33, ×131, rotate-xor): no gain over FNV-1a; bucket
  distribution of FNV-1a low bits was fine on every generated regime.
