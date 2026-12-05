// sync.ts
import fs from "fs";
import { wire } from "./utils/savewire.js";

// ============ 配置区 ============
const SUPABASE_URL = "https://qglircqqrtgdvxawisoz.supabase.co";
const API_KEY = "sb_publishable_BCiE_porcfjQJ-a7-H5tIA_uj_MriW8";
// 从浏览器 localStorage 的 sb-xxx-auth-token 里取 access_token
const ACCESS_TOKEN = "你的JWT_TOKEN";

const SAVE_FILE = "./save.json";          // 完整存档文件
const MONEY_DELTA = 10000;                // 要加的金钱
// ================================

async function main() {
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

  const json = await res.json();
  console.log("Status:", res.status);
  console.log("Response:", JSON.stringify(json, null, 2));
}

main().catch(console.error);