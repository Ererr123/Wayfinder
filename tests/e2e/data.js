// Reads the committed catalog from disk, independently of the app's decoder.
import { readFileSync } from 'node:fs';

const dir = new URL('../../public/data/stars/', import.meta.url);
const json = (f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
export const manifest = json('manifest.json');
export const coreMeta = json('core-meta.json');

export function rows(tier) {
  const bytes = readFileSync(new URL(`${tier}.bin`, dir));
  const n = bytes.length / 40;
  const i32 = (off, i) => bytes.readInt32LE(off * n + 4 * i);
  const u32 = (off, i) => bytes.readUInt32LE(off * n + 4 * i);
  const proper = new Map(tier === 'core' ? coreMeta.proper : []);
  return Array.from({ length: n }, (_, i) => ({
    row: i,
    name: proper.get(i) ?? null,
    ra: u32(0, i) / 1e6,
    dec: i32(4, i) / 1e6,
    pmRa: i32(8, i) / 100,
    pmDec: i32(12, i) / 100,
    dist: u32(16, i),
    hip: u32(24, i),
    hd: u32(28, i),
    mag: bytes.readInt16LE(32 * n + 2 * i) / 1000,
    ci: bytes.readInt16LE(34 * n + 2 * i),
    capped: bytes[39 * n + i] & 1,
  }));
}

// The startup binary with every magnitude pushed past any limit: a sky with no stars.
export function starlessCore() {
  const bytes = Buffer.from(readFileSync(new URL('core.bin', dir)));
  const n = bytes.length / 40;
  for (let i = 0; i < n; i++) bytes.writeInt16LE(30000, 32 * n + 2 * i);
  return bytes;
}
