// The Links tab's rules: which text in a paste is a link, how a link is kept and titled, and which folder it belongs in
// by what it is useful for. Pure, so the Mac and Convex (convex/links.ts) share one set of answers.

/** The folders a link can be filed in, in the order they are listed. `other` is where an unrecognised link lands. */
export const LINK_CATEGORIES = ['build', 'ai', 'design', 'learn', 'watch', 'read', 'community', 'shop', 'other'] as const;
export type LinkCategory = (typeof LINK_CATEGORIES)[number];
export const isCategory = (s: string): s is LinkCategory => (LINK_CATEGORIES as readonly string[]).includes(s);

/** The colours a folder can take, and the one each built-in folder starts with. */
export const FOLDER_COLORS = ['#8e8e99', '#ef5350', '#ff8a3d', '#f4b740', '#4cc38a', '#2cb5b0', '#4c8dff', '#9b6bff', '#ec5fa8'] as const;
export const isFolderColor = (s: string): boolean => (FOLDER_COLORS as readonly string[]).includes(s);
export const DEFAULT_COLORS: Record<LinkCategory, string> = { build: '#4c8dff', ai: '#9b6bff', design: '#ec5fa8', learn: '#4cc38a', watch: '#ef5350', read: '#f4b740', community: '#2cb5b0', shop: '#ff8a3d', other: '#8e8e99' };
/** A folder's name is kept to this many characters. */
export const LINK_FOLDER_NAME_MAX = 40;
/** At most this many folders you made yourself. */
export const CUSTOM_FOLDERS_MAX = 60;
export const cleanLinkFolderName = (raw: string): string => raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, LINK_FOLDER_NAME_MAX);

/** A comment is kept to this many characters; a note's text to NOTE_MAX; a note's title to 120. */
export const COMMENT_MAX = 2000;
export const NOTE_MAX = 100_000;
export const cleanComment = (raw: string): string => raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, COMMENT_MAX);
/** How far along you are with a link, file or note. You set it by hand: "done" is 100 %, any progress at all is "doing". */
export type ProgressStatus = 'todo' | 'doing' | 'done';
export const PROGRESS_STATUSES: readonly ProgressStatus[] = ['todo', 'doing', 'done'];
export const TAG_MAX = 24;
export const TAGS_MAX = 12;
/** One tag: lower case, no spaces or leading #, at most TAG_MAX characters. Empty when nothing is left. */
export const cleanTag = (raw: string): string => raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/^#+/, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, TAG_MAX);
/** A list of tags cleaned, without repeats or blanks, at most TAGS_MAX of them. */
export const cleanTags = (raw: readonly string[]): string[] => [...new Set(raw.map(cleanTag).filter(Boolean))].slice(0, TAGS_MAX);
/** The status and percent after a change, kept in step: 100 % is done, done is 100 %, 0 % is not started, and anything between is doing. Setting a status alone moves the percent to match it. */
export function applyProgress(prev: { status: ProgressStatus; percent: number }, patch: { status?: ProgressStatus; percent?: number }): { status: ProgressStatus; percent: number } {
  if (patch.percent !== undefined) {
    const percent = Math.min(100, Math.max(0, Math.round(Number(patch.percent)) || 0));
    return { percent, status: percent >= 100 ? 'done' : percent > 0 ? 'doing' : 'todo' };
  }
  if (patch.status === 'done') return { status: 'done', percent: 100 };
  if (patch.status === 'todo') return { status: 'todo', percent: 0 };
  if (patch.status === 'doing') return { status: 'doing', percent: prev.percent > 0 && prev.percent < 100 ? prev.percent : 0 };
  return prev;
}
export const cleanNoteTitle = (raw: string): string => raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled note';

/** A folder as the page lists it: a built-in one (key is its category) or one you made (key starts with c_). */
export interface LinkFolder {
  key: string;
  /** Empty on a built-in folder that keeps its translated name. */
  name: string;
  color: string;
  custom: boolean;
}

/** A saved change to a folder: a rename or a colour for a built-in one, or the whole of one you made. */
export interface LinkFolderRow {
  key: string;
  name?: string | null;
  color?: string | null;
  custom: boolean;
  createdAt: number;
}

