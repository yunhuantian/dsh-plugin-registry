# dsh-plugin-registry — 插件表与整合包

DSH 插件商店（[dsh-plugin-hub](https://github.com/yunhuantian/dsh-plugin-hub)）的数据仓库。

商店本体是一个程序，这里放的是它要读的**数据**：一份精选插件表，和几套场景化整合包。
两者分开的原因很简单 —— 插件每天都在变，代码不是。加一个插件、调一次分类，不该为了
改几行数据去发一个新版本的 npm 包。

> 这个仓库是纯数据。商店不认「仓库」这个概念，它只认 DPMIDX 文件或 `sources.json` 里的地址。

---

## 里面有什么

| 路径 | 类型 | 条数 | 说明 |
|---|---|---|---|
| `plugin-table.dpmidx` | 列表（kind=0） | 343 | 精选插件表：热度、用量、新颖、活跃四维打分 |
| `modpack-creator.dpmidx` | 整合包（kind=1） | 11 | 读写与创作 |
| `modpack-builder.dpmidx` | 整合包（kind=1） | 14 | 开发与调试 |
| `modpack-daily.dpmidx` | 整合包（kind=1） | 13 | 日常增强 |
| `sources.json` | 入口清单 | — | 一次列出上面全部资源，商店按它批量注册 |
| `market-index.json` | 官方格式 1 | 343 | 给 DSH 内置「插件 → 发现」页的索引，**只收认证通过的条目** |
| `certified.json` | 认证记录 | 343 | 从商店数据库导出的认证快照（包名 + 认证版本 + 认证人） |
| `entries/*.json` | 构建输入 | — | 可编辑的源数据；改完跑一下脚本就得到 `.dpmidx` |
| `verification.json` | 校验结果 | — | 整合包成员的安装可用性验证记录 |
| `*.json` / `*.md`（根目录） | 可读报告 | — | 统计与分类，给人看的，商店不读 |
| `scripts/` `vendor/` | 构建工具 | — | 零依赖，clone 下来就能跑 |

`*.dpmidx` 是二进制格式（DPMIDX），商店读它，人不用直接看。同名 `.json` / `.md`
是同一份内容的人类可读版，方便提 issue 时对照。

`market-index.json` 是另一套格式：DSH **官方**插件页的「发现」区只认 JSON 索引（format 1），
条目要写明确切版本和安装源，所以它单独生成、只收发布到 npm 的插件。

---

## 官方「发现」页

DSH 桌面端的「插件 → 发现」默认是空的，需要一条索引地址。填：

```
https://gh-proxy.com/https://raw.githubusercontent.com/yunhuantian/dsh-plugin-hub/main/market-index.json
```

> 本机到 `raw.githubusercontent.com` 直连不通，所以套了一层 `gh-proxy.com` 转发；
> 官方读取器要求索引地址不能 302，这个转发是直接 200。

**只同步认证过的插件。** 索引不是「所有能装的东西」，而是我们逐个复核过的部分：

```bash
node scripts/export-certs.mjs            # 从 ~/.dsh 的商店库导出 certified.json
node scripts/build-official-market-index.mjs
```

构建规则有三层：

1. 必须在 npm 上真实存在（git 源要求 40 位 commit，暂不生成）；
2. 必须有认证记录；
3. **认证时的版本必须等于 npm 最新版本** —— 插件发了新版但没重新认证，状态是 legacy，
   默认不进索引（`--include-legacy` 可放开）。这样官方发现页里不会出现没人复核过的版本。

每条都会带 `certified` 标签，官方页可按标签筛选。

---

## 怎么用

### 方式一：资源清单（推荐）

商店 → 左侧「整合包」页（或主页「自动识别」区）→ **资源清单** → 填 `sources.json` 的直链。

```json
{
  "version": 1,
  "updatedAt": "2026-10-26",
  "sources": [
    { "kind": 0, "name": "插件表", "file": "plugin-table.dpmidx", "entries": 343 },
    { "kind": 1, "name": "读写与创作", "file": "modpack-creator.dpmidx", "entries": 11 }
  ]
}
```

`file` 按**清单自身位置**解析成绝对地址，`kind` 决定它进商店还是进整合包页。
一次注册全部来源；以后这里新增整合包，用户只要点一次「刷新」就能看到，不用重新导入。

### 方式二：单个文件

也可以只拿一份：填某个 `.dpmidx` 的直链，或下载后选「本地文件」。
插件表走主页的「自动识别」区，整合包走「整合包」页 —— 两边类型不混，导错地方会被拒绝。

### 方式三：作者更新后

来源条上有「刷新」：重新下载、原地覆盖，来源 id 不变。所以这个仓库改了数据，
用户点一下刷新就拿到新的，不需要商店发版本。

---

## 怎么更新

```bash
# 1. 改 entries/ 下的源数据（改条目、调顺序、换链接）
# 2. 重新生成
node scripts/build-market-index.mjs entries/plugin-table.json plugin-table.dpmidx
node scripts/build-market-index.mjs entries/modpack-creator.json modpack-creator.dpmidx

# 3. 更新 sources.json 的 entries 与 updatedAt（条数变了才需要改 entries）
# 4. 跑一次整合包成员的可用性验证，更新 verification.json
```

`entries/plugin-table.json` 是纯数组；`entries/modpack-*.json` 是带容器信息的对象：

```json
{
  "kind": 1,
  "meta": {
    "name": "读写与创作",
    "publisher": "云幻天",
    "description": "一句话说明，列表里显示",
    "intro": "多行简介，整合包页展开显示。\n可以写定位、选品理由、使用前提。"
  },
  "entries": [
    { "name": "dsh-docx", "url": "https://registry.npmjs.org/dsh-docx/-/dsh-docx-0.1.0.tgz", "category": "docs" }
  ]
}
```

只要求 `name` 与 `url`，其余可省。`description` 是一句话（列表里显示），
`intro` 是多行简介（整合包页展开），两者不要混用。

> 注：`.dpmidx` 对过长描述会按字节截断，所以「改 JSON 再构建」不保证与原文件字节完全一致，
> 内容语义是一致的。要改数据就直接改 `entries/`，别去逆向二进制。

---

## 格式

- 字段与字节布局：[dsh-plugin-hub/docs/market-index-format.md](https://github.com/yunhuantian/dsh-plugin-hub/blob/main/docs/market-index-format.md)
- 从零做一个列表/整合包：[dsh-plugin-hub/docs/build-list-and-pack.md](https://github.com/yunhuantian/dsh-plugin-hub/blob/main/docs/build-list-and-pack.md)

---

## 提 issue

- 某个插件装不上 → 带上插件名、DSH 版本、报错最后三行
- 想加插件 → 说明它解决什么问题，以及为什么不该进官方内置
- 整合包选品建议 → 说清场景，别只给插件名

MIT
