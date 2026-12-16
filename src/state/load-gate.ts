/** Ignores a finished load when a newer one has started. */
export function createLoadGate() {
  let latest = 0;
  return {
    begin(): number {
      latest += 1;
      return latest;
    },
    isCurrent(id: number): boolean {
      return id === latest;
    },
  };
}

/** A new Centaur review replaces session exclusions. Fixture reloads do not, because setDataMode already cleared them. */
export function shouldResetLiveSession(state: string, origin: string | null): boolean {
  return state === "ready" && origin === "centaur";
}
