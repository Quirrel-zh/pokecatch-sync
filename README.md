# pokecatch-sync

Pokecatch 存档裁剪、压缩打包（`fmt: 2`）与 `cloud_sync_p` 增量（`delta`）云同步工具，同时提供 **Tampermonkey 油猴脚本** 和 **Node 命令行脚本**。

## 环境要求

- Node.js `>= 20`
- pnpm（推荐 `12.26.0`，`package.json` 已通过 `packageManager` / `devEngines` 锁定）

---

## 方式一：油猴脚本（推荐，直接操作游戏页 `localStorage`）

1. 在浏览器安装 Tampermonkey 插件。
2. 新建脚本，将仓库中的 [userscript/pokecatch-sync.user.js](./userscript/pokecatch-sync.user.js) 全文粘贴保存（若修改了源码，先运行 `pnpm build:userscript` 重新生成）。
3. 打开 `https://pokecatch-online.app/` 并登录云存档，点击右下角 **⚡ Delta Sync** 按钮：
   - 自动读取 `localStorage` 中的 `gachamon-save-v1`、`pokecatch-cloud-parts`、`pokecatch-cloud-user` 和登录 `access_token`。
   - 支持**预览 Delta**（查看将发送的变更分片与字节数）、**修改金钱 / 道具并增量同步**（服务端返回 `full: true` 时自动降级全量重传）。
   - 同步成功后自动写回三个 `localStorage` 键，并锁定写入防止页面 `beforeunload` 用旧内存存档覆盖，随后自动刷新生效。
   - 也支持在浏览器 Console 中调用 `window.__pokecatchSync.syncWith((save) => { ... })` 做任意自定义修改后走 delta 同步。
   - 点击面板中的 **导出 storage.json** 可一键导出给 Node 脚本使用。

---

## 方式二：Node 命令行脚本

```bash
# 1. 拉取代码并安装依赖
pnpm install --frozen-lockfile

# 2. 检查类型、单元测试并验证油猴打包
pnpm check

# 3. 准备本地存档文件（二选一）：
#    A) 通过油猴面板点击“导出 storage.json”放到项目根目录
#    B) 手动保存 gachamon-save-v1 -> save.json，pokecatch-cloud-parts -> parts.json，pokecatch-cloud-user -> cloud-user.json

# 4. 先预览 delta（不发请求）
DRY_RUN=1 pnpm sync

# 5. 执行增量云同步（默认自动回写更新后的本地 JSON，便于连续同步）
ACCESS_TOKEN="你的JWT_TOKEN" pnpm sync
```

### 常用环境变量

| 变量名 | 说明 | 默认值 |
| --- | --- | --- |
| `ACCESS_TOKEN` | `sb-qglircqqrtgdvxawisoz-auth-token` 中的 `access_token` | 必填（或写在 `storage.json` / `sync.ts`） |
| `STORAGE_FILE` | 单文件快照路径（存在时优先使用） | `./storage.json` |
| `SAVE_FILE` | 完整存档 JSON 路径 | `./save.json` |
| `PARTS_FILE` | `pokecatch-cloud-parts` JSON 路径（存在时启用 delta） | `./parts.json` |
| `USER_FILE` | `pokecatch-cloud-user` JSON 路径 | `./cloud-user.json` |
| `MONEY_DELTA` | 要增加的金钱数额（设为 `0` 则仅同步当前修改） | `10000` |
| `DRY_RUN` | 设为 `1` 仅预览 delta 负载体，不发送请求 | 关闭 |
| `WRITE_BACK` | 设为 `0` 不回写本地文件 | 开启 |

> **安全提示**：`save.json`、`parts.json`、`cloud-user.json`、`storage.json` 与 `.env*` 均已加入 `.gitignore`，请勿将个人 JWT Token 或存档提交到 Git 仓库。
