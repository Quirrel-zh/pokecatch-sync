// sync.ts
import fs from "node:fs";
import { wire } from "./utils/savewire.js";

// ============ 配置区 ============
const SUPABASE_URL = process.env.SUPABASE_URL ?? "https://qglircqqrtgdvxawisoz.supabase.co";
const API_KEY = process.env.API_KEY ?? "sb_publishable_BCiE_porcfjQJ-a7-H5tIA_uj_MriW8";
// 从浏览器 localStorage 的 sb-xxx-auth-token 里取 access_token（推荐通过环境变量 ACCESS_TOKEN 传入）
const ACCESS_TOKEN = process.env.ACCESS_TOKEN ?? "你的JWT_TOKEN";

const SAVE_FILE = process.env.SAVE_FILE ?? "./save.json";          // 完整存档文件
const MONEY_DELTA = process.env.MONEY_DELTA !== undefined
  ? Number(process.env.MONEY_DELTA)
  : 10000;                                                         // 要加的金钱
// ================================

async function main() {
  if (!ACCESS_TOKEN || ACCESS_TOKEN === "你的JWT_TOKEN") {
    throw new Error("请先配置有效的 ACCESS_TOKEN（可通过环境变量 ACCESS_TOKEN=... 或修改 sync.ts）");
  }
  if (!Number.isFinite(MONEY_DELTA)) {
    throw new Error(`MONEY_DELTA 必须是有效数字，当前值: ${process.env.MONEY_DELTA}`);
  }
  if (!fs.existsSync(SAVE_FILE)) {
    throw new Error(`未找到存档文件: ${SAVE_FILE}（请将完整存档保存为 save.json 或通过 SAVE_FILE 指定路径）`);
  }

  const save = JSON.parse(fs.readFileSync(SAVE_FILE, "utf-8"));

  // 1. 修改金钱
  save.money = (save.money || 0) + MONEY_DELTA;
  if (save.stats) {
    save.stats.earned = (save.stats.earned || 0) + MONEY_DELTA;
    save.stats.moneySeen = save.money;
  }

  // 2. 更新时间戳（最大化真实感）
  const now = Date.now();
  save.updatedAt = now;
  save.lastTick = now;
  if (save.pension) save.pension.tick = now;
  if (save.adv?.chTime) {
    const ch = Object.keys(save.adv.chTime)[0];
    if (ch) save.adv.chTime[ch] = (save.adv.chTime[ch] || 0) + 5000;
  }

  // 3. 打包（与游戏一致：slim + try + compact）
  const { data: packed, w } = wire(save, {
    slim: true,
    try: true,
    compact: true,
  });
  console.log("wire mode:", w);

  // 4. 构造请求体
  const body = {
    d: packed,
    base: new Date(now).toISOString(),
    fc: "0/0/0",
  };

  // 5. 发送
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cloud_sync_p`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": API_KEY,
      "Authorization": `Bearer ${ACCESS_TOKEN}`,
      "content-profile": "public",
      "origin": "https://pokecatch-online.app",
      "referer": "https://pokecatch-online.app/",
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let responseBody: unknown = text;
  if (text) {
    try {
      responseBody = JSON.parse(text);
    } catch {
      // 保持原始文本输出
    }
  }

  console.log("Status:", res.status);
  console.log("Response:", typeof responseBody === "string" ? responseBody : JSON.stringify(responseBody, null, 2));
  if (!res.ok) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});