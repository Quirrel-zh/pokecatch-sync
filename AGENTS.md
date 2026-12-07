# AGENTS.md

本文件为 AI 编程助手（以及开发者）提供 `pokecatch-sync` 仓库的结构说明、运行环境要求、常用命令与开发规范。

## 项目简介

`pokecatch-sync` 是基于 TypeScript + Node.js（ESM）的 Pokecatch 云存档修改与增量同步工具，同时提供 **Node 命令行脚本** 与 **浏览器油猴脚本（Tampermonkey）**，协议与游戏客户端 `SaveWire` + `cloud_sync_p`（`fmt: 2` + `CHUNK = 64` 增量分片）保持 1:1 一致。

## 目录结构

- `utils/savewire.ts`：与游戏端 `a.SaveWire` 1:1 对齐的压缩/解包与增量分片实现（`FMT = 2`、`CHUNK = 64`、`wire`、`slim`、`pack`、`unpack`、`same`、`parts`、`hashPart`、`prints`、`delta`、`merge`、`savePrint`）。
- `utils/cloudsync.ts`：跨 Node 与浏览器共享的 `cloud_sync_p` 增量同步引擎（delta 请求构造、`full: true` 自动全量降级、冲突检测、回写 `pokecatch-cloud-parts` / `pokecatch-cloud-user` 状态计算）。
- `utils/gamedata.ts` / `utils/pokedex-data.ts`：跨端共享的 82 种道具目录（含中文名、说明、官方图标路径）、649 种全图鉴数据、战力公式与存档修改工具（`createMon`、`addMonToSave`、`updateMonInSave`、`batchSetMonLevels`、`addItemToSave`）。
- `sync.ts`：Node 端入口脚本。支持读取单文件快照 `storage.json` 或分离的 `save.json` + `parts.json` + `cloud-user.json`，支持 `DRY_RUN=1` 预览与本地自动回写。
- `userscript/src/index.ts`：油猴脚本源码（4 标签页可视化面板：金钱与可展开道具列表、649 宝可梦图鉴获取与属性定制、仓库宝可梦等级/异色/等阶/口味编辑与批量满级、导出 `storage.json`；内置 `Storage.prototype.setItem` 写保护与 Console API `window.__pokecatchSync`）。
- `userscript/pokecatch-sync.user.js`：通过 `esbuild` 打包生成的单文件油猴脚本（可直接安装到 Tampermonkey）。
- `scripts/build-userscript.ts`：使用 `esbuild` 将 `userscript/src/index.ts` 打包为 `userscript/pokecatch-sync.user.js`。
- `tests/savewire.test.ts` / `tests/cloudsync.test.ts` / `tests/gamedata.test.ts`：基于 `node:test` 的协议、同步与存档修改单元测试。
- `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml`：依赖、脚本与 `esbuild` 构建白名单配置。
- `tsconfig.json`：严格模式 TypeScript 类型检查配置（`module: "nodenext"`、`lib: ["esnext", "DOM"]`、`noEmit: true`、`types: ["node"]`）。
- `.agents/environment.json`：云端开发环境自动安装配置。

## 运行环境要求

- **Node.js**：`>= 20`（依赖原生 `fetch`、`node:test`、`structuredClone`，当前验证版本 `v22.x`）。
- **包管理器**：`pnpm@12.26.0`（已在 `package.json` 的 `packageManager` 与 `devEngines.packageManager` 中声明；本地安装 `pnpm` 后会自动匹配版本）。

## 常用命令

```bash
# 安装依赖（严格按锁文件）
pnpm install --frozen-lockfile

# Node 端预览 delta 请求（不发网络请求）
DRY_RUN=1 pnpm sync

# Node 端运行增量云同步（支持 storage.json 或 save.json + parts.json）
ACCESS_TOKEN="你的JWT_TOKEN" pnpm sync
# 或：pnpm start

# 可选环境变量覆盖：
# ACCESS_TOKEN   Supabase 用户 access_token（必填，也可写在 storage.json 或 sync.ts）
# STORAGE_FILE   单文件 localStorage 快照路径（默认 ./storage.json，存在时优先使用）
# SAVE_FILE      完整存档文件路径（默认 ./save.json）
# PARTS_FILE     pokecatch-cloud-parts 文件路径（默认 ./parts.json，存在时启用 delta）
# USER_FILE      pokecatch-cloud-user 文件路径（默认 ./cloud-user.json）
# BASE           手动指定乐观锁 base 时间戳（默认从 parts/user 读取）
# MONEY_DELTA    增加的金钱数值（默认 10000，设为 0 则仅同步改动）
# DRY_RUN        设为 1 时仅打印 delta 预览，不发送请求
# WRITE_BACK     设为 0 时不回写本地 JSON 文件（默认自动回写）
# SUPABASE_URL   Supabase 服务地址
# API_KEY        Supabase publishable key

# 重新打包油猴脚本（生成 userscript/pokecatch-sync.user.js）
pnpm build:userscript

# TypeScript 类型检查
pnpm typecheck

# 运行单元测试
pnpm test

# 一键执行全部检查（类型检查 + 单元测试 + 油猴打包，提交前必跑）
pnpm check
```

## 开发与代码规范

1. **ESM 与导入后缀**：仓库启用 `"type": "module"` 与 `"module": "nodenext"`，TypeScript 相对路径导入必须使用 `.js` 后缀（例如 `import { wire } from "./utils/savewire.js";`），以同时兼容 `tsc`、`tsx` 与 `esbuild`。
2. **严格类型检查**：保持 `tsconfig.json` 中的 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`verbatimModuleSyntax` 开启，不要通过放宽配置或随意使用 `any` / 非空断言来绕过类型错误。
3. **协议兼容性**：
   - 修改 `utils/savewire.ts` 或 `utils/cloudsync.ts` 时必须保持 `SLIM_PATHS`、`CHUNK = 64`、`hashPart`、`delta`、`merge`、`savePrint` 与游戏端一致，并补充单元测试。
   - `utils/savewire.ts` 与 `utils/cloudsync.ts` 被浏览器油猴脚本复用，禁止引入 Node 专属模块（如 `node:fs`）。
   - 修改 `userscript/src/index.ts` 或 `utils/*` 后必须执行 `pnpm build:userscript` 同步更新 `userscript/pokecatch-sync.user.js`。
4. **敏感信息与本地文件安全**：
   - 严禁将真实的 `ACCESS_TOKEN`（JWT）、`.env` 或个人存档 `save.json` / `parts.json` / `cloud-user.json` / `storage.json` 提交到 Git（均已写入 `.gitignore`）。
   - 修改 `sync.ts` 后请检查 `git diff`，确认未混入个人 Token。

## 提交前检查清单

在提交代码或发起 PR 之前，请确保以下命令全部通过：

```bash
pnpm install --frozen-lockfile
pnpm check
```
