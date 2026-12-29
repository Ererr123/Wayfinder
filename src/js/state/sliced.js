// Runs a generator a few milliseconds at a time, so that long work does not stall frames.
// Time and scheduling are passed in, which keeps it pure.

// yield undefined: may pause here. yield { section, value }: also passed to onValue.
// done resolves to { totalMs, maxSliceMs }, to null after cancel(), and rejects on an error.
export function runSliced(steps, { onValue, budgetMs = 8, now, later }) {
  let totalMs = 0;
  let maxSliceMs = 0;
  let settled = false;
  let cancelled = false;
  let running = false;
  let resolve;
  let reject;
  const done = new Promise((res, rej) => { resolve = res; reject = rej; });

  function finish(settle, value) {
    if (settled) return;
    settled = true;
    settle(value);
  }

  // Lets the generator run its finally blocks; it cannot be closed while it is executing.
  function close() {
    if (running) return;
    try {
      steps.return();
    } catch (error) {
      finish(reject, error);
    }
    finish(resolve, null);
  }

  function slice() {
    if (settled || cancelled) return;
    const start = now();
    let spent = 0;
    let finished = false;
    try {
      do {
        running = true;
        const step = steps.next();
        running = false;
        if (step.done) finished = true;
        else if (step.value !== undefined && !cancelled) onValue?.(step.value);
        spent = now() - start;
      } while (!finished && !cancelled && spent < budgetMs);
    } catch (error) {
      running = false;
      settled = true;
      // A throw from onValue leaves the generator suspended.
      try { steps.return(); } catch { /* the first error is the one to report */ }
      reject(error);
      return;
    }
    totalMs += spent;
    maxSliceMs = Math.max(maxSliceMs, spent);
    if (cancelled) close();
    else if (finished) finish(resolve, { totalMs, maxSliceMs });
    else later(slice);
  }

  // Not started here, so that the caller holds the handle before the first value arrives.
  later(slice);

  return {
    done,
    cancel() {
      if (settled || cancelled) return;
      cancelled = true;
      close();
    },
  };
}
