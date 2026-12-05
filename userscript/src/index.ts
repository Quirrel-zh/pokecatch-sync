import {
  applyMoneyDelta,
  DEFAULT_API_KEY,
  DEFAULT_SUPABASE_URL,
  prepareCloudSync,
  STORAGE_KEYS,
  syncCloudSave,
  type CloudPartsState,
  type CloudSyncResult,
  type CloudUserState,
} from "../../utils/cloudsync.js";
import { unpack, type AnyObj } from "../../utils/savewire.js";

declare function GM_registerMenuCommand(name: string, fn: () => void): number;
declare const unsafeWindow: (Window & typeof globalThis) | undefined;

interface BrowserSnapshot {
  save: AnyObj;
  parts: CloudPartsState | null;
  user: CloudUserState | null;
  accessToken: string | null;
}

const LOCKED_KEYS = new Set<string>([
  STORAGE_KEYS.SAVE,
  STORAGE_KEYS.PARTS,
  STORAGE_KEYS.USER,
]);

let storageLockActive = false;
let originalSetItem: ((key: string, value: string) => void) | null = null;

function installStorageGuard(): void {
  if (originalSetItem) return;
  const rawSetItem = Storage.prototype.setItem;
  originalSetItem = (key: string, value: string) => {
    rawSetItem.call(localStorage, key, value);
  };
  Storage.prototype.setItem = function guardedSetItem(key: string, value: string) {
    if (this === localStorage && storageLockActive && LOCKED_KEYS.has(key)) {
      return;
    }
    return rawSetItem.call(this, key, value);
  };
}

function safeSetLocalStorage(key: string, value: string): void {
  installStorageGuard();
  originalSetItem?.(key, value);
}

function readJsonStorage<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function findAccessToken(): string | null {
  const direct = readJsonStorage<{ access_token?: unknown }>(STORAGE_KEYS.AUTH);
  if (typeof direct?.access_token === "string" && direct.access_token) {
    return direct.access_token;
  }
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !/^sb-[a-z0-9-]+-auth-token$/i.test(k)) continue;
    const parsed = readJsonStorage<{ access_token?: unknown }>(k);
    if (typeof parsed?.access_token === "string" && parsed.access_token) {
      return parsed.access_token;
    }
  }
  return null;
}

function readBrowserSnapshot(): BrowserSnapshot {
  const rawSave = readJsonStorage<AnyObj>(STORAGE_KEYS.SAVE);
  if (!rawSave) {
    throw new Error(`localStorage 中未找到 ${STORAGE_KEYS.SAVE}`);
  }
  return {
    save: unpack(rawSave),
    parts: readJsonStorage<CloudPartsState>(STORAGE_KEYS.PARTS),
    user: readJsonStorage<CloudUserState>(STORAGE_KEYS.USER),
    accessToken: findAccessToken(),
  };
}

function applyItemDelta(save: AnyObj, itemId: string, countDelta: number): void {
  const trimmed = itemId.trim();
  const qty = Math.round(countDelta);
  if (!trimmed || !Number.isFinite(qty) || qty === 0) return;
  if (!save.items || typeof save.items !== "object" || Array.isArray(save.items)) {
    save.items = {};
  }
  const nextCount = (Number(save.items[trimmed]) || 0) + qty;
  if (nextCount > 0) {
    save.items[trimmed] = nextCount;
  } else {
    delete save.items[trimmed];
  }
}

function commitSyncedState(save: AnyObj, result: CloudSyncResult, autoReload: boolean): void {
  installStorageGuard();
  // 先写回最新数据，再锁定这 3 个 key，防止页面定时保存或 beforeunload 用内存旧存档覆盖
  storageLockActive = false;
  safeSetLocalStorage(STORAGE_KEYS.SAVE, JSON.stringify(save));
  if (result.nextParts) {
    safeSetLocalStorage(STORAGE_KEYS.PARTS, JSON.stringify(result.nextParts));
  }
  if (result.nextUser) {
    safeSetLocalStorage(STORAGE_KEYS.USER, JSON.stringify(result.nextUser));
  }
  storageLockActive = true;

  if (autoReload) {
    window.setTimeout(() => {
      window.location.reload();
    }, 350);
  }
}

