/**
 * 把认证记录刷新到 npm 最新版本。
 *
 * 只处理「最新版本比认证版本更高」的包：dist-tag 被回退（latest 比认证低）的一律跳过，
 * 那说明作者改了发布标签或撤了版本，不该拿它覆盖一份更可信的认证。
 *
 * 用法：
 *   node scripts/recertify.mjs --dry-run        # 只看会改哪些
 *   node scripts/recertify.mjs                  # 写入 ~/.dsh 的商店库
 *   node scripts/recertify.mjs --only a,b,c     # 只刷指定包
 *
 * ⚠️ 会直接写 plugin_certs 表，跑之前最好完全退出 DSH（WAL 下并发写也安全，
 *    但退出后最稳）。
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const onlyArg = args.indexOf('--only');
const only = onlyArg === -1 ? null : new Set(args[onlyArg + 1].split(',').map((s) => s.trim()).filter(Boolean));

/** 精简 SemVer 比较：只用于判断「更高 / 相同 / 更低」。 */
function compare(a, b) {
  const [ca, pa] = [a.split('-')[0].split('.').map(Number), a.split('-')[1]];
  const [cb, pb] = [b.split('-')[0].split('.').map(Number), b.split('-')[1]];
  for (let i = 0; i < 3; i += 1) {
    const x = ca[i] ?? 0;
    const y = cb[i] ?? 0;
    if (x !== y) return x - y;
  }
  if (pa === pb) return 0;
  if (pa === undefined) return 1; // 正式版高于预发布
  if (pb === undefined) return -1;
  return pa.localeCompare(pb);
}

const dbPath = join(homedir(), '.dsh', 'storages', 'plugin-store', 'plugin-store.sqlite');
if (!existsSync(dbPath)) {
  console.error(`找不到商店数据库：${dbPath}`);
  process.exit(1);
}
const cache = JSON.parse(readFileSync(join(root, '.cache', 'packuments.json'), 'utf8'));

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA busy_timeout = 5000');
const certs = db.prepare('select package_name, version from plugin_certs order by package_name').all();

const plan = [];
const skipped = [];
for (const cert of certs) {
  if (only !== null && !only.has(cert.package_name)) continue;
  const hit = cache[cert.package_name];
  if (!hit?.ok) {
    skipped.push({ name: cert.package_name, why: 'no npm package' });
    continue;
  }
  const delta = compare(hit.version, cert.version);
  if (delta === 0) continue;
  if (delta < 0) {
    skipped.push({ name: cert.package_name, why: `dist-tag 回退 ${cert.version} → ${hit.version}` });
    continue;
  }
  plan.push({ name: cert.package_name, from: cert.version, to: hit.version });
}

const now = new Date().toISOString();
if (!DRY) {
  const update = db.prepare('update plugin_certs set version = ?, certified_at = ? where package_name = ?');
  db.exec('BEGIN');
  try {
    for (const item of plan) update.run(item.to, now, item.name);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
db.close();

console.log(`${DRY ? '[dry-run] ' : ''}刷新 ${plan.length} 条认证`);
for (const item of plan) console.log(`  ${item.name}: ${item.from} → ${item.to}`);
if (skipped.length > 0) {
  console.log(`跳过 ${skipped.length} 条：`);
  for (const item of skipped) console.log(`  ${item.name}: ${item.why}`);
}
