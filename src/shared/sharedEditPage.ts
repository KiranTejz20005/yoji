// The page a link shared for editing serves: the document as Markdown in a text box, with Save. It is plain HTML with
// one nonce'd script that POSTs the text back to the same address (convex/http.ts), so it needs no app code.
import { DOCUMENT_CSS } from './documentRender';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const EDIT_CSS = `
.editor{display:block;width:calc(100% - 2px);min-height:60vh;box-sizing:border-box;padding:16px 18px;border:1px solid #d9d9d9;border-radius:10px;font:14px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;resize:vertical;color:inherit;background:#fff}
.actions{display:flex;align-items:center;gap:12px;margin-top:14px}
.actions button{font:inherit;padding:7px 16px;border-radius:8px;border:1px solid #1f1f1f;background:#1f1f1f;color:#fff;cursor:pointer}
.actions button:disabled{opacity:.5;cursor:default}
#status{font-size:13px;color:#666}#status.err{color:#b3261e}
.note{font-size:13px;color:#777;margin:0 0 12px}
`;

export interface EditPageOptions { title: string; markdown: string; revision: number; shareUrl: string; nonce: string; expiresAt: number | null }

export function sharedEditPage({ title, markdown, revision, shareUrl, nonce, expiresAt }: EditPageOptions): string {
  const name = title.trim() || 'Untitled';
  const until = expiresAt ? ` This link works until ${new Date(expiresAt).toISOString().slice(0, 10)}.` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(name)}</title><style>${DOCUMENT_CSS}${EDIT_CSS}</style></head><body>`
    + `<div class="bar"><span class="brand">yoji</span><a href="${esc(shareUrl)}?format=docx" download>Word</a><a href="${esc(shareUrl)}?format=md" download>Markdown</a><a href="${esc(shareUrl)}?format=html" download>HTML</a></div>`
    + `<article class="page"><p class="note">Anyone with this link can edit this document. Write in Markdown; the first “# heading” is the title.${esc(until)}</p>`
    + `<textarea id="body" class="editor" spellcheck="true" aria-label="Document text">${esc(markdown)}</textarea>`
    + `<div class="actions"><button type="button" id="save">Save</button><span id="status" role="status"></span></div></article><p class="foot">Shared from yoji</p>`
    + `<script nonce="${esc(nonce)}">(function(){var rev=${Math.trunc(revision)},box=document.getElementById('body'),btn=document.getElementById('save'),st=document.getElementById('status');`
    + `function say(t,e){st.textContent=t;st.className=e?'err':''}`
    + `btn.addEventListener('click',function(){btn.disabled=true;say('Saving…');`
    + `fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({markdown:box.value,revision:rev})})`
    + `.then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})})`
    + `.then(function(x){if(x.ok){rev=x.j.revision;say('Saved')}else say(x.j&&x.j.error||'Couldn’t save',true)})`
    + `.catch(function(){say('Couldn’t save. Check your connection',true)}).then(function(){btn.disabled=false})});`
    + `window.addEventListener('beforeunload',function(e){if(box.value!==box.defaultValue&&st.textContent!=='Saved'){e.preventDefault();e.returnValue=''}});})()</script></body></html>`;
}
