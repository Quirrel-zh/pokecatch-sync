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
import {
  addItemToSave,
  addMonToSave,
  batchSetMonLevels,
  buildTaste,
  calcMonStats,
  clampLevel,
  clampRank,
  createMon,
  getItemIconPath,
  getMonSpritePath,
  inferCurrentRegion,
  ITEM_BY_ID,
  ITEM_CATALOG,
  ITEM_CATEGORIES,
  POKEDEX_BY_ID,
  POKEDEX_LIST,
  REGIONS,
  TASTE_STATS,
  TYPE_META,
  updateMonInSave,
  type ItemCategory,
  type MonTaste,
  type MonUpdatePatch,
  type PokedexEntry,
  type TasteStat,
} from "../../utils/gamedata.js";
import { unpack, type AnyObj } from "../../utils/savewire.js";

declare function GM_registerMenuCommand(name: string, fn: () => void): number;
declare const unsafeWindow: (Window & typeof globalThis) | undefined;

interface PageI18nBundle {
  pokemon?: Record<string, [string?, string?, string?]>;
  items?: Record<string, string>;
}

interface GamePageWindow extends Window {
  I18N_DATA?: Record<string, PageI18nBundle>;
  __pokecatchSync?: typeof api;
}

interface BrowserSnapshot {
  save: AnyObj;
  parts: CloudPartsState | null;
  user: CloudUserState | null;
  accessToken: string | null;
}

type TabId = "items" | "dex" | "pc" | "tools";

const LOCKED_KEYS = new Set<string>([
  STORAGE_KEYS.SAVE,
  STORAGE_KEYS.PARTS,
  STORAGE_KEYS.USER,
]);

let storageLockActive = false;
let originalSetItem: ((key: string, value: string) => void) | null = null;

function getPageWindow(): GamePageWindow {
  return (typeof unsafeWindow !== "undefined" ? unsafeWindow : window) as GamePageWindow;
}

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

function getPageI18n(): PageI18nBundle | null {
  const data = getPageWindow().I18N_DATA;
  if (!data || typeof data !== "object") return null;
  const lang = document.documentElement.lang || "zh-Hans";
  return data[lang] ?? data["zh-Hans"] ?? data.en ?? null;
}

function getMonDisplayName(id: number): string {
  const i18nName = getPageI18n()?.pokemon?.[String(id)]?.[0];
  if (i18nName) return i18nName;
  return POKEDEX_BY_ID.get(id)?.frName ?? `#${id}`;
}

function getItemDisplayName(itemId: string): string {
  const entry = ITEM_BY_ID.get(itemId);
  const i18nName = getPageI18n()?.items?.[itemId];
  return entry?.zhName ?? i18nName ?? itemId;
}

function escHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function applyMoneyMutation(save: AnyObj, deltaMoney: number): void {
  const deltaInt = Math.round(deltaMoney);
  if (!Number.isFinite(deltaInt) || deltaInt === 0) return;
  save.money = (Number(save.money) || 0) + deltaInt;
  if (save.stats && typeof save.stats === "object") {
    save.stats.earned = (Number(save.stats.earned) || 0) + deltaInt;
    const totalMoney = (Number(save.money) || 0) + (Number(save.link?.stash?.money) || 0);
    if (save.earnSince || "moneySeen" in save.stats) {
      save.stats.moneySeen = totalMoney;
    }
  }
}

