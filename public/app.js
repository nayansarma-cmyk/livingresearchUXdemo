(() => {
'use strict';
const $ = id => document.getElementById(id);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  del: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  db: svg('<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
};
const SAMPLE = window.SAMPLE;
let customClients = [];      // added by the user, persisted (data/clients.json)
let customDatabases = [];    // added by the user, persisted (data/databases.json)
const allClients = () => [...customClients, ...SAMPLE.clients];
const allDatabases = () => [...SAMPLE.databases, ...customDatabases];
const clientById = id => allClients().find(c => c.id === id);
const dbById = id => allDatabases().find(d => d.id === id);
const projectDbs = p => (p.dbIds || []).map(dbById).filter(Boolean);
const todayIso = () => new Date().toISOString().slice(0, 10);
const fmtDate = iso => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

const STARTERS = [
  { title: 'Summarise', prompt: 'Summarise the key points of a project status update in three bullet points.' },
  { title: 'Draft an email', prompt: 'Draft a short, professional email asking a colleague for a meeting next week.' },
  { title: 'Explain a concept', prompt: 'Explain what an API gateway is, with a simple analogy and a short example.' },
  { title: 'Write code', prompt: 'Write a Python function that removes duplicates from a list while keeping the order.' },
];

let projects = [];       // persisted by the server (data/projects.json)
let saved = [];          // persisted by the server (data/chats.json); chats may carry a projectId
let quick = [];          // held in memory only; never written anywhere
let current = null;
let abort = null;
let connected = false;
const pending = new WeakSet();   // assistant messages still streaming
const refine = { busy: false, ctl: null, token: 0, view: null, undo: null };   // AI Smart Prompting state
const isQuick = c => quick.includes(c);
const projectOf = c => projects.find(p => p.id === c.projectId);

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
async function api(path, opts) {
  const r = await fetch(path, opts);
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
    Promise.all([
      putStore('/chats', saved.filter(c => c.messages.length)),
      putStore('/projects', projects),
      putStore('/clients', customClients),
      putStore('/databases', customDatabases),
    ]).catch(() => setStatus(connected, 'Could not save'));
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
    const lp = current && projectOf(current), ld = lp && projectDbs(lp).find(x => x.live);
    if (ld && !rag.jobs.has(ld.id) && !rag.loaded.has(ld.id)) refreshRag(ld);
  } catch (e) {
    connected = false; setStatus(false, /Cannot reach|Request failed|Failed to fetch/.test(e.message) ? 'Ollama not connected' : e.message);
    if (!sel.options.length) sel.replaceChildren(el('option', { textContent: 'No model available' }));
  }
  updateSend();
}
function setStatus(ok, text) { $('status').className = 'status ' + (ok ? 'ok' : 'bad'); $('statusText').textContent = text; }
function updateSend() {
  $('send').disabled = !abort && !connected; setRefineUi();
  $('input').placeholder = connected ? 'Send a message' : 'Chat is unavailable: connect Ollama to send messages';
}

/* ---------- chat management ---------- */
function newChat(projectId) {
  const c = { id: uid(), title: 'New chat', messages: [] };
  if (projectId) c.projectId = projectId;
  saved.unshift(c); open(c);
}
function newQuick() {
  // A Quick Chat started from inside a project queries the same database, but is still never saved.
  const c = { id: uid(), title: 'New Quick Chat', messages: [] };
  if (current && current.projectId && projectOf(current)) c.projectId = current.projectId;
  quick.unshift(c); open(c);
}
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
function removeProject(p) {
  const n = saved.filter(c => c.projectId === p.id && c.messages.length).length;
  if (!confirm(`Delete project "${p.name}"${n ? ` and its ${n} saved chat${n > 1 ? 's' : ''}` : ''}? This cannot be undone.`)) return;
  projects = projects.filter(x => x !== p);
  saved = saved.filter(c => c.projectId !== p.id);
  quick = quick.filter(c => c.projectId !== p.id);
  persist();
  if (!current || current.projectId === p.id) fallbackOpen(); else render();
}

/* ---------- sidebar ---------- */
function chatRow(c, temp) {
  const row = el('div', { className: 'item' + (temp ? ' temp' : '') + (c === current ? ' active' : '') });
  row.setAttribute('role', 'listitem');
  const p = projectOf(c);
  const openBtn = el('button', { type: 'button', className: 'item-open', textContent: c.title, title: p && temp ? `${c.title} (${p.name})` : c.title });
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
function renderProjects() {
  const box = $('projectList'); box.replaceChildren();
  if (!projects.length) { box.append(el('div', { className: 'list-empty', textContent: 'No projects yet' })); return; }
  projects.forEach(p => {
    const client = clientById(p.clientId), dbs = projectDbs(p);
    const group = el('div', { className: 'project' + (p.collapsed && !(current && current.projectId === p.id) ? ' collapsed' : '') });
    const toggle = el('button', { type: 'button', className: 'project-toggle' });
    toggle.innerHTML = ICON.chev + ICON.folder;
    const label = el('span', {}, el('span', { className: 'project-name', textContent: p.name }),
      el('span', { className: 'project-sub', textContent: `${client ? client.name : 'Unknown client'} / ${dbs.length === 1 ? dbs[0].name : dbs.length + ' databases'}` }));
    toggle.append(label);
    toggle.setAttribute('aria-expanded', String(!group.classList.contains('collapsed')));
    toggle.onclick = () => { p.collapsed = !group.classList.contains('collapsed'); persist(); renderProjects(); };
    const add = el('button', { type: 'button', className: 'icon-btn', innerHTML: ICON.plus, title: 'New chat in this project' });
    add.setAttribute('aria-label', `New chat in ${p.name}`);
    add.onclick = () => { p.collapsed = false; newChat(p.id); };
    const addDb = el('button', { type: 'button', className: 'icon-btn', innerHTML: ICON.db, title: 'Add a database to this project' });
    addDb.setAttribute('aria-label', `Add a database to ${p.name}`);
    addDb.onclick = () => openAddDb(p);
    const del = el('button', { type: 'button', className: 'icon-btn danger', innerHTML: ICON.del, title: 'Delete project' });
    del.setAttribute('aria-label', `Delete project ${p.name}`);
    del.onclick = () => removeProject(p);
    group.append(el('div', { className: 'project-head' }, toggle, add, addDb, del));
    const chats = el('div', { className: 'project-chats', role: 'list' });
    const mine = [...saved.filter(c => c.projectId === p.id), ...quick.filter(c => c.projectId === p.id)]
      .filter(c => c.messages.length || c === current);
    mine.forEach(c => chats.append(chatRow(c, isQuick(c))));
    if (!mine.length) chats.append(el('div', { className: 'list-empty', textContent: 'No chats yet' }));
    group.append(chats);
    box.append(group);
  });
}

/* ---------- main view ---------- */
function render() {
  renderProjects();
  renderChatList($('chatList'), saved.filter(c => !projectOf(c)), false, 'No chats');
  renderChatList($('quickList'), quick, true, 'No Quick Chats');
  $('title').textContent = current.title;
  $('badge').hidden = !isQuick(current);

  const p = projectOf(current), dbs = p ? projectDbs(p) : [];
  const client = p ? (clientById(p.clientId) || { name: 'Unknown client' }) : null;
  renderContext(p, client, dbs);

  const box = $('msgs'); box.replaceChildren();
  if (!current.messages.length) {
    const q = isQuick(current);
    const e = el('div', { className: 'empty' + (q ? ' temp' : '') });
    if (p) {
      e.innerHTML = '<h2></h2><p></p>';
      e.querySelector('h2').textContent = q ? 'Quick Chat' : dbs.length === 1 ? `Ask about ${dbs[0].name}` : 'Ask about this project';
      e.querySelector('p').textContent = (dbs.length === 1 ? `${client.name}. ${dbs[0].description}`
        : `${client.name}. Querying ${dbs.map(d => d.name).join(', ')}.`) + (q ? ' This conversation is never saved.' : '');
    } else {
      e.innerHTML = q
        ? '<h2>Quick Chat</h2><p>This conversation is private to this tab. It is never saved and is deleted when you close or reload the page.</p>'
        : '<h2>How can I help?</h2><p>Ask a question or paste some text. This conversation is saved on this computer.</p>';
    }
    const grid = el('div', { className: 'starters' });
    const starters = !p ? STARTERS : dbs.length === 1 ? dbs[0].starters : [...new Map(dbs.flatMap(d => d.starters.slice(0, 4)).map(x => [x.title, x])).values()].slice(0, 4);
    starters.forEach(st => {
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

function renderContext(p, client, dbs) {
  $('contextBar').hidden = !p;
  if (!p) return;
  $('contextClient').textContent = client.name;
  const chips = $('contextChips'); chips.replaceChildren();
  if (!dbs.length) chips.append(el('span', { className: 'list-empty', textContent: 'No databases. Add one to start querying.' }));
  dbs.forEach(d => {
    const chip = el('span', { className: 'chip', title: `${d.engine}, data as of ${fmtDate(d.refreshed)}` }, d.name);
    if (dbs.length > 1) {
      const x = el('button', { type: 'button', className: 'chip-x', innerHTML: ICON.del, title: 'Remove from project' });
      x.setAttribute('aria-label', `Remove ${d.name} from project`);
      x.onclick = () => { p.dbIds = p.dbIds.filter(id => id !== d.id); persist(); render(); };
      chip.append(x);
    }
    chips.append(chip);
  });
  $('viewData').hidden = !dbs.length;
  const liveDb = dbs.find(x => x.live);
  if (liveDb && !rag.state.has(liveDb.id)) refreshRag(liveDb);
  ragUi();
  const nLive = dbs.filter(d => d.live).length, nSample = dbs.filter(d => !d.custom && !d.live).length;
  $('sampleTag').hidden = !nLive && !nSample;
  $('sampleTag').textContent = nLive && nSample ? 'Live + sample data' : nLive ? 'Live data' : 'Sample data';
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
const cell = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
const csv = t => [t.columns.map(cell).join(','), ...t.rows.map(r => r.map(cell).join(','))].join('\n');
/* ---------- Live database + retrieval-augmented generation (RAG) ---------- */
// Pipeline: ingest every record from the REST API -> one text chunk per record -> embed with the local
// embedding model -> keep the vectors in IndexedDB. At question time: embed the question, take the
// top-K records by cosine similarity, put them in the prompt, and let the chat model answer from them.
const LIVE_FIELDS = ['name', 'films', 'tvShows', 'videoGames', 'parkAttractions', 'allies', 'enemies'];
const LIVE_ROWS = 25;
const RAG = { chunk: 500, batch: 32, topK: 10, docMax: 450 };
const asArray = v => (Array.isArray(v) ? v : v ? [v] : []);
const host = d => new URL(d.live.base).host;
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
const DOC_FIELDS = [['Films', 'films'], ['Short films', 'shortFilms'], ['TV shows', 'tvShows'], ['Video games', 'videoGames'], ['Park attractions', 'parkAttractions'], ['Allies', 'allies'], ['Enemies', 'enemies']];
const recordDoc = c => [`Character: ${c.name}.`, ...DOC_FIELDS.filter(([, k]) => asArray(c[k]).length).map(([l, k]) => `${l}: ${asArray(c[k]).slice(0, 8).join('; ')}.`)].join(' ').slice(0, 700);

/* index lifecycle */
const rag = { state: new Map(), jobs: new Map(), loaded: new Map(), listeners: new Set() };
const ragKey = (d, k) => `${d.id}|${embedModel}|${k}`;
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
  const docs = [], vecs = new Float32Array(meta.total * meta.dim);
  let off = 0;
  for (let i = 0; i < meta.chunks; i++) {
    const c = await idbGet(ragKey(d, 'c' + i));
    docs.push(...c.docs); vecs.set(c.vecs, off); off += c.vecs.length;
  }
  const idx = { docs, vecs, dim: meta.dim, total: meta.total };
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
    const docs = (await fetchCorpus(d, sig, n => setRag(d, { phase: 'download', done: n }))).map(recordDoc);
    let meta = await idbGet(ragKey(d, 'meta'));
    if (!meta || meta.total !== docs.length || meta.complete) meta = { total: docs.length, chunks: 0, complete: false, model: embedModel, dim: 0 };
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
      await idbPut(ragKey(d, 'c' + meta.chunks), { docs: slice, vecs });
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
  const bar = $('ragBar'), p = current && projectOf(current), d = p && projectDbs(p).find(x => x.live);
  bar.hidden = !d;
  if (!d) return;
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
  const p = current && projectOf(current), d = p && projectDbs(p).find(x => x.live); if (!d) return;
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
  const { dim, vecs, docs } = idx, n = docs.length, scores = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; const o = i * dim; for (let j = 0; j < dim; j++) s += vecs[o + j] * qv[j]; scores[i] = s; }
  const top = Array.from({ length: n }, (_, i) => i).sort((a, b) => scores[b] - scores[a]).slice(0, RAG.topK);
  top.forEach((i, r) => sources.push({ n: r + 1, score: +scores[i].toFixed(3), text: docs[i] }));
  return `\nRetrieved context from live database "${d.name}" (${d.engine}, ${host(d)}). Its vector index holds ${idx.total} character records. These are the ${top.length} records most similar to the question, ranked by cosine similarity; other matching records may exist that are not shown.\n` +
    top.map((i, r) => `[${r + 1}] (similarity ${scores[i].toFixed(2)}) ${clip(docs[i], RAG.docMax)}`).join('\n');
}
function renderLiveBlock(d, body) {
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
  const p = projectOf(c), dbs = p ? projectDbs(p) : [], client = p && clientById(p.clientId);
  if (!p || !dbs.length) return null;
  const parts = [];
  for (const d of dbs) {
    if (d.live) parts.push(await ragSection(d, c, question, ctl, status, trace));
    else parts.push(...(d.tables.length
      ? d.tables.map(t => `\nDatabase "${d.name}", table ${t.name} (${t.rows.length} rows)\n${csv(t)}`)
      : [`\nDatabase "${d.name}" has no tables loaded.`]));
  }
  return [
    `You are a data assistant for the project "${p.name}" (client: ${client ? client.name : 'unknown'}). Today is ${todayIso()}.`,
    `You can query ${dbs.length === 1 ? 'one database' : dbs.length + ' databases'}: ${dbs.map(d => `"${d.name}" (${d.engine}, ${d.live ? 'live data' : `data as of ${fmtDate(d.refreshed)}`})`).join('; ')}.`,
    'Answer using ONLY the data below. Briefly state which database, table or query and which fields you used, and show any calculation. If the data cannot answer the question, say so plainly and never invent figures. For retrieved records, answer only from them, cite them like [1], and say when they may not be the complete list. Use markdown tables for tabular results. Be concise.',
    ...parts,
  ].join('\n');
}

/* ---------- sending ---------- */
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
    const sys = await systemPrompt(c, text, abort, st => { reply.status = st; if (current === c) fill(node, reply); }, reply.sources);
    reply.status = '';
    const r = await api('/api/chat', {
      method: 'POST', signal: abort.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: $('model').value, stream: true, messages: sys ? [{ role: 'system', content: sys }, ...history] : history,
        keep_alive: KEEP_ALIVE,
        // Low temperature and a fixed seed for answers grounded in data, so the same question gives the same, faithful answer.
        options: { num_ctx: NUM_CTX, temperature: sys ? 0.1 : 0.3, ...(sys ? { seed: 7 } : {}) } }),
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
    if (e.name !== 'AbortError') reply.error = e.message || 'The request failed.';
  }
  pending.delete(reply);
  if (reply.sources && !reply.sources.length) delete reply.sources;
  abort = null; btn.textContent = 'Send'; updateSend();
  if (!reply.content && !reply.thinking && !reply.error) c.messages.pop();
  if (!isQuick(c)) persist();
  if (current === c) render();
}

/* ---------- CSV parsing (for user-added databases) ---------- */
const MAX_ROWS = 200;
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
const EXAMPLE_CSV = 'account_id,segment,region,monthly_spend,status\nA-101,Enterprise,EMEA,12400,Active\nA-102,Mid-market,AMER,3150,Active\nA-103,Enterprise,APAC,9800,Churn risk\nA-104,SMB,EMEA,640,Active\nA-105,Mid-market,AMER,2750,Paused\nA-106,SMB,APAC,520,Active';
const ENGINES = ['PostgreSQL', 'MySQL', 'SQL Server', 'Azure SQL', 'Oracle', 'Snowflake', 'BigQuery', 'Other'];
const INDUSTRIES = ['Retail', 'Healthcare', 'Financial Services', 'Transport & Logistics', 'Energy & Utilities', 'Public Sector', 'Manufacturing', 'Telecom', 'Other'];
const GENERIC_STARTERS = [
  { title: 'Describe the data', prompt: 'Describe the data available in this database: tables, columns and what each appears to represent.' },
  { title: 'Key figures', prompt: 'Give me the key summary figures from this data in a short table.' },
  { title: 'Top and bottom', prompt: 'What are the top three and bottom three records by the main numeric column?' },
  { title: 'Anything unusual', prompt: 'Point out anything unusual or inconsistent in this data.' },
];

/* ---------- Project wizard (create project / add databases / add client / add database) ---------- */
const wiz = { mode: 'create', step: 'client', clientId: null, dbIds: new Set(), name: '', nameEdited: false, projectId: null, form: {} };
const dlg = $('projectDialog');

function openWizard() {
  Object.assign(wiz, { mode: 'create', step: 'client', clientId: null, dbIds: new Set(), name: '', nameEdited: false, projectId: null, form: {} });
  renderWizard(); dlg.showModal();
}
function openAddDb(p) {
  Object.assign(wiz, { mode: 'add', step: 'db', clientId: p.clientId, dbIds: new Set(), name: '', nameEdited: true, projectId: p.id, form: {} });
  renderWizard(); dlg.showModal();
}
function dbStats(d) {
  if (d.live) return 'Live API, searched with a vector index';
  const rows = d.tables.reduce((n, t) => n + t.rows.length, 0);
  return d.tables.length ? `${d.tables.length} table${d.tables.length > 1 ? 's' : ''}, ${rows} rows` : 'No data loaded';
}
function selectableDbs() {
  const inProject = wiz.mode === 'add' ? new Set((projects.find(p => p.id === wiz.projectId) || {}).dbIds || []) : new Set();
  return allDatabases().filter(d => d.clientId === wiz.clientId && !inProject.has(d.id));
}
function field(label, input, id, help) {
  const f = el('div', { className: 'field' }, el('label', { htmlFor: id, textContent: label }), input);
  if (help) f.append(el('div', { className: 'field-help', textContent: help }));
  return f;
}
function addCard(text, onClick) {
  const b = el('button', { type: 'button', className: 'card card-add', innerHTML: ICON.plus });
  b.append(el('span', { className: 'card-title', textContent: text }));
  b.onclick = onClick;
  return b;
}
function setErr(msg) { const e = $('pdError'); if (e) e.textContent = msg || ''; }

function renderWizard() {
  const addMode = wiz.mode === 'add', proj = addMode && projects.find(p => p.id === wiz.projectId);
  $('pdTitle').textContent = addMode ? `Add databases to ${proj ? proj.name : 'project'}` : 'New project';
  const inClient = wiz.step === 'client' || wiz.step === 'newClient';
  $('pdSteps').replaceChildren(...(addMode ? [] : ['1. Client', '2. Database'].map((t, i) => el((i === 0) === inClient ? 'b' : 'span', { textContent: t }))));
  const body = $('pdBody'); body.replaceChildren();
  $('pdBack').hidden = wiz.step === 'client' || (wiz.step === 'db' && addMode);

  if (wiz.step === 'client') renderClientStep(body);
  else if (wiz.step === 'newClient') renderNewClientStep(body);
  else if (wiz.step === 'db') renderDbStep(body);
  else renderNewDbStep(body);
}

function renderClientStep(body) {
  $('pdNext').textContent = 'Next'; $('pdNext').disabled = !wiz.clientId;
  body.append(el('p', { className: 'dialog-lead', textContent: 'Select a recent client to start a project for, or add a new one.' }));
  const cards = el('div', { className: 'cards', role: 'radiogroup' });
  cards.setAttribute('aria-label', 'Recent clients');
  allClients().forEach(c => {
    const card = el('button', { type: 'button', className: 'card' },
      el('span', { className: 'card-top' }, el('span', { className: 'card-title', textContent: c.name }), el('span', { className: 'tag', textContent: c.industry })),
      el('span', { className: 'card-meta', textContent: c.live ? 'Live public data source' : `Last active ${c.lastActive}` }));
    card.setAttribute('role', 'radio'); card.setAttribute('aria-checked', String(wiz.clientId === c.id));
    card.onclick = () => { if (wiz.clientId !== c.id) { wiz.dbIds = new Set(); wiz.name = ''; wiz.nameEdited = false; } wiz.clientId = c.id; renderWizard(); };
    card.ondblclick = () => { wiz.clientId = c.id; wiz.step = 'db'; renderWizard(); };
    cards.append(card);
  });
  cards.append(addCard('Add new client', () => { wiz.form = {}; wiz.step = 'newClient'; renderWizard(); }));
  body.append(cards);
}

function renderNewClientStep(body) {
  $('pdNext').textContent = 'Add client'; $('pdNext').disabled = false;
  const f = wiz.form;
  body.append(el('p', { className: 'dialog-lead', textContent: 'Add a client. You can attach databases to it in the next step.' }));
  const name = el('input', { id: 'ncName', type: 'text', maxLength: 80, value: f.name || '', placeholder: 'Client name' });
  name.oninput = () => { f.name = name.value; setErr(''); };
  const ind = el('select', { id: 'ncIndustry' }, ...INDUSTRIES.map(i => el('option', { value: i, textContent: i })));
  ind.value = f.industry || INDUSTRIES[0]; f.industry = ind.value; ind.onchange = () => { f.industry = ind.value; };
  body.append(field('Client name', name, 'ncName'), field('Industry', ind, 'ncIndustry'), el('div', { id: 'pdError', className: 'form-error', role: 'alert' }));
  name.focus();
  name.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('pdNext').click(); } };
}

function renderDbStep(body) {
  const client = clientById(wiz.clientId), addMode = wiz.mode === 'add';
  $('pdNext').textContent = addMode ? 'Add to project' : 'Create project';
  $('pdNext').disabled = !wiz.dbIds.size || (!addMode && !wiz.name.trim());
  body.append(el('p', { className: 'dialog-lead', textContent: `Select one or more databases to query for ${client.name}, or add a new one.` }));
  const cards = el('div', { className: 'cards', role: 'group' });
  cards.setAttribute('aria-label', 'Databases');
  const list = selectableDbs();
  list.forEach(d => {
    const card = el('button', { type: 'button', className: 'card' },
      el('span', { className: 'card-top' }, el('span', { className: 'card-title', textContent: d.name }), el('span', { className: 'tag', textContent: d.engine })),
      el('span', { className: 'card-desc', textContent: d.description || 'No description' }),
      el('span', { className: 'card-meta', textContent: d.live ? `${dbStats(d)}  -  live data from ${new URL(d.live.base).host}` : `${dbStats(d)}  -  ${d.custom ? 'added by you' : 'sample data'}  -  refreshed ${fmtDate(d.refreshed)}` }));
    card.setAttribute('role', 'checkbox'); card.setAttribute('aria-checked', String(wiz.dbIds.has(d.id)));
    card.onclick = () => { wiz.dbIds.has(d.id) ? wiz.dbIds.delete(d.id) : wiz.dbIds.add(d.id); autoName(client); renderWizard(); };
    cards.append(card);
  });
  if (!list.length) cards.append(el('div', { className: 'list-empty', textContent: addMode ? 'All of this client\'s databases are already in the project.' : 'This client has no databases yet.' }));
  cards.append(addCard('Add new database', () => { wiz.form = { engine: ENGINES[0] }; wiz.step = 'newDb'; renderWizard(); }));
  body.append(cards);
  if (!addMode) {
    const input = el('input', { id: 'pdName', type: 'text', value: wiz.name, maxLength: 80, placeholder: 'Project name' });
    input.oninput = () => { wiz.name = input.value; wiz.nameEdited = true; $('pdNext').disabled = !wiz.dbIds.size || !wiz.name.trim(); };
    input.onkeydown = e => { if (e.key === 'Enter' && !$('pdNext').disabled) { e.preventDefault(); $('pdNext').click(); } };
    body.append(field('Project name', input, 'pdName'));
  }
}
function autoName(client) {
  if (wiz.nameEdited) return;
  const chosen = [...wiz.dbIds].map(dbById).filter(Boolean);
  wiz.name = !chosen.length ? '' : chosen.length === 1 ? `${client.name} - ${chosen[0].name}` : `${client.name} - ${chosen.length} databases`;
}

function renderNewDbStep(body) {
  const client = clientById(wiz.clientId), f = wiz.form;
  $('pdNext').textContent = 'Add database'; $('pdNext').disabled = false;
  body.append(el('p', { className: 'dialog-lead', textContent: `Add a database for ${client.name}. Paste or upload a CSV to load a table the assistant can query.` }));
  const name = el('input', { id: 'ndName', type: 'text', maxLength: 80, value: f.name || '', placeholder: 'e.g. Customer Accounts' });
  name.oninput = () => { f.name = name.value; setErr(''); };
  const eng = el('select', { id: 'ndEngine' }, ...ENGINES.map(i => el('option', { value: i, textContent: i })));
  eng.value = f.engine || ENGINES[0]; eng.onchange = () => { f.engine = eng.value; };
  const desc = el('input', { id: 'ndDesc', type: 'text', maxLength: 160, value: f.description || '', placeholder: 'What does this database contain? (optional)' });
  desc.oninput = () => { f.description = desc.value; };
  const tname = el('input', { id: 'ndTable', type: 'text', maxLength: 40, value: f.tableName || '', placeholder: 'data' });
  tname.oninput = () => { f.tableName = tname.value; };
  const area = el('textarea', { id: 'ndCsv', rows: 7, spellcheck: false, value: f.csv || '', placeholder: 'column_a,column_b\nvalue,value' });
  area.oninput = () => { f.csv = area.value; setErr(''); };
  const file = el('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv', id: 'ndFile' });
  file.onchange = async () => {
    const fl = file.files[0]; if (!fl) return;
    if (fl.size > 2 * 1024 * 1024) return setErr('That file is larger than 2 MB. Use a smaller extract.');
    f.csv = await fl.text(); area.value = f.csv;
    if (!f.tableName) { f.tableName = fl.name.replace(/\.\w+$/, ''); tname.value = f.tableName; }
    setErr('');
  };
  const example = el('button', { type: 'button', className: 'link-btn', textContent: 'Use example data' });
  example.onclick = () => { f.csv = EXAMPLE_CSV; area.value = EXAMPLE_CSV; if (!f.tableName) { f.tableName = 'accounts'; tname.value = 'accounts'; } };
  body.append(field('Database name', name, 'ndName'),
    el('div', { className: 'field-row' }, field('Engine', eng, 'ndEngine'), field('Description', desc, 'ndDesc')),
    field('Table name', tname, 'ndTable'),
    field('Table data (CSV)', area, 'ndCsv', `First row must be column headers. Only the first ${MAX_ROWS} rows are used. Leave empty to add the database without data.`),
    el('div', { className: 'field-actions' }, file, example),
    el('div', { id: 'pdError', className: 'form-error', role: 'alert' }));
  name.focus();
}

