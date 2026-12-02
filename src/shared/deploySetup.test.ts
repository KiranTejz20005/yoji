import { describe, expect, it } from 'vitest';
import { cloudName, dashboardUrl, readPastedServer, redact, setupTarget } from './deploySetup';

const URL_ = 'https://bright-otter-214.convex.cloud';
const DEV = 'dev:bright-otter-214|eyJ2MiI6IjQ1ZTQ0ZjNkMjQ4YjQ0NjRhZTk2ZTc0MjZiYjQxNWNiIn0=';

describe('which deployment a pasted key is for', () => {
  it('reads a Convex Cloud deployment name from its URL, with or without a region', () => {
    expect(cloudName(URL_)).toBe('bright-otter-214');
    expect(cloudName('https://bright-otter-214.eu-west-1.convex.cloud')).toBe('bright-otter-214');
    expect(cloudName('http://127.0.0.1:3210')).toBeNull();
    expect(cloudName('https://convex.example.com')).toBeNull();
    expect(cloudName('http://bright-otter-214.convex.cloud')).toBeNull();
  });

  it('links to that deployment’s settings in the dashboard, else the dashboard', () => {
    expect(dashboardUrl(URL_)).toBe('https://dashboard.convex.dev/d/bright-otter-214/settings');
    expect(dashboardUrl('http://127.0.0.1:3210')).toBe('https://dashboard.convex.dev');
  });

  it('takes a dev or prod deploy key for the same deployment, trimmed', () => {
    expect(setupTarget(URL_, ` ${DEV}\n`)).toEqual({ kind: 'cloud', url: URL_, name: 'bright-otter-214', key: DEV });
    expect(setupTarget(URL_, DEV.replace('dev:', 'prod:'))).toMatchObject({ kind: 'cloud', name: 'bright-otter-214' });
  });

  it('turns down an empty or mangled key, a preview or project key, and a key for another deployment', () => {
    expect(setupTarget(URL_, '  ')).toEqual({ problem: 'empty' });
    expect(setupTarget(URL_, 'eyJ2MiI6IjQ1ZTQ0ZjNk')).toEqual({ problem: 'format' });
    expect(setupTarget(URL_, 'dev:bright-otter-214|')).toEqual({ problem: 'format' });
    expect(setupTarget(URL_, 'preview:team:proj|eyJ2MiI6')).toEqual({ problem: 'notDeployment' });
    expect(setupTarget(URL_, 'project:team:proj|eyJ2MiI6')).toEqual({ problem: 'notDeployment' });
    expect(setupTarget(URL_, 'dev:quiet-fox-9|eyJ2MiI6')).toEqual({ problem: 'otherDeployment', keyFor: 'quiet-fox-9' });
  });

  it('takes a self-hosted backend’s admin key, and no Convex Cloud key, for any other URL', () => {
    const admin = 'convex-self-hosted|016269c9122ebfefdb9cbb3bc04335be';
    expect(setupTarget('http://127.0.0.1:3210', admin)).toEqual({ kind: 'selfHosted', url: 'http://127.0.0.1:3210', key: admin });
    expect(setupTarget('http://127.0.0.1:3210', DEV)).toEqual({ problem: 'otherDeployment', keyFor: 'bright-otter-214' });
    expect(setupTarget('https://convex.example.com', admin)).toEqual({ kind: 'selfHosted', url: 'https://convex.example.com', key: admin });
  });

  it('never sends an admin key over http to another computer', () => {
    const admin = 'convex-self-hosted|016269c9122ebfefdb9cbb3bc04335be';
    for (const url of ['http://my-server:3210', 'http://192.168.1.20:3210', 'http://convex.example.com']) expect(setupTarget(url, admin), url).toEqual({ problem: 'httpUrl' });
    expect(setupTarget('http://localhost:3210', admin)).toMatchObject({ kind: 'selfHosted' });
  });
});

