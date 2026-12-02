/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

// Connecting Capy from the starter Captain or Settings → Agents: every way it can fail says what to do next, and none
// saves a key. Capy's own API (no CAPY_API_URL, no Capy server) isn't named by host, and doesn't talk about servers.

const modules = import.meta.glob('./**/*.ts');
const GOOD = 'capy_' + 'k'.repeat(43);

function capy(reply: (auth: string | null) => Response | Promise<Response>) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    urls.push(String(input));
    return reply(new Headers(init.headers).get('Authorization'));
  }));
  return urls;
}
const knows = (key: string) => (auth: string | null) => (auth === `Bearer ${key}` ? Response.json({ items: [] }) : new Response('{"_tag":"capy/Unauthorized"}', { status: 401 }));

beforeEach(() => {
  vi.stubEnv('YOJI_DEV_OPEN', '1');
  vi.stubEnv('YOJI_ENCRYPTION_KEY', btoa(String.fromCharCode(...new Uint8Array(32).fill(9))));
  vi.stubEnv('CAPY_API_URL', '');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const row = (t: ReturnType<typeof convexTest>) => t.run((ctx) => ctx.db.query('agentConnections').first());
const refusal = async (t: ReturnType<typeof convexTest>, apiKey: string) => {
  const e = await t.action(api.agents.connectCapy, { apiKey }).then(() => null, (e: unknown) => e as Error);
  expect(e).not.toBeNull();
  return e!.message;
};

describe('connecting Capy explains each refusal', () => {
  it('checks a capy_ key with Capy’s own API and saves it', async () => {
    const t = convexTest(schema, modules), urls = capy(knows(GOOD));
    await t.action(api.agents.connectCapy, { apiKey: ` ${GOOD}\n` });
    expect(urls).toEqual(['https://api.capy.ai/api/v1/captains']);
    expect((await row(t))?.secret).toMatch(/^yoji-enc:v3:/);
  });

  it('says a turned-down key may be revoked or cut short, and where a new one comes from', async () => {
    const t = convexTest(schema, modules);
    capy(knows(GOOD));
    const why = await refusal(t, 'capy_' + 'x'.repeat(43));
    expect(why).toContain('Capy turned the API key down. It may have been revoked or expired, or copied only in part. Make a new key on Capy’s API page and paste it here.');
    expect(why).not.toMatch(/api\.capy\.ai|Capy server/);
    expect(await row(t)).toBeNull();
  });

  it('says Capy keys start with capy_ when what was pasted doesn’t', async () => {
    const t = convexTest(schema, modules);
    capy(knows(GOOD));
    expect(await refusal(t, 'sk-ant-pasted-the-wrong-thing')).toContain('Capy API keys start with capy_, so check that you copied the key itself.');
    expect(await row(t)).toBeNull();
  });

  it('asks for the whole key when the paste has spaces in it, before calling Capy', async () => {
    const t = convexTest(schema, modules), urls = capy(knows(GOOD));
    expect(await refusal(t, `Bearer ${GOOD}`)).toContain('That doesn’t look like a Capy API key. Copy the whole key from Capy, with no spaces, and paste it again.');
    expect(urls).toEqual([]);
  });

  it('says the key wasn’t saved when Capy is down or doesn’t answer', async () => {
    const t = convexTest(schema, modules);
    capy(() => new Response('{"_tag":"capy/Unavailable"}', { status: 503 }));
    expect(await refusal(t, GOOD)).toContain('Couldn’t check the key with Capy: Capy 503: capy/Unavailable. The key wasn’t saved, so try again in a minute.');
    capy(() => Promise.reject(new TypeError('fetch failed')));
    expect(await refusal(t, GOOD)).toContain('Couldn’t check the key with Capy: Capy didn’t answer (fetch failed). The key wasn’t saved, so try again in a minute.');
    expect(await row(t)).toBeNull();
  });

  it('names the host of a Capy API set on the deployment', async () => {
    vi.stubEnv('CAPY_API_URL', 'https://capy-api.example.net/api/v1');
    const t = convexTest(schema, modules);
    capy(knows(GOOD));
    expect(await refusal(t, 'capy_' + 'x'.repeat(43))).toContain('Capy turned the API key down at capy-api.example.net. It may have been revoked');
  });
});
