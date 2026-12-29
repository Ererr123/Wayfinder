// Minimal observable state. State objects are replaced on change, never mutated.
export function createStore(initial) {
  let state = { ...initial };
  const subscribers = new Set();

  return {
    get: () => state,

    set(patch) {
      const changed = Object.keys(patch).filter((key) => !Object.is(state[key], patch[key]));
      if (!changed.length) return;
      state = { ...state, ...patch };
      for (const sub of [...subscribers]) {
        if (sub.keys.some((key) => changed.includes(key))) sub.fn(state, changed);
      }
    },

    subscribe(keys, fn) {
      const sub = { keys, fn };
      subscribers.add(sub);
      return () => subscribers.delete(sub);
    },
  };
}