function commitSyncedState(save: AnyObj, result: CloudSyncResult, autoReload: boolean): void {
  installStorageGuard();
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

function injectStyles(): void {
  if (document.getElementById("pc-delta-sync-styles")) return;
  const style = document.createElement("style");
  style.id = "pc-delta-sync-styles";
  style.textContent = `
    #pc-delta-sync-root {
      position: fixed;
      right: 14px;
      bottom: 14px;
      z-index: 2147483647;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      color: #e8eefc;
      line-height: 1.4;
    }
    #pc-delta-sync-root * { box-sizing: border-box; }
    .pcs-toggle {
      background: linear-gradient(135deg, #213463, #172342);
      color: #eef3ff;
      border: 1px solid #4c6cb8;
      border-radius: 999px;
      padding: 8px 14px;
      cursor: pointer;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.42);
      font-weight: 600;
      font-size: 13px;
    }
    .pcs-panel {
      display: none;
      width: 440px;
      max-width: calc(100vw - 24px);
      max-height: calc(100vh - 70px);
      flex-direction: column;
      background: rgba(15, 21, 35, 0.97);
      border: 1px solid #3c5286;
      border-radius: 14px;
      padding: 12px;
      margin-bottom: 8px;
      box-shadow: 0 16px 38px rgba(0, 0, 0, 0.58);
      backdrop-filter: blur(10px);
      overflow: hidden;
    }
    .pcs-panel.open { display: flex; }
    .pcs-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
    }
    .pcs-info {
      background: #0e1424;
      border: 1px solid #263556;
      border-radius: 8px;
      padding: 6px 8px;
      margin-bottom: 8px;
      font-size: 11.5px;
      color: #b5c6ec;
      white-space: pre-line;
    }
    .pcs-tabs {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 5px;
      margin-bottom: 9px;
    }
    .pcs-tab {
      background: #172139;
      color: #b7c8ec;
      border: 1px solid #2d406b;
      border-radius: 8px;
      padding: 6px 4px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    .pcs-tab.active {
      background: #2b4480;
      color: #ffffff;
      border-color: #6489de;
    }
    .pcs-body {
      flex: 1;
      overflow-y: auto;
      padding-right: 2px;
      min-height: 180px;
    }
    .pcs-section {
      background: #11182b;
      border: 1px solid #253456;
      border-radius: 10px;
      padding: 9px;
      margin-bottom: 8px;
    }
    .pcs-row { display: flex; gap: 6px; align-items: center; }
    .pcs-col { display: flex; flex-direction: column; gap: 6px; }
    .pcs-input, .pcs-select {
      background: #0b1120;
      color: #f3f7ff;
      border: 1px solid #384e7f;
      border-radius: 6px;
      padding: 5px 8px;
      font-size: 12px;
      min-width: 0;
    }
    .pcs-btn {
      background: #243459;
      color: #e9f0ff;
      border: 1px solid #415c96;
      border-radius: 7px;
      padding: 5px 9px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }
    .pcs-btn:hover { filter: brightness(1.12); }
    .pcs-btn-primary {
      background: #2b6f40;
      border-color: #48a363;
      color: #ffffff;
    }
    .pcs-btn-accent {
      background: #33529c;
      border-color: #5b80d6;
      color: #ffffff;
    }
    .pcs-btn-warn {
      background: #613548;
      border-color: #9e5676;
      color: #ffe8f1;
    }
    .pcs-btn-sm {
      padding: 3px 7px;
      font-size: 11px;
      border-radius: 5px;
    }
    .pcs-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin: 6px 0;
    }
    .pcs-pill {
      background: #18233d;
      color: #b7c8ec;
      border: 1px solid #2e416e;
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    .pcs-pill.active {
      background: #315097;
      color: #fff;
      border-color: #6b8fe3;
    }
    .pcs-list {
      max-height: 230px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: 6px;
    }
    .pcs-item-row {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 6px 7px;
      border-radius: 8px;
      background: #0d1424;
      border: 1px solid #223052;
      cursor: pointer;
      text-align: left;
      width: 100%;
      color: inherit;
    }
    .pcs-item-row:hover { border-color: #4c6cb8; }
    .pcs-item-row.selected {
      background: #1a2a4f;
      border-color: #6d95f0;
    }
    .pcs-item-icon {
      width: 26px;
      height: 26px;
      object-fit: contain;
      flex-shrink: 0;
      image-rendering: pixelated;
      background: rgba(255,255,255,0.04);
      border-radius: 5px;
      padding: 2px;
    }
    .pcs-dex-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 5px;
      max-height: 215px;
      overflow-y: auto;
      margin-top: 6px;
    }
    .pcs-dex-card {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 5px 3px;
      border-radius: 8px;
      background: #0d1424;
      border: 1px solid #223052;
      cursor: pointer;
      color: inherit;
      position: relative;
      text-align: center;
    }
    .pcs-dex-card:hover { border-color: #4c6cb8; }
    .pcs-dex-card.selected {
      background: #1a2a4f;
      border-color: #6d95f0;
    }
    .pcs-dex-card img {
      width: 42px;
      height: 42px;
      object-fit: contain;
      image-rendering: pixelated;
    }
    .pcs-badge {
      display: inline-block;
      border-radius: 4px;
      padding: 1px 5px;
      font-size: 10px;
      font-weight: 700;
      color: #fff;
      text-shadow: 0 1px 1px rgba(0,0,0,0.45);
    }
    .pcs-tag {
      display: inline-block;
      border-radius: 4px;
      padding: 1px 5px;
      font-size: 10px;
      background: #233359;
      color: #c9d9ff;
      border: 1px solid #3b538a;
    }
    .pcs-stats-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4px;
      margin: 6px 0;
      font-size: 11px;
    }
    .pcs-stat-cell {
      background: #0b1120;
      border: 1px solid #223052;
      border-radius: 6px;
      padding: 3px 6px;
      display: flex;
      justify-content: space-between;
    }
    .pcs-pc-row {
      background: #0d1424;
      border: 1px solid #223052;
      border-radius: 8px;
      padding: 6px 8px;
    }
    .pcs-pc-row.dirty {
      border-color: #55a86f;
      background: #12231e;
    }
    .pcs-log {
      margin: 8px 0 0;
      max-height: 92px;
      overflow: auto;
      white-space: pre-wrap;
      word-break: break-all;
      background: #0a0f1a;
      border: 1px solid #253452;
      border-radius: 8px;
      padding: 6px 8px;
      font-size: 11px;
      color: #9fd3a8;
    }
    .pcs-muted { color: #8ea2ce; font-size: 11px; }
    .pcs-warn-text { color: #ffd180; font-size: 11px; }
  `;
  document.head.appendChild(style);
}

function renderTypeBadges(types: readonly string[]): string {
  return types
    .map((t) => {
      const meta = TYPE_META[t] ?? { zh: t, color: "#607090" };
      return `<span class="pcs-badge" style="background:${meta.color}">${escHtml(meta.zh)}</span>`;
    })
    .join(" ");
}

function mountPanel(): void {
  if (document.getElementById("pc-delta-sync-root")) return;
  injectStyles();

  const root = document.createElement("div");
  root.id = "pc-delta-sync-root";

  const panel = document.createElement("div");
  panel.className = "pcs-panel";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "pcs-toggle";
  toggleBtn.textContent = "⚡ Delta Sync";

  panel.innerHTML = `
    <div class="pcs-head">
      <strong style="font-size:14px;">Pokecatch Delta 同步助手</strong>
      <div class="pcs-row">
        <button type="button" class="pcs-btn pcs-btn-sm" data-act="refresh-all">刷新状态</button>
        <button type="button" class="pcs-btn pcs-btn-sm" data-act="close">收起</button>
      </div>
    </div>
    <div class="pcs-info" data-role="info"></div>
    <div class="pcs-tabs">
      <button type="button" class="pcs-tab active" data-tab="items">💰 金钱道具</button>
      <button type="button" class="pcs-tab" data-tab="dex">📖 宝可梦图鉴</button>
      <button type="button" class="pcs-tab" data-tab="pc">🎒 仓库管理</button>
      <button type="button" class="pcs-tab" data-tab="tools">⚙️ 工具</button>
    </div>
    <div class="pcs-body" data-role="body"></div>
    <pre class="pcs-log" data-role="log">就绪：点击各标签可修改金钱、选择道具、从图鉴获取宝可梦或调整仓库等级。</pre>
  `;

  root.appendChild(panel);
  root.appendChild(toggleBtn);
  document.body.appendChild(root);

  const infoEl = panel.querySelector<HTMLElement>('[data-role="info"]');
  const bodyEl = panel.querySelector<HTMLElement>('[data-role="body"]');
  const logEl = panel.querySelector<HTMLElement>('[data-role="log"]');

  // UI 状态
  let activeTab: TabId = "items";
  let autoReload = true;

  // Tab 1: 金钱与道具状态
  let moneyDelta = 10000;
  let itemListOpen = false;
  let itemCat: ItemCategory | "all" = "all";
  let itemSearch = "";
  let selectedItemId: string | null = null;
  let selectedItemQty = 10;
  const queuedItems = new Map<string, number>();

  // Tab 2: 宝可梦图鉴状态
  let dexFilter = "kanto";
  let dexSearch = "";
  let dexLimit = 80;
  let selectedDexId = 25;
  let dexMonLevel = 20;
  let dexMonShiny = false;
  let dexMonRank = 0;
  let dexMonReg = "";
  let dexTasteUp: TasteStat | "" = "";
  let dexTasteDown: TasteStat | "" = "";
  let dexRegister = true;

  // Tab 3: 仓库管理状态
  let pcFilter: "all" | "team" | "shiny" = "all";
  let pcSort: "default" | "lv-desc" | "lv-asc" | "id" = "default";
  let pcSearch = "";
  let pcBatchLevel = 100;
  let expandedPcUid: string | null = null;
  const pcEdits = new Map<string, MonUpdatePatch>();

  const setLog = (msg: string, isError = false) => {
    if (!logEl) return;
    logEl.textContent = msg;
    logEl.style.color = isError ? "#ff9b9b" : "#9fd3a8";
  };

  const safeReadSnap = (): BrowserSnapshot | null => {
    try {
      return readBrowserSnapshot();
    } catch (err) {
      setLog(err instanceof Error ? err.message : String(err), true);
      return null;
    }
  };

  const refreshInfo = () => {
    if (!infoEl) return;
    try {
      const snap = readBrowserSnapshot();
      const monsCount = Array.isArray(snap.save.mons) ? snap.save.mons.length : 0;
      const dexCount = snap.save.dex && typeof snap.save.dex === "object" ? Object.keys(snap.save.dex).length : 0;
      if (!dexMonReg) dexMonReg = inferCurrentRegion(snap.save);
      infoEl.textContent = [
        `金钱: ${Number(snap.save.money) || 0} | 仓库: ${monsCount} 只 | 图鉴: ${dexCount}/649`,
        `Delta: ${snap.parts?.mode ?? "未初始化"} | x: ${snap.parts?.x ?? "-"} | Token: ${snap.accessToken ? "已读取" : "未登录"}${storageLockActive ? " | 🔒写保护中" : ""}`,
      ].join("\n");
    } catch (err) {
      infoEl.textContent = err instanceof Error ? err.message : String(err);
    }
  };

  const formatPreviewLog = (preview: ReturnType<typeof prepareCloudSync>): string => {
    const bytes = JSON.stringify(preview.requestBody).length;
    const keys = preview.p ? Object.keys(preview.p.s) : [];
    return [
      `[预览] 模式: ${preview.useDelta ? "delta (p)" : "full (d)"} | wire: ${preview.wireMode} | ${bytes} bytes`,
      `x: ${preview.x ?? "-"} | base: ${preview.effectiveBase ?? "-"}`,
      `变更分片 (${keys.length}): ${keys.length ? keys.join(", ") : "无变更"}`,
    ].join("\n");
  };

  const executeMutator = async (
    mutator: (save: AnyObj) => void,
    dryRun: boolean,
    successNote: string,
    onSuccess?: () => void,
  ) => {
    setLog(dryRun ? "正在计算 Delta 预览..." : "正在发送 Delta 同步请求...");
    try {
      const out = await runSyncWithMutator(mutator, { autoReload, dryRun });
      if (dryRun && out.preview) {
        setLog(formatPreviewLog(out.preview));
        return;
      }
      const res = out.result;
      if (!res) return;
      if (!res.ok) {
        setLog(`同步失败 (${res.status} / HTTP ${res.httpStatus}): ${res.errorMessage ?? ""}`, true);
        return;
      }
      onSuccess?.();
      refreshInfo();
      setLog(
        [
          `${successNote} (mode=${res.mode}, ${res.payloadBytes} bytes)`,
          `new x: ${res.wrote?.x ?? "-"} | new base: ${res.wrote?.updated_at ?? "-"}`,
          autoReload ? "已写回 localStorage 并锁定防覆盖，即将自动刷新..." : "已写回 localStorage 并锁定防覆盖，请手动刷新页面生效。",
        ].join("\n"),
      );
    } catch (err) {
      setLog(err instanceof Error ? err.message : String(err), true);
    }
  };

  // ============ Tab 1: 金钱 & 道具列表 ============
  const renderItemsTab = (snap: BrowserSnapshot | null) => {
    if (!bodyEl) return;
    const ownedItems = (snap?.save.items && typeof snap.save.items === "object"
      ? snap.save.items
      : {}) as Record<string, number>;

    const q = itemSearch.trim().toLowerCase();
    const filteredItems = ITEM_CATALOG.filter((it) => {
      if (itemCat !== "all" && it.cat !== itemCat) return false;
      if (!q) return true;
      const liveName = getItemDisplayName(it.id).toLowerCase();
      return (
        liveName.includes(q) ||
        it.zhName.toLowerCase().includes(q) ||
        it.frName.toLowerCase().includes(q) ||
        it.id.toLowerCase().includes(q) ||
        it.desc.toLowerCase().includes(q)
      );
    });

    const selectedEntry = selectedItemId ? ITEM_BY_ID.get(selectedItemId) ?? null : null;
    const queuedEntries = [...queuedItems.entries()].filter(([, qty]) => qty !== 0);

    bodyEl.innerHTML = `
      <div class="pcs-section">
        <div style="font-weight:600;margin-bottom:6px;">💰 增加金钱</div>
        <div class="pcs-row">
          <input class="pcs-input" style="flex:1;" type="number" data-el="money-input" value="${moneyDelta}" />
          <button type="button" class="pcs-btn pcs-btn-sm" data-money-preset="10000">+1万</button>
          <button type="button" class="pcs-btn pcs-btn-sm" data-money-preset="100000">+10万</button>
          <button type="button" class="pcs-btn pcs-btn-sm" data-money-preset="1000000">+100万</button>
        </div>
      </div>

      <div class="pcs-section">
        <button type="button" class="pcs-btn" style="width:100%;display:flex;justify-content:space-between;align-items:center;" data-act="toggle-item-list">
          <span>📦 道具列表（共 ${ITEM_CATALOG.length} 种，含名称与说明）</span>
          <span>${itemListOpen ? "收起 ▴" : "点击展开 ▾"}</span>
        </button>

        ${itemListOpen ? `
          <div style="margin-top:8px;">
            <input class="pcs-input" style="width:100%;" type="text" placeholder="搜索道具名称 / ID / 说明（如 糖果、石、星桃果）..." data-el="item-search" value="${escHtml(itemSearch)}" />
            <div class="pcs-pills">
              ${ITEM_CATEGORIES.map((c) => `
                <button type="button" class="pcs-pill${itemCat === c.id ? " active" : ""}" data-item-cat="${c.id}">${escHtml(c.label)}</button>
              `).join("")}
            </div>
            <div class="pcs-list" data-el="item-list">
              ${filteredItems.length === 0 ? `<div class="pcs-muted" style="padding:10px;text-align:center;">未找到匹配道具</div>` : filteredItems.map((it) => {
                const owned = Number(ownedItems[it.id]) || 0;
                const queued = queuedItems.get(it.id) || 0;
                const displayName = getItemDisplayName(it.id);
                return `
                  <button type="button" class="pcs-item-row${selectedItemId === it.id ? " selected" : ""}" data-pick-item="${escHtml(it.id)}">
                    <img class="pcs-item-icon" src="${escHtml(getItemIconPath(it.id))}" alt="" />
                    <div style="flex:1;min-width:0;">
                      <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
                        <strong style="font-size:12.5px;color:#f0f5ff;">${escHtml(displayName)}</strong>
                        <span class="pcs-muted">背包 ×${owned}${queued ? ` <b style="color:#7ef2a3;">(${queued > 0 ? "+" : ""}${queued})</b>` : ""}</span>
                      </div>
                      <div class="pcs-muted" style="font-size:11px;margin-top:1px;">${escHtml(it.desc)}</div>
                      <div class="pcs-muted" style="font-size:10px;opacity:0.75;">ID: ${escHtml(it.id)}</div>
                    </div>
                  </button>
                `;
              }).join("")}
            </div>
          </div>
        ` : `<div class="pcs-muted" style="margin-top:6px;">点击上方按钮展开全部 82 种道具，选择后可自由设置增减数量。</div>`}

        ${selectedEntry ? `
          <div style="margin-top:8px;padding:8px;background:#0c1324;border:1px solid #4867ad;border-radius:8px;">
            <div class="pcs-row" style="margin-bottom:6px;">
              <img class="pcs-item-icon" src="${escHtml(getItemIconPath(selectedEntry.id))}" alt="" />
              <div style="flex:1;min-width:0;">
                <div><strong>${escHtml(getItemDisplayName(selectedEntry.id))}</strong> <span class="pcs-muted">(${escHtml(selectedEntry.id)})</span></div>
                <div class="pcs-muted">${escHtml(selectedEntry.desc)}</div>
              </div>
            </div>
            <div class="pcs-row" style="margin-bottom:6px;">
              <span class="pcs-muted">数量:</span>
              <input class="pcs-input" style="width:82px;" type="number" data-el="item-qty" value="${selectedItemQty}" />
              <button type="button" class="pcs-btn pcs-btn-sm" data-qty-preset="1">+1</button>
              <button type="button" class="pcs-btn pcs-btn-sm" data-qty-preset="10">+10</button>
              <button type="button" class="pcs-btn pcs-btn-sm" data-qty-preset="50">+50</button>
              <button type="button" class="pcs-btn pcs-btn-sm" data-qty-preset="99">+99</button>
            </div>
            <div class="pcs-row">
              <button type="button" class="pcs-btn pcs-btn-accent" style="flex:1;" data-act="queue-item">加入待同步清单</button>
              <button type="button" class="pcs-btn pcs-btn-primary" style="flex:1;" data-act="sync-single-item">立即同步该道具</button>
            </div>
          </div>
        ` : ""}
      </div>

      ${queuedEntries.length > 0 ? `
        <div class="pcs-section">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
            <strong>📋 待同步道具清单 (${queuedEntries.length})</strong>
            <button type="button" class="pcs-btn pcs-btn-sm pcs-btn-warn" data-act="clear-item-queue">清空</button>
          </div>
          <div class="pcs-pills">
            ${queuedEntries.map(([id, qty]) => `
              <span class="pcs-tag">${escHtml(getItemDisplayName(id))} ${qty > 0 ? "+" : ""}${qty} <a href="#" data-rm-queue="${escHtml(id)}" style="color:#ff9b9b;text-decoration:none;margin-left:3px;">×</a></span>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div class="pcs-row">
        <button type="button" class="pcs-btn" style="flex:1;" data-act="preview-items">预览 Delta</button>
        <button type="button" class="pcs-btn pcs-btn-primary" style="flex:1.4;" data-act="sync-items">执行增量同步（金钱+清单）</button>
      </div>
    `;

    // Bind events
    const moneyEl = bodyEl.querySelector<HTMLInputElement>('[data-el="money-input"]');
    moneyEl?.addEventListener("input", () => {
      const v = Number(moneyEl.value);
      if (Number.isFinite(v)) moneyDelta = v;
    });
    bodyEl.querySelectorAll<HTMLButtonElement>("[data-money-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        moneyDelta = Number(btn.dataset.moneyPreset ?? 0);
        if (moneyEl) moneyEl.value = String(moneyDelta);
      });
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="toggle-item-list"]')?.addEventListener("click", () => {
      itemListOpen = !itemListOpen;
      renderActiveTab();
    });

    const searchEl = bodyEl.querySelector<HTMLInputElement>('[data-el="item-search"]');
    searchEl?.addEventListener("input", () => {
      itemSearch = searchEl.value;
      const pos = searchEl.selectionStart ?? itemSearch.length;
      renderActiveTab();
      const nextSearch = bodyEl.querySelector<HTMLInputElement>('[data-el="item-search"]');
      nextSearch?.focus();
      nextSearch?.setSelectionRange(pos, pos);
    });

    bodyEl.querySelectorAll<HTMLButtonElement>("[data-item-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        itemCat = (btn.dataset.itemCat as ItemCategory | "all") ?? "all";
        renderActiveTab();
      });
    });

    bodyEl.querySelectorAll<HTMLButtonElement>("[data-pick-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedItemId = btn.dataset.pickItem ?? null;
        renderActiveTab();
      });
    });

    const qtyEl = bodyEl.querySelector<HTMLInputElement>('[data-el="item-qty"]');
    qtyEl?.addEventListener("input", () => {
      const v = Number(qtyEl.value);
      if (Number.isFinite(v)) selectedItemQty = v;
    });
    bodyEl.querySelectorAll<HTMLButtonElement>("[data-qty-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedItemQty = Number(btn.dataset.qtyPreset ?? 1);
        if (qtyEl) qtyEl.value = String(selectedItemQty);
      });
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="queue-item"]')?.addEventListener("click", () => {
      if (!selectedItemId) return;
      if (!Number.isFinite(selectedItemQty) || Math.round(selectedItemQty) === 0) {
        setLog("请输入非零的有效数量。", true);
        return;
      }
      const next = (queuedItems.get(selectedItemId) ?? 0) + Math.round(selectedItemQty);
      if (next === 0) queuedItems.delete(selectedItemId);
      else queuedItems.set(selectedItemId, next);
      setLog(`已加入清单：${getItemDisplayName(selectedItemId)} (${next > 0 ? "+" : ""}${next})`);
      renderActiveTab();
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="sync-single-item"]')?.addEventListener("click", () => {
      if (!selectedItemId) return;
      const targetId = selectedItemId;
      const qty = Math.round(selectedItemQty);
      if (!Number.isFinite(qty) || qty === 0) {
        setLog("请输入非零的有效数量。", true);
        return;
      }
      void executeMutator(
        (save) => {
          addItemToSave(save, targetId, qty);
        },
        false,
        `道具同步成功：${getItemDisplayName(targetId)} ${qty > 0 ? "+" : ""}${qty}`,
      );
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="clear-item-queue"]')?.addEventListener("click", () => {
      queuedItems.clear();
      renderActiveTab();
    });

    bodyEl.querySelectorAll<HTMLAnchorElement>("[data-rm-queue]").forEach((a) => {
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        const id = a.dataset.rmQueue;
        if (id) queuedItems.delete(id);
        renderActiveTab();
      });
    });

    const buildMoneyAndItemsMutator = () => {
      if (!Number.isFinite(moneyDelta)) throw new Error("金钱数额必须是有效数字");
      const itemsSnapshot = [...queuedItems.entries()];
      const dm = moneyDelta;
      return (save: AnyObj) => {
        applyMoneyMutation(save, dm);
        for (const [id, qty] of itemsSnapshot) {
          addItemToSave(save, id, qty);
        }
      };
    };

    bodyEl.querySelector<HTMLButtonElement>('[data-act="preview-items"]')?.addEventListener("click", () => {
      try {
        void executeMutator(buildMoneyAndItemsMutator(), true, "");
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="sync-items"]')?.addEventListener("click", () => {
      try {
        void executeMutator(buildMoneyAndItemsMutator(), false, "金钱/道具增量同步成功！", () => {
          queuedItems.clear();
        });
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });
  };

  // ============ Tab 2: 宝可梦图鉴 ============
  const renderDexTab = (snap: BrowserSnapshot | null) => {
    if (!bodyEl) return;
    const dexMap = (snap?.save.dex && typeof snap.save.dex === "object" ? snap.save.dex : {}) as Record<string, AnyObj>;
    const ownedMons = Array.isArray(snap?.save.mons) ? (snap.save.mons as AnyObj[]) : [];
    const currentReg = dexMonReg || (snap ? inferCurrentRegion(snap.save) : "kanto");

    const q = dexSearch.trim().toLowerCase();
    const filtered = POKEDEX_LIST.filter((entry) => {
      if (dexFilter === "legend" && !entry.legendary && !entry.mythical) return false;
      if (dexFilter === "missing" && String(entry.id) in dexMap) return false;
      if (REGIONS.some((r) => r.id === dexFilter) && entry.region !== dexFilter) return false;
      if (!q) return true;
      const nameZh = getMonDisplayName(entry.id).toLowerCase();
      const typeZh = entry.types.map((t) => TYPE_META[t]?.zh ?? t).join(" ").toLowerCase();
      return (
        String(entry.id) === q.replace(/^#/, "") ||
        String(entry.id).includes(q.replace(/^#/, "")) ||
        nameZh.includes(q) ||
        entry.frName.toLowerCase().includes(q) ||
        entry.key.toLowerCase().includes(q) ||
        entry.types.some((t) => t.includes(q)) ||
        typeZh.includes(q)
      );
    });

    const visible = filtered.slice(0, dexLimit);
    const chosen: PokedexEntry = POKEDEX_BY_ID.get(selectedDexId) ?? POKEDEX_LIST[0]!;
    const tasteObj = buildTaste(dexTasteUp, dexTasteDown);
    const calc = calcMonStats(chosen, dexMonLevel, dexMonShiny, dexMonRank, tasteObj);
    const hasSameNonShinyInReg =
      !dexMonShiny &&
      ownedMons.some((m) => m && Number(m.id) === chosen.id && !m.shiny && (m.reg || "kanto") === currentReg);

    bodyEl.innerHTML = `
      <div class="pcs-section">
        <div class="pcs-row" style="margin-bottom:6px;">
          <select class="pcs-select" style="width:142px;" data-el="dex-filter">
            <option value="all"${dexFilter === "all" ? " selected" : ""}>全部图鉴 (649)</option>
            ${REGIONS.map((r) => `<option value="${r.id}"${dexFilter === r.id ? " selected" : ""}>${escHtml(r.label)}</option>`).join("")}
            <option value="legend"${dexFilter === "legend" ? " selected" : ""}>仅传说 / 幻兽</option>
            <option value="missing"${dexFilter === "missing" ? " selected" : ""}>仅未登录图鉴</option>
          </select>
          <input class="pcs-input" style="flex:1;" type="text" placeholder="搜编号/中文名/英文/属性..." data-el="dex-search" value="${escHtml(dexSearch)}" />
        </div>
        <div class="pcs-muted">匹配 ${filtered.length} 只 · 点击任意宝可梦查看属性并获取</div>
        <div class="pcs-dex-grid">
          ${visible.map((entry) => {
            const owned = String(entry.id) in dexMap;
            const name = getMonDisplayName(entry.id);
            return `
              <button type="button" class="pcs-dex-card${entry.id === chosen.id ? " selected" : ""}" data-pick-dex="${entry.id}">
                <span style="position:absolute;top:2px;left:4px;font-size:9px;color:#8ba0cc;">#${entry.id}</span>
                ${owned ? `<span style="position:absolute;top:2px;right:4px;font-size:9px;color:#7ef2a3;" title="图鉴已登录">●</span>` : ""}
                <img src="${escHtml(getMonSpritePath(entry.id, false))}" loading="lazy" alt="" />
                <div style="font-size:11px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(name)}</div>
              </button>
            `;
          }).join("")}
        </div>
        ${filtered.length > visible.length ? `
          <button type="button" class="pcs-btn pcs-btn-sm" style="width:100%;margin-top:6px;" data-act="dex-more">
            加载更多（已显示 ${visible.length} / ${filtered.length}）
          </button>
        ` : ""}
      </div>

      <div class="pcs-section">
        <div class="pcs-row" style="margin-bottom:6px;">
          <img src="${escHtml(getMonSpritePath(chosen.id, dexMonShiny))}" style="width:54px;height:54px;object-fit:contain;image-rendering:pixelated;background:#0b1120;border:1px solid #2b3d66;border-radius:10px;padding:3px;" alt="" />
          <div style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:14px;">#${chosen.id} ${escHtml(getMonDisplayName(chosen.id))}</strong>
              ${chosen.mythical ? `<span class="pcs-tag" style="color:#ffd166;">幻兽</span>` : chosen.legendary ? `<span class="pcs-tag" style="color:#a8d5ff;">传说</span>` : ""}
              ${dexMonShiny ? `<span class="pcs-tag" style="color:#ffe27a;">✨异色</span>` : ""}
            </div>
            <div style="margin-top:3px;">${renderTypeBadges(chosen.types)} <span class="pcs-muted" style="margin-left:4px;">种族总和 ${chosen.bst}</span></div>
          </div>
        </div>

        <div class="pcs-stats-grid">
          <div class="pcs-stat-cell"><span class="pcs-muted">HP</span><b>${calc.maxHp} <small class="pcs-muted">(${chosen.stats.hp})</small></b></div>
          <div class="pcs-stat-cell"><span class="pcs-muted">攻击</span><b>${calc.atk} <small class="pcs-muted">(${chosen.stats.atk})</small></b></div>
          <div class="pcs-stat-cell"><span class="pcs-muted">防御</span><b>${calc.def} <small class="pcs-muted">(${chosen.stats.def})</small></b></div>
          <div class="pcs-stat-cell"><span class="pcs-muted">特攻</span><b>${calc.spa} <small class="pcs-muted">(${chosen.stats.spa})</small></b></div>
          <div class="pcs-stat-cell"><span class="pcs-muted">特防</span><b>${calc.spd} <small class="pcs-muted">(${chosen.stats.spd})</small></b></div>
          <div class="pcs-stat-cell"><span class="pcs-muted">速度</span><b>${calc.spe} <small class="pcs-muted">(${chosen.stats.spe})</small></b></div>
        </div>

        <div class="pcs-col" style="margin-top:6px;">
          <div class="pcs-row">
            <span class="pcs-muted" style="width:42px;">等级</span>
            <input class="pcs-input" style="width:68px;" type="number" min="1" max="100" data-el="dex-lv" value="${dexMonLevel}" />
            <button type="button" class="pcs-btn pcs-btn-sm" data-dex-lv="5">Lv.5</button>
            <button type="button" class="pcs-btn pcs-btn-sm" data-dex-lv="50">Lv.50</button>
            <button type="button" class="pcs-btn pcs-btn-sm" data-dex-lv="100">Lv.100</button>
            <label class="pcs-row" style="margin-left:auto;cursor:pointer;">
              <input type="checkbox" data-el="dex-shiny"${dexMonShiny ? " checked" : ""} />
              <span>✨异色</span>
            </label>
          </div>
          <div class="pcs-row">
            <span class="pcs-muted" style="width:42px;">等阶</span>
            <select class="pcs-select" style="width:92px;" data-el="dex-rank">
              ${[0, 1, 2, 3, 4, 5].map((rk) => `<option value="${rk}"${dexMonRank === rk ? " selected" : ""}>Rank ${rk}${rk > 0 ? ` (×${(1.15 ** rk).toFixed(2)})` : ""}</option>`).join("")}
            </select>
            <span class="pcs-muted" style="margin-left:6px;">地区</span>
            <select class="pcs-select" style="flex:1;" data-el="dex-reg">
              ${REGIONS.map((r) => `<option value="${r.id}"${currentReg === r.id ? " selected" : ""}>${escHtml(r.label)}</option>`).join("")}
            </select>
          </div>
          <div class="pcs-row">
            <span class="pcs-muted" style="width:42px;">口味</span>
            <select class="pcs-select" style="flex:1;" data-el="dex-taste-up">
              <option value="">提升属性: 无</option>
              ${TASTE_STATS.map((s) => `<option value="${s.key}"${dexTasteUp === s.key ? " selected" : ""}>+${s.label} (+20%)</option>`).join("")}
            </select>
            <select class="pcs-select" style="flex:1;" data-el="dex-taste-dn">
              <option value="">降低属性: 无</option>
              ${TASTE_STATS.map((s) => `<option value="${s.key}"${dexTasteDown === s.key ? " selected" : ""}>-${s.label} (-20%)</option>`).join("")}
            </select>
          </div>
          <label class="pcs-row" style="cursor:pointer;">
            <input type="checkbox" data-el="dex-register"${dexRegister ? " checked" : ""} />
            <span class="pcs-muted">同步点亮图鉴记录（dex / seen）</span>
          </label>
          ${hasSameNonShinyInReg ? `<div class="pcs-warn-text">⚠️ 当前地区已存在普通 #${chosen.id}，游戏重载时会自动把同地区非异色重复体合并为糖果；勾选「✨异色」或切换地区可单独保留。</div>` : ""}
        </div>

        <div class="pcs-row" style="margin-top:8px;">
          <button type="button" class="pcs-btn" style="flex:1;" data-act="preview-add-mon">预览 Delta</button>
          <button type="button" class="pcs-btn pcs-btn-primary" style="flex:1.4;" data-act="add-mon-sync">获得 #${chosen.id} 并增量同步</button>
        </div>
      </div>
    `;

    bodyEl.querySelector<HTMLSelectElement>('[data-el="dex-filter"]')?.addEventListener("change", (ev) => {
      dexFilter = (ev.target as HTMLSelectElement).value;
      dexLimit = 80;
      renderActiveTab();
    });

    const searchEl = bodyEl.querySelector<HTMLInputElement>('[data-el="dex-search"]');
    searchEl?.addEventListener("input", () => {
      dexSearch = searchEl.value;
      dexLimit = 80;
      const pos = searchEl.selectionStart ?? dexSearch.length;
      renderActiveTab();
      const next = bodyEl.querySelector<HTMLInputElement>('[data-el="dex-search"]');
      next?.focus();
      next?.setSelectionRange(pos, pos);
    });

    bodyEl.querySelectorAll<HTMLButtonElement>("[data-pick-dex]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedDexId = Number(btn.dataset.pickDex ?? 25);
        renderActiveTab();
      });
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="dex-more"]')?.addEventListener("click", () => {
      dexLimit += 120;
      renderActiveTab();
    });

    const lvEl = bodyEl.querySelector<HTMLInputElement>('[data-el="dex-lv"]');
    lvEl?.addEventListener("change", () => {
      dexMonLevel = clampLevel(Number(lvEl.value));
      renderActiveTab();
    });
    bodyEl.querySelectorAll<HTMLButtonElement>("[data-dex-lv]").forEach((btn) => {
      btn.addEventListener("click", () => {
        dexMonLevel = clampLevel(Number(btn.dataset.dexLv ?? 20));
        renderActiveTab();
      });
    });

    bodyEl.querySelector<HTMLInputElement>('[data-el="dex-shiny"]')?.addEventListener("change", (ev) => {
      dexMonShiny = (ev.target as HTMLInputElement).checked;
      renderActiveTab();
    });
    bodyEl.querySelector<HTMLSelectElement>('[data-el="dex-rank"]')?.addEventListener("change", (ev) => {
      dexMonRank = clampRank(Number((ev.target as HTMLSelectElement).value));
      renderActiveTab();
    });
    bodyEl.querySelector<HTMLSelectElement>('[data-el="dex-reg"]')?.addEventListener("change", (ev) => {
      dexMonReg = (ev.target as HTMLSelectElement).value;
      renderActiveTab();
    });
    bodyEl.querySelector<HTMLSelectElement>('[data-el="dex-taste-up"]')?.addEventListener("change", (ev) => {
      dexTasteUp = (ev.target as HTMLSelectElement).value as TasteStat | "";
      renderActiveTab();
    });
    bodyEl.querySelector<HTMLSelectElement>('[data-el="dex-taste-dn"]')?.addEventListener("change", (ev) => {
      dexTasteDown = (ev.target as HTMLSelectElement).value as TasteStat | "";
      renderActiveTab();
    });
    bodyEl.querySelector<HTMLInputElement>('[data-el="dex-register"]')?.addEventListener("change", (ev) => {
      dexRegister = (ev.target as HTMLInputElement).checked;
    });

    const buildAddMonMutator = () => {
      if ((dexTasteUp && !dexTasteDown) || (!dexTasteUp && dexTasteDown)) {
        throw new Error("设置口味时请同时选择「提升属性」和「降低属性」（或都选无）");
      }
      if (dexTasteUp && dexTasteDown && dexTasteUp === dexTasteDown) {
        throw new Error("口味的提升属性和降低属性不能相同");
      }
      const taste = buildTaste(dexTasteUp, dexTasteDown);
      const monOpts = {
        id: chosen.id,
        level: dexMonLevel,
        shiny: dexMonShiny,
        rank: dexMonRank,
        reg: currentReg,
        taste,
      };
      const regDex = dexRegister;
      return (save: AnyObj) => {
        const mon = createMon(monOpts);
        addMonToSave(save, mon, { registerDex: regDex });
      };
    };

    bodyEl.querySelector<HTMLButtonElement>('[data-act="preview-add-mon"]')?.addEventListener("click", () => {
      try {
        void executeMutator(buildAddMonMutator(), true, "");
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="add-mon-sync"]')?.addEventListener("click", () => {
      try {
        void executeMutator(
          buildAddMonMutator(),
          false,
          `已获得 #${chosen.id} ${getMonDisplayName(chosen.id)} (Lv.${dexMonLevel}${dexMonShiny ? " ✨异色" : ""})！`,
        );
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });
  };

  // ============ Tab 3: 仓库管理 ============
  const renderPcTab = (snap: BrowserSnapshot | null) => {
    if (!bodyEl) return;
    const mons = Array.isArray(snap?.save.mons) ? (snap.save.mons as AnyObj[]) : [];
    const teamSet = new Set<string>(Array.isArray(snap?.save.team) ? (snap.save.team as string[]) : []);
    const q = pcSearch.trim().toLowerCase();

    const rows = mons
      .filter((m) => {
        if (!m || typeof m.uid !== "string") return false;
        const edit = pcEdits.get(m.uid);
        const effShiny = edit?.shiny ?? Boolean(m.shiny);
        if (pcFilter === "team" && !teamSet.has(m.uid)) return false;
        if (pcFilter === "shiny" && !effShiny) return false;
        if (!q) return true;
        const name = getMonDisplayName(Number(m.id)).toLowerCase();
        const sp = POKEDEX_BY_ID.get(Number(m.id));
        return (
          name.includes(q) ||
          String(m.id).includes(q.replace(/^#/, "")) ||
          m.uid.toLowerCase().includes(q) ||
          (sp?.key.toLowerCase().includes(q) ?? false)
        );
      })
      .slice();

    if (pcSort === "lv-desc") {
      rows.sort((a, b) => ((pcEdits.get(b.uid)?.level ?? Number(b.level)) || 1) - ((pcEdits.get(a.uid)?.level ?? Number(a.level)) || 1));
    } else if (pcSort === "lv-asc") {
      rows.sort((a, b) => ((pcEdits.get(a.uid)?.level ?? Number(a.level)) || 1) - ((pcEdits.get(b.uid)?.level ?? Number(b.level)) || 1));
    } else if (pcSort === "id") {
      rows.sort((a, b) => Number(a.id) - Number(b.id));
    }

    const setMonEdit = (uid: string, partial: MonUpdatePatch) => {
      const prev = pcEdits.get(uid) ?? {};
      pcEdits.set(uid, { ...prev, ...partial });
    };

    bodyEl.innerHTML = `
      <div class="pcs-section">
        <div class="pcs-row" style="margin-bottom:6px;">
          <input class="pcs-input" style="flex:1;" type="text" placeholder="搜仓库宝可梦名称 / 编号 / UID..." data-el="pc-search" value="${escHtml(pcSearch)}" />
          <select class="pcs-select" style="width:94px;" data-el="pc-sort">
            <option value="default"${pcSort === "default" ? " selected" : ""}>默认顺序</option>
            <option value="lv-desc"${pcSort === "lv-desc" ? " selected" : ""}>等级高→低</option>
            <option value="lv-asc"${pcSort === "lv-asc" ? " selected" : ""}>等级低→高</option>
            <option value="id"${pcSort === "id" ? " selected" : ""}>按图鉴号</option>
          </select>
        </div>
        <div class="pcs-row" style="justify-content:space-between;flex-wrap:wrap;">
          <div class="pcs-pills" style="margin:0;">
            <button type="button" class="pcs-pill${pcFilter === "all" ? " active" : ""}" data-pc-filter="all">全部 (${mons.length})</button>
            <button type="button" class="pcs-pill${pcFilter === "team" ? " active" : ""}" data-pc-filter="team">⭐队伍 (${teamSet.size})</button>
            <button type="button" class="pcs-pill${pcFilter === "shiny" ? " active" : ""}" data-pc-filter="shiny">✨异色</button>
          </div>
          <div class="pcs-row">
            <span class="pcs-muted">批量Lv</span>
            <input class="pcs-input" style="width:52px;padding:2px 5px;" type="number" min="1" max="100" data-el="pc-batch-lv" value="${pcBatchLevel}" />
            <button type="button" class="pcs-btn pcs-btn-sm" data-act="batch-team">改队伍</button>
            <button type="button" class="pcs-btn pcs-btn-sm" data-act="batch-all">改全仓库</button>
          </div>
        </div>

        <div class="pcs-list" style="max-height:260px;">
          ${rows.length === 0 ? `<div class="pcs-muted" style="padding:12px;text-align:center;">仓库中无匹配宝可梦</div>` : rows.map((m) => {
            const uid = String(m.uid);
            const id = Number(m.id);
            const edit = pcEdits.get(uid);
            const origLv = Number(m.level) || 1;
            const effLv = edit?.level ?? origLv;
            const effShiny = edit?.shiny ?? Boolean(m.shiny);
            const effRank = edit?.rank ?? clampRank(Number(m.rank) || 0);
            const effTaste = edit && "taste" in edit ? edit.taste : ((m.taste as MonTaste | undefined) ?? null);
            const isDirty = Boolean(edit);
            const isExpanded = expandedPcUid === uid;
            const sp = POKEDEX_BY_ID.get(id);
            const stats = sp ? calcMonStats(sp, effLv, effShiny, effRank, effTaste) : null;
            const tasteUpKey = effTaste?.up ? (Object.keys(effTaste.up)[0] as TasteStat | undefined) ?? "" : "";
            const tasteDnKey = effTaste?.h ?? "";

            return `
              <div class="pcs-pc-row${isDirty ? " dirty" : ""}">
                <div class="pcs-row">
                  <img src="${escHtml(getMonSpritePath(id, effShiny))}" style="width:34px;height:34px;object-fit:contain;image-rendering:pixelated;flex-shrink:0;" alt="" />
                  <div style="flex:1;min-width:0;">
                    <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                      <strong style="font-size:12px;">#${id} ${escHtml(getMonDisplayName(id))}</strong>
                      ${teamSet.has(uid) ? `<span class="pcs-tag" style="color:#ffd166;">⭐队</span>` : ""}
                      ${effShiny ? `<span class="pcs-tag" style="color:#ffe27a;">✨</span>` : ""}
                      ${effRank > 0 ? `<span class="pcs-tag">R${effRank}</span>` : ""}
                    </div>
                    <div class="pcs-muted">
                      ${escHtml(String(m.reg || "kanto"))} · Lv.${origLv}${effLv !== origLv ? ` → <b style="color:#7ef2a3;">Lv.${effLv}</b>` : ""}
                    </div>
                  </div>
                  <input class="pcs-input" style="width:52px;padding:3px 5px;" type="number" min="1" max="100" data-pc-lv="${escHtml(uid)}" value="${effLv}" />
                  <button type="button" class="pcs-btn pcs-btn-sm" data-pc-lv-set="${escHtml(uid)}" data-lv="50">50</button>
                  <button type="button" class="pcs-btn pcs-btn-sm" data-pc-lv-set="${escHtml(uid)}" data-lv="100">100</button>
                  <button type="button" class="pcs-btn pcs-btn-sm" data-pc-expand="${escHtml(uid)}">${isExpanded ? "▴" : "属性"}</button>
                </div>
                ${isExpanded ? `
                  <div style="margin-top:6px;padding-top:6px;border-top:1px solid #26365a;">
                    <div class="pcs-row" style="margin-bottom:5px;flex-wrap:wrap;">
                      <label class="pcs-row" style="cursor:pointer;">
                        <input type="checkbox" data-pc-shiny="${escHtml(uid)}"${effShiny ? " checked" : ""} />
                        <span>✨异色</span>
                      </label>
                      <span class="pcs-muted" style="margin-left:8px;">等阶</span>
                      <select class="pcs-select" style="width:82px;padding:2px 5px;" data-pc-rank="${escHtml(uid)}">
                        ${[0, 1, 2, 3, 4, 5].map((rk) => `<option value="${rk}"${effRank === rk ? " selected" : ""}>R${rk}</option>`).join("")}
                      </select>
                      <select class="pcs-select" style="flex:1;padding:2px 5px;" data-pc-tup="${escHtml(uid)}">
                        <option value="">+口味:无</option>
                        ${TASTE_STATS.map((s) => `<option value="${s.key}"${tasteUpKey === s.key ? " selected" : ""}>+${s.label}</option>`).join("")}
                      </select>
                      <select class="pcs-select" style="flex:1;padding:2px 5px;" data-pc-tdn="${escHtml(uid)}">
                        <option value="">-口味:无</option>
                        ${TASTE_STATS.map((s) => `<option value="${s.key}"${tasteDnKey === s.key ? " selected" : ""}>-${s.label}</option>`).join("")}
                      </select>
                    </div>
                    ${stats ? `
                      <div class="pcs-muted">预估战力: HP ${stats.maxHp} / 攻 ${stats.atk} / 防 ${stats.def} / 特攻 ${stats.spa} / 特防 ${stats.spd} / 速 ${stats.spe}</div>
                    ` : ""}
                  </div>
                ` : ""}
              </div>
            `;
          }).join("")}
        </div>
      </div>

      <div class="pcs-row">
        <button type="button" class="pcs-btn pcs-btn-warn" data-act="pc-reset"${pcEdits.size === 0 ? " disabled" : ""}>重置 (${pcEdits.size})</button>
        <button type="button" class="pcs-btn" style="flex:1;" data-act="pc-preview">预览 Delta</button>
        <button type="button" class="pcs-btn pcs-btn-primary" style="flex:1.4;" data-act="pc-sync">同步修改 (${pcEdits.size})</button>
      </div>
    `;

    const searchEl = bodyEl.querySelector<HTMLInputElement>('[data-el="pc-search"]');
    searchEl?.addEventListener("input", () => {
      pcSearch = searchEl.value;
      const pos = searchEl.selectionStart ?? pcSearch.length;
      renderActiveTab();
      const next = bodyEl.querySelector<HTMLInputElement>('[data-el="pc-search"]');
      next?.focus();
      next?.setSelectionRange(pos, pos);
    });

    bodyEl.querySelector<HTMLSelectElement>('[data-el="pc-sort"]')?.addEventListener("change", (ev) => {
      pcSort = (ev.target as HTMLSelectElement).value as typeof pcSort;
      renderActiveTab();
    });

    bodyEl.querySelectorAll<HTMLButtonElement>("[data-pc-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        pcFilter = (btn.dataset.pcFilter as typeof pcFilter) ?? "all";
        renderActiveTab();
      });
    });

    const batchLvEl = bodyEl.querySelector<HTMLInputElement>('[data-el="pc-batch-lv"]');
    batchLvEl?.addEventListener("input", () => {
      pcBatchLevel = clampLevel(Number(batchLvEl.value));
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="batch-team"]')?.addEventListener("click", () => {
      const lv = clampLevel(pcBatchLevel);
      let n = 0;
      for (const uid of teamSet) {
        setMonEdit(uid, { level: lv });
        n++;
      }
      setLog(`已暂存：当前队伍 ${n} 只宝可梦等级设为 Lv.${lv}（点击下方“同步修改”生效）。`);
      renderActiveTab();
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="batch-all"]')?.addEventListener("click", () => {
      const lv = clampLevel(pcBatchLevel);
      let n = 0;
      for (const m of mons) {
        if (m && typeof m.uid === "string") {
          setMonEdit(m.uid, { level: lv });
          n++;
        }
      }
      setLog(`已暂存：仓库全部 ${n} 只宝可梦等级设为 Lv.${lv}（点击下方“同步修改”生效）。`);
      renderActiveTab();
    });

    bodyEl.querySelectorAll<HTMLInputElement>("[data-pc-lv]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const uid = inp.dataset.pcLv;
        if (!uid) return;
        setMonEdit(uid, { level: clampLevel(Number(inp.value)) });
        renderActiveTab();
      });
    });

    bodyEl.querySelectorAll<HTMLButtonElement>("[data-pc-lv-set]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.dataset.pcLvSet;
        const lv = clampLevel(Number(btn.dataset.lv ?? 100));
        if (!uid) return;
        setMonEdit(uid, { level: lv });
        renderActiveTab();
      });
    });

    bodyEl.querySelectorAll<HTMLButtonElement>("[data-pc-expand]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.dataset.pcExpand ?? null;
        expandedPcUid = expandedPcUid === uid ? null : uid;
        renderActiveTab();
      });
    });

    bodyEl.querySelectorAll<HTMLInputElement>("[data-pc-shiny]").forEach((chk) => {
      chk.addEventListener("change", () => {
        const uid = chk.dataset.pcShiny;
        if (!uid) return;
        setMonEdit(uid, { shiny: chk.checked });
        renderActiveTab();
      });
    });

    bodyEl.querySelectorAll<HTMLSelectElement>("[data-pc-rank]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const uid = sel.dataset.pcRank;
        if (!uid) return;
        setMonEdit(uid, { rank: clampRank(Number(sel.value)) });
        renderActiveTab();
      });
    });

    const handlePcTasteChange = (uid: string) => {
      const upSel = bodyEl.querySelector<HTMLSelectElement>(`[data-pc-tup="${CSS.escape(uid)}"]`);
      const dnSel = bodyEl.querySelector<HTMLSelectElement>(`[data-pc-tdn="${CSS.escape(uid)}"]`);
      const up = (upSel?.value ?? "") as TasteStat | "";
      const dn = (dnSel?.value ?? "") as TasteStat | "";
      if (!up && !dn) {
        setMonEdit(uid, { taste: null });
        renderActiveTab();
      } else if (up && dn && up !== dn) {
        setMonEdit(uid, { taste: buildTaste(up, dn) });
        renderActiveTab();
      } else {
        setLog("口味需同时选择不同的「+提升」和「-降低」属性，或都设为无。", true);
      }
    };

    bodyEl.querySelectorAll<HTMLSelectElement>("[data-pc-tup]").forEach((sel) => {
      sel.addEventListener("change", () => {
        if (sel.dataset.pcTup) handlePcTasteChange(sel.dataset.pcTup);
      });
    });
    bodyEl.querySelectorAll<HTMLSelectElement>("[data-pc-tdn]").forEach((sel) => {
      sel.addEventListener("change", () => {
        if (sel.dataset.pcTdn) handlePcTasteChange(sel.dataset.pcTdn);
      });
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="pc-reset"]')?.addEventListener("click", () => {
      pcEdits.clear();
      setLog("已清空所有未同步的仓库修改。");
      renderActiveTab();
    });

    const buildPcMutator = () => {
      if (pcEdits.size === 0) throw new Error("尚未修改任何仓库宝可梦");
      const snapshot = [...pcEdits.entries()];
      return (save: AnyObj) => {
        for (const [uid, patch] of snapshot) {
          updateMonInSave(save, uid, patch);
        }
      };
    };

    bodyEl.querySelector<HTMLButtonElement>('[data-act="pc-preview"]')?.addEventListener("click", () => {
      try {
        void executeMutator(buildPcMutator(), true, "");
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });

    bodyEl.querySelector<HTMLButtonElement>('[data-act="pc-sync"]')?.addEventListener("click", () => {
      try {
        const count = pcEdits.size;
        void executeMutator(buildPcMutator(), false, `已同步修改 ${count} 只仓库宝可梦！`, () => {
          pcEdits.clear();
        });
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });
  };

  // ============ Tab 4: 工具 ============
  const renderToolsTab = () => {
    if (!bodyEl) return;
    bodyEl.innerHTML = `
      <div class="pcs-section pcs-col">
        <label class="pcs-row" style="cursor:pointer;">
          <input type="checkbox" data-el="tool-auto-reload"${autoReload ? " checked" : ""} />
          <span>同步成功后自动刷新页面（防止旧内存覆盖）</span>
        </label>
        <div class="pcs-row">
          <button type="button" class="pcs-btn pcs-btn-accent" style="flex:1;" data-act="export">导出 storage.json（供 Node 使用）</button>
          <button type="button" class="pcs-btn" data-act="reload">立即刷新</button>
        </div>
      </div>
      <div class="pcs-section">
        <strong style="display:block;margin-bottom:4px;">Console 进阶 API（window.__pokecatchSync）</strong>
        <pre style="margin:0;font-size:11px;color:#b8cbf5;white-space:pre-wrap;">await __pokecatchSync.addMoney(50000)
await __pokecatchSync.addItems({ "rare-candy": 50 })
await __pokecatchSync.addMon({ id: 384, level: 100, shiny: true, rank: 5 })
await __pokecatchSync.setMonLevel("uid", 100)
await __pokecatchSync.syncWith((save) => { /* 任意自定义修改 */ })</pre>
      </div>
      <div class="pcs-section">
        <strong style="display:block;margin-bottom:4px;color:#ffd180;">免责声明（MIT License）</strong>
        <div class="pcs-muted">本项目仅供个人学习与技术研究，严禁商业用途。使用前请先导出备份存档；对游戏存档损坏、数据丢失、联机受限或账号封禁等一切后果概不负责。</div>
      </div>
    `;

    bodyEl.querySelector<HTMLInputElement>('[data-el="tool-auto-reload"]')?.addEventListener("change", (ev) => {
      autoReload = (ev.target as HTMLInputElement).checked;
    });
    bodyEl.querySelector<HTMLButtonElement>('[data-act="export"]')?.addEventListener("click", () => {
      try {
        exportSnapshotFile(false);
        setLog("已导出 storage.json（不含 accessToken，本地 Node 请配合环境变量 ACCESS_TOKEN 运行）。");
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });
    bodyEl.querySelector<HTMLButtonElement>('[data-act="reload"]')?.addEventListener("click", () => {
      window.location.reload();
    });
  };

  const renderActiveTab = () => {
    panel.querySelectorAll<HTMLButtonElement>(".pcs-tab").forEach((t) => {
      t.classList.toggle("active", t.dataset.tab === activeTab);
    });
    const snap = safeReadSnap();
    if (activeTab === "items") renderItemsTab(snap);
    else if (activeTab === "dex") renderDexTab(snap);
    else if (activeTab === "pc") renderPcTab(snap);
    else renderToolsTab();
  };

  const togglePanel = () => {
    const opening = !panel.classList.contains("open");
    panel.classList.toggle("open", opening);
    if (opening) {
      refreshInfo();
      renderActiveTab();
    }
  };

  toggleBtn.addEventListener("click", togglePanel);
  panel.querySelector<HTMLButtonElement>('[data-act="close"]')?.addEventListener("click", togglePanel);
  panel.querySelector<HTMLButtonElement>('[data-act="refresh-all"]')?.addEventListener("click", () => {
    refreshInfo();
    renderActiveTab();
    setLog("本地存档与仓库状态已刷新。");
  });

  panel.querySelectorAll<HTMLButtonElement>(".pcs-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = (btn.dataset.tab as TabId) ?? "items";
      renderActiveTab();
    });
  });

  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("打开 / 收起 Delta 同步面板", togglePanel);
  }
}