function submitNewClient() {
  const f = wiz.form, name = (f.name || '').trim();
  if (!name) return setErr('Enter a client name.');
  if (allClients().some(c => c.name.toLowerCase() === name.toLowerCase())) return setErr('A client with that name already exists.');
  const c = { id: 'c-' + uid(), name, industry: f.industry || 'Other', lastActive: 'Just added', custom: true };
  customClients.unshift(c); persist();
  wiz.clientId = c.id; wiz.dbIds = new Set(); wiz.step = 'db'; renderWizard();
}

function submitNewDb() {
  const f = wiz.form, name = (f.name || '').trim();
  if (!name) return setErr('Enter a database name.');
  const tables = [];
  if ((f.csv || '').trim()) {
    const parsed = parseCsv(f.csv.trim());
    if (parsed.length < 2) return setErr('The CSV needs a header row and at least one data row.');
    const columns = parsed[0].map(c => c.trim());
    if (columns.some(c => !c) || new Set(columns.map(c => c.toLowerCase())).size !== columns.length) return setErr('Column headers must be non-empty and unique.');
    const rows = parsed.slice(1, MAX_ROWS + 1).map(r => columns.map((_, i) => (r[i] || '').trim()));
    const tn = (f.tableName || '').trim().replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '') || 'data';
    tables.push({ name: tn, columns, rows });
  }
  const d = {
    id: 'd-' + uid(), clientId: wiz.clientId, name, engine: f.engine || 'Other', refreshed: todayIso(), custom: true,
    description: (f.description || '').trim() || 'Database added by you.', tables, starters: GENERIC_STARTERS,
  };
  customDatabases.push(d); persist();
  wiz.dbIds.add(d.id); autoName(clientById(wiz.clientId));
  wiz.step = 'db'; renderWizard();
}

