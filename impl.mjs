// Last-Line Deduper: keep each distinct line at its last occurrence, in order.
// Backward byte walk over the input; a line is kept iff not seen from the right.
// Short lines (<=7 bytes) pack exactly into two int32 keys in an open-addressing
// table; lines of <=2 bytes use a direct bitmap; longer lines use a hash table
// with full byte verification against a copied pool (the input buffer is
// compacted in place from the end, so stored offsets would be overwritten).
// Tables grow by rehashing past 70% load, so any input size stays correct.
// Benchmarked on the practice file against forward-scan and Set variants.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

const argvIn = process.argv[2];
const argvOut = process.argv[3];
let inPath = argvIn;
let outPath = argvOut;
if (!inPath) {
  const name = readdirSync("/input")[0];
  inPath = "/input/" + name;
  outPath = "/output/" + name.replace(/\.in$/, ".out");
}
const buf = readFileSync(inPath);
const n = buf.length;
const dv = new DataView(buf.buffer, buf.byteOffset, n);

// Short-line table, interleaved [a, b] int32 pairs; b != 0 marks occupancy
// because b carries (len + 1) << 24.
let size = 1024;
while (size < n / 8 && size < 4194304) size <<= 1;
let mask = size - 1;
let shift = 32 - Math.log2(size);
let keys = new Int32Array(size * 2);
let shortCount = 0;
let shortLimit = size * 0.7;
const small = new Uint8Array(65792);

// Long-line table.
let lsize = 1024;
while (lsize < n / 32 && lsize < 2097152) lsize <<= 1;
let lmask = lsize - 1;
let lshift = 32 - Math.log2(lsize);
let loff = new Int32Array(lsize);
let llen = new Int32Array(lsize);
let lhash = new Int32Array(lsize);
let locc = new Uint8Array(lsize);
let longCount = 0;
let longLimit = lsize * 0.7;
let pool = null;
let poolPos = 0;

function growShort() {
  const old = keys;
  size <<= 1;
  shortLimit = size * 0.7;
  mask = size - 1;
  shift = 32 - Math.log2(size);
  keys = new Int32Array(size * 2);
  for (let i = 0; i < old.length; i += 2) {
    const b = old[i + 1];
    if (b === 0) continue;
    const a = old[i];
    let h = Math.imul(a ^ b, 2654435761) >>> shift;
    while (keys[h * 2 + 1] !== 0) h = (h + 1) & mask;
    keys[h * 2] = a;
    keys[h * 2 + 1] = b;
  }
}

function growLong() {
  const oOff = loff, oLen = llen, oHash = lhash, oOcc = locc;
  lsize <<= 1;
  longLimit = lsize * 0.7;
  lmask = lsize - 1;
  lshift = 32 - Math.log2(lsize);
  loff = new Int32Array(lsize);
  llen = new Int32Array(lsize);
  lhash = new Int32Array(lsize);
  locc = new Uint8Array(lsize);
  for (let i = 0; i < oOcc.length; i++) {
    if (!oOcc[i]) continue;
    let h = oHash[i] >>> lshift;
    while (locc[h]) h = (h + 1) & lmask;
    locc[h] = 1;
    loff[h] = oOff[i];
    llen[h] = oLen[i];
    lhash[h] = oHash[i];
  }
}

