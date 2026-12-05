import { MESSAGE_CHUNK } from "./constants.ts";

/** Splits a reply into Telegram-sized messages on paragraph, then line, boundaries. */
export function splitMessage(text: string, max = MESSAGE_CHUNK): string[] {
  const parts: string[] = [];
  let current = "";
  for (const paragraph of text.split(/\n{2,}/)) {
    for (const piece of piecesOf(paragraph, max)) {
      const joined = current ? `${current}\n\n${piece}` : piece;
      if (joined.length <= max) {
        current = joined;
      } else {
        if (current) parts.push(current);
        current = piece;
      }
    }
  }
  if (current) parts.push(current);
  return parts;
}

function piecesOf(paragraph: string, max: number): string[] {
  if (paragraph.length <= max) return [paragraph];
  return paragraph
    .split("\n")
    .flatMap((line) => (line.length <= max ? [line] : (line.match(new RegExp(`[\\s\\S]{1,${max}}`, "g")) ?? [])));
}
