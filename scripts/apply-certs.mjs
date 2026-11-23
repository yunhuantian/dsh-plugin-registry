/**
 * 把一轮认证落到本机商店库（plugin_certs 表）。
 *
 *  - entries 里 npm 存活的条目 → upsert 认证（version = npm latest，certified_at = 现在）；
 *  - 已不在 entries 的旧认证（下架/剔除）→ 删除，避免「有过认证」挂在装不上的包上。
 *
 * ⚠️ 会直接写 plugin_certs 表。WAL 下与运行中的 DSH 并发写是安全的
 *    （busy_timeout 5s），但 DSH 完全退出后跑最稳。
 *
 * 用法：
 *   node scripts/apply-certs.mjs --dry-run
 *   node scripts/apply-certs.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry-run');
const cache = JSON.parse(readFileSync(join(root, '.cache', 'packuments.json'), 'utf8'));
const entries = JSON.parse(readFileSync(join(root, 'entries', 'plugin-table.json'), 'utf8'));

const dbPath = join(homedir(), '.dsh', 'storages', 'plugin-store', 'plugin-store.sqlite');
if (!existsSync(dbPath)) {
  console.error(`找不到商店数据库：${dbPath}`);
  process.exit(1);
}
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA busy_timeout = 5000');

const existing = db.prepare('select package_name from plugin_certs').all().map((r) => r.package_name);
const entryNames = new Set(entries.map((e) => e.name));

const upsert = db.prepare(
  'insert into plugin_certs (package_name, version, publisher, certified_at) values (?, ?, ?, ?) ' +
  'on conflict(package_name) do update set version = excluded.version, publisher = excluded.publisher, certified_at = excluded.certified_at',
);
const del = db.prepare('delete from plugin_certs where package_name = ?');

const now = new Date().toISOString();
const refreshed = [];
const added = [];
const notOnNpm = [];
const removed = [];

for (const e of entries) {
  const hit = cache[e.name];
  if (!hit?.ok) {
    notOnNpm.push(e.name);
    continue; // npm 上没了：不写（下面按「不在 entries 的旧认证」逻辑也不会删，因为它还在 entries）
  }
  if (existing.includes(e.name)) refreshed.push([e.name, hit.version]);
  else added.push([e.name, hit.version]);
}

// 旧认证里已不在本轮 entries 的（下架剔除的 28 个等）→ 删除
for (const name of existing) {
  if (!entryNames.has(name)) removed.push(name);
}

console.log(`刷新 ${refreshed.length} · 新增 ${added.length} · 删除 ${removed.length} · entries 中 npm 缺失（跳过）${notOnNpm.length}`);
if (notOnNpm.length > 0) console.log('  npm 缺失:', notOnNpm.join(', '));
if (removed.length > 0) console.log('  删除:', removed.join(', '));

if (!DRY) {
  db.exec('BEGIN');
  try {
    for (const [name, version] of refreshed) upsert.run(name, version, '云幻天', now);
    for (const [name, version] of added) upsert.run(name, version, '云幻天', now);
    for (const name of removed) del.run(name);
    db.exec('COMMIT');
    console.log('已写入 plugin_certs。');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
db.close();