/** The built-in folders with any rename or colour saved for them, then the ones you made, oldest first. */
export function mergeFolders(rows: readonly LinkFolderRow[]): LinkFolder[] {
  const saved = new Map(rows.map((r) => [r.key, r]));
  const builtIn = LINK_CATEGORIES.map((key): LinkFolder => ({ key, name: saved.get(key)?.name ?? '', color: saved.get(key)?.color ?? DEFAULT_COLORS[key], custom: false }));
  const mine = rows.filter((r) => r.custom).sort((a, b) => a.createdAt - b.createdAt).map((r): LinkFolder => ({ key: r.key, name: r.name ?? '', color: r.color ?? FOLDER_COLORS[0], custom: true }));
  return [...builtIn, ...mine];
}

/** A kept link is at most this long. */
export const URL_MAX = 2000;
/** One paste files at most this many links. */
export const PASTE_MAX = 100;

const HOSTS: Record<Exclude<LinkCategory, 'other'>, string[]> = {
  build: ['github.com', 'gitlab.com', 'bitbucket.org', 'npmjs.com', 'pypi.org', 'crates.io', 'stackoverflow.com', 'vercel.com', 'netlify.com', 'convex.dev', 'supabase.com', 'firebase.google.com', 'codepen.io', 'codesandbox.io', 'replit.com', 'developer.mozilla.org', 'docs.github.com', 'tailwindcss.com', 'react.dev', 'nextjs.org', 'nodejs.org', 'typescriptlang.org', 'postman.com', 'docker.com', 'cloudflare.com', 'huggingface.co'],
  ai: ['openai.com', 'chatgpt.com', 'anthropic.com', 'claude.ai', 'gemini.google.com', 'perplexity.ai', 'midjourney.com', 'higgsfield.ai', 'elevenlabs.io', 'runwayml.com', 'replicate.com', 'poe.com', 'mistral.ai', 'deepseek.com', 'firecrawl.dev', 'cursor.com', 'v0.dev', 'lovable.dev', 'bolt.new'],
  design: ['figma.com', 'dribbble.com', 'behance.net', 'canva.com', 'pinterest.com', 'unsplash.com', 'pexels.com', 'fonts.google.com', 'coolors.co', 'awwwards.com', 'lottiefiles.com', 'mobbin.com', 'refero.design', 'flaticon.com', 'iconify.design', 'lucide.dev', 'heroicons.com', 'uiverse.io', 'spline.design', 'framer.com'],
  learn: ['coursera.org', 'udemy.com', 'edx.org', 'khanacademy.org', 'freecodecamp.org', 'w3schools.com', 'geeksforgeeks.org', 'leetcode.com', 'codecademy.com', 'arxiv.org', 'scholar.google.com', 'wikipedia.org', 'roadmap.sh', 'theodinproject.com', 'cs50.harvard.edu', 'brilliant.org', 'datacamp.com', 'kaggle.com', 'notion.so', 'docs.google.com'],
  watch: ['youtube.com', 'youtu.be', 'vimeo.com', 'twitch.tv', 'netflix.com', 'tiktok.com', 'dailymotion.com', 'loom.com', 'ted.com', 'spotify.com', 'soundcloud.com', 'podcasts.apple.com'],
  read: ['medium.com', 'substack.com', 'dev.to', 'hashnode.com', 'hashnode.dev', 'news.ycombinator.com', 'nytimes.com', 'theverge.com', 'techcrunch.com', 'wired.com', 'bbc.com', 'bbc.co.uk', 'theguardian.com', 'bloomberg.com', 'forbes.com', 'smashingmagazine.com', 'css-tricks.com', 'a16z.com', 'paulgraham.com', 'blog.google'],
  community: ['reddit.com', 'x.com', 'twitter.com', 'linkedin.com', 'discord.com', 'discord.gg', 'slack.com', 't.me', 'telegram.org', 'facebook.com', 'instagram.com', 'threads.net', 'quora.com', 'producthunt.com', 'bsky.app', 'mastodon.social', 'whatsapp.com'],
  shop: ['amazon.com', 'amazon.in', 'ebay.com', 'etsy.com', 'flipkart.com', 'aliexpress.com', 'shopify.com', 'gumroad.com', 'walmart.com', 'myntra.com', 'apps.apple.com', 'play.google.com'],
};

