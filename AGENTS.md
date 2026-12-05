# AGENTS.md

本文件为 AI 编程助手（以及开发者）提供 `pokecatch-sync` 仓库的结构说明、运行环境要求、常用命令与开发规范。

## 项目简介

`pokecatch-sync` 是一个基于 TypeScript + Node.js（ESM）的轻量命令行脚本项目，用于读取本地 Pokecatch 完整存档（`save.json`），按游戏客户端一致的 `wire()` 协议进行裁剪（`slim`）与 `fmt: 2` 压缩打包（`pack`），并通过 Supabase RPC 接口（`cloud_sync_p`）同步到云端。

## 目录结构

- `sync.ts`：主入口脚本。读取配置与 `save.json`，更新金钱与时间戳，调用 `wire()` 打包并发送云同步请求。
- `utils/savewire.ts`：存档裁剪与 `fmt: 2` 压缩打包实现（`wire`、`slim`、`pack`、`packMon`、`packDex`）。
- `tests/savewire.test.ts`：基于 `node:test` 的 `wire()` 单元测试。
- `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml`：依赖、脚本与 pnpm 构建白名单配置（允许构建 `esbuild`）。
- `tsconfig.json`：严格模式 TypeScript 类型检查配置（`module: "nodenext"`、`noEmit: true`、`types: ["node"]`）。
- `.agents/environment.json`：云端开发环境自动安装配置。

## 运行环境要求

- **Node.js**：`>= 20`（依赖原生 `fetch`、`node:test`、`structuredClone`，当前验证版本 `v22.x`）。
- **包管理器**：`pnpm@12.26.0`（已在 `package.json` 的 `packageManager` 与 `devEngines.packageManager` 中声明；本地安装 `pnpm` 后会自动匹配版本）。

## 常用命令

```bash
# 安装依赖（严格按锁文件）
pnpm install --frozen-lockfile

# 运行云同步脚本（推荐通过环境变量传入敏感 Token）
ACCESS_TOKEN="你的JWT_TOKEN" pnpm sync
# 或：pnpm start

# 可选环境变量覆盖：
# ACCESS_TOKEN   Supabase 用户 access_token（必填，也可直接修改 sync.ts）
# SAVE_FILE      存档文件路径（默认 ./save.json）
# MONEY_DELTA    增加的金钱数值（默认 10000）
# SUPABASE_URL   Supabase 服务地址
# API_KEY        Supabase publishable key

# TypeScript 类型检查
pnpm typecheck

# 运行单元测试
pnpm test

# 一键执行全部检查（提交前必跑）
pnpm check
```

## 开发与代码规范

1. **ESM 与导入后缀**：仓库启用 `"type": "module"` 与 `"module": "nodenext"`，TypeScript 相对路径导入必须使用 `.js` 后缀（例如 `import { wire } from "./utils/savewire.js";`），以同时兼容 `tsc` 与 `tsx`。
2. **严格类型检查**：保持 `tsconfig.json` 中的 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`verbatimModuleSyntax` 开启，不要通过放宽配置或随意使用 `any` / 非空断言来绕过类型错误。
3. **协议兼容性**：修改 `utils/savewire.ts` 时必须保持 `SLIM_PATHS`、`packMon`、`packDex`、`fmt: 2` 与游戏端 `wire()` 的字节/结构语义一致，并补充对应单元测试。
4. **运行依赖最小化**：本项目无需打包构建步骤，直接由 `tsx` 执行 TypeScript；测试使用 Node 内置 `node:test` + `node:assert/strict`，无必要不要引入额外第三方依赖。
5. **敏感信息与本地文件安全**：
   - 严禁将真实的 `ACCESS_TOKEN`（JWT）、`.env` 或个人存档 `save.json` 提交到 Git（已写入 `.gitignore`）。
   - 修改 `sync.ts` 后请检查 `git diff`，确认未混入个人 Token。

## 提交前检查清单

在提交代码或发起 PR 之前，请确保以下命令全部通过：

```bash
pnpm install --frozen-lockfile
pnpm check
```
