// Setting yoji up on a Convex deployment from the first run, with a deploy key from the Convex dashboard
// (src/main/deploySetup.ts does the work). These are the parts the window and the main process share: which
// deployment a key is for, what was pasted into the server field, where the dashboard keeps its deploy keys, and how a
// key is kept out of every message.
import { deploymentUrl, deploymentUrlProblem } from './accounts';

/** What setup does, in order, as the window lists it. */
export const SETUP_STEPS = ['push', 'secrets', 'keys', 'claim', 'signIn'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** Why a pasted key can't set up this deployment, before anything is sent. */
export type KeyProblem = 'empty' | 'format' | 'notDeployment' | 'otherDeployment' | 'httpUrl';

/** How setup reaches the deployment: Convex Cloud through a deploy key, or a self-hosted backend through its admin key. */
export type SetupTarget = { kind: 'cloud'; url: string; name: string; key: string } | { kind: 'selfHosted'; url: string; key: string };

/** A Convex Cloud deployment's name from its URL (bright-otter-214 from https://bright-otter-214.convex.cloud, with or without a region), else null. */
export function cloudName(url: string): string | null {
  try {
    const { protocol, host } = new URL(url);
    if (protocol !== 'https:') return null;
    return /^([a-z0-9]+(?:-[a-z0-9]+)+)\.(?:[a-z0-9-]+\.)?convex\.cloud$/.exec(host)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** The dashboard's settings page for the deployment you last opened there, where its Cloud URL and deploy keys are. */
export const DASHBOARD_SETTINGS = 'https://dashboard.convex.dev/deployment/settings';

/** The deployment's settings page in the Convex dashboard, where its deploy keys are, or the dashboard itself. */
export function dashboardUrl(url: string): string {
  const name = cloudName(url);
  return name ? `https://dashboard.convex.dev/d/${name}/settings` : 'https://dashboard.convex.dev';
}

/**
 * Which deployment a pasted key is for, checked against the URL before it's used. A Convex Cloud URL takes a deployment's
 * deploy key (dev:name|… or prod:name|…, as the dashboard makes them) for that same deployment. Any other URL is a
 * self-hosted backend and takes its admin key (name|…), sent only over https or to a backend on this computer.
 */
export function setupTarget(url: string, pasted: string): SetupTarget | { problem: KeyProblem; keyFor?: string } {
  const key = pasted.trim();
  if (!key) return { problem: 'empty' };
  const m = /^(?:([a-z]+):)?([^|\s]+)\|(\S+)$/.exec(key);
  if (!m) return { problem: 'format' };
  const [, type, owner] = m;
  const name = cloudName(url);
  if (type && type !== 'dev' && type !== 'prod') return { problem: 'notDeployment' };
  if (!name) return type ? { problem: 'otherDeployment', keyFor: owner } : deploymentUrlProblem(url) ? { problem: 'httpUrl' } : { kind: 'selfHosted', url, key };
  if (owner !== name) return { problem: 'otherDeployment', keyFor: owner };
  return { kind: 'cloud', url, name, key };
}

/** Why first run's server field can't use what was pasted, before anything is sent. */
export type PasteProblem = 'empty' | 'previewKey' | 'adminKey' | 'dashboard' | 'notUrl';

/**
 * What was pasted into first run's server field: a deploy key (it names its deployment, and Convex's API knows the URL),
 * a URL to check, or why neither. A URL yoji worked out from something else (an HTTP actions URL, a dashboard address,
 * an .env line or a bare deployment name) is `guessed`, so a miss can point at the Cloud URL instead.
 */
export type PastedServer = { kind: 'key'; key: string; name: string } | { kind: 'url'; url: string; guessed: boolean } | { kind: 'problem'; problem: PasteProblem };

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
/** The shape Convex Cloud gives deployment names, like happy-capybara-123; a team or project slug doesn't end in digits. */
const DEPLOYMENT = /^[a-z]+-[a-z]+-\d+$/;

export function readPastedServer(pasted: string): PastedServer {
  let text = pasted.trim();
  const env = /^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(text);
  if (env) text = env[2].replace(/\s+#.*$/, '').trim();
  text = text.replace(/^(["'`])(.*)\1$/, '$2').trim();
  if (!text) return { kind: 'problem', problem: 'empty' };
  const key = /^(?:([a-z]+):)?([^|\s]+)\|(\S+)$/.exec(text);
  if (key) {
    const [, type, owner] = key;
    if (!type) return { kind: 'problem', problem: 'adminKey' };
    if ((type !== 'dev' && type !== 'prod') || !NAME.test(owner)) return { kind: 'problem', problem: 'previewKey' };
    return { kind: 'key', key: text, name: owner };
  }
  const named = /^(?:dev|prod):([a-z0-9-]+)$/.exec(text)?.[1] ?? (DEPLOYMENT.test(text) ? text : null);
  if (named) return { kind: 'url', url: `https://${named}.convex.cloud`, guessed: true };
  let u: URL;
  try {
    u = new URL(deploymentUrl(text));
  } catch {
    return { kind: 'problem', problem: 'notUrl' };
  }
  if (u.host === 'dashboard.convex.dev') {
    const name = u.pathname.split('/').find((part) => DEPLOYMENT.test(part));
    return name ? { kind: 'url', url: `https://${name}.convex.cloud`, guessed: true } : { kind: 'problem', problem: 'dashboard' };
  }
  if (u.protocol === 'https:' && u.host.endsWith('.convex.site')) return { kind: 'url', url: `https://${u.host.replace(/\.convex\.site$/, '.convex.cloud')}`, guessed: true };
  return { kind: 'url', url: deploymentUrl(text), guessed: false };
}

/** Text with the key, and anything shaped like a deploy or admin key, taken out: for errors shown or logged anywhere. */
export function redact(text: string, key: string): string {
  let out = text;
  const secret = key.trim();
  for (const part of [secret, secret.split('|').slice(1).join('|')]) if (part.length >= 8) out = out.split(part).join('[key]');
  return out.replace(/\b(?:[a-z]+:)*[\w.-]+\|[A-Za-z0-9+/=_-]{16,}/g, '[key]');
}
