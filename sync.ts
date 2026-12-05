// sync.ts — Node 端增量（delta）云同步脚本
import fs from "node:fs";
import {
  applyMoneyDelta,
  DEFAULT_API_KEY,
  DEFAULT_SUPABASE_URL,
  prepareCloudSync,
  STORAGE_KEYS,
  syncCloudSave,
  type CloudPartsState,
  type CloudUserState,
} from "./utils/cloudsync.js";
import type { AnyObj } from "./utils/savewire.js";

// ============ 配置区 ============
const SUPABASE_URL = process.env.SUPABASE_URL ?? DEFAULT_SUPABASE_URL;
const API_KEY = process.env.API_KEY ?? DEFAULT_API_KEY;
// 从浏览器 localStorage 的 sb-xxx-auth-token 里取 access_token（推荐通过环境变量 ACCESS_TOKEN 或 storage.json 传入）
const ACCESS_TOKEN_CONFIG = process.env.ACCESS_TOKEN ?? "你的JWT_TOKEN";

// 支持两种输入模式：
// 1. 单文件快照 storage.json（包含 save / parts / user / accessToken，可通过油猴面板一键导出）
// 2. 分离文件 save.json + parts.json（可选）+ cloud-user.json（可选）
const STORAGE_FILE = process.env.STORAGE_FILE ?? "./storage.json";
const SAVE_FILE = process.env.SAVE_FILE ?? "./save.json";
const PARTS_FILE = process.env.PARTS_FILE ?? "./parts.json";
const USER_FILE = process.env.USER_FILE ?? "./cloud-user.json";
const BASE_OVERRIDE = process.env.BASE ?? null;

const MONEY_DELTA = process.env.MONEY_DELTA !== undefined
  ? Number(process.env.MONEY_DELTA)
  : 10000;                                                         // 要加的金钱（设为 0 则仅同步改动）
const DRY_RUN = process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";
const WRITE_BACK = process.env.WRITE_BACK !== "0" && process.env.WRITE_BACK !== "false";
// ================================

interface LocalStorageSnapshot {
  save: AnyObj;
  parts?: CloudPartsState | null;
  user?: CloudUserState | null;
  accessToken?: string;
}

function readJsonIfExists<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
}

function loadInputs(): {
  source: "storage" | "separate";
  save: AnyObj;
  parts: CloudPartsState | null;
  user: CloudUserState | null;
  accessToken: string;
} {
  if (fs.existsSync(STORAGE_FILE)) {
    const snap = JSON.parse(fs.readFileSync(STORAGE_FILE, "utf-8")) as LocalStorageSnapshot;
    if (!snap || typeof snap !== "object" || !snap.save) {
      throw new Error(`快照文件 ${STORAGE_FILE} 缺少 save 字段`);
    }
    const token = ACCESS_TOKEN_CONFIG !== "你的JWT_TOKEN" && ACCESS_TOKEN_CONFIG
      ? ACCESS_TOKEN_CONFIG
      : (snap.accessToken ?? "你的JWT_TOKEN");
    return {
      source: "storage",
      save: snap.save,
      parts: snap.parts ?? null,
      user: snap.user ?? null,
      accessToken: token,
    };
  }

  if (!fs.existsSync(SAVE_FILE)) {
    throw new Error(
      `未找到存档文件: ${SAVE_FILE}（也未找到 ${STORAGE_FILE}；请导出完整存档为 save.json 或通过油猴导出 storage.json）`,
    );
  }

  return {
    source: "separate",
    save: JSON.parse(fs.readFileSync(SAVE_FILE, "utf-8")) as AnyObj,
    parts: readJsonIfExists<CloudPartsState>(PARTS_FILE),
    user: readJsonIfExists<CloudUserState>(USER_FILE),
    accessToken: ACCESS_TOKEN_CONFIG,
  };
}

