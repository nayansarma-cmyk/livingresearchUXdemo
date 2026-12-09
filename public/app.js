(() => {
'use strict';
const $ = id => document.getElementById(id);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = { del: svg('<path d="M6 6l12 12M18 6L6 18"/>') };
const BUILTIN = window.DATABASE;           // the database that ships with the app
let customDatabases = [];                  // databases added from a link (persisted: data/databases.json)
const databases = () => [BUILTIN, ...customDatabases];
const dbOf = c => databases().find(d => d.id === (c && c.dbId)) || BUILTIN;
const activeDb = () => dbOf(current);
const GENERIC_STARTERS = [
  { title: 'Describe the data', prompt: 'Describe the data in this database: which fields exist and what each record appears to represent.' },
  { title: 'Key figures', prompt: 'Give me the key summary figures from the records you can see, in a short table.' },
  { title: 'Top and bottom', prompt: 'What are the most and least notable records, and why?' },
  { title: 'Anything unusual', prompt: 'Point out anything unusual or inconsistent in the records.' },
];
const todayIso = () => new Date().toISOString().slice(0, 10);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

let saved = [];          // persisted by the server (data/chats.json)
let quick = [];          // held in memory only; never written anywhere
let current = null;
let abort = null;
let connected = false;
const pending = new WeakSet();   // assistant messages still streaming
const refine = { busy: false, ctl: null, token: 0, view: null, undo: null };   // AI Smart Prompting state
const isQuick = c => quick.includes(c);

/* ---------- markdown (safe: input is HTML-escaped first) ---------- */
function esc(s) { return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function inline(t) { // t is already HTML-escaped
  const codes = [];
  t = t.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  t = t.replace(/!?\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
       .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (_, x, y) => `<strong>${x || y}</strong>`)
       .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
       .replace(/(^|[^_\w])_([^_\n]+)_(?![_\w])/g, '$1<em>$2</em>')
       .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

function fmt(text) {
  const lines = esc(text).split('\n');
  const out = [];
  let i = 0;
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const isRow = l => l.includes('|');
  const isSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const startsBlock = l => /^(```|#{1,6}\s|&gt;\s?|\s*[-*+]\s|\s*\d+[.)]\s|(-{3,}|\*{3,})\s*$)/.test(l);

  while (i < lines.length) {
    let l = lines[i];
    let m;
    if ((m = l.match(/^```(\w*)/))) {                       // fenced code (may be unterminated while streaming)
      const code = []; i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i++;
      out.push(`<div class="code"><div class="code-head"><span>${m[1] || 'code'}</span><button type="button" class="copy"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg><span>Copy</span></button></div><pre><code>${code.join('\n')}</code></pre></div>`);
    } else if (!l.trim()) { i++; }
    else if ((m = l.match(/^(#{1,6})\s+(.*)$/))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; }
    else if (/^(-{3,}|\*{3,})\s*$/.test(l)) { out.push('<hr>'); i++; }
    else if (/^&gt;\s?/.test(l)) {
      const q = [];
      while (i < lines.length && /^&gt;\s?/.test(lines[i])) q.push(lines[i++].replace(/^&gt;\s?/, ''));
      out.push(`<blockquote>${fmt(q.join('\n').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))}</blockquote>`);
    } else if (isRow(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(l); i += 2;
      const rows = [];
      while (i < lines.length && isRow(lines[i]) && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push('<table><thead><tr>' + head.map(h => `<th>${inline(h)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + r.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
    } else if (/^\s*([-*+]|\d+[.)])\s/.test(l)) {
      const ordered = /^\s*\d/.test(l), tag = ordered ? 'ol' : 'ul', items = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s/.test(lines[i])) {
        let it = lines[i++].replace(/^\s*([-*+]|\d+[.)])\s/, '');
        it = it.replace(/^\[( |x)\]\s/i, (_, c) => `<input type="checkbox" disabled ${c.trim() ? 'checked' : ''}> `);
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s/.test(lines[i])) it += ' ' + lines[i++].trim();
        items.push(`<li>${inline(it)}</li>`);
      }
      out.push(`<${tag}>${items.join('')}</${tag}>`);
    } else {
      const p = [l]; i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) p.push(lines[i++]);
      out.push(`<p>${inline(p.join('<br>'))}</p>`);
    }
  }
  return out.join('');
}




/* ---------- API ---------- */
// On the local server, /api/* is proxied to Ollama. On static hosting (Vercel) the page talks straight to the
// visitor's own Ollama (default http://localhost:11434), which must allow this site via OLLAMA_ORIGINS.
const HOSTED = !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const ollamaBase = () => (HOSTED ? (localStorage.getItem('ollamaUrl') || 'http://localhost:11434') : '');
async function api(path, opts) {
  const r = await fetch(path.startsWith('/api/') ? ollamaBase() + path : path, opts);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Request failed (${r.status})`);
  return r;
}
// Saved data lives on the local server when there is one; on static hosting it falls back to this browser's storage.
const localKey = path => 'store:' + path;
async function loadStore(path) {
  try { const j = await (await api(path)).json(); return Array.isArray(j) ? j : []; }
  catch {
    try { const j = JSON.parse(localStorage.getItem(localKey(path)) || '[]'); return Array.isArray(j) ? j : []; } catch { return []; }
  }
}
async function putStore(path, data) {
  try { await api(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }); }
  catch { localStorage.setItem(localKey(path), JSON.stringify(data)); }
}

let persistTimer;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    Promise.all([putStore('/chats', saved.filter(c => c.messages.length)), putStore('/databases', customDatabases)])
      .catch(() => setStatus(connected, 'Could not save'));
  }, 150);
}

async function checkConnection() {
  const sel = $('model');
  try {
    const j = await (await api('/api/tags')).json();
    const all = (j.models || []).map(m => m.name), emb = all.filter(n => /embed/i.test(n));
    embedModel = emb.find(n => /nomic/i.test(n)) || emb[0] || null;
    const names = all.filter(n => !/embed/i.test(n));
    if (!names.length) throw new Error('No models installed');
    const prev = sel.value || localStorage.getItem('model');
    sel.replaceChildren(...names.map(n => el('option', { value: n, textContent: n })));
    sel.value = names.includes(prev) ? prev : names[0];
    connected = true; setStatus(true, 'Ollama connected'); prewarm();
    const ad = activeDb();
    if (!rag.jobs.has(ad.id) && !rag.loaded.has(ad.id)) refreshRag(ad);
  } catch (e) {
    connected = false; setStatus(false, /Cannot reach|Request failed|Failed to fetch/.test(e.message) ? 'Ollama not connected' : e.message);
    if (!sel.options.length) sel.replaceChildren(el('option', { textContent: 'No model available' }));
  }
  updateSend();
}
function setStatus(ok, text) { $('status').className = 'status ' + (ok ? 'ok' : 'bad'); $('statusText').textContent = text; }
function updateSend() {
  $('send').disabled = !abort && !connected; setRefineUi();
  $('input').placeholder = connected ? 'Ask about a Disney character, film, show or game' : 'Chat is unavailable: connect Ollama to send messages';
}

/* ---------- chat management ---------- */
// A new chat queries the database that is currently selected (or the one passed in).
const newDbId = id => id || (current && current.dbId) || BUILTIN.id;
function newChat(dbId) { const c = { id: uid(), dbId: newDbId(dbId), title: 'New chat', messages: [] }; saved.unshift(c); open(c); }
function newQuick() { const c = { id: uid(), dbId: newDbId(), title: 'New Quick Chat', messages: [] }; quick.unshift(c); open(c); }
function open(c) { resetRefine(); current = c; document.body.classList.remove('nav-open'); render(); $('input').focus(); }
function fallbackOpen() {
  current = null;
  const next = saved.find(c => c.messages.length) || null;
  next ? open(next) : newChat();
}

function removeChat(c) {
  if (!isQuick(c) && c.messages.length && !confirm(`Delete "${c.title}"? This cannot be undone.`)) return;
  if (isQuick(c)) quick = quick.filter(x => x !== c); else { saved = saved.filter(x => x !== c); persist(); }
  if (current === c) fallbackOpen(); else render();
}
/* ---------- sidebar ---------- */
function chatRow(c, temp) {
  const row = el('div', { className: 'item' + (temp ? ' temp' : '') + (c === current ? ' active' : '') });
  row.setAttribute('role', 'listitem');
  const openBtn = el('button', { type: 'button', className: 'item-open', textContent: c.title, title: c.title });
  openBtn.onclick = () => open(c);
  const del = el('button', { type: 'button', className: 'item-del', innerHTML: ICON.del });
  del.setAttribute('aria-label', `Delete ${c.title}`);
  del.onclick = () => removeChat(c);
  row.append(openBtn, del);
  return row;
}
function renderChatList(box, arr, temp, emptyText) {
  box.replaceChildren();
  const shown = arr.filter(c => c.messages.length || c === current);
  if (!shown.length) { box.append(el('div', { className: 'list-empty', textContent: emptyText })); return; }
  shown.forEach(c => box.append(chatRow(c, temp)));
}
/* ---------- main view ---------- */
function render() {
  const DB = activeDb();
  renderChatList($('chatList'), saved, false, 'No saved chats yet');
  renderChatList($('quickList'), quick, true, 'No Quick Chats');
  $('title').textContent = current.title;
  $('badge').hidden = !isQuick(current);
  renderDbBar();

  const box = $('msgs'); box.replaceChildren();
  if (!current.messages.length) {
    const q = isQuick(current), e = el('div', { className: 'empty' + (q ? ' temp' : '') });
    e.innerHTML = '<h2></h2><p class="lead"></p><p class="fine"></p>';
    e.querySelector('h2').textContent = DB.tagline || `Ask any questions about ${DB.name}!`;
    e.querySelector('.lead').textContent = databases().length === 1 ? `One database powers every answer: ${DB.name}. ${DB.description}` : `Answers come from the selected database: ${DB.name}. ${DB.description}`;
    e.querySelector('.fine').textContent = q ? 'Quick Chat: this conversation is never saved and disappears when you close or reload the page.' : 'This conversation is saved on this computer.';
    const grid = el('div', { className: 'starters' });
    (DB.starters || GENERIC_STARTERS).forEach(st => {
      const b = el('button', { type: 'button', className: 'starter' },
        el('span', { className: 'starter-title', textContent: st.title }), el('span', { className: 'starter-text', textContent: st.prompt }));
      b.onclick = () => {
        if (abort) return;
        if (connected) send(st.prompt); else { $('input').value = st.prompt; $('input').focus(); }
      };
      grid.append(b);
    });
    e.append(grid);
    box.append(e);
  }
  current.messages.forEach(m => box.append(msgEl(m)));
  box.scrollTop = box.scrollHeight;
}

function msgEl(m) {
  const d = el('div', { className: 'msg ' + m.role });
  d.innerHTML = `<div class="avatar" aria-hidden="true">${m.role === 'user' ? 'You' : 'AI'}</div><div class="msg-body"><div class="msg-role">${m.role === 'user' ? 'You' : 'Assistant'}</div><div class="msg-extra"></div><div class="msg-text"></div></div>`;
  fill(d, m);
  return d;
}
function fill(d, m) {
  const extra = d.querySelector('.msg-extra'), text = d.querySelector('.msg-text');
  extra.replaceChildren();
  if (m.thinking) {
    const det = el('details', { className: 'reasoning', innerHTML: '<summary>Reasoning</summary><div></div>' });
    det.querySelector('div').textContent = m.thinking;
    extra.append(det);
  }
  if (m.sources && m.sources.length) {
    const det = el('details', { className: 'reasoning', innerHTML: '<summary></summary><div></div>' });
    det.querySelector('summary').textContent = `Retrieved sources (${m.sources.length})`;
    det.querySelector('div').textContent = m.sources.map(s => `[${s.n}] similarity ${s.score}  ${clip(s.text, 160)}`).join('\n');
    extra.append(det);
  }
  if (m.role === 'user') text.textContent = m.content;
  else if (m.content) text.innerHTML = fmt(m.content);
  else if (pending.has(m) && !m.error) {
    text.innerHTML = '<span class="typing" aria-label="Generating"><i></i><i></i><i></i></span><span class="status-text"></span>';
    text.querySelector('.status-text').textContent = m.status || '';
  }
  else text.replaceChildren();
  if (m.error) { const e = el('div', { className: 'error', textContent: m.error }); e.setAttribute('role', 'alert'); extra.append(e); }
}

$('msgs').addEventListener('click', e => {
  const b = e.target.closest('.copy'); if (!b) return;
  navigator.clipboard.writeText(b.closest('.code').querySelector('code').textContent).then(() => {
    b.lastChild.textContent = 'Copied';
    setTimeout(() => { b.lastChild.textContent = 'Copy'; }, 1500);
  });
});

/* ---------- database context for the model ---------- */
/* ---------- Live database + retrieval-augmented generation (RAG) ---------- */
// Pipeline: ingest every record from the REST API -> one text chunk per record -> embed with the local
// embedding model -> keep the vectors in IndexedDB. At question time: embed the question, take the
// top-K records by cosine similarity, put them in the prompt, and let the chat model answer from them.
const LIVE_FIELDS = ['name', 'films', 'tvShows', 'videoGames', 'parkAttractions', 'allies', 'enemies'];
const LIVE_ROWS = 25;
const RAG = { chunk: 500, batch: 32, topK: 10, docMax: 450, hybrid: true, siblings: 3 };   // hybrid = dense vectors + BM25 keywords, fused by rank
const asArray = v => (Array.isArray(v) ? v : v ? [v] : []);
const host = d => new URL(d.live ? d.live.base : d.url).host;
const abortError = () => new DOMException('Aborted', 'AbortError');
const raceAbort = (p, signal) => new Promise((res, rej) => {
  if (signal.aborted) return rej(abortError());
  signal.addEventListener('abort', () => rej(abortError()), { once: true });
  p.then(res, rej);
});

async function liveGet(d, params, signal) {
  const url = d.live.base + '?' + new URLSearchParams(params);
  let r;
  try { r = await fetch(url, { signal }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Error(`Could not reach the live database (${host(d)}). Check your connection and try again.`); }
  if (!r.ok) throw new Error(`The live database returned an error (${r.status}).`);
  return { url, json: await r.json() };
}
async function liveTotal(d, signal) {            // pageSize=1 makes totalPages equal the exact record count
  const { json } = await liveGet(d, { pageSize: 1 }, signal);
  return json.info ? json.info.totalPages : 0;
}
const liveCell = v => { const l = asArray(v); const t = l.slice(0, 4).join('; ') + (l.length > 4 ? `; +${l.length - 4} more` : ''); return t.length > 110 ? t.slice(0, 107) + '...' : t; };
const liveTable = rows => ({ name: 'characters', columns: LIVE_FIELDS, rows: rows.map(r => LIVE_FIELDS.map(k => (k === 'name' ? r.name : liveCell(r[k])))) });
const tableEl = t => {
  const table = el('table', { className: 'data-table' });
  table.append(el('thead', {}, el('tr', {}, ...t.columns.map(c => el('th', { textContent: c })))),
    el('tbody', {}, ...t.rows.map(r => el('tr', {}, ...r.map(v => el('td', { textContent: String(v) }))))));
  return table;
};

/* embeddings */
let embedModel = null;
const isNomic = () => /nomic/i.test(embedModel || '');
const docPrefix = t => (isNomic() ? 'search_document: ' : '') + t;      // nomic-embed expects task prefixes
const queryPrefix = t => (isNomic() ? 'search_query: ' : '') + t;
function normalize(v) {
  let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
async function embed(texts, signal) {
  const r = await api('/api/embed', { method: 'POST', signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: embedModel, input: texts, keep_alive: KEEP_ALIVE }) });
  return (await r.json()).embeddings.map(v => normalize(Float32Array.from(v)));
}

/* vector store (IndexedDB): one meta record plus fixed-size chunks, so an interrupted build can resume */
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('rag-indexes', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const idbGet = async k => { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
const idbPut = async (k, v) => { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); };

/* ingestion */
async function fetchCorpus(d, signal, onProgress) {
  if (!d.live) return fetchLinkRecords(d.url, signal, onProgress, LINK_MAX_RECORDS);
  const first = await liveGet(d, { page: 1, pageSize: 200 }, signal);
  const pages = first.json.info.totalPages, out = new Array(pages);
  out[0] = asArray(first.json.data);
  let next = 2, done = out[0].length;
  const worker = async () => {
    while (next <= pages) {
      const p = next++, r = await liveGet(d, { page: p, pageSize: 200 }, signal);
      out[p - 1] = asArray(r.json.data); done += out[p - 1].length; onProgress(done);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out.flat();
}

/* index lifecycle */
const rag = { state: new Map(), jobs: new Map(), loaded: new Map(), listeners: new Set() };
const ragKey = (d, k) => `${d.id}|${embedModel}|v2|${k}`;
function setRag(d, patch) {
  const st = { ...(rag.state.get(d.id) || {}), ...patch };
  rag.state.set(d.id, st);
  rag.listeners.forEach(f => f(d, st));
  ragUi();
}
async function refreshRag(d) {
  if (rag.jobs.has(d.id)) return;
  if (!embedModel) return setRag(d, { status: 'noembed' });
  let meta = null;
  try { meta = await idbGet(ragKey(d, 'meta')); } catch { /* storage unavailable */ }
  if (meta && meta.complete) setRag(d, { status: 'ready', count: meta.total, builtAt: meta.builtAt, error: '' });
  else if (meta && meta.chunks) setRag(d, { status: 'partial', done: meta.chunks * RAG.chunk, total: meta.total });
  else setRag(d, { status: 'none' });
}
async function loadIndex(d) {
  if (rag.loaded.has(d.id)) return rag.loaded.get(d.id);
  const meta = await idbGet(ragKey(d, 'meta'));
  if (!meta || !meta.complete) return null;
  const docs = [], vecs = new Float32Array(meta.total * meta.dim), rec = new Uint32Array(meta.total);
  let off = 0, n = 0;
  for (let i = 0; i < meta.chunks; i++) {
    const c = await idbGet(ragKey(d, 'c' + i));
    docs.push(...c.docs); vecs.set(c.vecs, off); rec.set(c.rec, n); off += c.vecs.length; n += c.docs.length;
  }
  const recChunks = new Map();
  rec.forEach((r, i) => { const l = recChunks.get(r); if (l) l.push(i); else recChunks.set(r, [i]); });
  const idx = { docs, vecs, rec, recChunks, lex: RAGCORE.buildLexical(docs), dim: meta.dim, total: meta.total, records: meta.records };
  rag.loaded.set(d.id, idx);
  return idx;
}
function startBuild(d) {
  if (rag.jobs.has(d.id)) return rag.jobs.get(d.id);
  if (!embedModel) throw new Error('No embedding model found. Run "ollama pull nomic-embed-text" and reload.');
  const ctl = new AbortController(), sig = ctl.signal, job = { ctl, promise: null };
  rag.jobs.set(d.id, job);
  setRag(d, { status: 'building', phase: 'download', done: 0, total: 0, error: '' });
  const run = async () => {
    const records = await fetchCorpus(d, sig, n => setRag(d, { phase: 'download', done: n }));
    const docs = [], recIds = [];
    const chunker = d.live ? RAGCORE.recordChunks : RAGCORE.objectChunks;
    records.forEach((c, ri) => chunker(c).forEach(t => { docs.push(t); recIds.push(ri); }));
    let meta = await idbGet(ragKey(d, 'meta'));
    if (!meta || meta.total !== docs.length || meta.complete) meta = { total: docs.length, records: records.length, chunks: 0, complete: false, model: embedModel, dim: 0 };
    let dim = meta.dim;
    for (let s = meta.chunks * RAG.chunk; s < docs.length; s += RAG.chunk) {
      const slice = docs.slice(s, s + RAG.chunk);
      let vecs = null;
      for (let b = 0; b < slice.length; b += RAG.batch) {
        const out = await embed(slice.slice(b, b + RAG.batch).map(docPrefix), sig);
        if (!dim) dim = out[0].length;
        if (!vecs) vecs = new Float32Array(slice.length * dim);
        out.forEach((v, i) => vecs.set(v, (b + i) * dim));
        setRag(d, { phase: 'embed', done: s + b + out.length, total: docs.length });
      }
      await idbPut(ragKey(d, 'c' + meta.chunks), { docs: slice, vecs, rec: Uint32Array.from(recIds.slice(s, s + RAG.chunk)) });
      meta.chunks++; meta.dim = dim;
      await idbPut(ragKey(d, 'meta'), meta);
    }
    meta.complete = true; meta.builtAt = Date.now();
    await idbPut(ragKey(d, 'meta'), meta);
    rag.loaded.delete(d.id);
    await loadIndex(d);
  };
  job.promise = run().then(
    () => { rag.jobs.delete(d.id); return refreshRag(d); },
    async e => { rag.jobs.delete(d.id); await refreshRag(d); if (e.name !== 'AbortError') setRag(d, { error: e.message }); throw e; });
  job.promise.catch(() => {});                   // a build started from the button has no awaiting caller
  return job;
}
async function ensureIndex(d, signal, status) {
  const have = await loadIndex(d).catch(() => null);
  if (have) return have;
  const job = startBuild(d);
  const listener = (dd, st) => {
    if (dd.id !== d.id || st.status !== 'building') return;
    status(st.phase === 'download' ? `Building the search index (first time only): downloading records, ${st.done} so far...`
      : `Building the search index (first time only): embedding ${st.done} of ${st.total} records (${Math.round(100 * st.done / st.total)}%)...`);
  };
  rag.listeners.add(listener);
  try { await raceAbort(job.promise, signal); } finally { rag.listeners.delete(listener); }
  return loadIndex(d);
}
function ragUi() {
  const d = activeDb();
  const st = rag.state.get(d.id) || { status: 'unknown' }, pct = st.total ? Math.round(100 * (st.done || 0) / st.total) : 0;
  let text = '', btn = '';
  if (st.status === 'unknown') text = 'Checking search index...';
  else if (st.status === 'noembed') text = 'No embedding model found. Run: ollama pull nomic-embed-text';
  else if (st.status === 'none') { text = 'Search index not built'; btn = 'Build index'; }
  else if (st.status === 'partial') { text = `Search index partly built (${pct}%)`; btn = 'Resume'; }
  else if (st.status === 'building') { text = st.phase === 'download' ? `Indexing: downloading records (${st.done})` : `Indexing: ${pct}% (${st.done} of ${st.total})`; btn = 'Cancel'; }
  else if (st.status === 'ready') { text = `Search index ready: ${st.count} records`; btn = 'Rebuild'; }
  if (st.error) text += `. ${st.error}`;
  $('ragText').textContent = text;
  $('ragBar').classList.toggle('bad', !!st.error || st.status === 'noembed');
  $('ragBtn').textContent = btn; $('ragBtn').hidden = !btn;
}
$('ragBtn').onclick = async () => {
  const d = activeDb();
  const st = rag.state.get(d.id) || {};
  if (st.status === 'building') return rag.jobs.get(d.id).ctl.abort();
  if (st.status === 'ready') {
    if (!confirm('Rebuild the search index? This re-downloads and re-embeds every record (a few minutes).')) return;
    rag.loaded.delete(d.id); await idbPut(ragKey(d, 'meta'), null);
  }
  try { startBuild(d); } catch (e) { setRag(d, { error: e.message }); }
};

/* retrieval */
async function ragSection(d, c, question, ctl, status, sources) {
  const sig = ctl.signal;
  const idx = await ensureIndex(d, sig, status);
  status('Searching the vector index...');
  const prev = c.messages.slice(0, -2).filter(m => m.role === 'user' && m.content).slice(-1)[0];
  const q = prev && question.trim().split(/\s+/).length <= 6 ? `${prev.content} ${question}` : question;   // short follow-ups borrow the last question
  const [qv] = await embed([queryPrefix(q)], sig);
  const hits = RAGCORE.search({ vecs: idx.vecs, dim: idx.dim, qv, rec: idx.rec, lex: idx.lex, query: q, hybrid: RAG.hybrid, k: RAG.topK });
  // Best chunk per record; for the top few records add their other chunks so long lists stay complete.
  const texts = hits.map((h, r) => (r < RAG.siblings ? idx.recChunks.get(h.rec).slice(0, 3).map(i => idx.docs[i]).join(' ') : idx.docs[h.chunk]));
  hits.forEach((h, r) => sources.push({ n: r + 1, score: +h.cosine.toFixed(3), text: texts[r] }));
  return `\nRetrieved context from database "${d.name}" (${d.engine}, ${host(d)}). Its search index holds ${idx.records} records. These are the ${hits.length} records that best match the question (hybrid vector and keyword search); other matching records may exist that are not shown.\n` +
    hits.map((h, r) => `[${r + 1}] ${clip(texts[r], RAG.docMax * (r < RAG.siblings ? 2 : 1))}`).join('\n');
}
function renderLiveBlock(d, body) {
  if (!d.live) return renderLinkBlock(d, body);
  const meta = el('span', { textContent: 'loading...' });
  const holder = el('div', { className: 'data-scroll' }, el('div', { className: 'list-empty', textContent: `Loading from ${host(d)}...` }));
  body.append(el('div', { className: 'data-block' }, el('h3', { textContent: 'characters' }, meta), holder));
  Promise.all([liveGet(d, { pageSize: LIVE_ROWS }), liveTotal(d)]).then(([page, total]) => {
    const t = liveTable(asArray(page.json.data));
    holder.replaceChildren(tableEl(t));
    meta.textContent = `live from ${host(d)} - showing ${t.rows.length} of ${total} characters`;
  }).catch(e => { holder.replaceChildren(el('div', { className: 'list-empty', textContent: e.message })); meta.textContent = ''; });
}

async function systemPrompt(c, question, ctl, status, trace) {
  const d = dbOf(c), section = await ragSection(d, c, question, ctl, status, trace);
  return [
    d.live
      ? `You are an assistant that answers questions about Disney characters. You have exactly one database: "${d.name}" (${d.engine}). Today is ${todayIso()}.`
      : `You are a data assistant. You have exactly one database: "${d.name}" (${d.engine}, from ${host(d)}). Today is ${todayIso()}.`,
    `Answer using ONLY the retrieved records below, never general knowledge. Put a citation like [1] after every claim, and inside every table row. Briefly say which fields you used. If the question is not about ${d.live ? 'Disney characters' : 'this database'} (for example geography, maths or general trivia), reply only that this database cannot answer it, give no answer to the question itself, and do not cite. If the records do not contain the answer, say so plainly and never invent facts. The records may not be the complete list, so say when more may exist. Use markdown tables for tabular results. Be concise.`,
    section,
  ].join('\n');
}

/* ---------- sending ---------- */
const SCOPE_SYSTEM = 'You classify questions for a database of Disney characters (their films, TV shows, video games, park attractions, allies, enemies; also questions about the database itself such as its size or fields). Reply YES if the latest user message could be answered from that database, including any request about a named person, character, film, show or game that might be Disney-related, and short follow-ups like "which of them are villains". Reply NO only if it is clearly general knowledge unrelated to Disney (geography, maths, science, coding, writing tasks, current events). Examples: "Tell me about Mickey Mouse." YES. "Who is Elsa?" YES. "How many characters are there?" YES. "What is the capital of France?" NO. "Write a haiku about autumn" NO. "What is 12 times 9?" NO. Reply with exactly one word: YES or NO.';
async function inScope(text, history, signal) {
  try {
    const model = $('model').value, recent = history.slice(-4).map(m => `${m.role}: ${clip(m.content, 300)}`).join('\n');
    const user = `${recent ? 'Conversation so far:\n' + recent + '\n\n' : ''}Latest user message: ${text}`;
    const options = { temperature: 0, seed: 7, num_ctx: NUM_CTX, num_predict: 4 };
    const qwen = /qwen3/i.test(model);
    const r = await (await api(qwen ? '/api/generate' : '/api/chat', { method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify(qwen
        ? { model, stream: false, raw: true, keep_alive: KEEP_ALIVE, options, prompt: `<|im_start|>system\n${SCOPE_SYSTEM}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n` }
        : { model, stream: false, think: false, keep_alive: KEEP_ALIVE, options, messages: [{ role: 'system', content: SCOPE_SYSTEM }, { role: 'user', content: user }] }) })).json();
    return !/^\s*no\b/i.test(qwen ? r.response : (r.message && r.message.content) || '');
  } catch (e) { if (e.name === 'AbortError') throw e; return true; }   // if the check fails, fall through to the normal answer
}

async function send(text) {
  const c = current;
  c.messages.push({ role: 'user', content: text });
  if (c.messages.length === 1) c.title = text.replace(/\s+/g, ' ').slice(0, 48);
  const reply = { role: 'assistant', content: '' };
  pending.add(reply);
  c.messages.push(reply);
  if (!isQuick(c)) saved = [c, ...saved.filter(x => x !== c)];
  render();
  const node = $('msgs').lastChild;
  const scroll = () => { const b = $('msgs'); b.scrollTop = b.scrollHeight; };

  abort = new AbortController();
  const btn = $('send'); btn.textContent = 'Stop'; btn.disabled = false;
  try {
    const history = c.messages.slice(0, -1).filter(m => m.content).map(({ role, content }) => ({ role, content }));
    reply.sources = [];
    const d = dbOf(c);
    if (d.live && !(await inScope(text, history, abort.signal))) {   // scope gate: refuse before retrieval and generation
      reply.content = `That question is outside this database. ${d.name} only covers Disney characters: their films, TV shows, video games, park attractions, allies and enemies. Ask about one of those.`;
      throw Object.assign(new Error('scoped'), { scoped: true });
    }
    const sys = await systemPrompt(c, text, abort, st => { reply.status = st; if (current === c) fill(node, reply); }, reply.sources);
    reply.status = '';
    const r = await api('/api/chat', {
      method: 'POST', signal: abort.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: $('model').value, stream: true, messages: [{ role: 'system', content: sys }, ...history],
        keep_alive: KEEP_ALIVE,
        // Low temperature and a fixed seed for answers grounded in data, so the same question gives the same, faithful answer.
        options: { num_ctx: NUM_CTX, temperature: 0.1, seed: 7 } }),
    });
    const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
        const j = JSON.parse(line);
        if (j.error) throw new Error(j.error);
        if (j.message?.content) reply.content += j.message.content;
        if (j.message?.thinking) reply.thinking = (reply.thinking || '') + j.message.thinking;
        if (current === c) { fill(node, reply); scroll(); }
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError' && !e.scoped) reply.error = e.message || 'The request failed.';
  }
  pending.delete(reply);
  if (reply.sources && !reply.sources.length) delete reply.sources;
  abort = null; btn.textContent = 'Send'; updateSend();
  if (!reply.content && !reply.thinking && !reply.error) c.messages.pop();
  if (!isQuick(c)) persist();
  if (current === c) render();
}

/* ---------- Linked databases: add another database from a link ---------- */
const LINK_MAX_RECORDS = 20000, LINK_MAX_PAGES = 400;
function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = first.includes('\t') && !first.includes(',') ? '\t' : ',';
  const rows = []; let row = [], f = '', q = false;
  const endRow = () => { row.push(f); f = ''; if (row.some(c => c.trim() !== '')) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else f += ch;
  }
  endRow();
  return rows;
}
const NEXT_PATHS = [['info', 'nextPage'], ['next'], ['nextPage'], ['next_page'], ['links', 'next'], ['paging', 'next'], ['meta', 'next'], ['pagination', 'next']];
const dig = (o, path) => path.reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
function recordsFromJson(j) {
  if (Array.isArray(j)) return j;
  if (j && typeof j === 'object') {
    for (const k of ['data', 'results', 'items', 'records', 'rows', 'entries', 'content']) if (Array.isArray(j[k])) return j[k];
    const lists = Object.values(j).filter(v => Array.isArray(v) && v.length && typeof v[0] === 'object').sort((a, b) => b.length - a.length);
    if (lists.length) return lists[0];
  }
  return [];
}
async function fetchLinkPage(url, signal) {
  let r;
  try { r = await fetch(url, { signal }); }
  catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('The browser could not read that link. The address may be wrong, or the server does not allow requests from this page (CORS). Only https links and localhost links can be read.');
  }
  if (!r.ok) throw new Error(`The link returned an error (${r.status}).`);
  const t = (await r.text()).trim();
  let records, kind, next = null;
  if (t.startsWith('{') || t.startsWith('[')) {
    let j; try { j = JSON.parse(t); } catch { throw new Error('The link looks like JSON but could not be parsed.'); }
    kind = 'JSON'; records = recordsFromJson(j);
    for (const p of NEXT_PATHS) { const v = dig(j, p); if (typeof v === 'string' && v) { next = v; break; } }
  } else {
    const rows = parseCsv(t);
    if (rows.length < 2) throw new Error('The link did not return JSON, or a CSV with a header row and data.');
    kind = 'CSV';
    const cols = rows[0].map((c, i) => c.trim() || `column${i + 1}`);
    records = rows.slice(1).map(row => Object.fromEntries(cols.map((c, i) => [c, (row[i] || '').trim()])));
  }
  records = records.map(x => (x && typeof x === 'object' && !Array.isArray(x) ? x : { value: x }));
  if (next) {
    try { const u = new URL(next, url); if (u.protocol === 'http:' && new URL(url).protocol === 'https:') u.protocol = 'https:'; next = u.href; } catch { next = null; }
  }
  return { records, kind, next };
}
async function fetchLinkRecords(url, signal, onProgress, max) {   // follows "next page" links when the API provides them
  const out = [], seen = new Set();
  let next = url, pages = 0;
  while (next && !seen.has(next) && pages < LINK_MAX_PAGES && out.length < max) {
    seen.add(next); pages++;
    const page = await fetchLinkPage(next, signal);
    out.push(...page.records);
    if (onProgress) onProgress(out.length);
    next = page.next;
  }
  return out.slice(0, max);
}
function checkLinkUrl(raw) {
  let u; try { u = new URL(raw.trim()); } catch { throw new Error('Enter a full link, for example https://api.example.com/items'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Use an https link.');
  if (u.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error('Use an https link. Plain http links are blocked by the browser.');
  if (u.username || u.password) throw new Error('The link contains a username or password. Remove it: credentials must not be stored here.');
  if (/(^|[?&])(api[-_]?key|key|token|access[-_]?token|secret|password|passwd|auth|signature|sig)=/i.test(u.search))
    throw new Error('The link appears to contain a key or token. Use a link without credentials: it would be stored in this browser and in data/databases.json.');
  return u.href;
}
function defaultName(url) {
  const u = new URL(url), part = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
  const n = decodeURIComponent(part).replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').trim() || u.hostname;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

const addDlg = $('addDbDialog'), ad = { probe: null };
function adReset() {
  ad.probe = null; $('adResult').replaceChildren(); $('adError').textContent = ''; $('adNext').textContent = 'Check link';
}
function openAddDb() {
  for (const id of ['adUrl', 'adName', 'adDesc']) $(id).value = '';
  adReset(); addDlg.showModal(); $('adUrl').focus();
}
$('adUrl').addEventListener('input', adReset);
$('adUrl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('adNext').click(); } });
$('adCancel').onclick = $('adClose').onclick = () => addDlg.close();
$('adNext').onclick = async () => {
  const err = $('adError'), btn = $('adNext');
  err.textContent = '';
  if (!ad.probe) {                                        // step 1: check the link and show what was found
    try {
      const url = checkLinkUrl($('adUrl').value);
      if (customDatabases.some(d => d.url === url)) throw new Error('That link has already been added.');
      btn.disabled = true; btn.textContent = 'Checking...';
      const page = await fetchLinkPage(url);
      if (!page.records.length) throw new Error('No records were found at that link. It should return a list of objects (JSON) or a CSV with a header row.');
      const fields = [...new Set(page.records.slice(0, 50).flatMap(r => Object.keys(r)))];
      ad.probe = { url, kind: page.kind, count: page.records.length, more: !!page.next, fields };
      const box = el('div', { className: 'link-result' });
      box.append(el('div', {}, el('b', { textContent: `Found ${page.kind} data: ` }),
        `${page.records.length} record${page.records.length === 1 ? '' : 's'} on the first page${page.next ? ', and more pages follow' : ''}.`));
      box.append(el('div', { textContent: `Fields: ${clip(fields.slice(0, 14).join(', '), 200)}` }));
      box.append(el('code', { textContent: clip(JSON.stringify(page.records[0]), 260) }));
      box.append(el('div', { textContent: 'Indexing runs on this computer the first time you ask a question, at roughly 2,000 records per minute.' }));
      $('adResult').replaceChildren(box);
      if (!$('adName').value.trim()) $('adName').value = defaultName(url);
      btn.textContent = 'Add database';
    } catch (e) { err.textContent = e.message; btn.textContent = 'Check link'; }
    finally { btn.disabled = false; }
    return;
  }
  const url = ad.probe.url;                               // step 2: add it
  const d = {
    id: 'u-' + uid().slice(0, 8), name: $('adName').value.trim() || defaultName(url), engine: `${ad.probe.kind} link`, url, custom: true,
    description: $('adDesc').value.trim() || `Records loaded from ${new URL(url).host}.`, fields: ad.probe.fields.slice(0, 20), added: Date.now(),
  };
  customDatabases.push(d); persist();
  addDlg.close();
  newChat(d.id);
};
$('addDbBtn').onclick = openAddDb;

const idbDel = async k => { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); };
async function removeDb(d) {
  if (!confirm(`Remove "${d.name}"? Chats that use it will switch to ${BUILTIN.name}, and its saved search index is deleted.`)) return;
  if (rag.jobs.has(d.id)) rag.jobs.get(d.id).ctl.abort();
  try {
    const meta = await idbGet(ragKey(d, 'meta'));
    if (meta) { for (let i = 0; i < (meta.chunks || 0); i++) await idbDel(ragKey(d, 'c' + i)); await idbDel(ragKey(d, 'meta')); }
  } catch { /* storage unavailable */ }
  rag.loaded.delete(d.id); rag.state.delete(d.id);
  customDatabases = customDatabases.filter(x => x !== d);
  [...saved, ...quick].forEach(c => { if (c.dbId === d.id) c.dbId = BUILTIN.id; });
  persist(); render();
}
$('removeDb').onclick = () => { const d = activeDb(); if (d.custom) removeDb(d); };
$('dbSelect').onchange = e => { if (current.messages.length) newChat(e.target.value); else { current.dbId = e.target.value; render(); } };

function setDbMeta(d) {
  $('dbMeta').textContent = d.live ? (d.total ? `${d.total.toLocaleString('en-GB')} characters, live from ${host(d)}` : `live from ${host(d)}`) : `${d.engine} from ${host(d)}`;
}
function renderDbBar() {
  const d = activeDb(), all = databases(), sel = $('dbSelect');
  $('dbName').hidden = all.length > 1; $('dbName').textContent = d.name;
  sel.hidden = all.length === 1;
  if (all.length > 1) { sel.replaceChildren(...all.map(x => el('option', { value: x.id, textContent: x.name }))); sel.value = d.id; }
  $('dbTag').textContent = all.length === 1 ? 'Only data source' : `${all.length} databases`;
  $('removeDb').hidden = !d.custom;
  setDbMeta(d);
  if (d.live && !d.total && !d.totalPending) { d.totalPending = true; liveTotal(d).then(n => { d.total = n; if (activeDb() === d) setDbMeta(d); }).catch(() => {}); }
  if (!rag.state.has(d.id)) refreshRag(d);
  ragUi();
}
function renderLinkBlock(d, body) {
  const meta = el('span', { textContent: 'loading...' });
  const holder = el('div', { className: 'data-scroll' }, el('div', { className: 'list-empty', textContent: `Loading from ${host(d)}...` }));
  body.append(el('div', { className: 'data-block' }, el('h3', { textContent: 'records' }, meta), holder));
  fetchLinkRecords(d.url, undefined, null, LIVE_ROWS).then(recs => {
    const cols = [...new Set(recs.flatMap(r => Object.keys(r)))].slice(0, 8);
    const cellText = v => (v == null ? '' : clip(typeof v === 'object' ? JSON.stringify(v) : String(v), 80));
    holder.replaceChildren(tableEl({ columns: cols, rows: recs.map(r => cols.map(c => cellText(r[c]))) }));
    meta.textContent = `from ${host(d)} - first ${recs.length} records`;
  }).catch(e => { holder.replaceChildren(el('div', { className: 'list-empty', textContent: e.message })); meta.textContent = ''; });
}

/* ---------- Browse data dialog ---------- */
$('viewData').onclick = () => {
  const d = activeDb();
  $('ddTitle').textContent = d.name;
  $('ddSub').textContent = `${d.engine}  -  ${host(d)}${databases().length === 1 ? '  -  the only database in this app' : ''}`;
  const body = $('ddBody'); body.replaceChildren();
  renderLiveBlock(d, body);
  $('dataDialog').showModal();
};
$('ddClose').onclick = () => $('dataDialog').close();

/* ---------- AI Smart Prompting ---------- */
const REFINE_SYSTEM = [
  "You rewrite a user's rough draft into a clearer prompt for an AI assistant.",
  'Rules:',
  "- Preserve the user's intent exactly. Do not add goals, facts, names or requirements that are not in the draft or the conversation.",
  '- Use the conversation to resolve vague references (them, it, that, the report, the numbers) by naming what they refer to, and carry forward only the details that matter for this request.',
  '- If the draft asks to change, shorten or restyle something the assistant already produced, name that earlier output as the thing to revise, say to keep its structure and content, and state the requested change.',
  '- Keep it as short as the task allows: one to three sentences for most requests.',
  '- Write it as the user speaking to the assistant. Do not answer the request. Do not explain your changes.',
  '- Reply in the same language as the draft.',
  '- Start with a capital letter and write complete sentences.',
  '- Output ONLY the rewritten prompt, with no quotes, labels or preamble. If the draft is already clear and specific, return it unchanged.',
].join('\n');
const REFINE_TIMEOUT_MS = 90000;
// One context size and keep-alive for every call: changing either makes Ollama reload the model (10-25 s).
const NUM_CTX = 16384, KEEP_ALIVE = '30m';
const clip = (t, n) => (t.length > n ? t.slice(0, n) + ' ...[truncated]' : t);

function conversationContext(c) {
  return c.messages.filter(m => m.content).slice(-6)
    .map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${clip(m.content, 600)}`).join('\n\n');
}
function cleanRewrite(t) {
  t = String(t || '');
  const i = t.lastIndexOf('</think>');
  if (i >= 0) t = t.slice(i + 8);                       // some models put their reasoning in the reply
  else if (/^\s*<think>/i.test(t)) return '';           // reasoning never finished, so there is no answer
  t = t.replace(/\/no_think/g, '').trim();
  t = t.replace(/^(rewritten|refined|improved|suggested)?\s*prompt\s*:\s*/i, '').trim();
  t = t.replace(/^["'`\u201c\u2018]+|["'`\u201d\u2019]+$/g, '').trim();
  return t;
}

function setRefineUi() {
  const b = $('refine');
  b.classList.toggle('busy', refine.busy);
  $('refineLabel').textContent = refine.busy ? 'Refining\u2026' : 'Refine';
  b.setAttribute('aria-busy', String(refine.busy));
  b.disabled = refine.busy || !!abort || !connected || !$('input').value.trim();
  $('refineUndo').hidden = refine.undo === null;
}
function showSuggestion(text, note, streaming) {
  refine.view = text ? { text, streaming: !!streaming } : { note };
  $('suggestion').classList.toggle('note', !text);
  $('suggestionTitle').textContent = text ? 'Suggested prompt' : 'Smart Prompting';
  $('suggestionText').textContent = text || note;
  $('sugAccept').hidden = !text || !!streaming;
  $('suggestion').hidden = false;
  $('input').focus();
}
function hideSuggestion() { refine.view = null; $('suggestion').hidden = true; }
function cancelRefine() {
  refine.token++;
  if (refine.ctl) refine.ctl.abort();
  refine.busy = false; refine.ctl = null; setRefineUi();
}
function resetRefine() { cancelRefine(); hideSuggestion(); refine.undo = null; setRefineUi(); }

// Qwen3 reasons before answering, which costs most of the wait. Starting the reply after an empty
// think block skips that phase. Other models use the normal chat endpoint.
function refineRequest(model, user) {
  const options = { temperature: 0.2, num_ctx: NUM_CTX, num_predict: 200 };
  if (/qwen3/i.test(model)) {
    const prompt = `<|im_start|>system\n${REFINE_SYSTEM}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`;
    return { path: '/api/generate', pick: j => j.response, body: { model, prompt, raw: true, stream: true, keep_alive: KEEP_ALIVE, options } };
  }
  return { path: '/api/chat', pick: j => j.message && j.message.content,
    body: { model, stream: true, think: false, keep_alive: KEEP_ALIVE, options, messages: [{ role: 'system', content: REFINE_SYSTEM }, { role: 'user', content: user }] } };
}

const warmed = new Set();
function prewarm() {   // load the model into memory ahead of the first request
  const model = $('model').value;
  if (!connected || !model || warmed.has(model)) return;
  warmed.add(model);
  api('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: [], keep_alive: KEEP_ALIVE, options: { num_ctx: NUM_CTX } }) }).catch(() => warmed.delete(model));
}

async function runRefine() {
  const draft = $('input').value.trim();
  if (!draft || refine.busy || abort || !connected) return;
  hideSuggestion();
  const token = ++refine.token, ctl = new AbortController();
  refine.busy = true; refine.ctl = ctl; setRefineUi();
  const timer = setTimeout(() => ctl.abort(), REFINE_TIMEOUT_MS);
  try {
    const model = $('model').value, ctx = conversationContext(current);
    const user = [
      `Context: the assistant answers questions from one database, "${activeDb().name}".`,
      ctx ? `Conversation so far:\n${ctx}` : 'There is no earlier conversation.',
      `Draft to rewrite:\n${draft}`,
    ].filter(Boolean).join('\n\n');
    const req = refineRequest(model, user);
    const r = await api(req.path, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body) });
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '', raw = '';
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      if (token !== refine.token) return;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
        const j = JSON.parse(line);
        if (j.error) throw new Error(j.error);
        raw += req.pick(j) || '';
      }
      const partial = cleanRewrite(raw);
      if (partial) showSuggestion(partial, null, true);   // show the rewrite as it is written
    }
    if (token !== refine.token) return;
    const out = cleanRewrite(raw);
    if (!out) throw new Error('The model did not return a usable suggestion. Try again.');
    if (out.toLowerCase() === draft.toLowerCase()) showSuggestion(null, 'Your prompt is already clear. No changes suggested.');
    else showSuggestion(out);
  } catch (e) {
    if (token === refine.token) {
      showSuggestion(null, e.name === 'AbortError' ? 'Refining took too long. Try again or send your prompt as written.' : e.message);
    }
  } finally {
    clearTimeout(timer);
    if (token === refine.token) { refine.busy = false; refine.ctl = null; setRefineUi(); }
  }
}
function acceptSuggestion() {
  if (!refine.view || !refine.view.text || refine.view.streaming) return;
  const input = $('input');
  refine.undo = input.value;                            // keep the previous wording so Undo can bring it back
  input.value = refine.view.text;
  input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px';
  hideSuggestion(); setRefineUi();
  input.focus(); input.setSelectionRange(input.value.length, input.value.length);
}
function dismissSuggestion() { hideSuggestion(); $('input').focus(); }   // the original draft was never replaced
function undoSuggestion() {
  if (refine.undo === null) return;
  const input = $('input');
  input.value = refine.undo; refine.undo = null;
  input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px';
  setRefineUi(); input.focus();
}
$('refine').onclick = runRefine;
$('refineUndo').onclick = undoSuggestion;
$('sugAccept').onclick = acceptSuggestion;
$('sugDismiss').onclick = dismissSuggestion;
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape' && refine.busy) { e.preventDefault(); e.stopPropagation(); cancelRefine(); return hideSuggestion(); }
  if (!refine.view) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissSuggestion(); }
  else if (e.key === 'Tab' && !e.shiftKey && refine.view.text && !refine.view.streaming && ($('form').contains(document.activeElement) || document.activeElement === document.body)) {
    e.preventDefault(); acceptSuggestion();
  }
}, true);

/* ---------- events ---------- */
$('form').addEventListener('submit', e => {
  e.preventDefault();
  if (abort) return abort.abort();
  const t = $('input').value.trim();
  if (!t || !connected) return;
  resetRefine();
  $('input').value = ''; $('input').style.height = 'auto';
  send(t);
});
$('input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); }
});
$('input').addEventListener('input', e => {
  e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px';
  if (refine.busy) cancelRefine();
  if (refine.view) hideSuggestion();   // the draft changed, so the suggestion is stale
  setRefineUi();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && abort && !document.querySelector('dialog[open]')) abort.abort(); });
$('newChat').onclick = () => newChat();
$('newQuick').onclick = newQuick;
$('menuBtn').onclick = () => document.body.classList.toggle('nav-open');
$('model').onchange = e => { localStorage.setItem('model', e.target.value); prewarm(); };
$('status').onclick = () => {
  if (HOSTED && !connected) {
    const v = prompt('Ollama address on this computer. Start Ollama with OLLAMA_ORIGINS set to this site (see the README).', ollamaBase());
    if (v && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(v.trim())) localStorage.setItem('ollamaUrl', v.trim().replace(/\/$/, ''));
    else if (v) alert('Use an http://localhost address.');
  }
  checkConnection();
};

/* ---------- start ---------- */
(async () => {
  saved = (await loadStore('/chats')).map(({ projectId, ...chat }) => chat);   // chats from the old project layout become ordinary chats
  customDatabases = await loadStore('/databases');
  saved.forEach(c => { if (!databases().some(d => d.id === c.dbId)) c.dbId = BUILTIN.id; });
  await checkConnection();
  newChat();
  setInterval(() => { if (!abort) checkConnection(); }, 20000);
})();
})();