/** Words in a link's address that say what it is for, tried when its site isn't one we know. */
const WORDS: [LinkCategory, RegExp][] = [
  ['build', /\b(github|gitlab|api|sdk|docs?|documentation|developer|dev|npm|repo|code|deploy|cli|framework)\b/],
  ['learn', /\b(course|courses|learn|tutorial|tutorials|guide|lesson|academy|bootcamp|training|roadmap|handbook|cheatsheet|paper|research|wiki)\b/],
  ['watch', /\b(watch|video|videos|stream|podcast|episode|playlist)\b/],
  ['design', /\b(design|ui|ux|icons?|fonts?|palette|mockup|inspiration|templates?|figma)\b/],
  ['ai', /\b(ai|gpt|llm|chatbot|prompt|prompts|diffusion|model|models)\b/],
  ['read', /\b(blog|article|articles|news|post|posts|essay|newsletter|magazine)\b/],
  ['shop', /\b(shop|store|buy|cart|product|products|pricing|deal|deals)\b/],
];

const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const TRAILING = /[.,;:!?)\]}>'"”’]+$/;

/** A web address as it is kept: https unless it said http, no fragment or tracking parameters, no trailing slash. Null if it isn't one. */
export function normalizeUrl(raw: string): string | null {
  let s = raw.trim().replace(TRAILING, '');
  if (!s || /\s/.test(s)) return null;
  if (/^www\./i.test(s)) s = `https://${s}`;
  else if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
    s = `https://${s}`;
  }
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname.includes('.') || u.username || u.password) return null;
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|igshid$|mc_cid$|mc_eid$|ref_src$|si$)/i.test(k)) u.searchParams.delete(k);
  const out = u.href.replace(/\/$/, '').replace(/\/\?/, '?');
  return out.length > URL_MAX ? null : out;
}

/** Every link in pasted text, in order, each once. A paste of one bare address, or of one address per line, works too. */
export function extractUrls(text: string): string[] {
  const found = new Set<string>();
  const add = (s: string) => {
    const u = normalizeUrl(s);
    if (u) found.add(u);
  };
  const withScheme = text.match(URL_IN_TEXT) ?? [];
  for (const m of withScheme) add(m);
  if (!withScheme.length) for (const line of text.split(/[\n,\s]+/)) add(line);
  return [...found].slice(0, PASTE_MAX);
}

/** The site a link is on, without `www.`. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

const onHost = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`);

/** The folder a link belongs in, from its site first and the words in its address after that. */
export function categorize(url: string): LinkCategory {
  const host = hostOf(url);
  let path = '';
  try {
    const u = new URL(url);
    path = u.pathname;
  } catch {
    return 'other';
  }
  // A site can serve more than one use: Google Docs is reading, a GitHub link is code.
  if (host === 'docs.google.com' || host === 'drive.google.com') return /\/(forms|spreadsheets)\//.test(path) ? 'other' : 'read';
  if (host === 'github.io' || host.endsWith('.github.io')) return 'build';
  for (const cat of LINK_CATEGORIES) {
    if (cat === 'other') continue;
    if (HOSTS[cat].some((s) => onHost(host, s))) return cat;
  }
  const hay = `${host.replace(/\./g, ' ')} ${path.replace(/[/_.-]+/g, ' ')}`.toLowerCase();
  for (const [cat, re] of WORDS) if (re.test(hay)) return cat;
  return 'other';
}

const SMALL = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'on', 'for', 'to', 'vs']);
const tidy = (s: string): string => {
  let d = s;
  try {
    d = decodeURIComponent(s);
  } catch {
    // keep the encoded form
  }
  return d.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();
};

