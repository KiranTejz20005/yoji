import { describe, expect, it } from 'vitest';
import { decodeHtml, isPublicUrl, parseMeta } from './linkMeta';

describe('parseMeta', () => {
  const html = `<html><head><title> Finds &amp; Co </title>
    <meta property="og:title" content="Finds — designeer.xyz"><meta name="description" content="Design&#39;s best finds">
    <link rel="icon" href="/i/16.png" sizes="16x16"><link rel="apple-touch-icon" href="touch.png" sizes="180x180"></head></html>`;
  it('prefers the share title and the biggest icon, resolved against the page', () => {
    expect(parseMeta(html, 'https://designeer.xyz/a/b')).toEqual({ title: 'Finds — designeer.xyz', description: "Design's best finds", icon: 'https://designeer.xyz/a/touch.png' });
  });
  it('falls back to the title tag and /favicon.ico', () => {
    expect(parseMeta('<title>Hello</title>', 'https://x.com/p')).toEqual({ title: 'Hello', icon: 'https://x.com/favicon.ico' });
  });
  it('ignores icon addresses that are not web addresses', () => {
    expect(parseMeta('<link rel="icon" href="javascript:alert(1)">', 'https://x.com').icon).toBe('https://x.com/favicon.ico');
  });
});

describe('decodeHtml', () => {
  it('decodes entities and collapses spaces', () => expect(decodeHtml('a&nbsp;&nbsp;b &#x41; &unknown;')).toBe('a b A &unknown;'));
});

describe('isPublicUrl', () => {
  it('allows public sites and refuses this computer and private networks', () => {
    expect(isPublicUrl('https://github.com/a')).toBe(true);
    for (const u of ['http://localhost:3000', 'http://127.0.0.1', 'http://192.168.1.4', 'http://10.0.0.1/x', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://nas.local', 'ftp://a.com', 'http://intranet']) expect(isPublicUrl(u)).toBe(false);
  });
});
