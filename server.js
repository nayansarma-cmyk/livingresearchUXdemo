'use strict';
/*
 * Local AI Chat server (zero dependencies).
 *  - Serves the UI from ./public
 *  - Proxies /api/tags and /api/chat to a local Ollama instance
 *  - Stores saved chats in ./data/chats.json
 * Quick Chats are never sent here for storage; they exist only in the browser tab.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3456;
const HOST = '127.0.0.1';
const OLLAMA = new URL(process.env.OLLAMA_URL || 'http://127.0.0.1:11434');
const PUBLIC = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const MAX_CHATS_BYTES = 25 * 1024 * 1024;
const MAX_CHAT_REQ_BYTES = 8 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const log = (...a) => console.log(new Date().toISOString(), ...a);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

// Reject requests whose Host or Origin is not this local server (DNS rebinding / cross-site requests).
function originAllowed(req) {
  const hostOk = h => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h || '');
  if (!hostOk(req.headers.host)) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return hostOk(new URL(origin).host); } catch { return false; }
}

async function proxy(req, res, target, limit) {
  let body;
  try { body = req.method === 'POST' ? await readBody(req, limit) : undefined; }
  catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }

  const upstream = http.request({
    hostname: OLLAMA.hostname, port: OLLAMA.port, path: target, method: req.method,
    headers: body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {},
  }, r => {
    res.writeHead(r.statusCode, { ...SECURITY_HEADERS, 'Content-Type': r.headers['content-type'] || 'application/json' });
    r.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) return res.end();
    sendJson(res, 502, { error: `Cannot reach Ollama at ${OLLAMA.origin}. Make sure it is running.` });
  });
  res.on('close', () => { if (!res.writableFinished) upstream.destroy(); }); // Stop button aborts generation
  upstream.end(body);
}

const STORES = {
  '/chats': path.join(DATA_DIR, 'chats.json'),
  '/projects': path.join(DATA_DIR, 'projects.json'),
  '/clients': path.join(DATA_DIR, 'clients.json'),
  '/databases': path.join(DATA_DIR, 'databases.json'),
};

function saveStore(file, buf) {
  const parsed = JSON.parse(buf.toString('utf8'));
  if (!Array.isArray(parsed)) throw Object.assign(new Error('Expected an array'), { status: 400 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(parsed));
  fs.renameSync(tmp, file); // atomic replace, no half-written file
}

const server = http.createServer(async (req, res) => {
  try {
    if (!originAllowed(req)) return sendJson(res, 403, { error: 'Forbidden' });
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { return sendJson(res, 400, { error: 'Bad request' }); }

    if (pathname === '/api/tags' && req.method === 'GET') return proxy(req, res, '/api/tags', 0);
    if (pathname === '/api/chat' && req.method === 'POST') return proxy(req, res, '/api/chat', MAX_CHAT_REQ_BYTES);
    if (pathname === '/api/embed' && req.method === 'POST') return proxy(req, res, '/api/embed', MAX_CHAT_REQ_BYTES);
    if (pathname === '/api/generate' && req.method === 'POST') return proxy(req, res, '/api/generate', MAX_CHAT_REQ_BYTES);

    if (STORES[pathname]) {
      const file = STORES[pathname];
      if (req.method === 'GET') {
        return send(res, 200, fs.existsSync(file) ? fs.readFileSync(file) : '[]',
          { 'Content-Type': 'application/json; charset=utf-8' });
      }
      if (req.method === 'PUT') {
        saveStore(file, await readBody(req, MAX_CHATS_BYTES));
        return send(res, 204, '');
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return sendJson(res, 404, { error: 'Not found' });
    }
    send(res, 200, req.method === 'HEAD' ? '' : fs.readFileSync(file),
      { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  } catch (e) {
    const status = e instanceof SyntaxError ? 400 : e.status || 500;
    if (status === 500) log('error', e);
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Internal server error' : e.message });
  }
});

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Set PORT to another value.` : e);
  process.exit(1);
});
server.listen(PORT, HOST, () => log(`Local AI Chat: http://localhost:${PORT} (Ollama: ${OLLAMA.origin})`));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { log('shutting down'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });
}
