# M5 design: Sun, Moon, planets, and the object-source interface

Ticket: `.claude/tickets/m5-solar-system.md`. Builds on the M1 to M4 designs; their invariants apply unchanged. Starts after M4 is committed, except section 2, which M4 must be built on.

## Design summary

One ephemeris module samples astronomy-engine on a coarse time grid and interpolates, so bodies stay within an arcsecond or two of a fresh computation without calling the library every frame. All bodies are J2000 (EQJ) vectors like the stars, so the existing group, marker, picking and search code serves them. Planets use the star point-spread function and cross-fade to a shaded disc once resolved. Orientation comes from one body-fixed matrix per body. Moonlight is the second light in the dome shader, calibrated from Krisciunas and Schaefer (1991).

As in M3, **T** marks a hand-calculated starting value that nobody has rendered.

## 1. Needed before M4 is built

These are cheap now and mean rework later. If M3a step 0 is already committed, make items 1 and 2 as a short serial step before M4 starts.

1. **Selection becomes `{ kind, id }`**, not `{ kind: 'star', index }`. For stars `id` is the global index. Affected today: `main.js`, `render/selection-marker.js`, `ui/inspector.js`, `test-hook.js`.
2. **`src/js/objects/registry.js` and `star-source.js`** (section 2) are created with only the star source. `main.js` builds the registry, passes it to `initUi` as `ctx.objects`, and gives the renderer `positionOf: objects.position` for the marker.
3. **M4's palette and inspector are written against the registry.** The `stars` provider becomes one `objects` provider. The inspector renders typed rows and has no star-specific code. This replaces the star wording in M4 sections 3.5 and 3.8; the visible result is the same.
4. **M3b's camera** takes its limits from named constants `FOV_MIN`, `FOV_MAX` and adds `follow` (section 3). M5 lowers `FOV_MIN` to 0.1.

## 2. Object sources (M5, reused by M6 and M7)

Pure modules in `src/js/objects/`: no `three`, no DOM.

```js
Selection = { kind: string, id: string | number }          // JSON-safe; compared by both fields

ObjectSource = {
  kind,                                  // 'star' | 'body' | later 'dso', 'smallbody', 'shower', 'satellite', 'constellation'
  has(id),
  search(query, limit),                  // Hit[] or Promise<Hit[]>
  title(id),                             // { name, also: string[] }
  position(id, out),                     // EQJ unit vector as seen now; null if it has none now
  rows(id, env),                         // Row[], only what is specific to this object
  // optional
  magnitude(id),                         // number | null, current
  constellation(id),                     // IAU abbreviation; the default computes it from position
  events(id, env),                       // { kind, riseMs, transitMs, setMs, transitAltDeg }; default: riseTransitSet at the current position
  framingFov(id),                        // deg to zoom to when chosen, or null to leave zoom alone
  notice(id, env),                       // one plain sentence, or null
  pickables(),                           // PickSet[]
}
Hit = { kind, id, label, detail, score }                   // score 0..1, as in M4 section 3.5
Row = { label, type, value, note }                         // value null hides the row
env = { utcMs, latDeg, lonDeg, sky }

createObjectRegistry(sources) // -> { add(source), get(kind), search(query, limit), same(a, b),
                              //      position(selection, out), describe(selection, env) }
```

**Rules**
- `position` returns the apparent, topocentric direction for bodies, and the catalog direction at the current epoch for stars. It must be cheap; it may be called every frame.
- Sources return numbers, never formatted strings. `ui/format.js` formats by `Row.type`: `text`, `magnitude`, `number`, `angle`, `ra`, `dec`, `percent`, `kelvin`, `parsecs`, `au`, `km`, `days`, `instant`. The interface branches on type, never on kind. `instant` needs this because the time mode is a UI matter.
- The inspector itself adds the rows every object shares: constellation, RA/Dec J2000 and of date, altitude, azimuth, rise, transit, set.
- `describe` returns `{ title, notice, rows, events }`. A `position` of null hides the shared rows and leaves the notice.
- Notices the inspector adds: "Below the horizon", or "Too faint to draw in this view" when `magnitude` is beyond the drawn limit.

