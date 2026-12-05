// A tiny neutral markup for outbound text, so the bot and agent write once and every channel
// renders it its own way. Inline: **bold**, _italic_, `code` and [label](https://url).
// Blocks: lines starting with "> " are a quote; lines starting with ">> " a quote that starts
// collapsed (Telegram shows its first lines and expands on tap). Anything else is plain text.

export type Span =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "italic"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; label: string; url: string };

export type Block = { kind: "plain" | "quote" | "details"; spans: Span[] };

const MARKUP = /\*\*([^*\n]+)\*\*|(?<!\w)_([^_\n]+)_(?!\w)|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

/** Splits one block of text into spans. Unmatched markers stay plain text. */
export function parseMarkup(text: string): Span[] {
  const spans: Span[] = [];
  let last = 0;
  for (const match of text.matchAll(MARKUP)) {
    if (match.index > last) spans.push({ kind: "text", text: text.slice(last, match.index) });
    const [, bold, italic, code, label, url] = match;
    if (bold !== undefined) spans.push({ kind: "bold", text: bold });
    else if (italic !== undefined) spans.push({ kind: "italic", text: italic });
    else if (code !== undefined) spans.push({ kind: "code", text: code });
    else if (label !== undefined && url !== undefined) spans.push({ kind: "link", label, url });
    last = match.index + match[0].length;
  }
  if (last < text.length) spans.push({ kind: "text", text: text.slice(last) });
  return spans;
}

const blockKind = (line: string): Block["kind"] =>
  line.startsWith(">> ") ? "details" : line.startsWith("> ") ? "quote" : "plain";

/** Groups consecutive lines of the same kind into blocks, quote markers removed. */
export function parseBlocks(text: string): Block[] {
  const groups: { kind: Block["kind"]; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const kind = blockKind(line);
    const content = kind === "details" ? line.slice(3) : kind === "quote" ? line.slice(2) : line;
    const group = groups.at(-1);
    if (group?.kind === kind) group.lines.push(content);
    else groups.push({ kind, lines: [content] });
  }
  return groups.map((group) => ({ kind: group.kind, spans: parseMarkup(group.lines.join("\n")) }));
}

/** For channels without formatting: marks dropped, a link becomes "label (url)", quotes plain lines. */
export function toPlainText(text: string): string {
  return parseBlocks(text)
    .map((block) =>
      block.spans
        .map((span) =>
          span.kind !== "link" ? span.text : span.label === span.url ? span.url : `${span.label} (${span.url})`,
        )
        .join(""),
    )
    .join("\n");
}

type Part = string | null | false | undefined;
const kept = (parts: readonly Part[]) => parts.filter((part): part is string => typeof part === "string" && !!part);
const prefixed = (prefix: string, parts: readonly Part[]) =>
  kept(parts)
    .flatMap((part) => part.split("\n"))
    .map((line) => `${prefix}${line}`)
    .join("\n");

/** Builders for the markup above, so message code reads as structure rather than punctuation. */
export const md = {
  bold: (text: string) => `**${text}**`,
  italic: (text: string) => `_${text}_`,
  code: (text: string) => `\`${text}\``,
  link: (label: string, url: string) => `[${label}](${url})`,
  /** A message title: one icon and bold text. */
  title: (icon: string, text: string) => `${icon} **${text}**`,
  /** "**Label:** value", one fact per line. */
  field: (label: string, value: string) => `**${label}:** ${value}`,
  quote: (...lines: Part[]) => prefixed("> ", lines),
  /** Secondary facts, collapsed until tapped where the channel supports it. */
  details: (...lines: Part[]) => prefixed(">> ", lines),
  /** A small closing line: "a · b". */
  footer: (...parts: Part[]) => `_${kept(parts).join(" · ")}_`,
  /** Lines of one paragraph; empty parts are dropped. */
  lines: (...parts: Part[]) => kept(parts).join("\n"),
  /** Paragraphs separated by a blank line; empty parts are dropped. */
  paragraphs: (...parts: Part[]) => kept(parts).join("\n\n"),
};
