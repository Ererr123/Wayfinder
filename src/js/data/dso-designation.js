// Catalog designations of deep-sky objects: "m 31", "Messier 31", "NGC 0224", "ic2602",
// "Caldwell 14". Pure.

const PATTERN = /^\s*(messier|caldwell|ngc|ic|m|c)\s*0*([1-9]\d*)\s*$/i;
const CATALOG = { messier: 'M', m: 'M', caldwell: 'C', c: 'C', ngc: 'NGC', ic: 'IC' };

// The canonical key ('M31', 'NGC224'), or null when the text is not a designation.
export function parseDso(query) {
  const match = PATTERN.exec(String(query));
  return match ? `${CATALOG[match[1].toLowerCase()]}${match[2]}` : null;
}