**Picking.** `PickSet = { ids | offset, count, pos: Float32Array(3n), mag: Float32Array(n), radius: Float32Array(n) | null, priority, extinction }`. A star tier already has this shape apart from `priority`. `radius` is angular, in radians. `render/picking.js` becomes `pick(...) -> Selection | null` and minimises

```
max(0, distancePx - radiusPx) + 1.2 * mag + priority
```

with `priority` 0 for stars and -6 for bodies **T**. `mag` for objects without one is 6. The tests for limit and horizon stay as they are. `view.pickStar` becomes `view.pick`.

**How later milestones fit.** Nothing in this table is designed here.

| Milestone | Uses |
|---|---|
| M6 deep sky | `radius` for extended objects, a positive `priority` so stars win a direct hit, `framingFov`, `magnitude` row with a `note` for the band |
| M7 comets, asteroids | a grid sampler like section 3, `notice` for a stale element epoch, `note: 'prediction'` |
| M7 showers | `position` is the radiant, or null when inactive; peak time as an `instant` row |
| M7 satellites | `position` null and a `notice` when elements are too old |
| M7 constellations | `position` is the label point; no `pickables` |

## 3. Ephemeris

### 3.1 `src/js/astro/ephemeris.js`

May import `astronomy-engine`, as may `body-events.js`. No other new module does.

```js
export function createEphemeris() // -> { bodies, byId(id), update(utcMs, latDeg, lonDeg): boolean }
```

`bodies` is a stable array of records mutated in place, in this order: `sun, moon, mercury, venus, mars, jupiter, saturn, uranus, neptune, pluto, io, europa, ganymede, callisto`.

```js
{ id, name, parent,                      // parent: 'jupiter' for its moons, else null
  pos: Float64Array(3),                  // EQJ unit vector, topocentric, apparent
  distAu, radiusKm, polarRatio,          // polar / equatorial radius
  angRadius,                             // radians, asin(radiusKm / distance)
  mag, phaseAngleDeg, litFraction, elongationDeg,
  toSun: Float64Array(3),                // EQJ unit vector, body to Sun
  bodyToEqj: Float64Array(9),            // section 3.3
  ringTiltDeg,                           // Saturn, else null
  hidden,                                // a Galilean moon behind Jupiter
  bv }                                   // for the point colour, through starRgb
```

- Position: `Equator(body, time, observer, false, true).vec`. J2000 output keeps bodies in the same frame as stars.
- Geocentric vectors of the Sun and Moon in km are kept too, for the eclipse geometry.
- `toSun` and phase come from the vectors, so they are topocentric. Magnitude comes from `Illumination`.
- `mag` of a Galilean moon: `V(1,0) + 5 log10(r * delta)`, with V(1,0) = -1.68, -1.41, -2.09, -1.05 for Io, Europa, Ganymede, Callisto (Horizons physical data). Mark the row "approximate".

### 3.2 Cadence

Two samples bracket the current time on a fixed grid; vectors are interpolated linearly (in AU, then normalised), and so are magnitude and spin.

| Group | Grid | Interpolation error, by hand |
|---|---|---|
| Sun, Moon | 600 s | Moon about 1 arcsec, from changing parallax |
| Planets, Galilean moons | 3600 s | under 0.5 arcsec |

- Holding the last value would not do: the Moon moves about 0.6 arcsec per second, so it would be 10 arcsec out in 16 s.
- Moving to the next cell computes one new sample. A jump or a change of observer computes both.
- At 10000x and 60 fps a frame is 167 s, so the library runs every third or fourth frame. That may allocate; other frames may not.
- `sky-model.js` keeps its own Sun for lighting. The Sun's disc and eclipses use the ephemeris.

