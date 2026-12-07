/**
 * 一轮认证的数据准备：刷新 npm packument 缓存 + 挑选新一轮认证名单。
 *
 * 流程：
 *   1. 为现有清单（entries/plugin-table.json）与本地商店里的未认证候选插件
 *      拉取 npm packument，刷新 .cache/packuments.json；
 *   2. 候选过滤：npm 上存在、带 dsh 兼容声明（engines.dsh / peerDependencies
 *      里的 @deepseek-ai/* / 包名含 dsh）；
 *   3. 打分（stars + npm 月下载 + 新鲜度加成）取前 N 个；
 *   4. 把「现有 + 新选」合并写回 entries/plugin-table.json。
 *
 * 只动 entries 与缓存，不写本机数据库、不构建索引 —— 后续步骤用现有脚本：
 *   node scripts/build-market-index.mjs entries/plugin-table.json plugin-table.dpmidx
 *   （写库）→ node scripts/export-certs.mjs → node scripts/build-official-market-index.mjs
 *
 * 用法：
 *   node scripts/certify-round.mjs --count 100            # 常规
 *   node scripts/certify-round.mjs --count 100 --dry-run  # 只看名单不写文件
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(root, '.cache', 'packuments.json');
const ENTRIES = join(root, 'entries', 'plugin-table.json');

const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const countIdx = args.indexOf('--count');
const COUNT = countIdx === -1 ? 100 : Math.max(1, Number(args[countIdx + 1]) || 100);

/** scoped 包名在 URL 路径里要编码。 */
const encodeName = (name) => (name.startsWith('@') ? '%40' + name.slice(1).replace('/', '%2F') : name);

/** 精简 SemVer 比较（只判高低）。 */
function compare(a, b) {
  const [ca, pa] = [a.split('-')[0].split('.').map(Number), a.split('-')[1]];
  const [cb, pb] = [b.split('-')[0].split('.').map(Number), b.split('-')[1]];
  for (let i = 0; i < 3; i += 1) {
    if ((ca[i] ?? 0) !== (cb[i] ?? 0)) return (ca[i] ?? 0) - (cb[i] ?? 0);
  }
  if (pa === pb) return 0;
  if (pa === undefined) return 1;
  if (pb === undefined) return -1;
  return pa.localeCompare(pb);
}

const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
const current = JSON.parse(readFileSync(ENTRIES, 'utf8'));
const certified = new Set(Object.keys(JSON.parse(readFileSync(join(root, 'certified.json'), 'utf8')).certs ?? {}));
const currentNames = new Set(current.map((e) => e.name));

// ---- 候选池：本地商店库的未认证插件 -------------------------------------
const dbPath = join(homedir(), '.dsh', 'storages', 'plugin-store', 'plugin-store.sqlite');
if (!existsSync(dbPath)) {
  console.error(`找不到商店数据库：${dbPath}`);
  process.exit(1);
}
const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db
  .prepare('select package_name, repo_url, description, categories, version, stars, downloads from plugins where package_name not like ?')
  .all('%dsh-plugin-hub%');
db.close();

const candidates = rows.filter((r) => !certified.has(r.package_name) && !currentNames.has(r.package_name) && r.repo_url && r.version);
console.log(`候选 ${candidates.length} 个（商店 ${rows.length} 行，已认证 ${certified.size}）`);

// ---- 刷新 packument 缓存（现有清单 + 候选） -----------------------------
const todo = [
  ...current.map((e) => e.name),
  ...candidates.map((r) => r.package_name),
]; // 全量重拉：认证要的是「此刻的 latest」，旧缓存不可信

