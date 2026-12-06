// In-memory limits on what one user can make the worker do. Memory is enough: only the worker
// holding the lease answers, and a restart only forgives a few minutes.

/** Gap left before `key` may act again; `mark` starts the gap. */
export type Cooldown = { left(key: string): number; mark(key: string): void };

export function cooldown(gapMs: number, now: () => number = Date.now): Cooldown {
  const last = new Map<string, number>();
  return {
    left: (key) => {
      const since = last.get(key);
      return since === undefined ? 0 : Math.max(0, since + gapMs - now());
    },
    mark: (key) => {
      last.set(key, now());
    },
  };
}

/** `ok` within the limit; `limited` past it, `first` only on the first refusal of the window. */
export type RateVerdict = "ok" | "first" | "limited";
export type RateLimit = { take(key: string): RateVerdict };

/** At most `limit` events per key in any `windowMs`. Refused events do not count. */
export function rateLimit(limit: number, windowMs: number, now: () => number = Date.now): RateLimit {
  const hits = new Map<string, { times: number[]; warned: boolean }>();
  return {
    take: (key) => {
      const at = now();
      const entry = hits.get(key) ?? { times: [], warned: false };
      entry.times = entry.times.filter((time) => time > at - windowMs);
      if (entry.times.length === 0) entry.warned = false;
      hits.set(key, entry);
      if (entry.times.length < limit) {
        entry.times.push(at);
        return "ok";
      }
      if (entry.warned) return "limited";
      entry.warned = true;
      return "first";
    },
  };
}