**Following.** At fov 1 the sky drifts out of view in about four minutes; at 0.1 in under half a minute. `camera.follow(fn | null)` takes a function writing `[az, alt]`, read each frame. `main.js` starts following the selected object when fov is below 10 and it is on screen. A drag, pan key or cleared selection stops it until something is selected again. Zooming does not.

`FOV_MIN` drops from 1 to 0.1 in the camera and in `url-state.js`. At fov 1 on a 900 px screen Jupiter is about 11 px wide and Saturn's globe 5 px, too small to show bands or rings. Float32 matrices still leave well under a pixel of error at 0.1.

### 3.3 Orientation, one method for every body

`RotationAxis(body, time)` gives pole `N` (EQJ) with right ascension `ra`, and spin `W`. Evaluate it at `time - lightTime`.

```
Q  = (-sin ra, cos ra, 0)               ra in radians (the library returns hours)
ex = cos W * Q + sin W * (N x Q)        prime meridian
ez = N,  ey = ez x ex
bodyToEqj columns = ex, ey, ez          x: longitude 0, z: north, east longitude positive
```

The Moon uses this too, not `Libration`. `Libration` is geocentric, while an observer's parallax turns the visible face by up to about a degree; the matrix with a topocentric direction includes that. `Libration` becomes an independent test: with a geocentric direction, the sub-Earth point must equal `(elon, elat)` within 0.2 deg.

**Trap:** `Illumination(...).ring_tilt` has the opposite sign to Saturn's sub-Earth latitude (read from the source: it is the negative of Meeus's `B`). Compute the opening from geometry, `B = asin(dot(N, toEarth))`, and compare absolute values in the test.

### 3.4 Constants (`src/js/data/bodies.js`)

| Body | Equatorial km | Polar km | B-V | Disc luminance **T** | Minnaert k **T** |
|---|---|---|---|---|---|
| Sun | 695700 | same | | section 4.2 | |
| Moon | 1737.4 | same | 0.90 | section 4.3 | |
| Mercury | 2440.5 | 2438.3 | 0.97 | 0.50 | 0.6 |
| Venus | 6051.8 | same | 0.70 | 1.10 | 0.9 |
| Mars | 3396.2 | 3376.2 | 1.36 | 0.55 | 0.7 |
| Jupiter | 71492 | 66854 | 0.86 | 0.75 | 0.95 |
| Saturn | 60268 | 54364 | 1.07 | 0.60 | 0.95 |
| Uranus | 25559 | 24973 | 0.50 | 0.45 | 0.95 |
| Neptune | 24764 | 24341 | 0.39 | 0.40 | 0.95 |
| Pluto | 1188.3 | same | 0.95 | 0.30 | 0.6 |

Io 1821.49, Europa 1560.8, Ganymede 2631.2, Callisto 2410.3 km (JPL satellite physical parameters; the library has Io 1821.6).

Saturn's rings, km from centre: C 74,658-91,975; B to 117,507; Cassini Division to 122,340; A to 136,780.

Checked 2026-12-29; sources are cited in `data/bodies.js`. The Galilean moons' B-V (Io 1.17, Europa 0.87, Ganymede 0.83, Callisto 0.86) is **unconfirmed**.

## 4. Drawing

### 4.1 Billboards, order and occlusion

