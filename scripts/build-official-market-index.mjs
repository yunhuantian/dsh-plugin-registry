/**
 * 生成官方「插件 → 发现」页可直接读取的市场索引（format 1）。
 *
 * 官方格式与我们的 DPMIDX 是两套东西：
 *   - DPMIDX 是给 hub 自己的商店用的二进制索引（体积小、可离线）；
 *   - format 1 是 DSH 内置插件市场要的 JSON，必须写明确切版本与安装源。
 *
 * 因此这里逐个查 npm，只收**能真装上**的条目：
 *   命中 npm → source.type = "npm"，版本取 dist-tags.latest
 *   没发 npm → 跳过（官方格式的 git 源要求 40 位 commit，等需要时再补）
 *
 * 用法：
 *   node scripts/build-official-market-index.mjs            # 增量（复用 .cache/packuments.json）
 *   node scripts/build-official-market-index.mjs --refresh  # 忽略缓存重新拉
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(root, '.cache', 'packuments.json');
const REFRESH = process.argv.includes('--refresh');

/** 分类 id → 展示名（与 hub 的 i18n 保持一致）。 */
const CATEGORIES = {
  usage: { label: 'Usage & Cost', zh: '模型用量' },
  dev: { label: 'Dev & Coding', zh: '开发编码' },
  docs: { label: 'Docs & Office', zh: '文档办公' },
  tool: { label: 'Tools', zh: '工具' },
  ui: { label: 'UI & Themes', zh: '界面美化' },
  notify: { label: 'Notify & Messaging', zh: '通知通讯' },
  agent: { label: 'Agent', zh: 'Agent' },
  vision: { label: 'Vision & Media', zh: '视觉多模态' },
  memory: { label: 'Memory & Knowledge', zh: '记忆知识' },
  chat: { label: 'Chat & Session', zh: '对话会话' },
  data: { label: 'Data', zh: '数据处理' },
  hub: { label: 'Hub & Registry', zh: '聚合资源' },
  other: { label: 'Other', zh: '其他' },
};

const entries = JSON.parse(readFileSync(join(root, 'entries', 'plugin-table.json'), 'utf8'));
const cache = !REFRESH && existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};

/** scoped 包名在路径里必须编码，否则 URL 里的 @ 会出问题。 */
const encodeName = (name) => (name.startsWith('@') ? '%40' + name.slice(1).replace('/', '%2F') : name);

let cursor = 0;
let fetched = 0;
const skippedErrors = [];
async function worker() {
  while (cursor < entries.length) {
    const entry = entries[cursor++];
    if (!REFRESH && cache[entry.name]) continue;
    try {
      const res = await fetch(`https://registry.npmjs.org/${encodeName(entry.name)}`, {
        signal: AbortSignal.timeout(15000),
      });
      fetched += 1;
      if (!res.ok) {
        // 404 = 这个包确实不在 npm 上，值得记住；5xx 只是服务端抖动，下次要重试。
        if (res.status === 404) cache[entry.name] = { ok: false, status: res.status };
        continue;
      }
      const doc = await res.json();
      const latest = doc['dist-tags']?.latest;
      const version = latest ? doc.versions?.[latest] : undefined;
      cache[entry.name] = version
        ? {
            ok: true,
            version: latest,
            time: doc.time?.[latest] ?? null,
            author: typeof doc.author === 'string' ? doc.author : doc.author?.name ?? null,
            dsh: version.engines?.dsh ?? version.peerDependencies?.['@deepseek-ai/dsh'] ?? version.peerDependencies?.dsh ?? null,
          }
        : { ok: false, status: 'no-latest' };
    } catch (error) {
      // 超时/断网不写缓存：下一轮还要再试，否则一次抖动会把条目永久判死。
      const status = String(error?.message ?? error).slice(0, 80);
      skippedErrors.push(`${entry.name}: ${status}`);
    }
  }
}

await Promise.all(Array.from({ length: 6 }, worker));
mkdirSync(dirname(CACHE), { recursive: true });
writeFileSync(CACHE, JSON.stringify(cache, null, 0));

const usedCategories = new Set();
const plugins = [];
const skipped = [];

for (const entry of entries) {
  const hit = cache[entry.name];
  if (!hit?.ok) {
    skipped.push({ name: entry.name, reason: hit?.status ?? 'unknown' });
    continue;
  }
  const seconds = hit.time ? Math.floor(Date.parse(hit.time) / 1000) : null;
  if (!Number.isInteger(seconds) || seconds < 0) {
    skipped.push({ name: entry.name, reason: 'no publish time' });
    continue;
  }
  const category = CATEGORIES[entry.category] ? entry.category : 'other';
  usedCategories.add(category);
  plugins.push({
    name: entry.name,
    title: { en: entry.name, zh: entry.name },
    description: { en: entry.description, zh: entry.description },
    ...(hit.author ? { author: hit.author } : {}),
    ...(/^https:\/\/github\.com\/[^/]+\/[^/?#]+$/u.test(entry.url)
      ? { repository: { url: entry.url } }
      : {}),
    metadata: { category, keywords: [] },
    versions: [
      {
        version: hit.version,
        publishTimestamp: seconds,
        source: { type: 'npm' },
        ...(hit.dsh ? { engines: { dsh: hit.dsh } } : {}),
      },
    ],
  });
}

plugins.sort((a, b) => a.name.localeCompare(b.name));

const index = {
  format: 1,
  title: { en: 'DSH Plugin Hub', zh: 'DSH 插件商店' },
  description: {
    en: 'Curated DSH plugins published on npm — installable straight from the Discover page.',
    zh: '收录已发布到 npm 的 DSH 插件，可直接在「发现」页安装。',
  },
  metadata: {
    categories: Object.fromEntries(
      [...usedCategories].sort().map((id) => [id, { title: { en: CATEGORIES[id].label, zh: CATEGORIES[id].zh } }]),
    ),
    labels: {},
    sortKeys: {},
  },
  plugins,
};

const target = join(root, 'market-index.json');
writeFileSync(target, JSON.stringify(index, null, 2) + '\n');

console.log(`源条目 ${entries.length}`);
console.log(`本次请求 ${fetched} 个 packument（缓存命中 ${entries.length - fetched}）`);
console.log(`产出 ${plugins.length} 条 → market-index.json`);
console.log(`跳过 ${skipped.length} 条（无 npm 包）：${skipped.slice(0, 6).map((s) => s.name).join(', ')}${skipped.length > 6 ? ' …' : ''}`);
if (skippedErrors.length > 0) {
  console.log(`重试 ${skippedErrors.length} 条（网络问题，未写缓存）：${skippedErrors.slice(0, 4).join(' / ')}`);
}
console.log(`文件大小 ${(Buffer.byteLength(JSON.stringify(index)) / 1024).toFixed(1)} KB`);
