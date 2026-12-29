# M3 design: star optics, atmosphere and Milky Way

Ticket: `.claude/tickets/m3-rendering.md`. Builds on `m1-foundation.md` and `m2-star-catalog.md`; their frame, unit and layering invariants apply unchanged. Next: `m4-interface.md`.

## Design summary

The scene renders into one half-float linear target. A final pass adds bloom, applies ACES, optional night-vision red, sRGB encoding and dithering. Sky colour comes from a small single-scattering lookup, but its brightness is pinned to a table, so twilight darkens in order by construction. Stars use one fixed point-spread function scaled by true flux; tone mapping makes bright ones look larger. The Milky Way is baked once from a table of real galactic coordinates.

Every number marked **T** is a hand-calculated starting value that nobody has rendered. Tune **T** values from screenshots. Do not change the structure around them, or the tests' tolerances, to make a screenshot pass.

## 1. Invariants

- **Scene units.** Linear sRGB primaries, fixed exposure 1, with display adaptation already included. A luminance of 0.015 is the dark night sky and 1 is near display white. Everything drawn into the scene target uses these units, including lines and the selection ring.
- **Only the final pass encodes.** No scene material includes `colorspace_fragment` or `tonemapping_fragment`. Remove M2's from the star shader.
- **`sample()` and `luminance()`** return encoded display values, as today.
- **Order.** proper motion (CPU), then `eqjToWorld` (GPU), then extinction from the resulting altitude.
- **One formula, two languages.** Constants live in pure JS modules. GLSL is generated from them by template strings through `render/glsl.js` (`f(x)` prints a float literal). Never retype a constant in GLSL.
- `astro/` and `data/` stay free of `three` and DOM.

## 2. Step 0: shared contract (serial, renderer, before anything else)

Small, no visual change, all earlier tests still pass. **After step 0, `main.js`, `test-hook.js` and `state/**` are frozen until M4 ends.**

### 2.1 Settings

`src/js/state/settings.js` (pure):

```js
export const DEFAULT_SETTINGS = Object.freeze({
  bortle: 3, atmosphere: true, stars: true, milkyWay: true, bloom: true,
  landscape: true, lines: true, twinkle: true,
  magnitudeLimit: null,      // null = automatic, else 1..8.5, an extra cap
  nightVision: false,
});
export function sanitizeSettings(partial)        // drops unknown keys and invalid values
export function updateSettings(store, patch)     // store.set({ settings: {...current, ...sanitized} })
```

`store.settings` is replaced, never mutated.

URL: each key by the same name, booleans `0`/`1`, `bortle` an integer 1-9. `parseUrlState` returns `settings` holding only the keys that were present and valid, so M4 can rank URL above saved preferences.

`milkyWay` and `bloom` do nothing until M3b.

### 2.2 UI boundary

Create `src/js/ui/index.js` and move the three `init*` calls from `main.js` into it:

```js
export function initUi(ctx)   // -> { onTap(x, y): boolean }   true = consumed, skip star picking
// ctx: { store, clock, catalog, view, url, sky: sky.state, motion,
//        horizontal(eqjVec, out),   // -> [az, alt]
//        ofDate(eqjVec, out),       // -> [raHours, decDeg], true equator and equinox of date
//        autoDetect }
```

`main.js` runs `initUi` before the first frame, subscribes `settings` to `view.applySettings`, and calls `view.render(timestampMs)` with the `requestAnimationFrame` time. `motion` is `{ reduced: boolean, frozen: boolean }`: `reduced` from `prefers-reduced-motion`, `frozen` from `test=1`. Fatal errors go to a new `<p id="fatal" role="alert" hidden>`. Step 0 makes that one edit to `index.html`.

### 2.3 Additions to the renderer facade

```js
view.applySettings(settings)
view.setAnnotations(visible)        // lines, equator, marker, cardinals; for M4's zen mode
view.sample(x, y, radiusCssPx)      // { r, g, b, lum, peak }
view.camera.slewTo(az, alt, { screenY = 0.5 } = {})
view.camera.panBy(dAzDeg, dAltDeg); view.camera.zoomBy(factor); view.camera.isMoving()
```

`slewTo` eases over 600 ms by the short way round, is instant when motion is reduced or frozen, and is cancelled by any pointer or wheel input. `screenY` puts the target at that fraction of the viewport height: aim at `alt - atan((1 - 2*screenY) * tan(fov/2))`. M3b may rewrite the internals but not these signatures.