- Every resolved body is a quad on the tangent plane at `pos`, axes `east = normalize(z x pos)`, `north = pos x east`, in units of the body's equatorial radius. A fragment at `(x, y)` with `s = sqrt(1 - x^2 - y^2)` has the EQJ normal `x*east + y*north - s*pos`.
- The Sun, Moon and planets are drawn **additively**, in `eqjGroup`, layer `BODIES`. The air between us and a body shines in front of it, so the Moon's dark side takes the colour of the daytime sky by itself.
- Additive drawing cannot hide what is behind. So:
  - Stars and the Milky Way get one uniform, the Moon's direction and radius, and are dropped inside it. Compare `length(p - moon)` with `2 sin(r/2)`, not dot products: float32 cannot resolve the cosine of a quarter degree.
  - The Sun shader has three occluders (Moon, Mercury, Venus) and the planet shader one (Moon), passed as `(dx, dy, radius)` in the drawn body's local units, computed on the CPU in doubles. An occluder counts only when it is nearer.
  - A Galilean moon farther than Jupiter and inside its ellipse gets `hidden`.
- Discs are antialiased with `fwidth` at the limb.

| Draw | Calls |
|---|---|
| Moon | 1 |
| Planet and moon points: star shader, one `Points` | 1 |
| Planet and moon discs: one instanced quad, 12 instances | 1 |
| Moon sky lookup, when the Moon's altitude moves 0.02 deg | 1 pass |

Extinction on discs is `10^(-0.4 * k_c * (airmass - 1) * 0.35)` per channel **T**. The 0.35 is a display concession: true extinction at the horizon would remove the Moon from the screen, while in reality it is bright enough to survive it. Planet points use the true value.

### 4.2 Sun

- Replaces M3's point sprite, which the driver shrinks when it exceeds `ALIASED_POINT_SIZE_RANGE` (1147 px at fov 1, 1080 px high, ratio 2). Do not lower `FOV_MIN` before this is done.

- True angular size always. Limb darkening `1 - 0.6 * (1 - mu)`.
- Centre luminance 40 at fov >= 40, falling to 3 at fov <= 3, linear in ln(fov) **T**. The dome's Mie term is multiplied by 1 falling to 0.25 over the same range. This stands for a solar filter; without it, limb darkening, transits and partial phases would be lost in white.
- **Corona**, only as obscuration passes from 0.995 to 1: `0.8 * (R/r)^3` out to 4 radii, smooth and featureless. Artistic; do not invent streamers.

### 4.3 Moon

`render/moon.js`, from `data/moon-features.js`.

- Shading: `2 * mu0 / (mu0 + mu)` (Lommel-Seeliger), flat at full Moon as the real one is. `mu0 = max(0, dot(n, toSun))`. The bright limb is then right by construction.
- Highland luminance at full: 6 at fov >= 40 falling to 1.0 at fov <= 5, linear in ln(fov) **T**; times `0.55 + 0.45 * exp(-phaseAngle/40)`.
- **Earthshine**: `0.03 * ((1 - cos(phaseAngle))/2)^1.5` **T**, colour `(0.88, 0.97, 1.25)`, on the whole disc. It is zero at full.
- **Albedo**: highland 1, mare 0.55. Each mare is an ellipse on the sphere with an edge softened over 1.5 deg and displaced by up to 1.5 deg of seeded noise. Overlapping maria take the minimum, never the product. Add 5 percent fine mottling. No drawn craters except those listed.
- Bake the albedo once into a 1024x512 texture in selenographic coordinates.

Longitude east positive, latitude north positive, `a` east-west and `b` north-south semi-axes in degrees of arc on the surface:

The values are in `data/moon-features.js`, taken from the USGS Gazetteer (copied in `tests/fixtures/moon-features.json`): centre, and the half extents of each bounding box. They replace the hand-written table; the large errors there were Fecunditatis longitude (51.3, is 53.7), Sinus Roris (-56.6, 54.0, is -50.9, 50.3; 6 x 4, is 3.2 x 2.4), and Kepler, Aristarchus and Proclus radii (0.8, 0.8, 0.6, are 0.5, 0.7, 0.4). Procellarum keeps three hand-drawn ellipses.

Rays raise albedo by at most 15 percent, in about 12 uneven seeded streaks. Their directions are not real, and the code says so. Albedos, ray lengths and the Procellarum shape are artistic and unconfirmed.

### 4.4 Planets: point to disc

