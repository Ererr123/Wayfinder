// Major meteor showers. Source: International Meteor Organization (IMO) – www.imo.net
// (https://www.imo.net), IMO Meteor Shower Calendar 2027, ed. J. Rendtel: Table 5 (Working List),
// Table 6 (radiant positions) and the shower sections. Terms: https://www.imo.net/about/using-imo-data/
// The IMO does not endorse this app. Dates and rates are predictions.
//
// start, end   activity dates of 2027, month-day
// peakLon      solar longitude of the maximum, deg, J2000
// ra, dec      radiant at maximum, deg
// drift        two radiant positions of Table 6 around the maximum [month-day, ra, dec]; null if
//              the calendar calls the drift negligible
// speedKmS, r (population index), zhr
// atLeast      true where the calendar prints the rate with a "+", as in "110+"
// variable     true where the calendar says the rate differs from year to year

export const CALENDAR_YEAR = 2027;

const shower = (code, name, start, end, peakLon, ra, dec, speedKmS, r, zhr, variable, drift, atLeast = false) =>
  Object.freeze({ code, name, start, end, peakLon, ra, dec, speedKmS, r, zhr, atLeast, variable, drift });

export const SHOWERS = Object.freeze([
  shower('QUA', 'Quadrantids', '12-28', '01-12', 283.15, 230, 49, 41, 2.1, 80, true,
    [['01-00', 228, 50], ['01-10', 234, 48]], true),
  shower('LYR', 'April Lyrids', '04-14', '04-30', 32.32, 271, 34, 49, 2.1, 18, false,
    [['04-20', 269, 34], ['04-25', 274, 34]]),
  shower('ETA', 'Eta Aquariids', '04-19', '05-28', 45.5, 338, -1, 66, 2.4, 50, true,
    [['05-05', 337, -1], ['05-10', 341, 1]]),
  shower('PER', 'Perseids', '07-17', '08-24', 140.0, 48, 58, 59, 2.2, 110, false,
    [['08-10', 45, 57], ['08-15', 51, 58]], true),
  shower('DRA', 'Draconids', '10-06', '10-10', 195.4, 263, 56, 20, 2.6, 5, true, null),
  shower('ORI', 'Orionids', '10-02', '11-07', 208, 95, 16, 66, 2.5, 20, false,
    [['10-20', 94, 16], ['10-25', 98, 16]]),
  shower('LEO', 'Leonids', '11-06', '11-30', 235.27, 152, 22, 71, 2.5, 15, true,
    [['11-15', 150, 23], ['11-20', 153, 21]], true),
  shower('GEM', 'Geminids', '12-04', '12-20', 262.2, 112, 33, 35, 2.6, 150, false,
    [['12-10', 108, 33], ['12-15', 113, 33]]),
  shower('URS', 'Ursids', '12-17', '12-26', 270.7, 217, 76, 33, 2.8, 10, true,
    [['12-20', 217, 76], ['12-25', 217, 74]]),
]);