### 2.4 Test hook

- `state()` returns a clone of every store key plus the present derived values, so keys added by M4 appear by themselves.
- `radec(raHours, decDeg)` -> `{ x, y, az, alt, onScreen }`, J2000 input.
- `sample(x, y, r)` draws, then reads back in the same task.
- `stats()` gains `passes`, the number of `renderer.render` calls in the frame.

## 3. Frame pipeline (`render/post.js`)

| # | Pass | Target | When |
|---|---|---|---|
| 1 | Sky-view lookup | 128x64 half float | Sun altitude moved more than 0.02 deg |
| 2 | Scene, at most 12 draw calls | full size, `HalfFloatType` RGBA | every frame |
| 3-11 | Bloom, 9 passes (M3b) | half size and smaller | if `bloom` |
| 12 | Final | canvas | every frame |

- Scene target: `depthBuffer: false`, linear filtering, no mipmaps, `samples: pixelRatio < 1.5 ? 4 : 0`. The canvas context becomes `antialias: false`, since it only receives a triangle.
- Targets are allocated at start and on resize only. All full-screen passes share one triangle and one orthographic camera.
- If neither `EXT_color_buffer_float` nor `EXT_color_buffer_half_float` exists, use `UnsignedByteType` targets and force bloom off. The result is clipped and may band, but it works.
- Three.js applies no tone mapping when drawing into a render target. Leave `renderer.toneMapping` at `NoToneMapping`.

**Final pass**, in this order:
1. `c = scene + bloomStrength * bloom`
2. ACES, Stephen Hill's fit, without Three.js's extra 1/0.6 scale:
   ```
   v = M_in * c;  v = (v*(v + 0.0245786) - 0.000090537) / (v*(0.983729*v + 0.4329510) + 0.238081)
   out = clamp(M_out * v, 0, 1)
   M_in rows:  0.59719 0.35458 0.04823 | 0.07600 0.90834 0.01566 | 0.02840 0.13383 0.83777
   M_out rows: 1.60475 -0.53108 -0.07367 | -0.10208 1.10813 -0.00605 | -0.00327 -0.07276 1.07602
   ```
3. If `nightVision`: `out = vec3(0.8 * luminance(out), 0, 0)`
4. sRGB encode.
5. Dither: triangular noise of +/-1/255 from an integer hash of `gl_FragCoord`, constant in time. In night vision, dither red only.

`render/tone-map.js` holds the constants and a JS twin, `toDisplay(rgbLinear, out)`. Its toe crushes black, so check faint values with it: 0.0145 displays as about 0.025, 0.03 as 0.07, 0.1 as 0.23, 1.0 as 0.81.

## 4. Atmosphere

### 4.1 Single scattering (`astro/atmosphere.js`, pure twin; `render/sky-view.js`, GPU)

| Constant | Value |
|---|---|
| Ground and top radius | 6360 km, 6460 km; observer 0.1 km up |
| Rayleigh scattering at sea level (R, G, B) | 5.802, 13.558, 33.1 x 1e-3 /km; scale height 8 km |
| Mie scattering, absorption | 3.996, 4.40 x 1e-3 /km; scale height 1.2 km; Henyey-Greenstein g = 0.8 |
| Ozone absorption (R, G, B) | 0.650, 1.881, 0.085 x 1e-3 /km; density `max(0, 1 - abs(h - 25)/15)` |

Source: Hillaire (2020), "A Scalable and Production Ready Sky and Atmosphere Rendering Technique".

- 32 view steps at `t = tMax * ((i + 0.5)/32)^2`, with 12 even steps towards the Sun at each.
- Earth shadow is soft: multiply by `smoothstep(-4, 0, perigeeKm)` of the sunward ray (1 wherever the ray clears the ground, so the switch is continuous) when the Sun is below the local horizontal. A hard test prints rings into the lookup.
- **The lookup stores no phase functions.** RGB is Rayleigh in-scatter, A is Mie in-scatter (red channel). The dome shader applies both phases per pixel, which keeps the solar glow sharp at 128x64. Mie colour is `A * rgb/max(r, 1e-6) * betaR.r/betaR.rgb`.
- Axes: `u` = azimuth from the Sun, 0 to 180 deg, linear (the sky is symmetric). `v = sqrt(alt/90)`. Sample at texel centres. Directions below the horizon use alt 0.
- The lookup depends only on Sun altitude, so location and rotation do not dirty it.