- `r` = disc radius in CSS px. Disc weight `w = smoothstep(0.75, 2.0, r)`. The point's peak is multiplied by `1 - w` and the disc by `w`.
- Points use the M3 star shader compiled with `STEADY`, which removes scintillation and spikes. Colour is `starRgb(bv)`. They obey `drawnMagLimit` with true extinction, like a star.
- A disc has the fixed luminance of section 3.4, not flux divided by area: Jupiter would be about 25 at fov 1, a white blob. The planet dims slightly through the cross-fade. That is the cost of one exposure for the eye and the telescope.
- The disc is drawn only if the planet would also be drawn as a point, or fov < 10.
- **Shape**: scale along the pole by `1/polarRatio`, intersect the unit sphere, take the near root, and transform the normal back. Shading is `mu0^k * mu^(k-1)`.
- **Mercury, Venus**: plain grey-brown `(1.08, 0.99, 0.87)`, plain cream `(1.05, 1.00, 0.88)`. The phase is the feature.
- **Mars**: `(1.75, 0.83, 0.45)`, with small white caps above 80 deg latitude **T**. No invented dark markings.
- **Jupiter**: base `(1.08, 0.99, 0.86)`, belts multiplied by `(0.86, 0.76, 0.62)` with soft edges: North Equatorial Belt 7 to 17 N, South Equatorial Belt 7 to 20 S, North Temperate 24 to 31 N and South Temperate 27 to 33 S at half strength, and greyer above 50 deg. No Red Spot.
- **Saturn**: base `(1.14, 0.98, 0.72)`, faint bands at a third of Jupiter's contrast.
- **Uranus** `(0.72, 1.07, 1.13)`, **Neptune** `(0.62, 1.05, 1.52)`: plain.
- **Galilean moons**: the same shader, plain grey discs.

**Rings.** The plane through Saturn's centre with normal `N`; intersect the view ray, radius in equatorial radii.

| Zone | Opacity | Brightness **T** |
|---|---|---|
| C | 0.12 | 0.2 |
| B | 0.95 | 1.0 |
| Cassini Division | 0.08 | 0.2 |
| A | 0.65 | 0.7 |

- The ring covers the globe where it is nearer. Globe on ring: test the ray towards the Sun against the ellipsoid. Ring on globe: where that ray crosses the plane, darken by `0.8 * opacity`.
- If Earth and Sun are on opposite sides of the plane, multiply brightness by 0.15.
- Clamp `abs(dot(N, toEarth))` to at least 0.008, so an edge-on ring stays a thin line.

### 4.5 Enlarged sizes

Setting `enlargeBodies`, default false, factor 4 for the Moon, all planets and the offsets of Jupiter's moons from Jupiter. Never the Sun. It is suspended while the Moon is within 5 deg of the Sun, or it would show an eclipse that is not happening. The interface shows "Moon and planets enlarged 4x" at the lower left for as long as it is on.

## 5. Moonlight and eclipses

### 5.1 Moonlight (`src/js/astro/moonlight.js`, pure)

Krisciunas and Schaefer (1991), zenith sky, `Zm` the Moon's zenith distance, `a` its phase angle, `k = 0.20`, in nanolamberts:

```
I    = 10^(-0.4 * (3.84 + 0.026*a + 4e-9*a^4))
f    = 10^5.36 * (1.06 + cos^2 Zm) + 10^(6.15 - Zm/40)
X(Z) = (1 - 0.96 sin^2 Z)^-0.5
Bm   = f * I * 10^(-0.4*k*X(Zm)) * (1 - 10^(-0.4*k)) * smoothstep(0, 6, moonAltDeg) * (1 - smoothstep(150, 170, a)) * eclipseFactor
```

The separation used in `f` is `max(Zm, 30)`. The zenith value scales the whole dome, so it must not peak when the Moon passes overhead (without the floor a high full Moon exceeds `S(-6)`). Heights up to 60 deg are unaffected.

