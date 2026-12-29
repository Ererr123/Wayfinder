// Star labels and the strings they can be searched by.

// HYG abbreviation, Greek letter, spelled-out name.
const GREEK = new Map([
  ['Alp', 'α', 'alpha'], ['Bet', 'β', 'beta'], ['Gam', 'γ', 'gamma'], ['Del', 'δ', 'delta'],
  ['Eps', 'ε', 'epsilon'], ['Zet', 'ζ', 'zeta'], ['Eta', 'η', 'eta'], ['The', 'θ', 'theta'],
  ['Iot', 'ι', 'iota'], ['Kap', 'κ', 'kappa'], ['Lam', 'λ', 'lambda'], ['Mu', 'μ', 'mu'],
  ['Nu', 'ν', 'nu'], ['Xi', 'ξ', 'xi'], ['Omi', 'ο', 'omicron'], ['Pi', 'π', 'pi'],
  ['Rho', 'ρ', 'rho'], ['Sig', 'σ', 'sigma'], ['Tau', 'τ', 'tau'], ['Ups', 'υ', 'upsilon'],
  ['Phi', 'φ', 'phi'], ['Chi', 'χ', 'chi'], ['Psi', 'ψ', 'psi'], ['Ome', 'ω', 'omega'],
].map(([abbr, letter, word]) => [abbr, { letter, word }]));

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';

function parseBayer(bayer) {
  const m = /^([A-Za-z]+)(?:-(\d+))?$/.exec(bayer);
  const greek = m && GREEK.get(m[1]);
  return greek ? { abbr: m[1], number: m[2] ?? '', ...greek } : null;
}

function bayerLabel(bayer) {
  const b = parseBayer(bayer);
  if (!b) return bayer;
  return b.letter + [...b.number].map((d) => SUPERSCRIPT[d]).join('');
}

export function bayerFlamsteed({ bayer, flam, con }) {
  if (!con) return null;
  if (bayer) return `${bayerLabel(bayer)} ${con}`;
  return flam ? `${flam} ${con}` : null;
}

export function designation({ proper, bayer, flam, con, gl, hip, hd, id }) {
  return proper
    || bayerFlamsteed({ bayer, flam, con })
    || (hip ? `HIP ${hip}` : null)
    || (hd ? `HD ${hd}` : null)
    || gl
    || `HYG ${id}`;
}

// NFKD also folds the keyboard micro sign into the Greek letter, and superscripts into digits.
export function normalize(s) {
  return String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function searchKeys({ proper, bayer, flam, con }) {
  const keys = [];
  if (proper) keys.push(proper);
  if (con && bayer) {
    const b = parseBayer(bayer);
    if (b) {
      // Numbered letters also answer to the bare letter ("bet sco").
      for (const n of new Set([b.number, ''])) {
        keys.push(`${b.abbr}${n} ${con}`, `${b.word}${n} ${con}`, `${b.letter}${n} ${con}`);
      }
    } else {
      keys.push(`${bayer} ${con}`);
    }
  }
  if (con && flam) keys.push(`${flam} ${con}`);
  return [...new Set(keys.map(normalize))];
}