A lookup is chosen over an analytic fit because fits such as Preetham and Hosek are not defined for a Sun below the horizon, which is most of what matters here. It is chosen over a per-pixel march for cost: 3 million cheap steps when the Sun moves, against several hundred million every frame.

### 4.2 Brightness calibration

Single scattering alone gives a black zenith below about -10 deg, because the Earth's shadow there has passed the top of the atmosphere. Real twilight is filled by multiple scattering. So:

```
sky(dir) = A(h) * single(dir) + M(h) * fill(dir) * FILL_COLOR + night(dir)
```

`h` is Sun altitude. Two tables set `A` and `M`; interpolate linearly between knots and clamp at the ends:

| h (deg) | -20 | -18 | -15 | -14 | -12 | -9 | -6 | -3 | 0 | 10 | 26 | 60 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `S`: twilight luminance at zenith **T** | 0 | 0.0005 | 0.0025 | 0.004 | 0.007 | 0.0155 | 0.030 | 0.055 | 0.090 | 0.175 | 0.245 | 0.325 |
| `H`: at alt 5, Sun azimuth **T** | 0 | 0 | 0 | 0.002 | 0.020 | 0.08 | 0.25 | 0.6 | 1.2 | 1.2 | 1.2 | 1.2 |

```
A = min( H / lum(single(alt 5, az 0)),  0.6 * S / lum(single(zenith)) )     each term infinite when its divisor < 1e-9; A = 0 if H = S = 0
M = S - A * lum(single(zenith))
FILL_COLOR = (0.45, 0.99, 2.75)                                            luminance 1
fill = 1 + (1 - sin alt)^2 * (0.35 + 0.45 * (0.5 + 0.5 cos(azimuth from Sun)))   exactly 1 at the zenith
```

The 0.6 cap leaves the fill at least 40 percent of the zenith, so the Earth's shadow opposite a set Sun stays blue-grey rather than near black. `A` is interpolated geometrically between the 1 deg steps, where both ends are positive.

Zenith twilight luminance is therefore exactly `S(h)`, which rises monotonically, whatever the scattering constants do. `buildTwilightCurve()` evaluates `A` and `M` with the JS twin at 1 deg steps once at startup (a few ms); the renderer interpolates.

```js
// astro/atmosphere.js
export const ATMOSPHERE;  export const TWILIGHT_KNOTS
export function singleScatter(altDeg, relAzDeg, sunAltDeg, out4)      // lookup texel twin
export function skyRadiance(altDeg, relAzDeg, sunAltDeg, curve, out3) // A and M terms, no night term
export function sunTransmittance(sunAltDeg, out3)
export function buildTwilightCurve()                                  // -> { gain(h), fill(h) }
```

**Moonlight slot for M5.** `createSkyView()` returns an instance owning one lookup, and the dome shader loops over `NUM_LIGHTS` structs `{ lookup, dir, gain, fill }`. M3 compiles with 1. M5 adds a second instance with its own gain.

### 4.3 Night sky and light pollution (`astro/night-sky.js`, pure)

| Bortle | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|
| Naked-eye limit (Bortle 2001, mid-range) | 7.8 | 7.3 | 6.8 | 6.3 | 5.8 | 5.5 | 5.0 | 4.5 | 4.0 |
| Zenith luminance **T** | .0105 | .0120 | .0145 | .0185 | .025 | .034 | .046 | .060 | .075 |
| Horizon luminance **T** | .016 | .019 | .026 | .040 | .062 | .090 | .125 | .165 | .21 |
| Milky Way gain **T** | 1 | .9 | .72 | .5 | .3 | .12 | 0 | 0 | 0 |

`night(alt) = Z + (Hz - Z) * exp(-alt/12)`, alt in degrees. Colour is `(0.93, 1.00, 1.22)` for classes 1-4 (slightly cool), then runs linearly to `(1.25, 0.96, 0.66)` at class 9. Once the Sun is below -9 deg the term is lifted by up to 1.16 (linear, full at -18; classes 1-4, gone by class 6; slow enough that no class brightens as the Sun sinks), so a class 3 zenith shows about (7,8,11). The luminances are artistic; say so in the code and README.

### 4.4 Sun, ground, guides

