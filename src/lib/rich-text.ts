import { MEDIA_FILE, safeHref } from "./site-content";

/**
 * "Simple formatting" for long website text, a small part of Markdown:
 *
 *   ## Heading            ### Smaller heading
 *   - bullet              1. numbered
 *   > quote               blank line = new paragraph
 *   **bold**  *italic*  `code`  [link text](https://…)  ![picture text](media:abc….webp)
 *
 * It is parsed into plain data and drawn by React, which escapes all text, so HTML or script typed by an editor is
 * shown as text and never runs. Links go through safeHref (no javascript: or data:), and pictures only come from
 * the site's own media library.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; c: Inline[] }
  | { t: "i"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "a"; href: string; c: Inline[] }
  | { t: "br" };

export type Block =
  | { t: "h2" | "h3"; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "quote"; c: Inline[] }
  | { t: "ul" | "ol"; items: Inline[][] }
  | { t: "img"; file: string; alt: string };

/** The address a media-library file is served at. */
export function mediaUrl(file: string) {
  if (file.startsWith("/")) return file;
  return `/site-media/${file}`;
}

const INLINE = /(\*\*([^*]+?)\*\*)|(\*([^*\s][^*]*?)\*)|(`([^`]+?)`)|(\[([^\]]+?)\]\(([^)\s]+?)\))/;

export function parseInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    const match = depth > 3 ? null : INLINE.exec(rest);
    if (!match) {
      pushText(out, rest);
      break;
    }
    if (match.index > 0) pushText(out, rest.slice(0, match.index));
    if (match[1]) out.push({ t: "b", c: parseInline(match[2], depth + 1) });
    else if (match[3]) out.push({ t: "i", c: parseInline(match[4], depth + 1) });
    else if (match[5]) out.push({ t: "code", v: match[6] });
    else if (match[7]) {
      const href = safeHref(match[9]);
      if (href) out.push({ t: "a", href, c: parseInline(match[8], depth + 1) });
      else pushText(out, match[8]);
    }
    rest = rest.slice(match.index + match[0].length);
  }
  return out;
}

function pushText(out: Inline[], text: string) {
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (index > 0) out.push({ t: "br" });
    if (line) out.push({ t: "text", v: line });
  });
}

export function parseRich(source: string): Block[] {
  const blocks: Block[] = [];
  const chunks = source.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  for (const chunk of chunks) {
    const text = chunk.trim();
    if (!text) continue;
    const lines = text.split("\n");
    const image = /^!\[([^\]]*)\]\((?:media:|\/site-media\/)([^)\s]+)\)$/.exec(text);
    const builtIn = /^!\[([^\]]*)\]\((\/blog\/[a-z0-9-]+\.(?:png|jpg|webp))\)$/.exec(text);
    if (image || builtIn) {
      const alt = (image ?? builtIn)![1].slice(0, 200);
      const file = image ? image[2] : builtIn![2];
      if (image ? MEDIA_FILE.test(file) : true) blocks.push({ t: "img", file, alt });
      continue;
    }
    if (/^#{1,3}\s/.test(text)) {
      blocks.push({ t: /^###\s/.test(text) ? "h3" : "h2", c: parseInline(lines[0].replace(/^#{1,3}\s+/, "")) });
      // What follows a heading without a blank line between them, often a list, is formatted as usual.
      if (lines.length > 1) blocks.push(...parseRich(lines.slice(1).join("\n")));
      continue;
    }
    // A list straight under a line of text ("You'll need:") is a list too, not lines that start with a dash.
    const firstBullet = lines.findIndex((line) => /^[-*]\s+/.test(line));
    if (firstBullet > 0 && lines.slice(firstBullet).every((line) => /^[-*]\s+/.test(line))) {
      blocks.push(...parseRich(lines.slice(0, firstBullet).join("\n")), ...parseRich(lines.slice(firstBullet).join("\n")));
      continue;
    }
    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      blocks.push({ t: "ul", items: lines.map((line) => parseInline(line.replace(/^[-*]\s+/, ""))) });
      continue;
    }
    if (lines.every((line) => /^\d{1,3}[.)]\s+/.test(line))) {
      blocks.push({ t: "ol", items: lines.map((line) => parseInline(line.replace(/^\d{1,3}[.)]\s+/, ""))) });
      continue;
    }
    if (lines.every((line) => /^>\s?/.test(line))) {
      blocks.push({ t: "quote", c: parseInline(lines.map((line) => line.replace(/^>\s?/, "")).join("\n")) });
      continue;
    }
    blocks.push({ t: "p", c: parseInline(text) });
  }
  return blocks;
}

/** The words of formatted text without the formatting, e.g. for a search engine description. */
export function plainText(source: string, max = 300) {
  const text = source
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*`>#]/g, "")
    .replace(/^\s*[-\d.)]+\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