async function runSyncWithMutator(
  mutator: (save: AnyObj) => void,
  options: { autoReload?: boolean; dryRun?: boolean } = {},
): Promise<{
  dryRun?: boolean;
  preview?: ReturnType<typeof prepareCloudSync>;
  result?: CloudSyncResult;
  save: AnyObj;
}> {
  const snap = readBrowserSnapshot();
  const base = snap.parts?.base ?? snap.user?.base ?? null;
  const draft: AnyObj = structuredClone(snap.save);
  mutator(draft);
  const nextSave = applyMoneyDelta(draft, 0);

  if (options.dryRun) {
    const preview = prepareCloudSync(nextSave, snap.parts, base);
    return { dryRun: true, preview, save: nextSave };
  }

  if (!snap.accessToken) {
    throw new Error("未找到登录 access_token，请先登录 Pokecatch 云存档账号");
  }

  const result = await syncCloudSave({
    save: nextSave,
    accessToken: snap.accessToken,
    parts: snap.parts,
    base,
    userId: snap.user?.user ?? snap.parts?.user ?? null,
    supabaseUrl: DEFAULT_SUPABASE_URL,
    apiKey: DEFAULT_API_KEY,
    includeOriginHeaders: false,
  });

  if (result.ok) {
    commitSyncedState(nextSave, result, options.autoReload ?? true);
  }
  return { result, save: nextSave };
}

