# pokecatch-sync

Pokecatch 存档裁剪、压缩打包（`fmt: 2`）与云端同步脚本。

## 环境要求

- Node.js `>= 20`
- pnpm（推荐 `12.26.0`，`package.json` 已通过 `packageManager` / `devEngines` 锁定）

## 本地快速开始

```bash
# 1. 拉取代码并安装依赖
pnpm install --frozen-lockfile

# 2. 检查类型与单元测试
pnpm check

# 3. 将完整存档放到项目根目录并命名为 save.json，然后运行同步
ACCESS_TOKEN="你的JWT_TOKEN" pnpm sync
```

### 可选环境变量

| 变量名 | 说明 | 默认值 |
| --- | --- | --- |
| `ACCESS_TOKEN` | 浏览器 `localStorage` 中 `sb-xxx-auth-token` 里的 `access_token` | 必填（也可在 `sync.ts` 中配置） |
| `SAVE_FILE` | 完整存档 JSON 路径 | `./save.json` |
| `MONEY_DELTA` | 要增加的金钱数额 | `10000` |

> **安全提示**：`save.json` 与 `.env*` 已加入 `.gitignore`，请勿将个人 JWT Token 或存档提交到 Git 仓库。