// 暴露控制台 API
const api = {
  readSnapshot: readBrowserSnapshot,
  exportSnapshot: exportSnapshotFile,
  addMoney: (deltaMoney: number, autoReload = true) =>
    runSyncWithMutator((save) => applyMoneyMutation(save, deltaMoney), { autoReload }),
  addItems: (items: Record<string, number>, autoReload = true) =>
    runSyncWithMutator(
      (save) => {
        for (const [id, qty] of Object.entries(items)) {
          addItemToSave(save, id, qty);
        }
      },
      { autoReload },
    ),
  addMon: (
    opts: {
      id: number;
      level?: number;
      shiny?: boolean;
      rank?: number;
      reg?: string;
      taste?: MonTaste | null;
      registerDex?: boolean;
    },
    autoReload = true,
  ) =>
    runSyncWithMutator(
      (save) => {
        const mon = createMon({
          ...opts,
          reg: opts.reg ?? inferCurrentRegion(save),
        });
        addMonToSave(save, mon, { registerDex: opts.registerDex ?? true });
      },
      { autoReload },
    ),
  setMonLevel: (uid: string, level: number, autoReload = true) =>
    runSyncWithMutator(
      (save) => {
        if (!updateMonInSave(save, uid, { level })) {
          throw new Error(`未在仓库中找到 UID=${uid} 的宝可梦`);
        }
      },
      { autoReload },
    ),
  batchSetLevel: (uids: string[], level: number, autoReload = true) =>
    runSyncWithMutator(
      (save) => {
        batchSetMonLevels(save, uids, level);
      },
      { autoReload },
    ),
  syncWith: (mutator: (save: AnyObj) => void, options?: { autoReload?: boolean; dryRun?: boolean }) =>
    runSyncWithMutator(mutator, options),
};

getPageWindow().__pokecatchSync = api;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountPanel, { once: true });
} else {
  mountPanel();
}