let dest = n;
let end = n - 1; // index of the LF ending the current line
while (end >= 0) {
  let start, len;
  if (end >= 8) {
    if (buf[end - 1] === 10) len = 0;
    else if (buf[end - 2] === 10) len = 1;
    else if (buf[end - 3] === 10) len = 2;
    else if (buf[end - 4] === 10) len = 3;
    else if (buf[end - 5] === 10) len = 4;
    else if (buf[end - 6] === 10) len = 5;
    else if (buf[end - 7] === 10) len = 6;
    else if (buf[end - 8] === 10) len = 7;
    else {
      start = end - 9;
      while (start >= 0 && buf[start] !== 10) start--;
      start++;
      len = end - start;
    }
    if (len <= 7) start = end - len;
  } else {
    start = end - 1;
    while (start >= 0 && buf[start] !== 10) start--;
    start++;
    len = end - start;
  }
  let isNew;
  let a = 0, b = 0;
  if (len <= 2) {
    const idx = len === 0 ? 0 : len === 1 ? 1 + buf[start] : 257 + ((buf[start] << 8) | buf[start + 1]);
    isNew = !small[idx];
    small[idx] = 1;
  } else if (len <= 7) {
    if (start + 8 <= n) {
      a = dv.getInt32(start, true);
      if (len === 3) a &= 16777215;
      b = ((len + 1) << 24) | (len > 4 ? dv.getUint32(start + 4, true) & (len === 5 ? 255 : len === 6 ? 65535 : 16777215) : 0);
    } else {
      a = buf[start] | (buf[start + 1] << 8) | (buf[start + 2] << 16);
      b = (len + 1) << 24;
      if (len > 3) a |= buf[start + 3] << 24;
      if (len > 4) b |= buf[start + 4];
      if (len > 5) b |= buf[start + 5] << 8;
      if (len > 6) b |= buf[start + 6] << 16;
    }
    let h = Math.imul(a ^ b, 2654435761) >>> shift;
    while (true) {
      const i = h << 1;
      if (keys[i + 1] === 0) {
        keys[i] = a;
        keys[i + 1] = b;
        isNew = true;
        if (++shortCount > shortLimit) growShort();
        break;
      }
      if (keys[i] === a && keys[i + 1] === b) {
        isNew = false;
        break;
      }
      h = (h + 1) & mask;
    }
  } else {
    let hash = len | 0;
    let i = start;
    for (; i + 4 <= end; i += 4) hash = Math.imul(hash ^ dv.getInt32(i, true), 2654435761);
    if (i < end) hash = Math.imul(hash ^ dv.getInt32(end - 4, true), 2654435761);
    let h = hash >>> lshift;
    while (true) {
      if (!locc[h]) {
        locc[h] = 1;
        llen[h] = len;
        lhash[h] = hash;
        loff[h] = dest - len - 1;
        isNew = true;
        if (++longCount > longLimit) growLong();
        break;
      }
      if (lhash[h] === hash && llen[h] === len) {
        let eq = true;
        const o = loff[h];
        let i = 0;
        for (; i + 4 <= len; i += 4) {
          if (dv.getInt32(o + i, true) !== dv.getInt32(start + i, true)) { eq = false; break; }
        }
        if (eq && i < len && dv.getInt32(o + len - 4, true) !== dv.getInt32(start + len - 4, true)) eq = false;
        if (eq) {
          isNew = false;
          break;
        }
      }
      h = (h + 1) & lmask;
    }
  }
  if (isNew) {
    dest -= len + 1;
    if (len === 2) { buf[dest+2]=10; buf[dest+1]=buf[start+1]; buf[dest]=buf[start]; }
    else if (len >= 3 && len <= 7) {
      dv.setInt32(dest, a, true);
      if (len > 4) buf[dest+4] = b & 255;
      if (len > 5) buf[dest+5] = (b >> 8) & 255;
      if (len > 6) buf[dest+6] = (b >> 16) & 255;
      buf[dest+len] = 10;
    }
    else if (len > 7 && (start - dest === 0 || start - dest >= 8)) {
      for (let i = len - 4; i > 0; i -= 4) dv.setInt32(dest + i, dv.getInt32(start + i, true), true);
      dv.setInt32(dest, dv.getInt32(start, true), true);
      buf[dest + len] = 10;
    }
    else for (let i = len; i >= 0; i--) buf[dest + i] = buf[start + i];
  }
  if (start === 0) break;
  end = start - 1;
}
writeFileSync(outPath, buf.subarray(dest));
