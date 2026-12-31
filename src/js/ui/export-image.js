// Saving the sky view as a PNG. The renderer draws the sky and its labels (view.capture);
// the caption and the file name are constructed here.
import { el } from './dom.js';
import { formatSize } from './format.js';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const pad = (n, width = 2) => String(n).padStart(width, '0');
const coordinate = (value, positive, negative) => [
  Math.abs(value).toFixed(2),
  value < 0 ? negative : positive,
];

// fields: the instant in LMT. location false omits coordinates from the file name.
export function fileName({ fields: f, lat, lon, location = true }) {
  const date = `${pad(f.year, 4)}-${pad(f.month)}-${pad(f.day)}-${pad(f.hour)}${pad(f.min)}-LMT`;
  const site = location
    ? `-${coordinate(lat, 'N', 'S').join('')}-${coordinate(lon, 'E', 'W').join('')}`
    : '';
  return `wayfinder-${date}${site}.png`;
}

// Caption segments, joined on one line when wide enough or stacked on narrow captures.
export function captionParts({ fields: f, lat, lon, label = null, fov, location = true }) {
  const site = `${coordinate(lat, 'N', 'S').join('° ')}, ${coordinate(lon, 'E', 'W').join('° ')}`;
  const monthName = MONTHS[Math.max(0, Math.min(11, (f.month ?? 1) - 1))];
  const fovText = fov >= 10 ? `${Math.round(fov)}°` : (formatSize([fov * 60]) ?? `${fov.toFixed(2)}°`);
  const parts = [
    `${f.day} ${monthName} ${f.year}, ${pad(f.hour)}:${pad(f.min)} LMT`,
    `Field of view ${fovText}`,
  ];
  if (location) parts.unshift(label ? `${label} (${site})` : site);
  return parts;
}

// Drawn by view.capture along the bottom edge of the composited image.
export function drawCaption(context, { width, height, scale = 1 }, parts = [], night = false) {
  if (!parts.length || !(width > 0) || !(height > 0)) return;
  const size = 12 * scale;
  const line = size * 1.5;
  const margin = 10 * scale;
  context.save();
  context.font = `${size}px Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  context.textBaseline = 'middle';
  const joined = parts.join('  ·  ');
  const maxWidth = Math.max(1, width - 2 * margin);
  const lines = context.measureText(joined).width <= maxWidth ? [joined] : parts;
  const top = Math.max(0, height - lines.length * line - margin);
  context.fillStyle = night ? '#000000' : 'rgba(11, 13, 18, 0.88)';
  context.fillRect(0, top, width, height - top);
  // Crisp hairline top divider matching Wayfinder's obsidian-hairline aesthetic.
  context.fillStyle = night ? 'rgba(234, 0, 0, 0.35)' : 'rgba(255, 255, 255, 0.12)';
  context.fillRect(0, top, width, Math.max(1, Math.round(scale)));
  context.fillStyle = night ? '#ea0000' : '#e8eaed';
  lines.forEach((text, i) => {
    context.fillText(text, margin, top + margin / 2 + (i + 0.5) * line, maxWidth);
  });
  context.restore();
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: name });
  link.click();
  // Some browsers read the object URL asynchronously after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Returns { supported(), save({ location }) }.
export function createImageExport({ store, clock, view, modes, overlays, notify }) {
  const supported = () => typeof view?.capture === 'function';
  return {
    supported,
    async save({ location = true } = {}) {
      if (!supported()) return false;
      overlays?.close?.();
      const { lat, lon, placeLabel, settings } = store.get();
      const facts = {
        fields: modes.fields('lmt', clock.utcMs(), lon),
        lat,
        lon,
        label: placeLabel ?? null,
        location,
        fov: view.camera.getView({}).fov,
      };
      try {
        const picture = await view.capture(true, {
          decorate: (context, box) => drawCaption(
            context,
            box,
            captionParts(facts),
            Boolean(settings?.nightVision),
          ),
        });
        download(picture, fileName(facts));
        notify?.('Image saved.');
        return true;
      } catch (error) {
        console.error(error);
        notify?.('The image could not be saved.');
        return false;
      }
    },
  };
}
