/**
 * 列出「认证过但版本已过期」的插件：认证版本 vs npm 最新版本。
 *
 * 只读，不改数据库。输出 Markdown 表格，方便决定这一轮要重新认证哪些。
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = resolve(join(homedir(), '.dsh'));
const dbPath = join(home, 'storages', 'plugin-store', 'plugin-store.sqlite');
const cache = JSON.parse(readFileSync(join(root, '.cache', 'packuments.json'), 'utf8'));
const entries = JSON.parse(readFileSync(join(root, 'entries', 'plugin-table.json'), 'utf8'));
const meta = new Map(entries.map((e) => [e.name, e]));

const db = new DatabaseSync(dbPath, { readOnly: true });
const certs = db.prepare('select package_name, version, certified_at from plugin_certs order by package_name').all();
db.close();

const rows = [];
for (const cert of certs) {
  const hit = cache[cert.package_name];
  if (!hit?.ok) continue;
  if (hit.version === cert.version) continue;
  rows.push({
    name: cert.package_name,
    from: cert.version,
    to: hit.version,
    category: meta.get(cert.package_name)?.category ?? '-',
    url: meta.get(cert.package_name)?.url ?? '',
    certifiedAt: cert.certified_at.slice(0, 10),
  });
}

const lines = [
  '# 认证版本已过期的插件',
  '',
  `生成时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
  '',
  `共 **${rows.length}** 个：认证时的版本与 npm 最新版本不一致。`,
  '在这些插件上重新认证（认证版本刷到最新）后，它们会重新进入官方发现页索引。',
  '',
  '| 包名 | 认证版本 | npm 最新 | 分类 | 仓库 |',
  '|---|---|---|---|---|',
  ...rows.map((r) => `| \`${r.name}\` | ${r.from} | ${r.to} | ${r.category} | ${r.url ? `[repo](${r.url})` : '-'} |`),
  '',
];
writeFileSync(join(root, 'legacy-report.md'), lines.join('\n'));
console.log(`过期认证 ${rows.length} 个 → legacy-report.md`);
console.log(rows.slice(0, 8).map((r) => `${r.name}: ${r.from} → ${r.to}`).join('\n'));
