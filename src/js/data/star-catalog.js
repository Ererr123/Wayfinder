import { raDecToVec } from '../astro/frames.js';
import { spectralRgb } from '../astro/star-color.js';
import { pcToLy } from '../astro/units.js';

// Interim loader over named-stars.json. M2 swaps the source but keeps this shape.
export async function loadStarCatalog({ baseUrl, fetchFn = fetch }) {
  const url = `${baseUrl}data/named-stars.json`;
  const response = await fetchFn(url);
  if (!response.ok) throw new Error(`Star catalog request failed: ${response.status} ${url}`);
  const json = await response.json();
  if (json.format !== 1) throw new Error(`Unsupported star catalog format: ${json.format}`);

  const column = (name) => {
    const i = json.columns.indexOf(name);
    if (i < 0) throw new Error(`Star catalog is missing column: ${name}`);
    return i;
  };
  const cName = column('name'), cRa = column('ra'), cDec = column('dec'), cMag = column('mag');
  const cDist = column('dist_pc'), cSpect = column('spect'), cHip = column('hip');

  const { rows } = json;
  const count = rows.length;
  const pos = new Float32Array(count * 3);
  const mag = new Float32Array(count);
  const rgb = new Float32Array(count * 3);
  const byHip = new Map();
  const byName = new Map();

  rows.forEach((row, i) => {
    raDecToVec(row[cRa], row[cDec], pos.subarray(i * 3, i * 3 + 3));
    spectralRgb(row[cSpect], rgb.subarray(i * 3, i * 3 + 3));
    mag[i] = row[cMag];
    if (row[cHip] !== null) byHip.set(row[cHip], i);
    if (!byName.has(row[cName])) byName.set(row[cName], i);
  });

  function getStar(index) {
    const row = rows[index];
    if (!row) return null;
    return {
      index,
      name: row[cName],
      designation: null,
      con: null,
      hip: row[cHip],
      hd: null,
      raHours: row[cRa],
      decDeg: row[cDec],
      mag: row[cMag],
      ci: null,
      spect: row[cSpect],
      distPc: row[cDist],
      distLy: pcToLy(row[cDist]),
    };
  }

  return {
    tiers: [{ name: 'named', offset: 0, count, pos, mag, rgb }],
    total: count,
    getStar,
    indexOfHip: (hip) => byHip.get(hip) ?? -1,
    indexOfName: (name) => byName.get(name) ?? -1,

    // Rows are sorted by magnitude, so the first matches are the brightest.
    search(query, limit = 8) {
      const q = query.trim().toLowerCase();
      const hits = [];
      if (!q) return hits;
      for (let i = 0; i < count && hits.length < limit; i++) {
        const label = rows[i][cName];
        if (label.toLowerCase().includes(q)) hits.push({ index: i, label, mag: rows[i][cMag] });
      }
      return hits;
    },

    positionOf(index, out) {
      out[0] = pos[index * 3];
      out[1] = pos[index * 3 + 1];
      out[2] = pos[index * 3 + 2];
      return out;
    },

    // No proper motion in the interim data, so positions never move.
    setEpoch: () => false,
  };
}
