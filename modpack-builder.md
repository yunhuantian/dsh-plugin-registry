# 开发与调试

> 署名：**云幻天** ｜ 共 14 个 ｜ 生成于 2026-10-26T01:13:58.541Z
> 写代码、调插件、排查问题：终端、上下文压缩、回滚、MCP 与移动端调试。
>
> ⚠️ 为保证可用，已剔除未验证成员：@dsh-external/dsh-super-injector、@dsh-external/dsh-blender-plugin、easyeda-agent-dsh

**这不是「某个分类的合集」**：成员跨了多个分类，是按这个场景下会一起用到来挑的。
**每个成员都通过了可用性验证**：npm 可解析、tarball 可取、兼容声明覆盖目标版本（见 verification.json）。
**整包模拟安装已跑通**：临时目录里 `pnpm install --lockfile-only`（宿主包固定为本机实际版本、关闭 peer 自动安装）能解出完整依赖图。
每个插件只属于一个整合包 —— 同时装两个包也不会重复安装。

## 安装顺序

| # | 插件 | 分类 | 独占角色 | 星 | 月下载 |
|---:|---|---|---|---:|---:|
| 1 | billion-context | 开发编码 | — | 2831 | 1816192 |
| 2 | dsh-connect-workbuddy | 开发编码 | 模型来源 | 603 | 26818 |
| 3 | @deepseek-harness-tui/dsh-tui | 开发编码 | — | 5784 | 47698 |
| 4 | seektty | 开发编码 | — | 195 | 1029 |
| 5 | dsh-ops | 工具 | — | 4277 | 31257 |
| 6 | cc-safety-net | 工具 | — | 1790 | 59122 |
| 7 | dsh-block-ptc | 开发编码 | — | 100 | — |
| 8 | brooks-lint | 开发编码 | — | 1544 | — |
| 9 | dsh-undo-savepoint | 开发编码 | — | 190 | — |
| 10 | dsh-config-manager | Agent | — | 244 | 15291 |
| 11 | @michengai/dsh-skills-manager | Agent | — | 339 | 163943 |
| 12 | @dhicoc/dsh-reverse-skill | 开发编码 | — | 296 | 2972 |
| 13 | @zseven-w/dsh-android | 开发编码 | — | 205 | — |
| 14 | @zseven-w/dsh-ios | 开发编码 | — | 345 | — |

## 独占角色（同包内只会有一个）

| 角色 | 本包选择 |
|---|---|
| 模型来源 | dsh-connect-workbuddy |
| 记忆后端 | — |
| 语音朗读 | — |
| 权限策略 | — |
| 界面皮肤 | — |

> 「模型来源 / 记忆后端 / 语音朗读 / 权限策略 / 界面皮肤」这类插件会互相覆盖，
> 所以一个包里只放一个；想换请在商店里单独安装并停用旧的。

## 跨包安装提醒

- 与「日常增强」的 dsh-our-free-model 同为模型来源，同时安装需二选一
