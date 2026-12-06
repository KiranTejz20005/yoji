import { httpRouter } from 'convex/server';
import { internal } from './_generated/api';
import { auth } from './auth';
import { httpAction } from './_generated/server';
import { providers } from './providers';
import { receive as slackEvents } from './slackEvents';
import { serveImage as inboxImage, serve as slackFile } from './fileProxy';
import type { Provider } from './providers/shared';
import { privacyPage } from './privacy';
import { documentDocx, DOCX_TYPE } from '../src/shared/docxWriter';
import { documentMarkdownText, documentPage, exportName } from '../src/shared/documentRender';
import { sharedEditPage } from '../src/shared/sharedEditPage';
import { bindRow, sealTokens } from './tokens';
import { FLOWER } from './flower';
import { CANVAS, CANVAS_NAME } from '../src/shared/canvasAgent';

const NAMES: Record<Provider, string> = { google: 'Google Calendar', asana: 'Asana', slack: 'Slack', [CANVAS]: CANVAS_NAME };

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(ok: boolean, title: string, detail: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1b1f;--muted:#6b6f76;--line:#e6e6e9;--acc:#E44DE4}
@media (prefers-color-scheme:dark){:root{--bg:#121214;--fg:#ececef;--muted:#8a8f98;--line:#26262b;--acc:#FF6FFF}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:13px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Inter",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{width:320px;padding:20px;border:1px solid var(--line);border-radius:10px}
.mark{display:block;fill:${ok ? 'var(--acc)' : '#eb5757'};margin-bottom:10px}
h1{margin:0 0 4px;font-size:14px;font-weight:500;letter-spacing:-.01em}p{margin:0;color:var(--muted)}
</style></head><body><main>${FLOWER}<h1>${escape(title)}</h1><p>${escape(detail)}</p></main></body></html>`;
  return new Response(html, { status: ok ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const callback = (provider: Provider) => httpAction(async (ctx, req) => {
  const params = new URL(req.url).searchParams;
  const code = params.get('code'), state = params.get('state'), denied = params.get('error');
  const name = NAMES[provider];
  const verifier = state ? await ctx.runMutation(internal.integrations.consumeState, { state, provider }) : null;
  if (verifier === null) {
    return page(false, `Couldn't connect ${name}`, 'This link expired or was already used. Start again from yoji settings.');
  }
  if (denied || !code) return page(false, `${name} wasn't connected`, 'Access was not granted. You can close this tab.');
  try {
    const connected = await sealTokens(await providers[provider].exchange(code, verifier || undefined), '');
    await bindRow(ctx, 'connections', await ctx.runMutation(internal.integrations.saveConnection, { provider, ...connected }));
  } catch (e) {
    console.warn(`oauth ${provider}: ${e instanceof Error ? e.message : String(e)}`);
    return page(false, `Couldn't connect ${name}`, 'Something went wrong. Try again from yoji settings.');
  }
  return page(true, 'Connected. You can close this tab.', `${name} is syncing to yoji.`);
});

const http = httpRouter();
auth.addHttpRoutes(http);
for (const provider of ['google', 'asana', 'slack', CANVAS] as const) {
  http.route({ path: `/oauth/${provider}/callback`, method: 'GET', handler: callback(provider) });
}

http.route({ path: '/slack/events', method: 'POST', handler: slackEvents });
http.route({ path: '/slack/file', method: 'GET', handler: slackFile });
http.route({ path: '/inbox/image', method: 'GET', handler: inboxImage });

const SHARE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-cache' };

/** A shared document: GET /share/<token> is the page, ?format=docx|md|html a download. Anyone with the token reads it; nothing here writes. */
const sharedDocument = httpAction(async (ctx, req) => {
  const url = new URL(req.url);
  const token = url.pathname.replace(/^\/share\//, '').replace(/\/+$/, '');
  const shared = await ctx.runQuery(internal.shares.resolve, { token });
  if (!shared) {
    return new Response('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not found</title><body style="font:15px system-ui;margin:15vh auto;max-width:360px;text-align:center;color:#444"><h1 style="font-size:18px">This link doesn’t work</h1><p>The document isn’t shared any more, or the address is wrong.</p>', { status: 404, headers: { ...SHARE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
  }
  const format = url.searchParams.get('format'), name = exportName(shared.title);
  const download = (body: BodyInit, type: string, ext: string) => new Response(body, { headers: { ...SHARE_HEADERS, 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name.replace(/[^ -~]/g, '_')}.${ext}"; filename*=UTF-8''${encodeURIComponent(name)}.${ext}` } });
  if (format === 'docx') return download(documentDocx(shared.title, shared.content) as BodyInit, DOCX_TYPE, 'docx');
  if (format === 'md') return download(documentMarkdownText(shared.title, shared.content), 'text/markdown; charset=utf-8', 'md');
  if (format === 'html') return download(documentPage({ title: shared.title, content: shared.content, updatedAt: shared.updatedAt }), 'text/html; charset=utf-8', 'html');
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  if (shared.mode === 'edit') {
    const page = sharedEditPage({ title: shared.title, markdown: documentMarkdownText(shared.title, shared.content), revision: shared.revision, shareUrl: `${url.origin}/share/${token}`, nonce, expiresAt: shared.expiresAt });
    return new Response(page, { headers: { ...SHARE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` } });
  }
  const html = documentPage({ title: shared.title, content: shared.content, updatedAt: shared.updatedAt, shareUrl: `${url.origin}/share/${token}`, nonce });
  return new Response(html, { headers: { ...SHARE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` } });
});
http.route({ pathPrefix: '/share/', method: 'GET', handler: sharedDocument });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...SHARE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' } });

/** An edit from a link shared for editing: POST /share/<token> with {markdown, revision}. The link's own mode and expiry decide whether it is taken. */
const sharedEdit = httpAction(async (ctx, req) => {
  const url = new URL(req.url);
  // Only the shared page itself may post: a page on another origin can't edit through someone's link.
  const origin = req.headers.get('origin');
  if (origin && origin !== url.origin) return json(403, { error: 'Not allowed from here' });
  if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return json(415, { error: 'Send JSON' });
  const length = Number(req.headers.get('content-length') ?? 0);
  if (length > 600_000) return json(413, { error: 'This is too long to save' });
  let body: { markdown?: unknown; revision?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: 'Send JSON' }); }
  if (typeof body.markdown !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) return json(400, { error: 'Send the text and its revision' });
  const token = url.pathname.replace(/^\/share\//, '').replace(/\/+$/, '');
  const result = await ctx.runMutation(internal.documents.applySharedEdit, { token, markdown: body.markdown, revision: body.revision });
  return result.ok ? json(200, { revision: result.revision, updatedAt: result.updatedAt }) : json(result.status, { error: result.error });
});
http.route({ pathPrefix: '/share/', method: 'POST', handler: sharedEdit });

http.route({ path: '/privacy', method: 'GET', handler: httpAction(async () => privacyPage()) });

export default http;
