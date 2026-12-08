# pokecatch-sync

Pokecatch 存档裁剪、压缩打包（`fmt: 2`）与 `cloud_sync_p` 增量（`delta`）云同步工具，同时提供 **Tampermonkey 油猴脚本** 和 **Node 命令行脚本**。

> [!WARNING]
> **免责声明（Disclaimer）**
>
> 1. **仅供学习与技术研究**：本项目及相关代码仅用于个人学习、数据结构/增量同步协议研究与前端脚本技术交流，严禁用于任何商业用途或恶意破坏游戏公平性的行为。
> 2. **风险自担**：修改或同步游戏存档可能违反目标游戏的服务条款，存在**存档损坏、数据丢失、回档、联机功能受限（Hold）或账号封禁**等风险。使用前请务必自行备份原始存档。
> 3. **责任免除**：本项目按「现状（AS IS）」提供，不附带任何明示或默示担保。作者及贡献者对因使用、误用或无法使用本项目导致的任何后果（包括但不限于游戏存档异常、数据丢失、联机限制或账号封禁）**概不负责**，全部风险与责任由使用者自行承担。
> 4. **权利声明**：本项目为第三方学习工具，与 Pokecatch 官方及任天堂 / The Pokémon Company 均无任何关联；涉及的游戏名称、资源及数据版权归各自原权利人所有。如权利人认为存在不当之处，请联系删除。

## 环境要求

- Node.js `>= 20`
- pnpm（推荐 `12.26.0`，`package.json` 已通过 `packageManager` / `devEngines` 锁定）

---

## 方式一：油猴脚本（推荐，直接操作游戏页 `localStorage`）

1. 在浏览器安装 Tampermonkey 插件。
2. [点击此处](https://github.com/Quirrel-zh/pokecatch-sync/raw/refs/heads/main/userscript/pokecatch-sync.user.js) 或新建脚本，将仓库中的 [userscript/pokecatch-sync.user.js](./userscript/pokecatch-sync.user.js) 全文粘贴保存（若修改了源码，先运行 `pnpm build:userscript` 重新生成）。
3. 打开 `https://pokecatch-online.app/` 并登录云存档，点击右下角 **⚡ Delta Sync** 按钮，面板提供 4 个功能页：
   - **💰 金钱道具**：修改金钱，点击展开 **82 种道具列表**（含官方图标、中文名称、详细说明、背包现存数量，支持分类与搜索），点选道具后可设置数量并立即同步或加入待同步清单。
   - **📖 宝可梦图鉴**：内置全 **649 只图鉴**（自动适配页面官方中文名，支持按地区 / 传说幻兽 / 未登录筛选与搜索），点击任意宝可梦可预览实时战斗属性，自定义 **等级（1~100）、异色、等阶（Rank 0~5）、地区、口味/性格** 并一键获得（同步点亮图鉴）。
   - **🎒 仓库管理**：列出当前仓库 `mons` 中所有宝可梦，支持行内快捷改等级、`Lv.50` / `Lv.100` 一键满级、展开修改异色/等阶/口味，以及 **队伍批量改等级 / 全仓库批量改等级**。
   - **⚙️ 工具**：支持**预览 Delta**、一键导出 `storage.json`（供 Node 使用）、以及 Console API `window.__pokecatchSync`。同步成功后自动写回三个 `localStorage` 键并启用防覆盖写保护，随后自动刷新生效。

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

---

## 开源协议（License）

本项目基于 [MIT License](./LICENSE) 开源，使用、修改与分发需保留原版权声明及许可条款。
