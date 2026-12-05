export type TextPart =
  | { type: "text"; value: string }
  | { type: "link"; href: string; value: string };

const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;

/** Turn web addresses in plain text into link parts. Newlines stay in the text. */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    const found = match[0];
    if (start > last) parts.push({ type: "text", value: text.slice(last, start) });
    let href = found;
    let trailing = "";
    while (href && /[.,;:!?)]$/.test(href) && !href.endsWith("://")) {
      trailing = href.slice(-1) + trailing;
      href = href.slice(0, -1);
    }
    if (href) parts.push({ type: "link", href, value: href });
    if (trailing) parts.push({ type: "text", value: trailing });
    last = start + found.length;
  }
  if (last < text.length) parts.push({ type: "text", value: text.slice(last) });
  return parts;
}
