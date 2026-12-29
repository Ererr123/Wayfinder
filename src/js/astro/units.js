export const LY_PER_PC = 3.261563777;

// Unknown distances stay null so the UI never prints a fake zero.
export function pcToLy(pc) {
  return pc == null ? null : pc * LY_PER_PC;
}
