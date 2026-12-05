/** Integer square root, rounded down (Newton's method). */
export function sqrtBigInt(value: bigint): bigint {
  if (value < 0n) throw new RangeError("negative");
  if (value < 2n) return value;
  let x = value;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + value / x) / 2n;
  }
  return x;
}
