// Top-10 word frequency, least CPU wins.
//
// One pass over the raw bytes: FNV-1a hash accumulated while scanning each
// word, counted in a custom open-addressing hash table over typed arrays
// (hash / start / length / count per slot, plus a list of occupied slots).
// No string is allocated per token; a word is only materialised if it can
// reach the top 10. Identity is never trusted to the hash: on a hash and
// length match the word bytes are compared exactly, so engineered hash
// collisions (and words like "constructor", and 3,000-letter words) count
// correctly. Counts are Int32, so counts past 65,535 are exact.
//
// Input contract: the only file in /input is <id>.in, lowercase a-z words
// separated by whitespace; the answer goes to /output/<id>.out, count
// descending then word ascending, all words if fewer than ten distinct.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const name = readdirSync('/input')[0];
const buf = readFileSync('/input/' + name);
const n = buf.length;

let cap = 65536, mask = cap - 1;
let hashes = new Int32Array(cap), starts = new Int32Array(cap),
    lens = new Int32Array(cap), counts = new Int32Array(cap);
let occ = new Int32Array(cap), occN = 0, limit = cap >> 1; // grow at load 0.5

function grow() {
  const oh = hashes, os = starts, ol = lens, oc = counts, oo = occ, on = occN;
  cap *= 2; mask = cap - 1; limit = cap >> 1;
  hashes = new Int32Array(cap); starts = new Int32Array(cap);
  lens = new Int32Array(cap); counts = new Int32Array(cap);
  occ = new Int32Array(cap); occN = 0;
  for (let j = 0; j < on; j++) {
    const oi = oo[j];
    let idx = oh[oi] & mask;
    while (counts[idx] !== 0) idx = (idx + 1) & mask;
    hashes[idx] = oh[oi]; starts[idx] = os[oi];
    lens[idx] = ol[oi]; counts[idx] = oc[oi];
    occ[occN++] = idx;
  }
}

let i = 0;
while (i < n) {
  let b = buf[i];
  // One unsigned compare for a-z: (b - 97) wraps huge for b < 97.
  if (((b - 97) >>> 0) > 25) { i++; continue; } // whitespace between words
  const start = i;
  let h = 0x811c9dc5 | 0;
  // The first byte is already loaded and known to be a letter, so the
  // inner loop hashes it directly instead of re-loading and re-checking.
  for (;;) {
    h = Math.imul(h ^ b, 0x01000193); // FNV-1a step
    if (++i >= n) break;
    b = buf[i];
    if (((b - 97) >>> 0) > 25) break;
  }
  const len = i - start;
  h ^= len;
  let idx = h & mask;
  for (;;) {
    const c = counts[idx];
    if (c === 0) { // first sighting of this word
      hashes[idx] = h; starts[idx] = start; lens[idx] = len; counts[idx] = 1;
      occ[occN++] = idx;
      if (occN > limit) grow();
      break;
    }
    if (hashes[idx] === h && lens[idx] === len) {
      const s2 = starts[idx];
      let eq = true;
      for (let k = 0; k < len; k++)
        if (buf[start + k] !== buf[s2 + k]) { eq = false; break; }
      if (eq) { counts[idx] = c + 1; break; }
    }
    idx = (idx + 1) & mask; // linear probing
  }
}

// Best ten over the distinct words only: count descending, then word
// ascending (latin1 string order is byte order for a-z, and a word that
// begins another sorts first). Words below the current 10th count are
// rejected without being materialised.
const tc = [], tw = [];
for (let j = 0; j < occN; j++) {
  const idx = occ[j], c = counts[idx];
  if (tc.length === 10 && c < tc[9]) continue;
  const w = buf.toString('latin1', starts[idx], starts[idx] + lens[idx]);
  if (tc.length === 10 && c === tc[9] && w >= tw[9]) continue;
  let p = tc.length;
  while (p > 0 && (tc[p - 1] < c || (tc[p - 1] === c && tw[p - 1] > w))) p--;
  tc.splice(p, 0, c); tw.splice(p, 0, w);
  if (tc.length > 10) { tc.pop(); tw.pop(); }
}

let out = '';
for (let j = 0; j < tc.length; j++) out += tw[j] + ' ' + tc[j] + '\n';
writeFileSync('/output/' + name.slice(0, -3) + '.out', out);