async function main() {
  if (!Number.isFinite(MONEY_DELTA)) {
    throw new Error(`MONEY_DELTA 必须是有效数字，当前值: ${process.env.MONEY_DELTA}`);
  }

  const input = loadInputs();
  const base = BASE_OVERRIDE ?? input.parts?.base ?? input.user?.base ?? null;
  const updatedSave = applyMoneyDelta(input.save, MONEY_DELTA);

  if (DRY_RUN) {
    const prepared = prepareCloudSync(updatedSave, input.parts, base);
    const bytes = JSON.stringify(prepared.requestBody).length;
    console.log("DRY_RUN 预览（未发送网络请求）:");
    console.log("  source:", input.source);
    console.log("  wireMode:", prepared.wireMode);
    console.log("  syncMode:", prepared.useDelta ? "delta (p)" : "full (d)");
    console.log("  base:", prepared.effectiveBase);
    console.log("  x:", prepared.x);
    console.log("  deltaKeys:", prepared.p ? Object.keys(prepared.p.s) : []);
    console.log("  deletedKeys:", prepared.p ? prepared.p.g : []);
    console.log("  payloadBytes:", bytes);
    return;
  }

  if (!input.accessToken || input.accessToken === "你的JWT_TOKEN") {
    throw new Error(
      "请先配置有效的 ACCESS_TOKEN（可通过环境变量 ACCESS_TOKEN=...、storage.json 或修改 sync.ts）",
    );
  }

  const result = await syncCloudSave({
    save: updatedSave,
    accessToken: input.accessToken,
    parts: input.parts,
    base,
    userId: input.user?.user ?? input.parts?.user ?? null,
    supabaseUrl: SUPABASE_URL,
    apiKey: API_KEY,
    includeOriginHeaders: true,
  });

  console.log("HTTP Status:", result.httpStatus);
  console.log("Sync Mode:", result.mode, "| wireMode:", result.wireMode, "| payloadBytes:", result.payloadBytes);
  if (result.deltaKeys.length) {
    console.log("Delta Keys:", result.deltaKeys.join(", "));
  }

  if (!result.ok) {
    console.error("同步失败:", result.errorMessage ?? result.status);
    console.error(
      "Response:",
      typeof result.rawResponse === "string"
        ? result.rawResponse
        : JSON.stringify(result.rawResponse, null, 2),
    );
    process.exitCode = 1;
    return;
  }

  console.log("同步成功! wrote:", JSON.stringify(result.wrote));

  if (WRITE_BACK) {
    if (input.source === "storage") {
      const nextSnap: LocalStorageSnapshot = {
        save: updatedSave,
        parts: result.nextParts ?? input.parts,
        user: result.nextUser ?? input.user,
        ...(input.accessToken ? { accessToken: input.accessToken } : {}),
      };
      fs.writeFileSync(STORAGE_FILE, JSON.stringify(nextSnap, null, 2) + "\n", "utf-8");
      console.log(`已回写更新后的快照到 ${STORAGE_FILE}`);
    } else {
      fs.writeFileSync(SAVE_FILE, JSON.stringify(updatedSave, null, 2) + "\n", "utf-8");
      if (result.nextParts) {
        fs.writeFileSync(PARTS_FILE, JSON.stringify(result.nextParts, null, 2) + "\n", "utf-8");
      }
      if (result.nextUser) {
        fs.writeFileSync(USER_FILE, JSON.stringify(result.nextUser, null, 2) + "\n", "utf-8");
      }
      console.log(
        `已回写本地文件: ${SAVE_FILE}${result.nextParts ? `, ${PARTS_FILE}` : ""}${result.nextUser ? `, ${USER_FILE}` : ""}`,
      );
    }
  }

  console.log("\n如需同步回浏览器 localStorage，可在游戏页 Console 执行更新后的键值：");
  console.log(`  - ${STORAGE_KEYS.SAVE}`);
  if (result.nextParts) console.log(`  - ${STORAGE_KEYS.PARTS}`);
  if (result.nextUser) console.log(`  - ${STORAGE_KEYS.USER}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});