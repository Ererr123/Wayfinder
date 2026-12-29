// Observing sites, available offline. Each position is taken from the source named.
export const PRESETS = [
  // CFHT Observatory Manual, section 1 (19 49 41.86 N, 155 28 18.00 W):
  // https://www.cfht.hawaii.edu/Instruments/ObservatoryManual/CFHT_ObservatoryManual_%28Sec_1%29.html
  { name: 'Mauna Kea, Hawaii', lat: 19.8283, lon: -155.4717 },
  // ESO, Paranal site coordinates, UT1 (24 37 39.44 S, 70 24 18.27 W):
  // https://www.eso.org/sci/facilities/paranal/astroclimate/site.html
  { name: 'Paranal, Atacama', lat: -24.6276, lon: -70.4051 },
  // Instituto de Astrofísica de Canarias (28 45 22 N, 17 53 30 W):
  // https://www.iac.es/en/observatorios-de-canarias/roque-de-los-muchachos-observatory
  { name: 'Roque de los Muchachos, La Palma', lat: 28.7561, lon: -17.8917 },
  // Park coordinates as shown in the infobox (34 06 N, 116 16 W):
  // https://en.wikipedia.org/wiki/Joshua_Tree_National_Park
  { name: 'Joshua Tree National Park', lat: 34.1, lon: -116.2667 },
];
