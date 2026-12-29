// Layout of core.bin / deep.bin: little-endian columns, each contiguous over n rows.
// scripts/data/build_stars.py writes the same table.
const COLUMNS = [
  ['ra', Uint32Array], ['dec', Int32Array], ['pmra', Int32Array], ['pmdec', Int32Array],
  ['dist', Uint32Array], ['id', Uint32Array], ['hip', Uint32Array], ['hd', Uint32Array],
  ['mag', Int16Array], ['ci', Int16Array], ['spect', Uint16Array], ['con', Uint8Array],
  ['flags', Uint8Array],
];

export const RECORD_BYTES = COLUMNS.reduce((sum, [, Type]) => sum + Type.BYTES_PER_ELEMENT, 0);

// Views share the buffer, so decoding copies nothing. Assumes a little-endian host.
export function decodeTier(arrayBuffer, n) {
  if (arrayBuffer.byteLength !== RECORD_BYTES * n) {
    throw new Error(`Star data is ${arrayBuffer.byteLength} bytes, expected ${RECORD_BYTES * n} for ${n} stars`);
  }
  const cols = {};
  let offset = 0;
  for (const [name, Type] of COLUMNS) {
    cols[name] = new Type(arrayBuffer, offset, n);
    offset += n * Type.BYTES_PER_ELEMENT;
  }
  return cols;
}

const SUN_ABS_MAG = 4.85;

export function deriveAbsMag(mag, distPc) {
  if (mag == null || distPc == null || !(distPc > 0)) return null;
  return mag - 5 * Math.log10(distPc / 10);
}

export function deriveLum(absMag) {
  return absMag == null ? null : 10 ** (0.4 * (SUN_ABS_MAG - absMag));
}
