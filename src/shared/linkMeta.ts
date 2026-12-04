// What a web page says about itself: its title, a line describing it, and its icon. Pure, so Convex (convex/links.ts,
// which fetches the page) and the tests share one reader.

export interface LinkMeta {
  title?: string;
  description?: string;
  icon?: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', copy: '©' };

/** Text from an HTML attribute or element, with entities decoded and spaces collapsed. */
export function decodeHtml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}
const safeChar = (n: number): string => (Number.isFinite(n) && n > 31 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '');

/** The attributes of one tag, names lower-cased. */
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

const ICON_RANK = (rel: string, sizes: string): number => {
  const px = Math.max(0, ...[...sizes.matchAll(/(\d+)x\d+/g)].map((m) => Number(m[1])));
  if (rel.includes('apple-touch-icon')) return 200 + Math.min(px, 180);
  return px ? Math.min(px, 128) : 32;
};

/** Reads the head of a page. `base` is the address it came from, which relative icon addresses are read against. */
export function parseMeta(html: string, base: string): LinkMeta {
  const head = html.slice(0, 250_000);
  const metas: Record<string, string> = {};
  let best: { href: string; rank: number } | null = null;
  for (const m of head.matchAll(/<(meta|link)\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (m[1]!.toLowerCase() === 'meta') {
      const key = (a.property ?? a.name ?? '').toLowerCase();
      if (key && a.content && !(key in metas)) metas[key] = a.content;
    } else if (a.href && /(^|\s)(icon|shortcut icon|apple-touch-icon(-precomposed)?)(\s|$)/i.test(a.rel ?? '')) {
      const rank = ICON_RANK((a.rel ?? '').toLowerCase(), a.sizes ?? '');
      if (!best || rank > best.rank) best = { href: a.href, rank };
    }
  }
  const tag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const title = decodeHtml(metas['og:title'] ?? metas['twitter:title'] ?? tag ?? '').slice(0, 200);
  const description = decodeHtml(metas['og:description'] ?? metas['twitter:description'] ?? metas.description ?? '').slice(0, 300);
  let icon: string | undefined;
  for (const href of [best?.href, '/favicon.ico']) {
    if (!href) continue;
    try {
      const u = new URL(decodeHtml(href), base);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        icon = u.href;
        break;
      }
    } catch {
      // try the next one
    }
  }
  return { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(icon ? { icon } : {}) };
}

/** Whether a link is safe to fetch from a server: a public web address, not this computer or a private network. */
export function isPublicUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return false;
  if (h.startsWith('[') || h.includes(':')) return false;
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224);
  }
  return true;
}
