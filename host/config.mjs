// This install's settings (nyyon.json, written by `nyyon setup`, never committed) and where its data lives (data/).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_FILE = path.join(ROOT, 'nyyon.json');

export function config() {
  if (!fs.existsSync(CONFIG_FILE)) throw new Error('Not set up yet: run `node bin/nyyon.mjs setup` first.');
  return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
}
export function saveConfig(c) { fs.writeFileSync(CONFIG_FILE, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 }); fs.chmodSync(CONFIG_FILE, 0o600); }

export const dataDir = (...p) => { const d = path.join(ROOT, 'data', ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const hostOf = c => c.lan_host || 'localhost';
export const crmUrl = c => `http://${hostOf(c)}:${c.crm.port}`;
export const deskUrl = (c, d) => `http://${hostOf(c)}:${d.port}`;

// the CRM's list of projects (apps/crm/src/projects.js on the cloud): one per desk of this install
export const projects = c => Object.fromEntries(c.desks.map(d => {
  const B = d.id.toUpperCase().replace(/\W/g, '_');
  return [d.id, { name: d.name, sources: [{ id: `${d.id}-desk`, kind: 'desk', db: `${B}_DESK`, bucket: `${B}_AUDIO`, rpc: `${B}_RPC`, url: deskUrl(c, d) }] }];
}));

// the desk's schema.sql is safe to apply again (CREATE ... IF NOT EXISTS), so every start applies it
export function applySchema(db, file) { db.exec(fs.readFileSync(file, 'utf8')); }

// the CRM's migrations, in order, each once
export function applyMigrations(db, dir) {
  db.exec('CREATE TABLE IF NOT EXISTS _local_migrations (name TEXT PRIMARY KEY, at TEXT)');
  const done = new Set(db.prepare('SELECT name FROM _local_migrations').all().map(r => r.name));
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    db.exec('BEGIN'); try { db.exec(fs.readFileSync(path.join(dir, f), 'utf8')); db.prepare('INSERT INTO _local_migrations VALUES (?, ?)').run(f, new Date().toISOString()); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw new Error(`migration ${f}: ${e.message}`); }
  }
}