function exportSnapshotFile(includeToken: boolean): void {
  const snap = readBrowserSnapshot();
  const payload = {
    save: snap.save,
    parts: snap.parts,
    user: snap.user,
    ...(includeToken && snap.accessToken ? { accessToken: snap.accessToken } : {}),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "storage.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function mountPanel(): void {
  if (document.getElementById("pc-delta-sync-root")) return;

  const root = document.createElement("div");
  root.id = "pc-delta-sync-root";
  root.style.cssText = [
    "position:fixed",
    "right:14px",
    "bottom:14px",
    "z-index:2147483647",
    "font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif",
    "font-size:13px",
    "color:#e8eefc",
  ].join(";");

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.textContent = "⚡ Delta Sync";
  toggleBtn.style.cssText = [
    "background:#1d2b4f",
    "color:#e8eefc",
    "border:1px solid #4c6cb8",
    "border-radius:999px",
    "padding:7px 13px",
    "cursor:pointer",
    "box-shadow:0 4px 14px rgba(0,0,0,0.35)",
    "font-weight:600",
  ].join(";");

  const panel = document.createElement("div");
  panel.style.cssText = [
    "display:none",
    "width:320px",
    "background:rgba(18,24,39,0.96)",
    "border:1px solid #3c5286",
    "border-radius:12px",
    "padding:12px",
    "margin-bottom:8px",
    "box-shadow:0 12px 28px rgba(0,0,0,0.5)",
    "backdrop-filter:blur(8px)",
  ].join(";");

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <strong style="font-size:14px;">Pokecatch Delta 同步助手</strong>
      <button type="button" data-act="refresh-info" style="background:#263458;color:#dbe7ff;border:1px solid #45609e;border-radius:6px;padding:2px 8px;cursor:pointer;">刷新状态</button>
    </div>
    <div data-role="info" style="background:#101625;border:1px solid #283655;border-radius:8px;padding:8px;margin-bottom:10px;line-height:1.5;font-size:12px;color:#b8c7ea;"></div>
    <label style="display:block;margin-bottom:4px;font-size:12px;color:#cbd7f3;">增加金钱（MONEY_DELTA）</label>
    <div style="display:flex;gap:6px;margin-bottom:6px;">
      <input data-role="money" type="number" value="10000" style="flex:1;min-width:0;background:#0d1320;color:#fff;border:1px solid #3a4f80;border-radius:6px;padding:5px 8px;" />
      <button type="button" data-preset="10000" style="background:#253356;color:#fff;border:1px solid #3f5891;border-radius:6px;padding:4px 7px;cursor:pointer;">+1万</button>
      <button type="button" data-preset="100000" style="background:#253356;color:#fff;border:1px solid #3f5891;border-radius:6px;padding:4px 7px;cursor:pointer;">+10万</button>
    </div>
    <label style="display:block;margin-bottom:4px;font-size:12px;color:#cbd7f3;">可选：增加道具（如 rare-candy / exp-candy-s）</label>
    <div style="display:flex;gap:6px;margin-bottom:8px;">
      <input data-role="item-id" type="text" placeholder="道具 ID（可留空）" style="flex:1.4;min-width:0;background:#0d1320;color:#fff;border:1px solid #3a4f80;border-radius:6px;padding:5px 8px;" />
      <input data-role="item-qty" type="number" value="0" style="flex:0.7;min-width:0;background:#0d1320;color:#fff;border:1px solid #3a4f80;border-radius:6px;padding:5px 8px;" />
    </div>
    <label style="display:flex;align-items:center;gap:6px;margin-bottom:10px;font-size:12px;color:#cbd7f3;cursor:pointer;">
      <input data-role="auto-reload" type="checkbox" checked />
      <span>同步成功后自动刷新页面（防止旧内存覆盖）</span>
    </label>
    <div style="display:flex;gap:6px;margin-bottom:8px;">
      <button type="button" data-act="preview" style="flex:1;background:#263659;color:#e8eefc;border:1px solid #4863a0;border-radius:7px;padding:7px;cursor:pointer;font-weight:600;">预览 Delta</button>
      <button type="button" data-act="sync" style="flex:1.2;background:#2e6f40;color:#fff;border:1px solid #479e60;border-radius:7px;padding:7px;cursor:pointer;font-weight:600;">增量同步</button>
    </div>
    <div style="display:flex;gap:6px;margin-bottom:8px;">
      <button type="button" data-act="export" style="flex:1;background:#1e2942;color:#c9d8f8;border:1px solid #3a4f80;border-radius:7px;padding:5px;cursor:pointer;font-size:12px;">导出 storage.json（不含 Token）</button>
      <button type="button" data-act="reload" style="background:#3e2d56;color:#e8dcfb;border:1px solid #6b4e96;border-radius:7px;padding:5px 9px;cursor:pointer;font-size:12px;">刷新</button>
    </div>
    <pre data-role="log" style="margin:0;max-height:140px;overflow:auto;white-space:pre-wrap;word-break:break-all;background:#0b101b;border:1px solid #263452;border-radius:8px;padding:7px;font-size:11px;color:#9fd3a8;">就绪：已自动监听本地存档状态。</pre>
  `;

  root.appendChild(panel);
  root.appendChild(toggleBtn);
  document.body.appendChild(root);

  const infoEl = panel.querySelector<HTMLElement>('[data-role="info"]');
  const logEl = panel.querySelector<HTMLElement>('[data-role="log"]');
  const moneyInput = panel.querySelector<HTMLInputElement>('[data-role="money"]');
  const itemIdInput = panel.querySelector<HTMLInputElement>('[data-role="item-id"]');
  const itemQtyInput = panel.querySelector<HTMLInputElement>('[data-role="item-qty"]');
  const reloadCheckbox = panel.querySelector<HTMLInputElement>('[data-role="auto-reload"]');

  const setLog = (msg: string, isError = false) => {
    if (!logEl) return;
    logEl.textContent = msg;
    logEl.style.color = isError ? "#ff9b9b" : "#9fd3a8";
  };

  const refreshInfo = () => {
    if (!infoEl) return;
    try {
      const snap = readBrowserSnapshot();
      const monsCount = Array.isArray(snap.save.mons) ? snap.save.mons.length : 0;
      const lines = [
        `金钱: ${Number(snap.save.money) || 0} | 宝可梦: ${monsCount}`,
        `Delta: ${snap.parts?.mode ?? "未初始化"} | x: ${snap.parts?.x ?? "-"}`,
        `Base: ${snap.parts?.base ?? snap.user?.base ?? "-"}`,
        `Token: ${snap.accessToken ? "已读取" : "未登录"} | 写保护: ${storageLockActive ? "已锁定" : "未锁定"}`,
      ];
      infoEl.textContent = lines.join("\n");
      infoEl.style.whiteSpace = "pre-line";
    } catch (err) {
      infoEl.textContent = err instanceof Error ? err.message : String(err);
    }
  };

  const togglePanel = () => {
    const visible = panel.style.display !== "none";
    panel.style.display = visible ? "none" : "block";
    if (!visible) refreshInfo();
  };

  toggleBtn.addEventListener("click", togglePanel);

  panel.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (moneyInput && btn.dataset.preset) moneyInput.value = btn.dataset.preset;
    });
  });

  const buildMutator = () => {
    const deltaMoney = Number(moneyInput?.value ?? 0);
    if (!Number.isFinite(deltaMoney)) {
      throw new Error("金钱数额必须是有效数字");
    }
    const itemId = itemIdInput?.value ?? "";
    const itemQty = Number(itemQtyInput?.value ?? 0);
    if (itemId.trim() && !Number.isFinite(itemQty)) {
      throw new Error("道具数量必须是有效数字");
    }
    return (save: AnyObj) => {
      if (deltaMoney !== 0) {
        const deltaInt = Math.round(deltaMoney);
        save.money = (Number(save.money) || 0) + deltaInt;
        if (save.stats && typeof save.stats === "object") {
          save.stats.earned = (Number(save.stats.earned) || 0) + deltaInt;
          const totalMoney = (Number(save.money) || 0) + (Number(save.link?.stash?.money) || 0);
          if (save.earnSince || "moneySeen" in save.stats) {
            save.stats.moneySeen = totalMoney;
          }
        }
      }
      if (itemId.trim() && itemQty !== 0) {
        applyItemDelta(save, itemId, itemQty);
      }
    };
  };

  panel.querySelector<HTMLButtonElement>('[data-act="refresh-info"]')?.addEventListener("click", () => {
    refreshInfo();
    setLog("状态已刷新。");
  });

  panel.querySelector<HTMLButtonElement>('[data-act="reload"]')?.addEventListener("click", () => {
    window.location.reload();
  });

  panel.querySelector<HTMLButtonElement>('[data-act="export"]')?.addEventListener("click", () => {
    try {
      exportSnapshotFile(false);
      setLog("已导出 storage.json（不含 accessToken，本地 Node 请配合环境变量 ACCESS_TOKEN 运行）。");
    } catch (err) {
      setLog(err instanceof Error ? err.message : String(err), true);
    }
  });

  panel.querySelector<HTMLButtonElement>('[data-act="preview"]')?.addEventListener("click", async () => {
    try {
      const out = await runSyncWithMutator(buildMutator(), { dryRun: true });
      const p = out.preview;
      if (!p) return;
      const bytes = JSON.stringify(p.requestBody).length;
      setLog(
        [
          `模式: ${p.useDelta ? "delta (p)" : "full (d)"} | wire: ${p.wireMode}`,
          `x: ${p.x ?? "-"} | base: ${p.effectiveBase ?? "-"}`,
          `变更分片 (${p.p ? Object.keys(p.p.s).length : 0}): ${p.p ? Object.keys(p.p.s).join(", ") : "-"}`,
          `请求大小: ${bytes} bytes`,
        ].join("\n"),
      );
    } catch (err) {
      setLog(err instanceof Error ? err.message : String(err), true);
    }
  });

  panel.querySelector<HTMLButtonElement>('[data-act="sync"]')?.addEventListener("click", async () => {
    setLog("正在发送 delta 同步请求...");
    try {
      const autoReload = reloadCheckbox?.checked ?? true;
      const out = await runSyncWithMutator(buildMutator(), { autoReload });
      const res = out.result;
      if (!res) return;
      if (!res.ok) {
        setLog(`同步失败 (${res.status} / HTTP ${res.httpStatus}): ${res.errorMessage ?? ""}`, true);
        return;
      }
      refreshInfo();
      setLog(
        [
          `同步成功! mode=${res.mode}, ${res.payloadBytes} bytes`,
          `new x: ${res.wrote?.x ?? "-"}`,
          `new base: ${res.wrote?.updated_at ?? "-"}`,
          autoReload ? "已写回 localStorage 并锁定防覆盖，即将自动刷新..." : "已写回 localStorage 并锁定防覆盖，请点击“刷新”生效。",
        ].join("\n"),
      );
    } catch (err) {
      setLog(err instanceof Error ? err.message : String(err), true);
    }
  });

  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("打开 / 收起 Delta 同步面板", togglePanel);
  }
}

// 暴露控制台 API，方便进阶自定义改存档后直接走 delta 同步
const api = {
  readSnapshot: readBrowserSnapshot,
  exportSnapshot: exportSnapshotFile,
  addMoney: (deltaMoney: number, autoReload = true) =>
    runSyncWithMutator(
      (save) => {
        const deltaInt = Math.round(deltaMoney);
        if (deltaInt === 0) return;
        save.money = (Number(save.money) || 0) + deltaInt;
        if (save.stats && typeof save.stats === "object") {
          save.stats.earned = (Number(save.stats.earned) || 0) + deltaInt;
          const totalMoney = (Number(save.money) || 0) + (Number(save.link?.stash?.money) || 0);
          if (save.earnSince || "moneySeen" in save.stats) {
            save.stats.moneySeen = totalMoney;
          }
        }
      },
      { autoReload },
    ),
  syncWith: (mutator: (save: AnyObj) => void, options?: { autoReload?: boolean; dryRun?: boolean }) =>
    runSyncWithMutator(mutator, options),
};

const targetWindow = (typeof unsafeWindow !== "undefined" ? unsafeWindow : window) as Window & {
  __pokecatchSync?: typeof api;
};
targetWindow.__pokecatchSync = api;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountPanel, { once: true });
} else {
  mountPanel();
}
