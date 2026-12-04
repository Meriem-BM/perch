// Number grounding: every number in a reply must appear in the user's words, the known facts, or a
// successful tool result. Catches invented prices and amounts before they reach the user.

/** Normalizes a written number: thousands separators, leading plus, leading and trailing zeros. */
export function normalizeNumber(value: string): string {
  const normalized = value.replaceAll(",", "").trim().replace(/^\+/, "");
  const decimal =
    normalized.startsWith(".") || normalized.startsWith("-.") ? normalized.replace(".", "0.") : normalized;
  const trimmed = decimal.includes(".") ? decimal.replace(/0+$/, "").replace(/\.$/, "") : decimal;
  return trimmed.replace(/^(-?)0+(?=\d)/, "$1");
}

const NUMBER = /(?<![\w.])[-+]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?![\w]|[.,]\d)/g;

/** Standalone numbers in text, normalized. Parts of words, hex, and addresses are not numbers. */
export function numbersIn(text: string): Set<string> {
  return new Set(Array.from(text.matchAll(NUMBER), (match) => normalizeNumber(match[0])));
}

/**
 * Numbers in `reply` that appear in none of `sources`. A decimal also counts as backed when it is
 * a backed number rounded or cut to fewer decimal places ("1.48" from "1.483553"). Whole numbers
 * must match exactly, so rounding 14.69 to 15 is still caught. A signed source also backs its size
 * without the sign, as in "down 2.08%" for -2.08.
 */
export function unsupportedNumbers(reply: string, sources: readonly string[]): string[] {
  const signed = numbersIn(sources.join("\n"));
  const allowed = new Set([...signed, ...[...signed].map((number) => number.replace(/^-/, ""))]);
  return [...numbersIn(reply)].filter((number) => !allowed.has(number) && !isShortened(number, allowed));
}

function isShortened(number: string, allowed: ReadonlySet<string>): boolean {
  const places = number.split(".")[1]?.length ?? 0;
  if (places === 0) return false;
  for (const source of allowed) {
    if ((source.split(".")[1]?.length ?? 0) <= places) continue;
    if (shortenings(source, places).includes(number)) return true;
  }
  return false;
}

/** `value` cut and rounded (half up, away from zero) to `places` decimals, normalized. */
function shortenings(value: string, places: number): string[] {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = value.replace(/^-/, "").split(".");
  const cut = BigInt(whole + fraction.slice(0, places).padEnd(places, "0"));
  const rounded = cut + ((fraction[places] ?? "0") >= "5" ? 1n : 0n);
  return [cut, rounded].map((scaled) => {
    const digits = scaled.toString().padStart(places + 1, "0");
    const text = `${negative ? "-" : ""}${digits.slice(0, -places)}.${digits.slice(-places)}`;
    return normalizeNumber(text);
  });
}