let cursor = 0;
let fetched = 0;
const errors = [];
async function worker() {
  while (cursor < todo.length) {
    const name = todo[cursor++];
    try {
      const res = await fetch(`https://registry.npmjs.org/${encodeName(name)}`, { signal: AbortSignal.timeout(15000) });
      fetched += 1;
      if (!res.ok) {
        if (res.status === 404) cache[name] = { ok: false, status: 404 };
        continue;
      }
      const doc = await res.json();
      const latest = doc['dist-tags']?.latest;
      const version = latest ? doc.versions?.[latest] : undefined;
      cache[name] = version
        ? {
            ok: true,
            version: latest,
            time: doc.time?.[latest] ?? null,
            author: typeof doc.author === 'string' ? doc.author : doc.author?.name ?? null,
            dsh: version.engines?.dsh ?? version.peerDependencies?.['@deepseek-ai/dsh'] ?? version.peerDependencies?.dsh ?? null,
          }
        : { ok: false, status: 'no-latest' };
    } catch (error) {
      errors.push(`${name}: ${String(error?.message ?? error).slice(0, 60)}`);
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
console.log(`packument：请求 ${fetched}，网络失败 ${errors.length}`);
if (!DRY) {
  writeFileSync(CACHE, JSON.stringify(cache));
  console.log('缓存已写入 .cache/packuments.json');
}

// ---- 现有清单里 npm 已下架的，本轮剔除 -----------------------------------
const dead = current.filter((e) => cache[e.name] && cache[e.name].ok === false);
const alive = current.filter((e) => !cache[e.name] || cache[e.name].ok !== false);
for (const e of dead) console.log(`  下架/失效，剔除：${e.name}`);

// ---- 打分选样 ------------------------------------------------------------
const CATEGORY_IDS = new Set(['tool', 'agent', 'ui', 'data', 'vision', 'docs', 'memory', 'usage', 'notify', 'dev', 'chat', 'hub', 'other']);
const now = Date.now();

/** 编辑黑名单：越狱/绕过安全机制类插件不做认证背书。 */
const BLOCKLIST = new Set([
  'dsh-purge',            // 「破甲」类：绕过模型安全机制，不予认证
  'fujiang-armor',        // 富江破甲：同上
  '@xqpsec/dsh-jailbreak',// LLM 红队越狱请求变换内核
  'dsh-qwen-studio',      // 适配 purge 的 NSFW 内容创作
]);

function scoreOf(row, hit) {
  const stars = Number(row.stars ?? 0);
  const downloads = Number(row.downloads ?? 0);
  let fresh = 0;
  if (hit.time) {
    const days = (now - Date.parse(hit.time)) / 86400000;
    if (days < 30) fresh = 60;
    else if (days < 90) fresh = 30;
    else if (days < 365) fresh = 10;
  }
  return stars + Math.min(downloads, 5000) / 10 + fresh;
}

function isDsh(row, hit) {
  if (hit.dsh) return true;
  if (/-?dsh[-_.]/.test(row.package_name) || row.package_name.startsWith('@deepseek-ai/')) return true;
  return false;
}

const picked = candidates
  .map((row) => ({ row, hit: cache[row.package_name] }))
  .filter(({ row, hit }) => {
    if (BLOCKLIST.has(row.package_name)) return false;
    if (!hit?.ok) return false;
    if (!isDsh(row, hit)) return false;
    // 版本对不上本地商店的说明作者发了新版，仍以 npm latest 为准（认证本来就是版本级）
    return true;
  })
  .map(({ row, hit }) => ({ row, hit, score: scoreOf(row, hit) }))
  .sort((a, b) => b.score - a.score)
  .slice(0, COUNT);

console.log(`\n通过过滤 ${picked.length === COUNT ? COUNT : picked.length} 个（按分排序）:`);
for (const { row, hit, score } of picked) {
  console.log(`  ${row.package_name}  v${hit.version}  ⭐${row.stars}  分=${Math.round(score)}  ${String(row.description).slice(0, 30)}`);
}

if (DRY) {
  console.log('\n[dry-run] 不写 entries。');
  process.exit(0);
}

// ---- 写回 entries（现有存活 + 新选） --------------------------------------
function categoryOf(row) {
  try {
    const list = JSON.parse(row.categories ?? '[]');
    const first = Array.isArray(list) ? list.find((c) => CATEGORY_IDS.has(c)) : null;
    return first ?? 'other';
  } catch {
    return 'other';
  }
}

const newEntries = picked.map(({ row, hit }) => ({
  name: row.package_name,
  url: row.repo_url,
  category: categoryOf(row),
  description: String(row.description ?? row.package_name).trim(),
  flags: 2, // github 源码仓库 → 需构建（与 inferFlags 对 github.com 的判定一致）
}));

const merged = [...alive, ...newEntries].sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(ENTRIES, JSON.stringify(merged, null, 1) + '\n');
console.log(`\nentries/plugin-table.json：${current.length} → ${merged.length} 条（剔除 ${dead.length}，新增 ${newEntries.length}）`);
