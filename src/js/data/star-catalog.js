import { starRgb, spectralToBv, bvToKelvin } from '../astro/star-color.js';
import { propagateTier } from '../astro/proper-motion.js';
import { pcToLy } from '../astro/units.js';
import { decodeTier, deriveAbsMag, deriveLum, RECORD_BYTES } from './star-format.js';
import { designation, searchKeys, normalize } from './designation.js';
import { createStarSearch } from './star-search.js';

const FORMAT = 1;
const DIST_MISSING = 0xffffffff;
const CI_MISSING = -32768;
const SPECT_MISSING = 0xffff;
const CON_MISSING = 0xff;
const FLAG_PM_CAPPED = 1;
const EPOCH_STEP_YEARS = 1;
const CENTRE_MAG_LIMIT = 5;
const SPARSE = ['proper', 'bayer', 'flam', 'gl', 'hr', 'rv'];

export async function loadStarCatalog({ baseUrl, fetchFn = fetch }) {
  async function request(file, type) {
    const url = `${baseUrl}data/stars/${file}`;
    const response = await fetchFn(url);
    if (!response.ok) throw new Error(`Star catalog request failed: ${response.status} ${url}`);
    return response[type]();
  }

  const manifest = await request('manifest.json', 'json');
  if (manifest.format !== FORMAT || manifest.recordBytes !== RECORD_BYTES) {
    throw new Error(`Unsupported star catalog: format ${manifest.format}, ${manifest.recordBytes} byte records`);
  }

  let epochYears = 0;

  async function loadFile(name, offset) {
    const file = manifest.files[name];
    const [buffer, meta] = await Promise.all([
      request(file.bin, 'arrayBuffer'),
      request(file.meta, 'json'),
    ]);
    if (buffer.byteLength !== file.bytes) {
      throw new Error(`${file.bin} is ${buffer.byteLength} bytes, manifest says ${file.bytes}`);
    }
    if (meta.format !== FORMAT) throw new Error(`Unsupported ${file.meta} format: ${meta.format}`);

    const count = Object.values(file.segments).reduce((sum, n) => sum + n, 0);
    const cols = decodeTier(buffer, count);
    const mag = new Float32Array(count);
    const rgb = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      mag[i] = cols.mag[i] / 1000;
      const ci = cols.ci[i] === CI_MISSING ? null : cols.ci[i] / 1000;
      starRgb(ci, meta.spect[cols.spect[i]], rgb.subarray(i * 3, i * 3 + 3));
    }
    const pos = propagateTier(cols, count, epochYears, new Float32Array(count * 3));
    return { tier: { name, offset, count, pos, mag, rgb }, cols, meta };
  }

  const core = await loadFile('core', 0);
  const loaded = [core];
  const tiers = [core.tier];

  // Text exists only for startup rows; deep rows have a spectral type and nothing else.
  const sparse = Object.fromEntries(SPARSE.map((key) => [key, new Map(core.meta[key])]));
  const variables = new Map(core.meta.var.map(([row, label, bright, faint]) => [
    row, { designation: label, bright, faint },
  ]));

  const conOf = (part, row) => {
    const i = part.cols.con[row];
    return i === CON_MISSING ? null : manifest.constellations[i];
  };

  function namesOf(part, row) {
    const text = part === core;
    return {
      proper: (text && sparse.proper.get(row)) || null,
      bayer: (text && sparse.bayer.get(row)) || null,
      flam: (text && sparse.flam.get(row)) || null,
      gl: (text && sparse.gl.get(row)) || null,
      con: conOf(part, row),
      hip: part.cols.hip[row] || null,
      hd: part.cols.hd[row] || null,
      id: part.cols.id[row],
    };
  }

  const partOf = (index) => loaded.find(
    ({ tier }) => index >= tier.offset && index < tier.offset + tier.count,
  );

  const byHip = new Map();
  const byName = new Map();
  const entries = [];
  for (let row = 0; row < core.tier.count; row++) {
    const hip = core.cols.hip[row];
    const held = byHip.get(hip);
    if (hip && (held === undefined || core.tier.mag[row] < core.tier.mag[held])) byHip.set(hip, row);
    const names = namesOf(core, row);
    if (names.proper && !byName.has(names.proper)) byName.set(names.proper, row);
    const keys = searchKeys(names);
    if (keys.length) entries.push({ index: row, mag: core.tier.mag[row], keys });
  }
  const textSearch = createStarSearch(entries);

  function getStar(index) {
    const part = Number.isInteger(index) ? partOf(index) : undefined;
    if (!part) return null;
    const { cols, meta, tier } = part;
    const row = index - tier.offset;
    const text = part === core;
    const names = namesOf(part, row);

    const mag = cols.mag[row] / 1000;
    const ci = cols.ci[row] === CI_MISSING ? null : cols.ci[row] / 1000;
    const spect = cols.spect[row] === SPECT_MISSING ? null : meta.spect[cols.spect[row]];
    const distPc = cols.dist[row] === DIST_MISSING ? null : cols.dist[row] / 1e4;
    const absMag = deriveAbsMag(mag, distPc);
    const bv = ci ?? spectralToBv(spect);
    const moves = cols.pmra[row] !== 0 || cols.pmdec[row] !== 0;

    return {
      index,
      id: names.id,
      name: names.proper,
      // Best catalog label apart from the proper name, so it can sit under the name.
      designation: designation({ ...names, proper: null }),
      con: names.con,
      hip: names.hip,
      hd: names.hd,
      hr: (text && sparse.hr.get(row)) || null,
      gl: names.gl,
      bayer: names.bayer,
      flam: names.flam,
      raHours: cols.ra[row] / 1e6,
      decDeg: cols.dec[row] / 1e6,
      mag,
      ci,
      spect,
      tempK: bv === null ? null : bvToKelvin(bv),
      distPc,
      distLy: pcToLy(distPc),
      absMag,
      lum: deriveLum(absMag),
      pmRa: moves ? cols.pmra[row] / 100 : null,
      pmDec: moves ? cols.pmdec[row] / 100 : null,
      pmCapped: (cols.flags[row] & FLAG_PM_CAPPED) !== 0,
      rv: (text ? sparse.rv.get(row) : null) ?? null,
      variable: (text && variables.get(row)) || null,
    };
  }

  function toHit({ index, mag, matchRank = 0 }) {
    const part = partOf(index);
    return { index, mag, matchRank, label: designation(namesOf(part, index - part.tier.offset)) };
  }

  // "hip n" / "hd n" scan the integer columns of every loaded tier.
  function searchNumber(column, value, limit) {
    const found = [];
    for (const { cols, tier } of loaded) {
      const ids = cols[column];
      for (let row = 0; row < tier.count; row++) {
        if (ids[row] === value) found.push({ index: tier.offset + row, mag: tier.mag[row] });
      }
    }
    return found.sort((a, b) => a.mag - b.mag).slice(0, limit);
  }

  let deepState = 'idle';
  let deepPromise = null;

  function loadDeep() {
    deepPromise ??= loadFile('deep', core.tier.count).then(
      (part) => {
        // The epoch may have moved while the files were in flight.
        propagateTier(part.cols, part.tier.count, epochYears, part.tier.pos);
        loaded.push(part);
        tiers.push(part.tier);
        deepState = 'ready';
        return part.tier;
      },
      (error) => {
        deepPromise = null;
        deepState = 'failed';
        throw error;
      },
    );
    if (deepState !== 'ready') deepState = 'loading';
    return deepPromise;
  }

  // Built on first use, and again when the deep tier arrives.
  let lookup = null;
  function lookups() {
    if (lookup?.parts === loaded.length) return lookup;
    const ids = new Map();
    const hips = new Map();
    for (const { cols, tier } of loaded) {
      const found = new Map();
      for (let row = 0; row < tier.count; row++) {
        ids.set(cols.id[row], tier.offset + row);
        const hip = cols.hip[row];
        const held = found.get(hip);
        if (hip && (held === undefined || tier.mag[row] < tier.mag[held])) found.set(hip, row);
      }
      // A startup star keeps its number whatever loads later.
      for (const [hip, row] of found) if (!hips.has(hip)) hips.set(hip, tier.offset + row);
    }
    lookup = { parts: loaded.length, ids, hips };
    return lookup;
  }

  let names = null;

  function properNames() {
    names ??= [...sparse.proper].map(([index, name]) => (
      { index, name, key: normalize(name), mag: core.tier.mag[index] }
    ));
    return names;
  }

  // Mean direction of the brighter members, so faint outliers do not drag the aim point.
  function constellationCentre(abbr, out) {
    const con = manifest.constellations.indexOf(abbr);
    if (con < 0) return null;
    const { pos, mag, count } = core.tier;
    let members = [];
    // Serpens is in two halves whose mean falls in Ophiuchus, so aim at its brightest star.
    const anchor = abbr === 'Ser' ? byName.get('Unukalhai') : undefined;
    if (anchor !== undefined) {
      members = [anchor];
    } else {
      for (let row = 0; row < count; row++) if (core.cols.con[row] === con) members.push(row);
      const bright = members.filter((row) => mag[row] <= CENTRE_MAG_LIMIT);
      if (bright.length) members = bright;
    }
    if (!members.length) return null;

    let x = 0, y = 0, z = 0;
    for (const row of members) {
      x += pos[row * 3];
      y += pos[row * 3 + 1];
      z += pos[row * 3 + 2];
    }
    const r = Math.hypot(x, y, z);
    out[0] = x / r;
    out[1] = y / r;
    out[2] = z / r;
    return out;
  }

  return {
    tiers,
    get total() {
      return tiers.reduce((sum, tier) => sum + tier.count, 0);
    },
    get deepState() {
      return deepState;
    },
    loadDeep,
    getStar,
    properNames,
    constellationCentre,
    indexOfHip: (hip) => byHip.get(hip) ?? -1,
    indexOfName: (name) => byName.get(name) ?? -1,
    // By HYG id, and by the star a HIP number stands for in a link; -1 if not loaded.
    indexOfId: (id) => lookups().ids.get(id) ?? -1,
    hipOwner: (hip) => byHip.get(hip) ?? lookups().hips.get(hip) ?? -1,

    search(query, limit = 8) {
      const number = /^(hip|hd) ?(\d+)$/.exec(normalize(query));
      // 0 marks "no number" in the columns, so it must never match.
      const found = number
        ? (Number(number[2]) ? searchNumber(number[1], Number(number[2]), limit) : [])
        : textSearch.query(query, limit);
      return found.map(toHit);
    },

    positionOf(index, out) {
      const { tier } = partOf(index);
      const i = (index - tier.offset) * 3;
      out[0] = tier.pos[i];
      out[1] = tier.pos[i + 1];
      out[2] = tier.pos[i + 2];
      return out;
    },

    setEpoch(years) {
      if (Math.abs(years - epochYears) < EPOCH_STEP_YEARS) return false;
      epochYears = years;
      for (const { cols, tier } of loaded) propagateTier(cols, tier.count, years, tier.pos);
      return true;
    },
  };
}