**Display.** M3's Bortle table is close to a power law of true sky brightness, `L = 0.0105 * (B/54)^0.51`, so night brightness `Ln` converts to `Bn = 54 * (Ln/0.0105)^(1/0.51)`, and

```
moonZenith = 0.35 * ( 0.0105 * ((Bn + Bm)/54)^0.51 - Ln )
```

The 0.35 is artistic. Without it a high full Moon makes the sky brighter than M3's civil twilight. By hand at Bortle 3, Moon at altitude 45: full gives `Bm` about 1750 nL and adds 0.017 to 0.0145; first quarter about 160 nL and adds 0.003.

**Dome.** Second `createSkyView()` at the Moon's altitude. Its gain and fill are the twilight curve's at that altitude, times `moonZenith / S(moonAlt)`, so the zenith is right by construction. Mix the light 50 percent to grey, since night vision sees little colour. The ground adds `0.12 * moonZenith`. Skip this light when the Sun is above -4 deg.

**What it hides.** Use true brightness, not the scaled one:

```
V(B)      = (20.7233 - ln(B/34.08)) / 0.92104                       mag per square arcsec
nelm(V)   = 7.93 - 5 log10(10^(4.316 - V/5) + 1)
moonDrop  = nelm(V(Bn)) - nelm(V(Bn + Bm))
limit     = min(6.5, nakedEye[bortle] - moonDrop) + (fovLimit - 6.5) + D(h)
milkyWay *= Bn / (Bn + Bm)
```

By hand a full Moon at 45 deg takes 2.2 mag at Bortle 3 (6.8 to 4.6) and leaves 5 percent of the Milky Way; a quarter Moon takes 0.6. `drawnMagLimit` gains an optional `moonDrop = 0`; drawing and picking both use it.

### 5.2 Eclipses (`src/js/astro/eclipse.js`, pure)

```js
export function obscuration(sepRad, rSunRad, rMoonRad)                    // covered area, 0..1
export function equivalentSunAlt(sunAltDeg, obscured)
export function earthShadow(sunGeoKm, moonGeoKm)                          // { axisDistKm, umbraKm, penumbraKm }
export function shadowLight(axisDistKm, umbraKm, penumbraKm)              // direct sunlight 0..1 at one point
```

**Solar.** Ground illuminance by Sun altitude, `log10 lux`: 90 5.11; 60 5.01; 30 4.67; 20 4.44; 10 4.05; 5 3.66; 0 2.88; -3 1.90; -6 0.53; -9 -0.93; -12 -2.09; -15 -2.69; -18 -3.19 (stjarnhimlen.se/comp/radfaq.html). `equivalentSunAlt` finds the altitude whose illuminance equals the true one times `max(1 - obscured, 1e-4)`. Then:
- scale the Sun's `A` and `M` by `S(hEq)/S(h)`, and the Mie part by a further `1 - obscured`;
- use `D(hEq)` in the limit.

Totality with the Sun at 60 gives about -5.0: a deep twilight with the brightest planets and stars. At 90 percent coverage the day hardly changes, as in reality.

**Lunar.** The geometry is the library's own `CalcShadow`, which it does not export: Earth radius 6459 km, including its 88 km allowance for the atmosphere. The Moon shader evaluates it per fragment from the surface point, so the shadow's curved edge crosses the disc.
- Penumbra: direct light runs from 1 to 0 between the two radii.
- Umbra: colour `(1.0, 0.30, 0.10)`, luminance from 0.06 at the edge to 0.02 at the axis, relative to the full Moon **T**.
- `eclipseFactor` is the disc mean of direct light plus 1e-4. The magnitude row uses it too, and says "in eclipse, approximate".

## 6. Interface

