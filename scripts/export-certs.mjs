/**
 * 把本地商店的认证记录导出成 `certified.json`。
 *
 * 认证是在商店里逐个来源做的：`plugin_certs` 记下包名 + 认证时的版本 + 认证人。
 * 这份记录只存在本机数据库里（复制文件就能拿走，所以认证本身必须由消费端校验）。
 * 但**发布**官方发现页索引时需要一个可重复的输入，于是把它导出成文件：
 * 索引构建只收「认证版本 == npm 最新版本」的条目，版本变了的等重新认证。
 *
 * 用法：
 *   node scripts/export-certs.mjs [--home C:\Users\you\.dsh] [--out certified.json]
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};

const home = resolve(arg('--home', join(homedir(), '.dsh')));
const dbPath = join(home, 'storages', 'plugin-store', 'plugin-store.sqlite');
const out = resolve(arg('--out', join(root, 'certified.json')));

if (!existsSync(dbPath)) {
  console.error(`找不到商店数据库：${dbPath}`);
  console.error('如果 DSH 装在别处，用 --home 指定 ~/.dsh 的位置。');
  process.exit(1);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare('select package_name, version, publisher, certified_at from plugin_certs').all();
db.close();

/** @type {Record<string, { version: string, publisher: string | null, certifiedAt: string }>} */
const certs = {};
for (const row of rows) {
  certs[row.package_name] = {
    version: row.version,
    publisher: row.publisher ?? null,
    certifiedAt: row.certified_at,
  };
}

const doc = {
  source: 'plugin-store:certs',
  exportedAt: new Date().toISOString(),
  count: Object.keys(certs).length,
  certs,
};
writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');

console.log(`导出 ${doc.count} 条认证记录 → ${out}`);
const versions = new Map();
for (const [name, cert] of Object.entries(certs)) versions.set(cert.version, (versions.get(cert.version) ?? 0) + 1);
console.log(`认证时间跨度：${rows.map((r) => r.certified_at).sort()[0] ?? '-'} 起`);
