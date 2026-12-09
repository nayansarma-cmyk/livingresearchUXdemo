/* Retrieval core shared by the app and the offline evaluation:
 * record chunking, BM25 keyword ranking, and hybrid (dense + BM25) search with reciprocal rank fusion. */
(function (root) {
  'use strict';
  const asArr = v => (Array.isArray(v) ? v : v ? [v] : []);
  const FIELDS = [['Films', 'films'], ['Short films', 'shortFilms'], ['TV shows', 'tvShows'], ['Video games', 'videoGames'],
    ['Park attractions', 'parkAttractions'], ['Allies', 'allies'], ['Enemies', 'enemies']];
  const MAX_CHUNK = 600;

  // Pack labelled segments ("Films: A; B.") into chunks of at most maxLen characters, each starting with the head.
  function pack(head, segs, maxLen) {
    if (!segs.length) return [head];
    const out = []; let cur = head;
    for (const s of segs) {
      if (cur !== head && cur.length + 1 + s.length > maxLen) { out.push(cur); cur = head; }
      cur += ' ' + s;
    }
    out.push(cur);
    return out;
  }
  // Split a long list across several segments so nothing has to be dropped.
  function listSegments(label, items, budget) {
    const segs = []; let group = [];
    const flush = () => { if (group.length) segs.push(`${label}: ${group.join('; ')}.`); group = []; };
    for (const item of items.map(x => String(x).slice(0, 300))) {
      if (group.length && `${label}: ${[...group, item].join('; ')}.`.length > budget) flush();
      group.push(item);
    }
    flush();
    return segs;
  }

  // Disney-style record: one record becomes one or more chunks. Nothing is dropped, and every chunk
  // repeats the character name so it stands alone.
  function recordChunks(c, maxLen = MAX_CHUNK) {
    const head = `Character: ${c.name}.`;
    const budget = Math.max(120, maxLen - head.length - 1);
    return pack(head, FIELDS.flatMap(([label, key]) => listSegments(label, asArr(c[key]), budget)), maxLen);
  }

  // Any JSON object (a row from a linked API or file): flatten it into "field: value" segments.
  function flatten(obj, prefix, out, depth) {
    for (const [k, v] of Object.entries(obj)) {
      if (v == null || v === '') continue;
      const key = prefix ? `${prefix}.${k}` : k;
      if (Array.isArray(v)) {
        const items = v.map(x => (x && typeof x === 'object' ? JSON.stringify(x) : String(x))).filter(Boolean);
        if (items.length) out.push([key, items]);
      } else if (typeof v === 'object') { if (depth < 2) flatten(v, key, out, depth + 1); }
      else {
        const s = String(v);
        if (/^https?:\/\/\S+$/.test(s) && s.length > 40) continue;     // long links carry no meaning for search
        out.push([key, [s]]);
      }
    }
    return out;
  }
  function objectChunks(obj, maxLen = MAX_CHUNK) {
    const nameKey = ['name', 'title', 'label', 'id'].find(k => obj[k] != null && typeof obj[k] !== 'object');
    const head = nameKey ? `Record: ${String(obj[nameKey]).slice(0, 120)}.` : 'Record.';
    const budget = Math.max(120, maxLen - head.length - 1);
    const fields = flatten(obj, '', [], 0).filter(([k]) => k !== nameKey);
    return pack(head, fields.flatMap(([key, items]) => listSegments(key, items, budget)), maxLen);
  }

  // Words that carry no information about WHICH record is wanted (question boilerplate and field names).
  const STOP = new Set(('which what who whom whose how tell me about list show give find are is was were do does did can could ' +
    'in on of the a an and or to from with for that this their they them it its us we know there any linked appear appears ' +
    'characters character films film tv shows video game games park attraction attractions allies enemies ally enemy please explain describe').split(' '));
  const tokenize = t => (String(t).toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => w.length > 1);

  function buildLexical(docs) {
    const post = new Map(), len = new Uint16Array(docs.length);
    let total = 0;
    docs.forEach((t, i) => {
      const toks = tokenize(t), tf = new Map();
      len[i] = Math.min(toks.length, 65535); total += toks.length;
      for (const w of toks) tf.set(w, (tf.get(w) || 0) + 1);
      for (const [w, n] of tf) { let p = post.get(w); if (!p) post.set(w, p = []); p.push(i, n); }
    });
    return { post, len, avg: total / Math.max(1, docs.length), n: docs.length };
  }
  function bm25(lex, query, k1 = 1.2, b = 0.75) {
    const scores = new Float32Array(lex.n);
    for (const w of new Set(tokenize(query).filter(x => !STOP.has(x)))) {
      const p = lex.post.get(w); if (!p) continue;
      const df = p.length / 2, idf = Math.log(1 + (lex.n - df + 0.5) / (df + 0.5));
      for (let j = 0; j < p.length; j += 2) {
        const i = p[j], tf = p[j + 1];
        scores[i] += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * lex.len[i] / lex.avg));
      }
    }
    return scores;
  }
  function topK(scores, k, min = -Infinity) {
    const idx = [];
    for (let i = 0; i < scores.length; i++) if (scores[i] > min) idx.push(i);
    return idx.sort((a, b) => scores[b] - scores[a]).slice(0, k);
  }

  // o: { vecs, dim, qv, rec, lex, query, hybrid, depth, k, rrf }. Returns the best chunk of each of the top-k records.
  function search(o) {
    const n = o.rec.length, dim = o.dim, depth = o.depth || 100, dense = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; const off = i * dim; for (let j = 0; j < dim; j++) s += o.vecs[off + j] * o.qv[j]; dense[i] = s; }
    let order = topK(dense, depth), keyword = null;
    if (o.hybrid && o.lex) {
      keyword = bm25(o.lex, o.query);
      const fused = new Map(), rrf = o.rrf || 60;
      const add = list => list.forEach((i, r) => fused.set(i, (fused.get(i) || 0) + 1 / (rrf + r + 1)));
      add(order); add(topK(keyword, depth, 0));
      order = [...fused.keys()].sort((a, b) => fused.get(b) - fused.get(a));
    }
    const seen = new Set(), out = [];
    for (const i of order) {
      const r = o.rec[i];
      if (seen.has(r)) continue;
      seen.add(r);
      out.push({ chunk: i, rec: r, cosine: dense[i], bm25: keyword ? keyword[i] : 0 });
      if (out.length >= (o.k || 10)) break;
    }
    return out;
  }
  root.RAGCORE = { recordChunks, objectChunks, tokenize, buildLexical, bm25, search, STOP };
})(typeof window !== 'undefined' ? window : globalThis);
