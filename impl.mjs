// Last-Line Deduper rollback implementation (Node 22).
// Backward byte scan with peek checks for short lines, packed-key
// open-addressing tables for short lines, a bitmap for lines of
// length <= 2, and DataView word hashing with byte-exact verify
// for long lines. Kept lines are compacted in place from the end
// of the buffer, so the output is a suffix of the input buffer and
// no second large allocation is needed. Long-line table entries
// point at the compacted copy, which later compactions never
// overwrite, so verification stays valid for the whole run.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";

const LF = 10;
const SENTINEL = 10; // content bytes are never LF, so LF pads keys safely

function dedup(buf) {
  const n = buf.length;
  if (n === 0) return buf;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // Bitmap for len 0, 1, 2: index = len==0 ? 0 : len==1 ? 1+b0 : 257+(b0<<8|b1)
  const small = new Uint8Array(257 + 65536);

  // Packed-key table for len 3..7: two int32 keys per slot.
  let sCap = 1 << 19;
  let sMask = sCap - 1;
  let sTab = new Int32Array(sCap * 2);
  let sCount = 0;

  // Long-line table (len >= 8): compacted offset+1 and length per slot.
  let lCap = 1 << 18;
  let lMask = lCap - 1;
  let lOff = new Int32Array(lCap);
  let lLen = new Int32Array(lCap);
  let lCount = 0;

  function growShort() {
    const old = sTab;
    sCap <<= 1; sMask = sCap - 1;
    sTab = new Int32Array(sCap * 2);
    for (let i = 0; i < old.length; i += 2) {
      const a = old[i], b = old[i + 1];
      if (a === 0 && b === 0) continue;
      let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 2654435761);
      h ^= h >>> 15;
      h &= sMask;
      while (sTab[h * 2] !== 0 || sTab[h * 2 + 1] !== 0) h = (h + 1) & sMask;
      sTab[h * 2] = a; sTab[h * 2 + 1] = b;
    }
  }

  function growLong() {
    const oldOff = lOff, oldLen = lLen;
    lCap <<= 1; lMask = lCap - 1;
    lOff = new Int32Array(lCap); lLen = new Int32Array(lCap);
    for (let i = 0; i < oldOff.length; i++) {
      const off = oldOff[i];
      if (off === 0) continue;
      const len = oldLen[i], s = off - 1;
      let h = longHash(s, s + len, len) & lMask;
      while (lOff[h] !== 0) h = (h + 1) & lMask;
      lOff[h] = off; lLen[h] = len;
    }
  }

  function longHash(s, e, len) {
    // Sample head, tail, and a word near the tail: in log-like
    // lines the entropy sits near the end, while a mid-line word
    // is often constant prefix and clusters the table badly.
    let h = dv.getInt32(s) ^ Math.imul(dv.getInt32(e - 4), 0x9e3779b1);
    h ^= Math.imul(dv.getInt32(len >= 12 ? e - 12 : s), 0x85ebca6b);
    h ^= len * 0x27d4eb2f;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return h ^ (h >>> 16);
  }

  let w = n; // write cursor: kept output occupies buf[w..n]
  let end = n; // current line is buf[start..end-1], buf[end-1] === LF

  while (end > 0) {
    const e = end - 1; // exclusive content end
    // Peek backwards: most lines are short, so check the bytes just
    // before the LF first instead of scanning the whole line.
    // Probes must run in increasing distance: an LF further back
    // may belong to an earlier line, and only the nearer probes
    // failing proves the bytes between are content, not separators.
    let len = -1;
    if (e >= 1 && buf[e - 1] === LF) len = 0;
    else if (e >= 2 && buf[e - 2] === LF) len = 1;
    else if (e >= 3 && buf[e - 3] === LF) len = 2;
    else if (e >= 4 && buf[e - 4] === LF) len = 3;
    else if (e >= 5 && buf[e - 5] === LF) len = 4;
    else if (e >= 6 && buf[e - 6] === LF) len = 5;
    else if (e >= 7 && buf[e - 7] === LF) len = 6;
    else if (e >= 8 && buf[e - 8] === LF) len = 7;
    let start;
    if (len >= 0) {
      start = e - len;
    } else if (e < 8) {
      let s = e - 1;
      while (s >= 0 && buf[s] !== LF) s--;
      start = s + 1;
      len = e - start;
    } else {
      let s = e - 8;
      while (s >= 0 && buf[s] !== LF) s--;
      start = s + 1;
      len = e - start;
    }

    let keep = false;
    let ra = 0, rb = 0; // packed registers, reused for the copy below
    if (len <= 2) {
      const idx = len === 0 ? 0 : len === 1 ? 1 + buf[start]
        : 257 + ((buf[start] << 8) | buf[start + 1]);
      if (small[idx] === 0) { small[idx] = 1; keep = true; }
    } else if (len <= 7) {
      // Pack content into two int32 keys, LF-sentinel padded.
      let a = buf[start] | (buf[start + 1] << 8) | (buf[start + 2] << 16);
      a |= (len > 3 ? buf[start + 3] : SENTINEL) << 24;
      let b = (len > 4 ? buf[start + 4] : SENTINEL)
        | ((len > 5 ? buf[start + 5] : SENTINEL) << 8)
        | ((len > 6 ? buf[start + 6] : SENTINEL) << 16)
        | (SENTINEL << 24);
      a |= 0; b |= 0;
      ra = a; rb = b;
      let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 2654435761);
      h ^= h >>> 15;
      h = (h & sMask) << 1;
      const sMask2 = sMask << 1;
      for (;;) {
        const ta = sTab[h], tb = sTab[h + 1];
        if (ta === 0 && tb === 0) {
          sTab[h] = a; sTab[h + 1] = b;
          keep = true;
          if (++sCount > (sCap * 7) / 10) growShort();
          break;
        }
        if (ta === a && tb === b) break;
        h = (h + 2) & sMask2;
      }
    } else {
      let h = longHash(start, e, len) & lMask;
      for (;;) {
        const off = lOff[h];
        if (off === 0) {
          lOff[h] = -1; lLen[h] = len;
          keep = true;
          w -= len + 1;
          if (w !== start) {
            // Copy word-wise descending: w >= start, and the gap
            // is either 0 or at least the bytes already dropped,
            // so descending words never clobber unread content
            // when the gap is 0 or >= 4; fall back otherwise.
            const gap = w - start;
            if (gap >= 4) {
              let i = len + 1;
              while (i >= 4) { i -= 4; dv.setInt32(w + i, dv.getInt32(start + i)); }
              while (i > 0) { i--; buf[w + i] = buf[start + i]; }
            } else {
              buf.copyWithin(w, start, end);
            }
          }
          lOff[h] = w + 1;
          if (++lCount > (lCap * 7) / 10) growLong();
          break;
        }
        if (lLen[h] === len) {
          const s = off - 1;
          let same = true;
          let i = 0;
          const lim = len - 3;
          while (i < lim) {
            if (dv.getInt32(s + i) !== dv.getInt32(start + i)) { same = false; break; }
            i += 4;
          }
          if (same) {
            // Tail word overlaps the last compared bytes, which
            // is fine: equality of the overlap is already known.
            same = dv.getInt32(s + len - 4) === dv.getInt32(start + len - 4);
          }
          if (same) break;
        }
        h = (h + 1) & lMask;
      }
      end = start;
      continue;
    }

    if (keep) {
      w -= len + 1;
      if (w !== start) {
        // Write short lines straight from registers: a copyWithin
        // call per kept line costs far more than the bytes moved.
        if (len === 0) {
          buf[w] = LF;
        } else if (len === 1) {
          const c0 = buf[start];
          buf[w] = c0; buf[w + 1] = LF;
        } else if (len === 2) {
          const c0 = buf[start], c1 = buf[start + 1];
          dv.setUint16(w, c0 | (c1 << 8), true);
          buf[w + 2] = LF;
        } else if (len === 7) {
          // rb's top byte is the LF sentinel, exactly the byte
          // that belongs at w+7, so both words write cleanly.
          dv.setInt32(w, ra, true);
          dv.setInt32(w + 4, rb, true);
        } else if (len >= 4) {
          dv.setInt32(w, ra, true);
          if (len > 4) buf[w + 4] = rb;
          if (len > 5) buf[w + 5] = rb >> 8;
          buf[w + len] = LF;
        } else {
          buf[w] = ra; buf[w + 1] = ra >> 8; buf[w + 2] = ra >> 16;
          buf[w + 3] = LF;
        }
      }
    }
    end = start;
  }
  return buf.subarray(w);
}

const argvIn = process.argv[2];
const argvOut = process.argv[3];
if (argvIn && argvOut) {
  writeFileSync(argvOut, dedup(readFileSync(argvIn)));
} else {
  const files = readdirSync("/input").filter((f) => f.endsWith(".in"));
  mkdirSync("/output", { recursive: true });
  for (const f of files) {
    const out = dedup(readFileSync("/input/" + f));
    writeFileSync("/output/" + f.slice(0, -3) + ".out", out);
  }
}
