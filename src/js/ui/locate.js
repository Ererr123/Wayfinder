// Device position, with an IP fallback. An automatic fix never replaces a choice.
import { defaultObserver } from '../state/default-observer.js';

const IP_LOCATOR = 'https://ipapi.co/json/';
const inRange = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;
const PERMISSION_DENIED = 1; // GeolocationPositionError.code

// isTyping() reports half-entered input; save(location | null) remembers a user's choice.
export function createLocator({ store, fetchFn, geolocation, isTyping, save, onStatus }) {
  let choices = 0; // bumped by every user choice, so a slow GPS fix can tell it is stale

  function put(lat, lon, source, label = null) {
    store.set({ lat, lon, locationSource: source, placeLabel: label });
  }

  function choose(lat, lon, source, label = null) {
    choices++;
    put(lat, lon, source, label);
    save({ lat, lon, source, label });
    onStatus('');
  }

  function request(onPosition, onFail) {
    if (!geolocation) { onFail(null, 'This browser cannot report a position.'); return; }
    onStatus('Finding your position…');
    const asked = choices;
    geolocation.getCurrentPosition(
      (pos) => {
        onStatus('');
        if (choices === asked) onPosition(pos.coords.latitude, pos.coords.longitude);
      },
      (error) => {
        onStatus('');
        if (choices !== asked) return;
        onFail(error, error?.code === PERMISSION_DENIED
          ? 'Location permission was refused.'
          : 'Your position is not available.');
      },
      { timeout: 8000, maximumAge: 300000 },
    );
  }

  const mayApply = () => !isTyping() && store.get().locationSource === 'default';

  async function byIp(asked) {
    try {
      const response = await fetchFn(IP_LOCATOR, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const data = await response.json();
      const lat = Number(data.latitude ?? NaN);
      const lon = Number(data.longitude ?? NaN);
      if (choices === asked && mayApply() && inRange(lat, 90) && inRange(lon, 180)) put(lat, lon, 'ip');
    } catch {
      // Offline or blocked: the default sky stays.
    }
  }

  // A refusal is an answer: asking a network service instead would override it.
  function detect() {
    const asked = choices;
    request(
      (lat, lon) => { if (mayApply()) put(lat, lon, 'gps'); },
      (error) => { if (error?.code !== PERMISSION_DENIED) byIp(asked); },
    );
  }

  return {
    choose,
    detect,
    // The user pressed the button: say what went wrong rather than falling back.
    useDevice: () => request((lat, lon) => choose(lat, lon, 'gps'), (error, text) => onStatus(text)),
    reset() {
      choices++;
      const { lat, lon } = defaultObserver();
      put(lat, lon, 'default');
      save(null);
      onStatus('');
    },
  };
}