- **Sun** (`sun.js`, numbers in `sun-light.js`): soft disc drawn over the sky, diameter `max(0.53 deg, 6 CSS px)`. Below 15 deg its scene colour is solved backwards through ACES from the colour to be seen: (255,214,125) at 0, (255,228,160) at 0.5, (255,238,190) at 1, (255,246,215) at 3, (255,250,232) at 8. From 15 deg up it is `sunTransmittance` hue times 40. M5 replaces the disc.
- **Low-Sun glow** (artistic, dome shader): the sky is blended towards the disc colour with weight `0.6 e^(-a/0.3) + 0.3 e^(-a/1.0)`, the target shifting to 3 x the transmittance hue over `e^(-a/0.4)`; `a` is degrees beyond the limb. The aureole is lowered by up to `0.22 e^(-a/6)` for Sun altitudes up to 5 deg (gone at 10). Both fade out from 0.5 to -1.5 deg.
- **Rule**: on screen, disc >= sky beside the limb, and disc > 1.5 radii > 4 radii. `tests/unit/sun-light.test.mjs` holds it.
- **Glare** (artistic, noon halo): added to the Mie aureole, `k * (12 e^(-a/0.35) white-leaning + 1.6 e^(-a/2.5) + 0.5 e^(-a/9))`, `k = min(1, lum(T)/0.75)^3`, so a low Sun has almost none.
- **Ground** (`horizon.js`): neutral, luminance `max(0.006, 0.25 * Z + 0.12 * S(h))`. It is always below the sky just above it.
- `landscape: false` swaps to a geometry whose top ring is at alt 0, sharing the index. The ground never disappears, so nothing below the horizon becomes visible.
- `atmosphere: false`: no scattering, night term, extinction, scintillation or twilight limit. The sky is black and stars show by day.
- **Lines and equator**: additive, luminance 0.045 and 0.02 **T**, faded by `clamp(1 + D(h)/5, 0, 1)` (`D` below). **Marker**: luminance 0.9, normal blending. All are under the bloom threshold.

## 5. Stars

### 5.1 Extinction (`astro/extinction.js`, pure, and a GLSL snippet)

```js
export const K_RGB = [0.13, 0.20, 0.30];          // mag per airmass; V = 0.20
export function airmass(altDeg)                   // Kasten & Young 1989; alt clamped to >= 0
export function extinctionMag(altDeg)             // 0.20 * (airmass - 1)
```

`airmass = 1 / (sin h + 0.50572 * (h + 6.07995)^-1.6364)`, h in degrees. By hand: 1.000 at 90, 1.994 at 30, 37.9 at 0.

The `- 1` is deliberate: naked-eye limits are quoted for the zenith, which already includes one airmass. The shader dims by the V term and tints by the R and B differences from V.

### 5.2 Which stars are drawn

```js
// astro/night-sky.js
export function drawnMagLimit({ fovLimit, bortle, sunAltDeg, cap, atmosphere })
// = min(6.5, nakedEye[bortle]) + (fovLimit - 6.5) + D(sunAltDeg), then min(cap)
```

- `fovLimit` is M2's `magLimit(fov)`, still 6.5 at fov >= 40 and 8.5 at fov <= 12. The 45 deg deep-tier threshold does not change.
- `D(h)` **T**: 0 at -18 and below; -0.3 at -15; -1.5 at -12; -3 at -9; -5 at -6; -7.5 at -3; -10 at 0; -14 at 5 and above.
- With `mEff = mag + extinctionMag(alt)`, opacity is `starShown(mEff, limit) = 1 - smoothstep(limit - 0.3, limit + 0.3, mEff)`. Vertices past `limit + 0.3` leave clip space.
- **Picking** accepts a star only if `starVisible(mEff, limit, fovLimit)` (drawn core `starPeak * starShown >= 0.01`, shared with the shader through `star-appearance.js`) and its altitude is above the horizon profile at its azimuth (or above 0 with `landscape` off). Run the screen-distance test first; altitude then costs nothing. `pickStar` takes `eqjToWorld` (row-major 9), `limit`, `fovLimit`, `extinction: boolean` and `profile | null` in place of `up` and `magLimit`. With `stars` off it returns -1.

### 5.3 Appearance (`render/star-appearance.js`, pure, and GLSL)

```js
export function starAppearance(mag, fovLimit, pixelRatio, out)
// -> { peak, radiusPx (CSS), pointSize (device px), spike }
```

```
peak = 0.048 * 10^(-0.4 * (mag - 6)) * 10^(0.4 * (fovLimit - 6.5)) * (1 + exp(-((mag - 3)/1.8)^2))
I(r) = peak * [ exp(-r^2 / (2 * 0.75^2)) + 0.08 * (1 + (r/1.6)^2)^-1.25 * w(r) ]      r in CSS px
w(r) = max(0, 1 - (r/R)^2)^2
R    = clamp(radius where I falls to 0.002, 2.5, 24)
```