- **`objects/body-source.js`**: search by name, all 14 bodies, using `fuzzyScore` from M4. `framingFov` returns 1 for the Moon and Sun, 0.15 for Jupiter and Saturn, 0.1 for other planets, and null for wide use; palette choice applies it only if the current fov is wider and the user picks "Zoom to" in the inspector. Choosing an object alone never changes zoom.
- **Rows**: magnitude, distance (`km` for the Moon, `au` otherwise), apparent size, lit fraction, phase name and age (Moon), elongation, ring opening (Saturn).
- **`astro/body-events.js`**: `SearchRiseSet` in both directions with a 2-day limit and `SearchHourAngle` for transit. Sun and Moon use the upper limb. When neither rise nor set is found, transit altitude decides between circumpolar and never rises. Galilean moons use Jupiter's events.
- **`astro/moon-phase.js`**: age from the last new Moon found by the library. The four principal names apply within 12 h of the event; the four intermediate ones otherwise.
- **Pluto** is about magnitude 14, so it is never drawn as a point. Selecting it shows the marker and the "too faint" notice.
- Settings checkbox "Enlarge Moon and planets" in the layers popover.

**Test hook additions**

```js
object(kind, id)   // { x, y, az, alt, onScreen, mag } | null
body(id)           // { x, y, radiusPx, distAu, mag, litFraction, brightLimbPaDeg, northPaDeg, subLon, subLat, pointWeight }
light()            // { moonZenith, moonDrop, obscuration, equivalentSunAlt }
```

URL: `select=body:saturn` sets the selection and `enlargeBodies=0|1` the setting.

## 7. File ownership

Three slices, each committed on its own: **5a** ephemeris, body source, points, Sun and Moon discs, following; **5b** moonlight and eclipses; **5c** planet discs, rings, Jupiter's moons, enlarged sizes.

| Agent | Files (under `src/js/` unless noted) |
|---|---|
| astro-data | `astro/{ephemeris,body-events,moon-phase,moonlight,eclipse,night-sky}.js`; `data/{bodies,moon-features}.js`; `objects/body-source.js`; `scripts/data/fetch_horizons.py`, `scripts/data/fetch_moon_features.py`; `tests/fixtures/**`; `tests/unit/{ephemeris,body-events,moon-phase,moonlight,eclipse,night-sky,body-source}.test.mjs` |
| renderer | `render/**`; `main.js`; `test-hook.js`; `state/{settings,url-state}.js`; `tests/unit/{picking,state}.test.mjs` |
| ui | `ui/**`; `src/css/style.css`; `index.html`; `README.md` |
| qa, after all | `tests/e2e/m5-*.spec.js` |

`objects/registry.js` and `star-source.js` exist from section 1. Only astro-data edits them in M5.

Between agents: the renderer reads `ephemeris.bodies` directly. `main.js` calls `ephemeris.update` before `sky.update` consumers and `view.bodiesMoved()` when it returns true.

## 8. Verification plan

```
python scripts/data/fetch_horizons.py          (once, by hand; needs network)
npm test
npm run test:data
npm run test:e2e
```

**Horizons fixture**, `tests/fixtures/horizons.json`: the response header, retrieval date and full query for each record. Query `EPHEM_TYPE=OBSERVER`, `CENTER='coord@399'`, `COORD_TYPE=GEODETIC`, `SITE_COORD='-105,40,0'`, `TIME_TYPE=UT`, `ANG_FORMAT=DEG`, `EXTRA_PREC=YES`, `CSV_FORMAT=YES`, `QUANTITIES='1,2,10,13,14,16,17,20,23'`. Targets 10, 301, 199, 299, 499, 599, 699, 799, 899, 999, 501-504. Dates 1950-01-01, 2025-03-14 and 2040-07-01 at 06:00 UT. The quantity numbers match the Horizons manual; the script also asks for 9 (magnitude). Tests read the file and never use the network.

