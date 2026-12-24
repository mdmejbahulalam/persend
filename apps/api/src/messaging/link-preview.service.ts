// Titles and descriptions for links in messages. The server fetches the page, so it only ever
// reaches public addresses (see safeFetch), and no image is loaded from someone else's site.
import { Inject, Injectable } from "@nestjs/common";
import type { LinkPreview, RichNode } from "@persend/shared";
import type { SafeFetch } from "../common/safe-fetch.js";
import { LINK_FETCH } from "../tokens.js";

const MAX_LINKS = 3;

/** Web addresses in the order written, from links and from plain text. Code is left alone. */
export function linksIn(doc: RichNode) {
  const found: string[] = [];
  const walk = (node: RichNode) => {
    if (node.type === "codeBlock" || node.marks?.some((m) => m.type === "code")) return;
    const href = node.marks?.find((m) => m.type === "link")?.attrs?.href;
    if (typeof href === "string") found.push(href);
    else if (node.text) found.push(...(node.text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? []));
    node.content?.forEach(walk);
  };
  walk(doc);
  return [...new Set(found.filter((u) => /^https?:\/\//i.test(u)).map((u) => u.replace(/[.,;:!?]+$/, "")))].slice(0, MAX_LINKS);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (value: string) => value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
  if (!code.startsWith("#")) return ENTITIES[code.toLowerCase()] ?? whole;
  const point = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
  return point > 0 && point < 0x10ffff ? String.fromCodePoint(point) : whole;
}).replace(/\s+/g, " ").trim();

function meta(html: string, key: string) {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (new RegExp(`(?:property|name)\\s*=\\s*["']${key}["']`, "i").test(tag)) {
      const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      if (content) return decode(content[1] ?? content[2] ?? "");
    }
  }
  return "";
}

export function parsePreview(url: string, html: string): LinkPreview | null {
  const title = meta(html, "og:title") || decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? "");
  if (!title) return null;
  return {
    url, title: title.slice(0, 200),
    description: (meta(html, "og:description") || meta(html, "description")).slice(0, 300) || null,
    site: meta(html, "og:site_name").slice(0, 80) || new URL(url).hostname,
  };
}

@Injectable()
export class LinkPreviewService {
  constructor(@Inject(LINK_FETCH) private readonly fetchPage: SafeFetch) {}

  private async one(url: string) {
    let next = url;
    try {
      // Redirects are followed by hand, so every address on the way is checked.
      for (let hop = 0; hop < 4; hop++) {
        const res = await this.fetchPage(next, { headers: { accept: "text/html", "user-agent": "PerSendLinkPreview/1.0" } });
        const location = res.headers.get("location");
        if (res.status >= 300 && res.status < 400 && location) {
          next = new URL(location, next).href;
          continue;
        }
        if (!res.ok || !res.headers.get("content-type")?.includes("text/html")) return null;
        return parsePreview(url, await res.text());
      }
    } catch {
      // A page that cannot be read simply has no preview.
    }
    return null;
  }

  async previews(doc: RichNode) {
    return (await Promise.all(linksIn(doc).map((url) => this.one(url)))).filter((p): p is LinkPreview => p !== null);
  }
}
