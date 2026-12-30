// Every outside source the app ships or calls, for the credits list. Terms as read on 2026-12-29.
// licenceUrl is given where the licence has a text of its own.

const credit = (name, licence, url, use, licenceUrl = null) => Object.freeze({ name, licence, url, use, licenceUrl });
const BY_SA_4 = 'https://creativecommons.org/licenses/by-sa/4.0/';

export const CREDITS = Object.freeze([
  credit('HYG Database 4.2, David Nash (astronexus)', 'CC BY-SA 4.0',
    'https://codeberg.org/astronexus/hyg', 'Stars', BY_SA_4),
  credit('OpenNGC, Mattia Verga and contributors', 'CC BY-SA 4.0',
    'https://github.com/mattiaverga/OpenNGC', 'Deep-sky objects', BY_SA_4),
  // Harris's site is served over http only, and it is the address he asks to be given.
  credit('W. E. Harris, Catalog of Parameters for Milky Way Globular Clusters',
    'Free of charge; refer to this site and pass on without fee',
    'http://physwww.mcmaster.ca/~harris/Databases.html', 'Globular cluster magnitudes'),
  credit('RC3, de Vaucouleurs et al. 1991', 'Printed edition copyright Springer-Verlag; single values cited',
    'https://heasarc.gsfc.nasa.gov/W3Browse/galaxy-catalog/rc3.html', 'Galaxy magnitudes and sizes'),
  credit('HEASARC tables MESSIER, LYNGACLUST and MWSC', 'No terms stated on the table pages; single values cited',
    'https://heasarc.gsfc.nasa.gov/', 'Deep-sky sizes and magnitudes'),
  credit('Wikipedia, "Messier object"', 'CC BY-SA 4.0',
    'https://en.wikipedia.org/wiki/Messier_object', 'Some deep-sky object names', BY_SA_4),
  credit('Wikipedia, "Caldwell catalogue"', 'CC BY-SA 4.0',
    'https://en.wikipedia.org/wiki/Caldwell_catalogue', 'Some deep-sky object names', BY_SA_4),
  credit('Wikipedia, "Brocchi\'s Cluster"', 'CC BY-SA 4.0',
    'https://en.wikipedia.org/wiki/Brocchi%27s_Cluster', 'A deep-sky object name and type', BY_SA_4),
  credit('Stellarium Sky Cultures, "western"', 'CC BY-SA (version not stated)',
    'https://github.com/Stellarium/stellarium-skycultures', 'Constellation figures and boundaries'),
  credit('NASA/JPL Solar System Dynamics', 'Public domain',
    'https://ssd.jpl.nasa.gov/', 'Comet and asteroid orbits, moon magnitudes'),
  credit('Fachgruppe Kometen (VdS), A. Kammerer', 'No terms stated; single values cited',
    'https://fg-kometen.vdsastro.de/', 'Brightness of three great comets'),
  credit('International Meteor Organization (IMO) – www.imo.net', 'IMO data terms: credit and link',
    'https://www.imo.net', 'Meteor showers, Meteor Shower Calendar 2027'),
  credit('Gazetteer of Planetary Nomenclature, U.S. Geological Survey', 'Public domain',
    'https://planetarynames.wr.usgs.gov/', 'Moon feature positions'),
  credit('Solar System Scope, planet textures', 'CC BY 4.0',
    'https://www.solarsystemscope.com/textures/', 'Planet surfaces in the 3D view',
    'https://creativecommons.org/licenses/by/4.0/'),
  credit('Wikipedia, "List of natural satellites"', 'CC BY-SA 4.0',
    'https://en.wikipedia.org/wiki/List_of_natural_satellites', 'Moons of the planets', BY_SA_4),
  credit('NASA Exoplanet Archive, IPAC/Caltech (DOI 10.26133/NEA13)', 'Free to use with citation',
    'https://exoplanetarchive.ipac.caltech.edu/', 'Exoplanets'),
  credit('Astronomy Engine, Don Cross', 'MIT',
    'https://github.com/cosinekitty/astronomy', 'Sun, Moon and planet positions'),
  credit('three.js', 'MIT', 'https://threejs.org/', '3D rendering'),
  credit('OpenStreetMap Nominatim', 'ODbL',
    'https://www.openstreetmap.org/copyright', 'Place search'),
]);