describe('keeping the key out of what the window shows', () => {
  it('takes out the key, its secret half, and anything shaped like a deploy or admin key', () => {
    const said = `Error: 401 Unauthorized for ${DEV}\nCONVEX_DEPLOY_KEY=${DEV.split('|')[1]}\nother: prod:quiet-fox-9|abcdefghijklmnopqrstuvwxyz0123`;
    const out = redact(said, DEV);
    expect(out).not.toContain(DEV.split('|')[1]);
    expect(out).not.toContain('abcdefghijklmnopqrstuvwxyz0123');
    expect(out).toContain('401 Unauthorized');
    expect(out.match(/\[key\]/g)).toHaveLength(3);
  });

  it('leaves ordinary text and short pipes alone', () => {
    expect(redact('a | b, exit 1', 'dev:x|y')).toBe('a | b, exit 1');
  });
});

describe('what was pasted into first run’s server field', () => {
  it('takes a dev or prod deploy key alone, so the deployment comes from the key', () => {
    expect(readPastedServer(` ${DEV}\n`)).toEqual({ kind: 'key', key: DEV, name: 'bright-otter-214' });
    expect(readPastedServer(`CONVEX_DEPLOY_KEY="${DEV.replace('dev:', 'prod:')}"`)).toEqual({ kind: 'key', key: DEV.replace('dev:', 'prod:'), name: 'bright-otter-214' });
  });

  it('takes the Cloud URL as it is, also from an .env line', () => {
    expect(readPastedServer(`${URL_}/`)).toEqual({ kind: 'url', url: URL_, guessed: false });
    expect(readPastedServer(`VITE_CONVEX_URL=${URL_}`)).toEqual({ kind: 'url', url: URL_, guessed: false });
    expect(readPastedServer('export CONVEX_URL="https://bright-otter-214.eu-west-1.convex.cloud"')).toEqual({ kind: 'url', url: 'https://bright-otter-214.eu-west-1.convex.cloud', guessed: false });
    expect(readPastedServer('http://127.0.0.1:3210')).toEqual({ kind: 'url', url: 'http://127.0.0.1:3210', guessed: false });
    expect(readPastedServer('127.0.0.1:3310')).toEqual({ kind: 'url', url: 'http://127.0.0.1:3310', guessed: false });
    expect(readPastedServer('localhost:3210')).toEqual({ kind: 'url', url: 'http://localhost:3210', guessed: false });
    expect(readPastedServer('convex.example.com')).toEqual({ kind: 'url', url: 'https://convex.example.com', guessed: false });
  });

  it('works the Cloud URL out from the HTTP actions URL, a dashboard address, CONVEX_DEPLOYMENT or a bare name', () => {
    const guessed = { kind: 'url', url: URL_, guessed: true };
    expect(readPastedServer('https://bright-otter-214.convex.site')).toEqual(guessed);
    expect(readPastedServer('https://bright-otter-214.eu-west-1.convex.site/')).toEqual({ ...guessed, url: 'https://bright-otter-214.eu-west-1.convex.cloud' });
    expect(readPastedServer('https://dashboard.convex.dev/t/fictional-team/yoji-app/bright-otter-214/settings')).toEqual(guessed);
    expect(readPastedServer('https://dashboard.convex.dev/d/bright-otter-214/data')).toEqual(guessed);
    expect(readPastedServer('CONVEX_DEPLOYMENT=dev:bright-otter-214 # team: fictional-team, project: yoji')).toEqual(guessed);
    expect(readPastedServer('bright-otter-214')).toEqual(guessed);
  });

  it('says why it can’t use a preview, project or admin key, a dashboard page with no deployment, or other text', () => {
    expect(readPastedServer('   ')).toEqual({ kind: 'problem', problem: 'empty' });
    expect(readPastedServer('preview:fictional-team:yoji|eyJ2MiI6')).toEqual({ kind: 'problem', problem: 'previewKey' });
    expect(readPastedServer('project:fictional-team:yoji|eyJ2MiI6')).toEqual({ kind: 'problem', problem: 'previewKey' });
    expect(readPastedServer('convex-self-hosted|016269c9122ebfefdb9cbb3bc04335be')).toEqual({ kind: 'problem', problem: 'adminKey' });
    expect(readPastedServer('https://dashboard.convex.dev/t/fictional-team/yoji-app')).toEqual({ kind: 'problem', problem: 'dashboard' });
    expect(readPastedServer('my yoji server')).toEqual({ kind: 'problem', problem: 'notUrl' });
  });
});