- True flux plus a smooth lift of the middle magnitudes (up to 2x at mag 3; flux still falls with every magnitude). Peaks: mag 6 0.05, mag 4 0.49, mag 2 3.1, Vega about 12, Sirius about 47. ACES saturates the core while the wings keep growing, so bright stars look larger, as in a photograph.
- The profile is fixed, so total flux falls with magnitude by construction.
- **Colour**: M2's linear RGB, mixed 25 percent to white, divided by its luminance, because magnitudes are V-band. The halo uses the same colour raised to the power 1.7 (renormalised), so tints show around the core.
- **Spikes**: for catalog mag < 1.0 only, along the sprite's x and y axes: `peak * 0.02 * s / (1 + (r/4)^2) * exp(-(perp/0.6)^2) * w(r)`, with `s = smoothstep(1.0, 0.5, mag)`.
- **Scintillation**: multiply the peak by `1 + a * n(t)`, `a = min(0.5, 0.04 * airmass^1.5)` **T**, `n` a sum of three sines at 3-9 Hz with phases hashed from position. `a = 0` when `twinkle` is off or motion is reduced or frozen.
- Additive blending, alpha 1, one material for both tiers. `uTime` is the frame timestamp modulo 1000 s.

## 6. Milky Way (M3b)

### 6.1 Frame (`astro/galactic.js`, pure)

`export const EQJ_TO_GAL`, row-major, acting on EQJ columns:

```
-0.0548755604  -0.8734370902  -0.4838350155
 0.4941094279  -0.4448296300   0.7469822445
-0.8676661490  -0.1980763734   0.4559837762
```

plus `galToRaDec(lDeg, bDeg, out)` and `raDecToGal(raHours, decDeg, out)`.

### 6.2 Model (`data/milky-way-model.js`, pure)

`export const MILKY_WAY = { disc, thick, bulge, clouds, rift, dust, magellanic }` and `milkyWayDensity(lDeg, bDeg)`, the noise-free twin. The bake shader is generated from the same object.

`emergent = light * exp(-tau)`. Angles in degrees; `dl` is wrapped to +/-180 and multiplied by `cos b0` of the component. Gaussians are `exp(-x^2/2sx^2 - y^2/2sy^2)`. Rotation is counter-clockwise from +l towards +b.

**Disc light:** `D(l) * sech((b + 0.5) / hz)`, `hz = 4.2 + 1.6 * (1 - cos l)/2`, smoothstep between knots:

| l | 0 | 15 | 30 | 45 | 60 | 80 | 100 | 120 | 140 | 160 |
|---|---|---|---|---|---|---|---|---|---|---|
| D | .80 | .74 | .66 | .52 | .46 | .50 | .38 | .32 | .24 | .18 |

| l | 180 | 200 | 220 | 240 | 260 | 280 | 300 | 320 | 340 |
|---|---|---|---|---|---|---|---|---|---|
| D | .16 | .18 | .21 | .27 | .36 | .52 | .56 | .62 | .72 |

**Thick disc:** `0.10 * D(l) * sech(b/14)`. **Bulge:** Gaussian at (1, -1), 11 x 6.5, strength 0.90.

**Star clouds, added light:**

