# Benchmarks

Method: process-per-run timing (fresh `node` process per run, like
grading; cold JIT), candidates interleaved within each repetition to
cancel machine-load drift, median of 15 repetitions. Wall and child CPU
(rusage) recorded; a do-nothing entry (`null`) measures Node startup on
this shared VM (~90 ms/run here — far slower than the graders, so only
ratios and net-of-null figures matter). Node v24 locally; graders run
Node 22, same V8 generation family.

Inputs mirror the hidden-test regimes described in the kit rules:
practice (the kit's public 1.37 MB practice test), manydistinct
(0.77 MB, 91k words, 88k distinct), alltie (0.99 MB, 38.4k distinct ×3),
few (1.29 MB, 430k words, 7 distinct, counts to 131,074), short
(0.69 MB, 254k words of 1–2 letters), long (4.44 MB, 45.7k words,
mean length 96, prefix-sharing families). Plus prose / oneline /
mixed-whitespace variants in earlier rounds.

## Final round (median wall ms per run, 15 reps)

| candidate | practice | manydistinct | alltie | few | short | long | total |
|---|---|---|---|---|---|---|---|
| null (startup) | 85.5 | 89.1 | 97.3 | 91.0 | 91.5 | 88.1 | 542.6 |
| split+Map baseline | 172.4 | 144.3 | 149.5 | 222.5 | 176.8 | 131.4 | 996.9 |
| **byte table (shipped)** | **107.0** | **136.5** | **138.0** | **111.7** | **99.7** | **123.0** | **715.8** |
| byte table + top10-byte-compare + small occ | 113.2 | 133.9 | 140.7 | 114.2 | 101.7 | 126.1 | 729.8 |

Net of startup: baseline 454.3 ms total vs shipped 173.2 ms —
**2.6× faster net wall** (net CPU 570.5 vs 252.6 ms, 2.3×).
Per regime, net wall vs baseline: practice 4.0×, few 6.3×, short 10×,
alltie 1.3×, manydistinct 1.2×, long 1.2×.

## Earlier rounds (totals, same six inputs unless noted)

Cold process-per-run, median total wall ms:

- Round 1 (9 inputs, 5 reps): split+Map 1698, match+Map 1773,
  plain-object 1897, null-object 1892, replace+split 1687,
  packed-key 1165, byte table 1217, numeric-Map 1349, trie 1541,
  sort-tokens and baseline-sort slowest (~2032 for sort-all-distinct).
- Packed variants: capped scan + imul-mix index best of that family;
  top-bits index clustered badly on all-tie (161 vs 134 ms);
  function-local/inline-grow, cap 128K, grow-at-0.7 all within noise.
- Byte-table variants: FNV-1a ≈ ×33 ≈ ×131 > rotate-xor; cap 128K,
  grow-at-0.7, small occupied array, byte-wise top-10 ties, separator
  check `b <= 32`, function-wrapped vs top-level: all within noise of
  the shipped form, which was kept for simplicity.
- Hybrid sample-dispatch: alltie improved (134.7) but manydistinct
  regressed (174.1) in the same round; total not better than byte-only.
- Unsafe-alloc / sentinel-read / interleaved slots / last-word cache:
  each measurably slower cold (e.g. unsafe long-input 198.8 vs 132.6).

Steady state (inputs repeated ×8/×4, startup amortised, 5–7 reps):
packed-key total 1075–1089 ms vs byte table 1112–1149 ms vs split+Map
4437 ms. The packed table wins warmed/insert-dominated regimes; the
byte table wins cold on prose-like inputs, which dominate the hidden
set, so the byte table ships.

## Correctness checks

- All 4 kit examples (ex1-brief, ex2-edges, ex3-few, p1-practice)
  byte-identical to the reference outputs.
- 50-case edge suite vs a Python reference: empty, whitespace-only,
  single word, ties at 10th, prefix words (ab/aba/abb/b), `constructor`
  and friends, 3,000-letter words sharing a 2,999-letter prefix,
  long-word ties, counts of 65,535/65,537/70,000, 17,576 distinct
  3-letter words, mixed tabs/CR/CRLF/runs of whitespace, no trailing
  whitespace, 10- vs 11-letter words, 30 randomised texts.
- Every generated benchmark input: output identical across all
  candidates that passed the edge suite.

## Revision session (14 Dec 2026, afternoon)

Hot-path critique: the scan loop paid two range compares per byte
(`b < 97 || b > 122`), re-loaded and re-checked the first byte of every
word (already loaded and validated by the outer loop), and multiplied
`occN * 2` on every insert to test the grow threshold. Revision, all
three removing work without changing the design or hash:

- a-z test is one unsigned compare, `((b - 97) >>> 0) > 25` (wraps huge
  for `b < 97`);
- inner loop hashes the already-loaded first byte directly
  (`for (;;) { hash; if (++i >= n) break; load; if separator break; }`);
- grow threshold precomputed as `limit = cap >> 1`, refreshed in
  `grow()`, tested as `occN > limit`.

Measured process-per-run, candidates interleaved with rotating start
order, median of 21, wall and child CPU (rusage) on this shared VM
(startup ~180–210 ms wall here, so only deltas matter). Inputs:
prose = generated 3.96 MB, 520k tokens, 19,979 distinct, zipf-ish;
tie = generated 1.58 MB, 210k tokens, 70,000 distinct ×3 shuffled.

| input | before wall | after wall | before CPU | after CPU |
|---|---|---|---|---|
| prose | 210.7 | **208.0** | 252.4 | **247.8** |
| tie | 243.6 | **240.1** | 287.9 | 288.9 |

An earlier identical-code round (without the added comments) gave
prose CPU −7.4 ms / tie CPU −3.3 ms vs the same baseline; combined,
the revision is neutral-to-slightly-better on both regimes and
mechanistically removes per-byte/per-word/per-insert work, so it ships.

Variants measured and rejected this session (same method, 15–21 reps):
last-4-bytes pack per slot to skip short-word byte compares (prose
CPU +3.5, tie wall +28 — per-byte shift/or costs more than the compare
it saves); two-phase top-10 with byte-compared tie selection (CPU
+35–40 on both inputs — extra code/scan cost cold outweighs avoiding
tie string materialisation); dropping the occupied list and/or hash
array (within noise to +10 wall; hash array kept for engineered-
collision probe rejection); initial cap 32K/128K and cap-by-file-size
(noise to +22 CPU); djb2 shift hash (CPU −3 to −5, within noise —
FNV-1a kept for its measured distribution).

Correctness after the revision: all 4 kit examples byte-identical to
reference; edge suite vs a Python reference all pass — ties at 10th,
fewer than 10 distinct, `constructor`/`tostring`/`hasownproperty`,
3,000-letter words sharing a 2,999-letter prefix, empty,
whitespace-only, no trailing whitespace, prefix words (ab/aba/abb/b),
mixed tab/CR/CRLF, a/z boundary letters, counts of 65,537 and 70,000,
10 randomised texts. Outputs on both benchmark inputs identical to the
pre-revision code.
