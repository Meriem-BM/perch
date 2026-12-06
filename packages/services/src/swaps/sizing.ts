// Trade sizing on a thin pool: the largest amount that moves the price at most a given impact.
// Impact only grows with size, so a binary search over raw amounts finds the edge in a few quotes.

/** Quotes kept small: about 3 to 4 seconds of quoter calls on a public RPC. */
export const SIZING_STEPS = 12;

/**
 * The largest raw amount up to `max` whose impact is at most `maxBps`, or 0n if even the smallest
 * step is over. `impactOf` returns the impact in bps, or null when the pool can't fill that amount.
 */
export async function largestWithinImpact(
  impactOf: (amountRaw: bigint) => Promise<number | null>,
  max: bigint,
  maxBps: number,
  steps = SIZING_STEPS,
): Promise<bigint> {
  const fits = async (amount: bigint) => {
    const bps = await impactOf(amount);
    return bps !== null && bps <= maxBps;
  };
  if (max <= 0n) return 0n;
  if (await fits(max)) return max;
  let lo = 0n; // fits (trivially)
  let hi = max; // doesn't fit
  for (let step = 0; step < steps && hi - lo > 1n; step++) {
    const mid = (lo + hi) / 2n;
    if (await fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