| Name | l | b | sx | sy | rot | Strength |
|---|---|---|---|---|---|---|
| Large Sagittarius cloud (Baade's Window) | 1.5 | -4.0 | 3.5 | 2.2 | 0 | .55 |
| Small Sagittarius cloud, M24 | 12.6 | -1.4 | 0.9 | 0.5 | 0 | .50 |
| Scorpius tail, M6/M7 field | 355 | -3.5 | 3.0 | 1.8 | 0 | .25 |
| Scutum cloud, M11 | 27 | -2.8 | 3.0 | 1.9 | 0 | .42 |
| Cygnus cloud, Albireo to Sadr | 71 | 3.0 | 7.0 | 2.6 | 0 | .38 |
| North America Nebula field | 85.5 | -1.0 | 2.0 | 1.5 | 0 | .12 |
| Cassiopeia | 118 | -1.0 | 8.0 | 3.0 | 0 | .06 |
| Perseus, Double Cluster | 134.6 | -3.7 | 4.0 | 2.5 | 0 | .07 |
| Puppis | 248 | -1.0 | 10 | 4.0 | 0 | .08 |
| Carina, Eta Carinae | 287.6 | -0.7 | 3.5 | 1.8 | 0 | .38 |
| Centaurus | 312 | -1.0 | 6.0 | 2.5 | 0 | .12 |
| Norma cloud | 329.5 | -2.2 | 4.0 | 2.0 | 0 | .25 |
| Ara | 340 | -2.5 | 4.0 | 2.0 | 0 | .12 |

**Magellanic Clouds, added light, no dust:**

| Name | l | b | sx | sy | rot | Strength |
|---|---|---|---|---|---|---|
| LMC body | 280.5 | -32.9 | 2.0 | 1.7 | 0 | .45 |
| LMC bar | 280.5 | -32.9 | 1.5 | 0.4 | 20 | .35 |
| SMC | 302.8 | -44.3 | 1.3 | 0.8 | 45 | .30 |

**Mid-plane dust:** `tau = (0.3 + 0.8 * (1 + cos l)/2) * exp(-(b + 0.5)^2 / (2 * 1.6^2))`.

**Great Rift:** `tau = depth(l) * exp(-(b - path(l))^2 / (2 * width(l)^2))`, smoothstep between knots, fading to zero over 6 deg past each end:

| l | 84 | 76 | 68 | 58 | 48 | 38 | 28 | 18 | 8 | 0 | 352 | 342 | 330 | 316 | 303 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| path b | .2 | .8 | .4 | .8 | 1.4 | 2.2 | 3.0 | 3.2 | 2.6 | 2.0 | 1.2 | .6 | .2 | 0 | -.1 |
| width | 1.6 | 1.5 | 1.5 | 1.7 | 2.0 | 2.4 | 2.8 | 2.7 | 2.6 | 2.3 | 2.0 | 1.6 | 1.4 | 1.3 | 1.2 |
| depth | 1.1 | 1.0 | 1.0 | 1.1 | 1.3 | 1.6 | 2.0 | 1.9 | 1.9 | 1.9 | 1.6 | 1.2 | 1.0 | .8 | .7 |

**Dark clouds, added tau:**

| Name | l | b | sx | sy | rot | tau |
|---|---|---|---|---|---|---|
| Coalsack | 302.8 | 0.0 | 2.2 | 1.7 | 0 | 2.0 |
| Northern Coalsack | 82 | 0.3 | 2.5 | 1.8 | 0 | 1.0 |
| Cygnus-Cepheus lanes | 93 | 3.0 | 3.5 | 1.5 | 0 | .7 |
| Aquila Rift core, W40 | 28.8 | 3.8 | 3.5 | 2.2 | 0 | 1.2 |
| Serpens | 31.6 | 5.3 | 1.5 | 1.0 | 0 | .8 |
| Pipe Nebula, bowl | 1.0 | 4.0 | 1.3 | 1.1 | 0 | 1.6 |
| Pipe Nebula, stem | 358.7 | 5.5 | 2.4 | 0.5 | -40 | 1.6 |
| Rho Ophiuchi | 353.2 | 16.8 | 2.2 | 1.6 | 0 | 1.2 |
| Rho Ophiuchi streamers | 357 | 13 | 5.0 | 0.8 | -35 | .7 |
| Norma-Ara lane | 337 | -0.3 | 4.0 | 1.3 | 0 | .6 |
| Vela ridge | 265 | 0.5 | 5.0 | 1.6 | 0 | .6 |
| Taurus | 172 | -15 | 5.0 | 3.5 | 0 | .9 |

Coordinates are standard positions rounded to about a degree, written from general knowledge, not looked up. Strengths and shapes are artistic. The unit test must convert these anchors from J2000 RA/Dec and require the table to agree within 1.5 deg: M24 (18.28h, -18.5), M11 (18.85h, -6.3), Eta Carinae (10.75h, -59.7), NGC 7000 (20.99h, +44.5), Coalsack (12.83h, -62.5), LMC (5.39h, -69.8), SMC (0.88h, -72.8).

By hand, the noise-free model gives about 1.73 in the Sagittarius cloud (1.5, -4), 0.55 at (71, 3), 0.13 at (180, 0), 0.026 in the rift at (30, 2.9) (corrected: 0.07 omitted the Aquila Rift and Serpens clouds), 0.17 above it at (30, 9) and 0.44 below it at (30, -2.5). Scale so 1.75 becomes 1.

### 6.3 Bake and draw (`render/milky-way.js`)

- One pass at startup into 2048x1024, two-channel half float, repeat in l, linear filter, no mipmaps (mipmaps would show a seam at the wrap). Channel 1 is normalised light, channel 2 is `1 - exp(-tau)`. If the SwiftShader first frame passes 3.5 s, use 1536x768.
- **Noise** is 3-D gradient noise on the unit sphere, so there is no seam or pole pinch, with an integer (PCG) hash. `sin`-based hashes differ between GPUs.
  - Light times `1 + 0.25 * fbm` (5 octaves, base wavelength about 8 deg, `fbm` in [-1, 1]).
  - Rift and dark-cloud tau times `clamp(0.75 + 0.8 * fbm, 0.1, 2)`, with the lookup direction first displaced by up to 0.8 deg of low-frequency noise. Without the displacement the Gaussians look like ovals.
  - Extra filaments: `0.7 * ridgedFbm * exp(-b^2 / 50) * (1 + cos l)/2` added to tau.
- **Draw**: sphere in `eqjGroup`, layer `MILKY_WAY`, additive. `luminance = 0.075 T * light * gain(bortle) * (1 - smoothstep(-18, -10, sunAlt))`, times extinction by altitude.
- **Tint**: from `(0.96, 1.00, 1.07)` where dust is low to `(1.06, 1.00, 0.90)` where it is high. No other colour, and no pink nebulae.

Recognition test for the reviewer: dark gap from Cygnus to Sagittarius, brightest just below the plane at Sagittarius, the Coalsack beside Crux, a faint anticentre in Auriga.

## 7. Bloom (M3b, `render/bloom.js`)

- **Prefilter** to `1/2` device size (`1/4` at pixel ratio 2): four bilinear taps at +/-1 source texel, `min(c, 64)`, then subtract with a soft knee: threshold 1.5, knee 0.5, on the largest channel.
- Four more downsamples (same four taps), then four additive upsamples (3x3 tent). Level weights from fine to coarse: 0.25, 0.30, 0.20, 0.15, 0.10. `bloomStrength` 0.05 **T**.
- Threshold 1.5 is crossed by stars brighter than about mag 2, the Sun and the glow next to it. Mag 6 peaks at 0.036, so it cannot enter. At narrow FOV the zoom gain moves the cutoff to about mag 4 at fov 12, as a telescope would.
- Off means the passes are not run, and the final pass samples a 1x1 black texture.

A custom chain is preferred to `UnrealBloomPass`: that runs 11 wide-kernel passes from full size, needs `EffectComposer` targets, and shares no threshold with the star model.

## 8. Camera (M3b, `render/camera-controller.js`)

- FOV 1 to 100. Wheel: `fov *= exp(deltaPx * 0.0012)`. Pinch: ratio of finger distances, with two active pointers.
- Drag stays 1:1 while the pointer is down. On release, velocity from the last 80 ms decays with a 180 ms time constant, stopping under 0.02 CSS px per frame. Wheel zoom approaches its target with a 90 ms time constant. Both settle well within 1 s.
- Integrate with real frame time capped at 50 ms. Reduced or frozen motion applies everything at once.
- `degPerPx = fov / height` already scales to fov 1. Picking radii stay in pixels.
- `version` still changes on every movement, since the labels depend on it.

## 9. File ownership

| Phase | Agent | Files |
|---|---|---|
| **M3a step 0**, serial | renderer | `state/{settings,url-state}.js`; `ui/index.js`; `main.js`; `test-hook.js`; `index.html` (`#fatal` only); `render/{sky-renderer,camera-controller}.js`; `tests/unit/state.test.mjs` |
| **M3a**, parallel | astro-data | `astro/{extinction,atmosphere,night-sky,galactic}.js`; `data/milky-way-model.js`; `tests/unit/{extinction,atmosphere,night-sky,galactic,milky-way-model}.test.mjs` |
| | renderer | `render/{glsl,post,tone-map,sky-view,sky-dome,star-appearance,stars,sun,horizon,lines,selection-marker,picking,sky-renderer}.js`; `tests/unit/{star-appearance,picking,tone-map}.test.mjs`; `README.md` (what is artistic) |
| | qa, after both | `tests/e2e/m3a-*.spec.js` |
| **M3b**, alongside M4 | renderer | `render/{milky-way,bloom,post,camera-controller,sky-renderer}.js` |
| | qa | `tests/e2e/m3b-*.spec.js` |

Paths are under `src/js/` unless they start with `tests/`. The ui agent has no M3 work, and M4 touches nothing in `render/`. During M3b, README belongs to M4.

M3b's three parts are separate commits in this order: Milky Way, bloom, camera.

## 10. Verification plan

```
npm test
npm run test:e2e
git grep -n "colorspace_fragment\|tonemapping_fragment" -- src     (expect no output)
```

**Unit**
- Airmass at 90, 30, 0. Bortle tables monotonic. `drawnMagLimit` is 6.5 for classes 1-3 and 4.0 for class 9 at night and wide fov.
- `skyRadiance` zenith luminance equals `S(h)` within 1 percent at every whole degree, and rises with `h`. `A` and `M` are never negative.
- Through `toDisplay`: class 3 night zenith is between 0.005 and 0.04; day zenith has B > G > R; ground is darker than the sky at alt 1-6 towards and away from the Sun, for all six states.
- Star flux by numeric integration: never rises, and falls per whole magnitude, from -1.5 to 8.5. Same `radiusPx` at ratios 1 and 2.
- `EQJ_TO_GAL` is orthonormal with det +1, agrees with `Rotation_EQJ_GAL` applied through `RotateVector`, and meets AC 13.
- Milky Way: the ordering and rift values of section 6.2, and the anchor check.

**End to end.** Choose instants by importing `createSkyModel` in the test and searching the evening of 2026-12-15 at lat 40, lon -105 for the wanted Sun altitude.
- AC 2-7 and 10-12 through `sample()`. For dithered dark areas use a radius of at least 20 px. Allow 1/255 in "no step brightens".
- AC 14 at **lat 10**, with each target near its own transit, at (l, b) = (1.5, -4), (71, 3), (180, 0) and both poles. AC 15 and 16 at lat -30, lon -70, `t=2026-06-15T04:40:00Z` (LST about 17.6 h).
- AC 17: `bloom=0` against `bloom=1`.
- AC 18: click `star()` coordinates at fov 1 and 100.
- `stats().calls <= 24`, scene part <= 12 (expected 9 with the Milky Way), `passes` equal in consecutive frames.
- `nightVision=1`: no canvas pixel has G or B above 0.
- Screenshots listed in the ticket, at both sizes. Look at them for rings, banding and ovals.

## 11. Helium offload plan

No npm packages needed. If offloaded, astro-data does not write those files.

1. **`sky-tables`**: `astro/{extinction,night-sky,galactic}.js` and tests, from sections 4.3, 5.1, 5.2 and 6.1. The brief must include those sections. The test leaves out the `Rotation_EQJ_GAL` comparison, since astronomy-engine is not installed in the clone; qa adds it.
2. **`milky-way-model`**: `data/milky-way-model.js` and test, from section 6.2 verbatim. The brief must say: do not change table values to pass a test; report the mismatch.

Atmosphere, shaders and tuning stay with Claude.

## 12. Edge cases and risks

- **Twin drift.** GPU and JS scattering can differ. qa compares displayed zenith luminance with the JS prediction at five Sun altitudes, within 0.02.
- **Kinks at table knots** may show as uneven darkening during fast playback. If so, replace linear interpolation with a monotone cubic, never a free spline.
- **Point size limits.** The largest sprite is 96 device px. Check `ALIASED_POINT_SIZE_RANGE` and clamp.
- **Subpixel peaks.** At ratio 1, a star centred on a pixel corner loses up to 36 percent of its peak. The mag 6 margin allows for that; do not lower 0.036 without rechecking.
- **MSAA of a half-float target** may be slow or unsupported on some drivers. Fall back to `samples: 0` if the framebuffer is incomplete.
- **SwiftShader** proves correctness, not speed. No integrated GPU has been measured; say so in PROGRESS.md.
- **Fast playback** redraws the lookup every frame. That is expected.
- **Colour tests depend on ACES.** Measure them on `sample()` output.

## 13. Changes from the ticket

1. **AC 14** moves from lat -30 to lat 10. Cygnus never rises above about 20 deg at -30, so altitudes cannot match. It also fixes `b`, because (0, 0) and (80, 0) lie in dark lanes.
2. **`settings`** also gains `magnitudeLimit` and `nightVision`, so M4 needs no renderer change.
3. **`landscape: false`** leaves a flat horizon instead of exposing the sky below the ground.
4. **Extinction** is measured relative to the zenith.
