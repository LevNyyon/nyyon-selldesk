// Local stand-ins for the Cloudflare pieces the desk and CRM code use, so that code runs here unchanged:
// D1 (a SQLite file, node:sqlite), R2 (a folder) and the waitUntil context.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

// D1: prepare(sql).bind(...).first() / all() / run() / raw(), batch([...]) in one transaction, exec(sql)
const norm = v => v === undefined ? null : typeof v === 'boolean' ? +v : v instanceof ArrayBuffer ? new Uint8Array(v) : v;
const plain = r => r && { ...r };
class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.db, this.sql, a.map(norm)); }
  st() { return this.db.prepare(this.sql); }
  firstSync(col) { const r = this.st().get(...this.args); return r === undefined ? null : col ? r[col] ?? null : plain(r); }
  allSync() { return { results: this.st().all(...this.args).map(plain), success: true, meta: {} }; }
  runSync() {
    const s = this.st();
    if (s.columns().length) { const results = s.all(...this.args).map(plain); return { results, success: true, meta: { changes: results.length } }; }
    const r = s.run(...this.args);
    return { results: [], success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
  }
  async first(col) { return this.firstSync(col); }
  async all() { return this.allSync(); }
  async run() { return this.runSync(); }
  async raw({ columnNames } = {}) {
    const s = this.st(); s.setReturnArrays(true);
    const rows = s.all(...this.args);
    return columnNames ? [s.columns().map(c => c.name), ...rows] : rows;
  }
}
export function d1(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF;');
  return {
    sqlite: db,
    prepare: sql => new Stmt(db, sql),
    async batch(stmts) {
      db.exec('BEGIN IMMEDIATE');
      try { const out = stmts.map(s => s.runSync()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async exec(sql) { db.exec(sql); return { count: 1, duration: 0 }; },
  };
}

// R2: put / get (with Range) / head / delete / list, each object a file plus a small .meta.json beside it
const bytesOf = async b => b == null ? Buffer.alloc(0) : typeof b === 'string' ? Buffer.from(b) : Buffer.isBuffer(b) ? b
  : b instanceof ArrayBuffer ? Buffer.from(b) : ArrayBuffer.isView(b) ? Buffer.from(b.buffer, b.byteOffset, b.byteLength) : Buffer.from(await new Response(b).arrayBuffer());
function rangeOf(r, size) {
  if (!r) return null;
  if (typeof r.get === 'function') { // a Headers with Range: bytes=a-b | bytes=a- | bytes=-n
    const m = String(r.get('range') || '').match(/bytes=(\d*)-(\d*)/); if (!m) return null;
    if (m[1] === '') { const n = Math.min(+m[2], size); return { offset: size - n, length: n }; }
    const a = +m[1], b = m[2] === '' ? size - 1 : Math.min(+m[2], size - 1);
    return { offset: a, length: Math.max(0, b - a + 1) };
  }
  if (r.suffix != null) { const n = Math.min(r.suffix, size); return { offset: size - n, length: n }; }
  const offset = r.offset || 0; return { offset, length: r.length ?? size - offset };
}
export function r2(dir) {
  const file = key => { const p = path.join(dir, ...String(key).split('/').filter(s => s && s !== '..' && s !== '.')); return p; };
  const meta = key => { try { return JSON.parse(fs.readFileSync(file(key) + '.meta.json', 'utf8')); } catch { return {}; } };
  const obj = (key, size, m, extra = {}) => ({ key, size, uploaded: new Date(m.uploaded || 0), httpMetadata: m.httpMetadata || {}, customMetadata: m.customMetadata || {},
    httpEtag: `"${size}"`, etag: String(size), writeHttpMetadata(h) { for (const [k, v] of Object.entries(this.httpMetadata)) h.set(k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), v); }, ...extra });
  return {
    async put(key, body, opts = {}) {
      const buf = await bytesOf(body), p = file(key);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buf);
      const m = { httpMetadata: opts.httpMetadata || {}, customMetadata: opts.customMetadata || {}, uploaded: new Date().toISOString() };
      fs.writeFileSync(p + '.meta.json', JSON.stringify(m));
      return obj(key, buf.length, m);
    },
    async get(key, opts = {}) {
      const p = file(key); if (!fs.existsSync(p)) return null;
      const all = fs.readFileSync(p), range = rangeOf(opts.range, all.length), part = range ? all.subarray(range.offset, range.offset + range.length) : all;
      const ab = () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength);
      return obj(key, all.length, meta(key), { range: range || undefined, body: new Response(part).body, bodyUsed: false,
        arrayBuffer: async () => ab(), text: async () => part.toString('utf8'), json: async () => JSON.parse(part.toString('utf8')), blob: async () => new Blob([part]) });
    },
    async head(key) { const p = file(key); return fs.existsSync(p) ? obj(key, fs.statSync(p).size, meta(key)) : null; },
    async delete(keys) { for (const k of [].concat(keys)) for (const p of [file(k), file(k) + '.meta.json']) fs.rmSync(p, { force: true }); },
    async list({ prefix = '', limit = 1000 } = {}) {
      const out = [], walk = d => { for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
        const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (!e.name.endsWith('.meta.json')) out.push(path.relative(dir, p).split(path.sep).join('/')); } };
      walk(dir);
      const objects = out.filter(k => k.startsWith(prefix)).sort().slice(0, limit).map(k => obj(k, fs.statSync(file(k)).size, meta(k)));
      return { objects, truncated: false, delimitedPrefixes: [] };
    },
  };
}

// the Workers context: background work is awaited nowhere, but its failures are logged
export const ctx = () => ({ waitUntil: p => Promise.resolve(p).catch(e => console.log('background job failed:', e?.stack || e)), passThroughOnException() {} });
