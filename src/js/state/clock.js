import { clampUtcMs } from '../astro/time.js';

// Simulated time = anchor + real elapsed * rate. The anchor lives in the store.
export function createClock(store, realNow = Date.now) {
  function utcMs() {
    const { time, lon } = store.get();
    return clampUtcMs(time.anchorUtcMs + (realNow() - time.anchorRealMs) * time.rate, lon);
  }

  function anchor(anchorUtcMs, anchorRealMs, rate) {
    store.set({ time: { anchorUtcMs, anchorRealMs, rate } });
  }

  return {
    utcMs,
    isLive() {
      const { time } = store.get();
      return time.rate === 1 && time.anchorUtcMs === time.anchorRealMs;
    },
    goLive() {
      const now = realNow();
      anchor(now, now, 1);
    },
    setUtc(ms, rate = 0) {
      anchor(clampUtcMs(ms, store.get().lon), realNow(), rate);
    },
    // Re-anchors at the current instant so changing speed never jumps.
    setRate(rate) {
      anchor(utcMs(), realNow(), rate);
    },
  };
}