**Unit**
- Position, distance (AC 2), diameter, lit fraction, elongation against the fixture.
- Orientation: sub-observer longitude and latitude within 0.3 deg for the Moon, and pole position angle for Moon, Mars, Jupiter and Saturn within 0.5. This is the test that catches a mirrored or flipped surface; do not weaken it.
- Bright-limb angle against the sub-solar position angle within 1 deg.
- Interpolation: 500 random times per body within 3 arcsec of a direct call; AC 1.
- AC 3 events. Take times and values from the cited pages (NASA eclipse and transit pages, or Horizons) and record the URL beside each.
- Galilean offsets from Jupiter within 2 arcsec.
- Moonlight: the hand values of section 5.1 within 10 percent; new Moon and Moon below the horizon give exactly 0; `moonZenith` stays below `S(-6)` for every phase, altitude and Bortle class.
- Eclipse: `obscuration` at no contact, half cover, totality and annularity; lunar totality on 2025-03-14 at the cited times.
- Registry: a fake source works end to end through `search`, `describe` and `pick` with no interface change.

**End to end**
- AC 5, 6 at fov 1 with `sample()` around the disc, for both latitudes.
- AC 7: Mare Crisium darker than highland beside it, at the place its coordinates project to.
- AC 9: three instants with equal Moon altitude and Sun below -18.
- AC 10 at Dallas through totality and through the 2025 lunar eclipse.
- AC 13: sweep fov 10 to 0.1 on Jupiter in 40 steps; summed luminance has no jump above 20 percent between steps **T**.
- AC 14 in March 2025 and at a wide opening. AC 15 with a moon behind Jupiter.
- Following: at fov 0.5 and rate 100, the selected planet stays within 1 px of centre for 5 s.
- AC 19: `stats()` before and after; allocation by heap sampling over 600 frames at rate 1.
- Real GPU frame time at rates 1 and 10000.
- Screenshots from the ticket, plus the full Moon at fov 1 beside a labelled reference chart. Look at them.

## 9. Helium offload plan

No npm packages needed. If offloaded, astro-data does not write those files.

1. **`night-light`**: `astro/{moonlight,eclipse}.js` and tests, from section 5, with the hand values as tests. The brief must say: do not change constants to pass a test; report the mismatch.
2. **`horizons-fetch`**: `scripts/data/fetch_horizons.py` and a `unittest` that parses a small saved response. It has no network, so it cannot produce the fixture; astro-data runs it.

Orientation, shaders and the interface stay with Claude.

## 10. Edge cases and risks

- **Annual aberration.** Bodies include it and stars do not, so a planet can sit up to 20 arcsec from its true place among the stars. That is invisible above about fov 5. The fix is one uniform in the star shader and its JS twin; proposed for M8, not hidden here.
- **Delta T.** Before about 1600 and after 2100 the Moon's place is uncertain by arcminutes or more, so old eclipses may miss their track. Say so in README.
- **Magnitudes near new Moon** and Venus near inferior conjunction come from formulas outside their fitted range. Keep them finite and hidden by the Sun's glare.
- **Polar observers**: the Sun and Moon can stay up for days. Test latitude 90.
- **Sky lookups**: two may redraw in one frame at high rates. Still one draw each.
- **Library cost** per sample is not measured. If a cell change exceeds 2 ms, stagger the planets across frames.
- **Overlapping enlargement**: planets close together merge at 4x. Accepted, since the note says sizes are enlarged.
- **Bloom** on the wide-field Moon (luminance 6) may swamp its phase. Lower the 6 before touching bloom.

## 11. Changes from the ticket and brief

1. **Lunar orientation** uses `RotationAxis` with a topocentric direction; `Libration` is the check, not the source.
2. **FOV minimum** becomes 0.1 and the camera can follow an object. True-size planets cannot be examined otherwise.
3. **Resolved discs** have fixed display luminance, and the Sun and Moon dim as the view narrows.
4. **Moonlight brightness** is scaled by 0.35 for display. Star and Milky Way loss is not scaled.
