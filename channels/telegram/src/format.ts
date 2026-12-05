import { parseBlocks, type Span } from "@perch/channels/format";

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function spanHtml(span: Span): string {
  switch (span.kind) {
    case "text":
      return escapeHtml(span.text);
    case "bold":
      return `<b>${escapeHtml(span.text)}</b>`;
    case "italic":
      return `<i>${escapeHtml(span.text)}</i>`;
    case "code":
      return `<code>${escapeHtml(span.text)}</code>`;
    case "link":
      return `<a href="${escapeHtml(span.url).replace(/"/g, "&quot;")}">${escapeHtml(span.label)}</a>`;
  }
}

/** Neutral markup to Telegram HTML (parse_mode "HTML"). Everything else is escaped. */
export function toTelegramHtml(text: string): string {
  return parseBlocks(text)
    .map((block) => {
      const inner = block.spans.map(spanHtml).join("");
      if (block.kind !== "plain" && !inner.trim()) return ""; // Telegram refuses an empty quote
      if (block.kind === "quote") return `<blockquote>${inner}</blockquote>`;
      if (block.kind === "details") return `<blockquote expandable>${inner}</blockquote>`;
      return inner;
    })
    .join("\n");
}