$('pdNext').onclick = () => {
  if (wiz.step === 'client') { wiz.step = 'db'; return renderWizard(); }
  if (wiz.step === 'newClient') return submitNewClient();
  if (wiz.step === 'newDb') return submitNewDb();
  if (wiz.mode === 'add') {
    const p = projects.find(x => x.id === wiz.projectId);
    if (p) { p.dbIds = [...new Set([...(p.dbIds || []), ...wiz.dbIds])]; p.collapsed = false; persist(); }
    dlg.close(); return render();
  }
  const p = { id: uid(), name: wiz.name.trim(), clientId: wiz.clientId, dbIds: [...wiz.dbIds], created: Date.now() };
  projects.unshift(p); persist(); dlg.close(); newChat(p.id);
};
$('pdBack').onclick = () => {
  if (wiz.step === 'newClient') wiz.step = 'client';
  else if (wiz.step === 'newDb') wiz.step = 'db';
  else wiz.step = 'client';
  renderWizard();
};
$('pdCancel').onclick = $('pdClose').onclick = () => dlg.close();

/* ---------- View data dialog ---------- */
$('viewData').onclick = () => {
  const p = projectOf(current); if (!p) return;
  const dbs = projectDbs(p); if (!dbs.length) return;
  $('ddTitle').textContent = dbs.length === 1 ? dbs[0].name : 'Project databases';
  $('ddSub').textContent = `${(clientById(p.clientId) || {}).name || ''}  -  ${dbs.map(d => `${d.name} (${d.engine})`).join(', ')}`;
  const body = $('ddBody'); body.replaceChildren();
  dbs.forEach(d => {
    if (dbs.length > 1) body.append(el('h3', { className: 'db-heading', textContent: `${d.name}  -  ${d.live ? 'live data' : `data as of ${fmtDate(d.refreshed)}`}${d.custom || d.live ? '' : '  -  sample data'}` }));
    if (d.live) return renderLiveBlock(d, body);
    if (!d.tables.length) body.append(el('p', { className: 'dialog-lead', textContent: 'No tables loaded for this database.' }));
    d.tables.forEach(t => {
      const table = el('table', { className: 'data-table' });
      table.append(el('thead', {}, el('tr', {}, ...t.columns.map(c => el('th', { textContent: c })))),
        el('tbody', {}, ...t.rows.map(r => el('tr', {}, ...r.map(v => el('td', { textContent: String(v) }))))));
      body.append(el('div', { className: 'data-block' },
        el('h3', { textContent: t.name }, el('span', { textContent: `${t.rows.length} rows` })), el('div', { className: 'data-scroll' }, table)));
    });
  });
  $('dataDialog').showModal();
};
$('ddClose').onclick = () => $('dataDialog').close();
$('addDb').onclick = () => { const p = projectOf(current); if (p) openAddDb(p); };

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
    const p = projectOf(current), dbs = p ? projectDbs(p) : [];
    const model = $('model').value, ctx = conversationContext(current);
    const user = [
      p ? `Project context: client "${(clientById(p.clientId) || {}).name || 'unknown'}", databases: ${dbs.map(d => d.name).join(', ') || 'none'}.` : '',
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
$('newProject').onclick = openWizard;
$('menuBtn').onclick = () => document.body.classList.toggle('nav-open');
$('model').onchange = e => { localStorage.setItem('model', e.target.value); prewarm(); };
$('status').onclick = checkConnection;

/* ---------- start ---------- */
(async () => {
  [saved, projects, customClients, customDatabases] = await Promise.all([loadStore('/chats'), loadStore('/projects'), loadStore('/clients'), loadStore('/databases')]);
  projects.forEach(p => { if (!p.dbIds) { p.dbIds = p.dbId ? [p.dbId] : []; delete p.dbId; } });
  await checkConnection();
  saved = saved.filter(c => !c.projectId || projects.some(p => p.id === c.projectId));
  newChat();
  setInterval(() => { if (!abort) checkConnection(); }, 20000);
})();
})();
