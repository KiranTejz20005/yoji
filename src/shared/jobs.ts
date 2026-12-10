// The rules for the job tracker, shared by the backend (convex/jobs.ts) and the window (JobsView.tsx):
// what can be read out of a pasted hiring post, the stages an application goes through, and when to follow up.

export const JOB_STATUSES = ['todo', 'applied', 'interview', 'offer', 'rejected'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOBS_MAX = 1000;
export const JOB_LINE_MAX = 200;
export const JOB_URL_MAX = 2000;
export const JOB_TEXT_MAX = 20_000;
/** Days of silence after applying (or after the last follow-up) before the page suggests writing again. */
export const FOLLOW_UP_DAYS = 7;

export interface PostDetails { email: string; url: string; role: string; company: string }

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i;
const URL_IN_TEXT = /\b(?:https?:\/\/|(?:www\.)?(?:linkedin\.com|lnkd\.in)\/)[^\s<>"')\]]+/gi;
const FREE_MAIL = new Set(['gmail', 'googlemail', 'yahoo', 'outlook', 'hotmail', 'live', 'icloud', 'proton', 'protonmail', 'rediffmail', 'aol', 'zoho']);

/** "hr [at] acme [dot] com", the way posts hide addresses from scrapers, back to an address. */
const unhide = (text: string): string => text.replace(/\s*[[({]\s*at\s*[\])}]\s*/gi, '@').replace(/\s*[[({]\s*dot\s*[\])}]\s*/gi, '.');

/** The http(s) form of a link, or '' when it isn't one. A bare "linkedin.com/..." gets https. */
export function cleanUrl(raw: string): string {
  const text = raw.trim().replace(/[.,;:!?]+$/, '');
  if (!text || /\s/.test(text)) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.includes('.') && url.href.length <= JOB_URL_MAX ? url.href : '';
  } catch {
    return '';
  }
}

const tidy = (raw: string): string =>
  raw.replace(/[*_#]+/g, '').split(/[|•\n(!?;,]|\.(?:\s|$)|\s[-–—]\s|\s(?:at|for|in|to|with|who|on)\s/i)[0].replace(/[\s:.\-–—]+$/, '').trim().slice(0, 80);

function roleIn(text: string): string {
  const labelled = /(?:^|\n)[^a-z\n]*(?:job\s*title|job\s*role|role|position|designation|opening)\s*[:\-–—]\s*([^\n]+)/i.exec(text);
  if (labelled) return tidy(labelled[1]);
  const asked = /(?:\bhiring(?:\s+for)?|\blooking\s+for|\bopening\s+for)(?![a-z])[ \t]*[:\-–—]?[ \t]*(?:(?:an?|the)\s+)?([a-z][^\n]*)/i.exec(text);
  const role = asked ? tidy(asked[1]) : '';
  return /^(now|alert|immediately|urgently)$/i.test(role) ? '' : role;
}

function companyIn(text: string, email: string): string {
  const labelled = /(?:^|\n)[^a-z\n]*(?:company|organi[sz]ation)(?:\s*name)?\s*[:\-–—]\s*([^\n]+)/i.exec(text);
  if (labelled) return tidy(labelled[1]);
  const host = email.split('@')[1]?.split('.')[0] ?? '';
  return host && !FREE_MAIL.has(host.toLowerCase()) ? host[0].toUpperCase() + host.slice(1) : '';
}

/** Whatever a pasted hiring post gives away. Anything not found is ''; all of it is a guess the user can correct. */
export function readPost(text: string): PostDetails {
  const plain = unhide(text);
  const email = EMAIL.exec(plain)?.[0] ?? '';
  const urls = (plain.match(URL_IN_TEXT) ?? []).map(cleanUrl).filter(Boolean);
  const url = urls.find((u) => /(^|\.)(linkedin\.com|lnkd\.in)$/.test(new URL(u).hostname)) ?? urls[0] ?? '';
  return { email, url, role: roleIn(plain), company: companyIn(plain, email) };
}

const DAY = 86_400_000;
/** Whole days between two moments, by the calendar of this computer. */
export function daysSince(then: number, now: number): number {
  const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((midnight(now) - midnight(then)) / DAY));
}

export function followUpDue(job: { status: JobStatus; appliedAt?: number; followedUpAt?: number }, now: number): boolean {
  if (job.status !== 'applied' || job.appliedAt === undefined) return false;
  return daysSince(Math.max(job.appliedAt, job.followedUpAt ?? 0), now) >= FOLLOW_UP_DAYS;
}

/** A mail link to the recruiter with the subject filled in. */
export function mailtoFor(email: string, role: string): string {
  const subject = role ? `Application for ${role}` : 'Job application';
  return `mailto:${encodeURIComponent(email).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}`;
}