/** A title for a link before anything is fetched: the last meaningful part of its path in words, else its site. */
export function titleFor(url: string): string {
  const host = hostOf(url);
  let parts: string[] = [];
  try {
    parts = new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return url;
  }
  if (host.endsWith('github.com') && parts.length >= 2) return `${parts[0]}/${parts[1]}`;
  if ((host.endsWith('youtube.com') || host === 'youtu.be') && parts.length) return `YouTube · ${host === 'youtu.be' ? parts[0] : new URL(url).searchParams.get('v') ?? tidy(parts[parts.length - 1]!)}`;
  const last = [...parts].reverse().find((p) => /[a-z]/i.test(tidy(p)) && tidy(p).length > 2);
  if (!last) return host;
  const words = tidy(last).split(' ').map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)));
  return `${words.join(' ')} · ${host}`.slice(0, 200);
}

/** A link as the folders list it. */
export interface LibraryLink {
  _id: string;
  url: string;
  title: string;
  category: string;
  createdAt: number;
  icon?: string | null;
  description?: string | null;
}

/** The links whose title, address or note contain every word typed. Nothing typed keeps them all. */
export function searchLinks<T extends Pick<LibraryLink, 'url' | 'title'> & { description?: string | null }>(links: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? links.filter((l) => words.every((w) => l.title.toLowerCase().includes(w) || (l.description ?? '').toLowerCase().includes(w) || l.url.toLowerCase().includes(w))) : [...links];
}

/** How many links each folder holds. */
export function categoryCounts(links: readonly Pick<LibraryLink, 'category'>[], folders?: readonly Pick<LinkFolder, 'key'>[]): Map<string, number> {
  const known = folders ? new Set(folders.map((f) => f.key)) : null;
  const counts = new Map<string, number>();
  for (const l of links) {
    const c = known ? (known.has(l.category) ? l.category : 'other') : isCategory(l.category) ? l.category : 'other';
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return counts;
}

/** What a folder holds: a link, a file you uploaded, or a note you wrote. */
export type ItemKind = 'link' | 'file' | 'note';

/** One thing in a folder, as the page lists it. `text` is everything a search looks through. */
export interface ResourceItem {
  kind: ItemKind;
  id: string;
  folder: string;
  /** When it was added; for a note, when it was last changed. */
  at: number;
  title: string;
  text: string;
}

/** Every link, file and note as one list, newest first. One whose folder is gone is listed under Everything else. */
export function buildItems(
  links: readonly { _id: string; category: string; createdAt: number; title: string; url: string; description?: string | null }[],
  files: readonly { _id: string; folder: string; createdAt: number; name: string }[],
  notes: readonly { _id: string; folder: string; updatedAt: number; title: string; body: string }[],
  folders: readonly Pick<LinkFolder, 'key'>[],
): ResourceItem[] {
  const known = new Set(folders.map((f) => f.key));
  const home = (k: string) => (known.has(k) ? k : 'other');
  return [
    ...links.map((l): ResourceItem => ({ kind: 'link', id: l._id, folder: home(l.category), at: l.createdAt, title: l.title, text: `${l.title} ${l.url} ${l.description ?? ''}` })),
    ...files.map((f): ResourceItem => ({ kind: 'file', id: f._id, folder: home(f.folder), at: f.createdAt, title: f.name, text: f.name })),
    ...notes.map((n): ResourceItem => ({ kind: 'note', id: n._id, folder: home(n.folder), at: n.updatedAt, title: n.title, text: `${n.title} ${n.body}` })),
  ].sort((a, b) => b.at - a.at);
}

/** The items whose text contains every word typed. Nothing typed keeps them all. */
export function searchItems<T extends Pick<ResourceItem, 'text'>>(items: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? items.filter((i) => words.every((w) => i.text.toLowerCase().includes(w))) : [...items];
}

/** How many items each folder holds. */
export function itemCounts(items: readonly Pick<ResourceItem, 'folder'>[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.folder, (counts.get(i.folder) ?? 0) + 1);
  return counts;
}

/** What a dragged item carries, and how to read it back. */
export const dragPayload = (kind: ItemKind, id: string): string => `${kind}:${id}`;
export function readDrag(raw: string): { kind: ItemKind; id: string } | null {
  const at = raw.indexOf(':');
  const kind = raw.slice(0, at);
  return at > 0 && (kind === 'link' || kind === 'file' || kind === 'note') && raw.length > at + 1 ? { kind, id: raw.slice(at + 1) } : null;
}
