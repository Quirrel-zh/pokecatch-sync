// ==UserScript==
// @name         Pokecatch Delta Cloud Sync
// @namespace    https://github.com/Quirrel-zh/pokecatch-sync
// @version      0.2.0
// @description  通过 localStorage 修改 Pokecatch 存档并使用官方 fmt:2 + delta 协议同步到云端（含防覆盖写保护）
// @match        https://pokecatch-online.app/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// ==/UserScript==

"use strict";
(() => {
  // utils/savewire.ts
  var FMT = 2;
  var CHUNK = 64;
  var isSafeInt = (x) => Number.isSafeInteger(x);
  var isPlainObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  function uidPrefix(uid) {
    return typeof uid === "string" && /^[0-9a-z]{8}/.test(uid) ? parseInt(uid.slice(0, 8), 36) : NaN;
  }
  function makeIndex(list = []) {
    const arr = [...list];
    const map = /* @__PURE__ */ new Map();
    arr.forEach((v, i) => map.has(v) || map.set(v, i));
    return {
      list: arr,
      at(v) {
        let i = map.get(v);
        if (i === void 0) {
          i = arr.length;
          arr.push(v);
          map.set(v, i);
        }
        return i;
      }
    };
  }
  function trimNull(arr) {
    while (arr.length && arr[arr.length - 1] === null) arr.pop();
    return arr;
  }
  function packMon(mon, regIdx, whereIdx) {
    if (!isPlainObj(mon)) return mon;
    const arr = [null, null, null, null, null, null, null];
    const extra = {};
    let hasExtra = false;
    const prefix = uidPrefix(mon.uid);
    for (const key of Object.keys(mon)) {
      const val = mon[key];
      if (key === "uid" && typeof val === "string") arr[0] = val;
      else if (key === "id" && isSafeInt(val)) arr[1] = val;
      else if (key === "level" && isSafeInt(val)) arr[2] = val;
      else if (key === "xp" && isSafeInt(val)) arr[3] = val;
      else if (key === "reg" && typeof val === "string") arr[4] = regIdx.at(val);
      else if (key === "where" && typeof val === "string") arr[5] = whereIdx.at(val);
      else if (key === "caughtAt" && isSafeInt(val) && isSafeInt(prefix) && isSafeInt(val - prefix))
        arr[6] = val - prefix;
      else if (key === "shiny" && val === false) continue;
      else if (val !== void 0) {
        extra[key] = val;
        hasExtra = true;
      }
    }
    if (hasExtra) arr.push(extra);
    return trimNull(arr);
  }
  function unpackMon(mon, regs, wheres) {
    if (!Array.isArray(mon)) return mon;
    const out = { shiny: false };
    if (mon[0] != null) out.uid = mon[0];
    if (mon[1] != null) out.id = mon[1];
    if (mon[2] != null) out.level = mon[2];
    if (mon[3] != null) out.xp = mon[3];
    if (mon[4] != null && typeof mon[4] === "number") out.reg = regs[mon[4]];
    if (mon[5] != null && typeof mon[5] === "number") out.where = wheres[mon[5]];
    const prefix = uidPrefix(mon[0]);
    if (isSafeInt(mon[6]) && Math.abs(mon[6]) < 1e15 && isSafeInt(prefix)) {
      out.caughtAt = prefix + mon[6];
    }
    if (isPlainObj(mon[7])) Object.assign(out, mon[7]);
    return out;
  }
  var DEX_KEYS = /* @__PURE__ */ new Set(["caught", "firstAt", "regs", "shiny", "n"]);
  function packDex(entry, regIdx) {
    if (!isPlainObj(entry)) return entry;
    for (const k of Object.keys(entry)) if (!DEX_KEYS.has(k)) return entry;
    if (entry.caught !== void 0 && !isSafeInt(entry.caught) || entry.firstAt !== void 0 && !isSafeInt(entry.firstAt) || entry.shiny === null || entry.n === null) return entry;
    let regs = null;
    if (entry.regs !== void 0) {
      if (!isPlainObj(entry.regs)) return entry;
      regs = 0;
      for (const [reg, v] of Object.entries(entry.regs)) {
        if (v !== 1) return entry;
        const idx = regIdx.at(reg);
        if (idx > 30) return entry;
        regs |= 1 << idx;
      }
    }
    return trimNull([
      entry.caught ?? null,
      entry.firstAt ?? null,
      regs,
      entry.shiny ?? null,
      entry.n ?? null
    ]);
  }
  function unpackDex(entry, regs) {
    if (!Array.isArray(entry)) return entry;
    const out = {};
    if (isSafeInt(entry[2]) && entry[2] >= 0) {
      const regMap = {};
      for (let i = 0; i < regs.length; i++) {
        const regName = regs[i];
        if (regName !== void 0 && entry[2] & 1 << i) regMap[regName] = 1;
      }
      out.regs = regMap;
    }
    if (entry[0] != null) out.caught = entry[0];
    if (entry[1] != null) out.firstAt = entry[1];
    if (entry.length > 3 && entry[3] !== null) out.shiny = entry[3];
    if (entry.length > 4 && entry[4] !== null) out.n = entry[4];
    return out;
  }
  var SLIM_PATHS = [
    ["raids", "comps"],
    ["raids", "bots"],
    ["raids", "pick"],
    ["raids", "pgs"],
    ["candy", "srv"],
    ["adv", "gyms"],
    ...["itemIn", "itemOut", "itemSeen", "moneyIn", "moneySeen", "coinIn", "coinOut", "coinSeen", "geoIn", "geoSeen"].map((k) => ["stats", k]),
    ["itemSince"],
    ["earnSince"],
    ["coinSince"],
    ["patched"],
    ["tradeLog"],
    ["mktLog"],
    ["mktFound"],
    ["mktShut"],
    ["mktDay"]
  ];
  function slim(data) {
    if (!isPlainObj(data)) return data;
    let result = data;
    const seen = /* @__PURE__ */ new Set();
    for (const path of SLIM_PATHS) {
      const leaf = path[path.length - 1];
      if (leaf === void 0) continue;
      let cur = result;
      let ok = true;
      for (let i = 0; i < path.length - 1; i++) {
        const seg = path[i];
        if (seg === void 0 || !isPlainObj(cur[seg])) {
          ok = false;
          break;
        }
        cur = cur[seg];
      }
      if (!ok || !(leaf in cur)) continue;
      if (!seen.has(result)) {
        result = { ...result };
        seen.add(result);
      }
      let parent = result;
      for (let i = 0; i < path.length - 1; i++) {
        const seg = path[i];
        if (seg === void 0) break;
        if (!seen.has(parent[seg])) {
          parent[seg] = { ...parent[seg] };
          seen.add(parent[seg]);
        }
        parent = parent[seg];
      }
      delete parent[leaf];
    }
    return result;
  }
  function pack(save, seed) {
    if (!isPlainObj(save) || save.fmt !== void 0 || save.mz !== void 0 || !Array.isArray(save.mons) || save.mons.some(Array.isArray)) return save;
    const isStrArr = (a) => Array.isArray(a) && a.every((x) => typeof x === "string");
    const result = { ...save };
    const regIdx = makeIndex(isStrArr(seed?.r) && seed.r.length <= 31 ? seed.r : []);
    const whereIdx = makeIndex(isStrArr(seed?.w) ? seed.w : []);
    const mons = save.mons;
    const mz = { m: mons.map((m) => packMon(m, regIdx, whereIdx)) };
    delete result.mons;
    if (isPlainObj(save.dex) && Object.values(save.dex).every(isPlainObj)) {
      result.dex = {};
      for (const k of Object.keys(save.dex)) result.dex[k] = packDex(save.dex[k], regIdx);
      mz.dx = 1;
    }
    if (isPlainObj(save.seen)) {
      const keys = Object.keys(save.seen);
      const dex = isPlainObj(save.dex) ? save.dex : {};
      if (keys.every((k) => save.seen[k] === true && /^[1-9]\d{0,5}$/.test(k)) && Object.keys(dex).every((k) => save.seen[k] === true)) {
        mz.s = keys.filter((k) => !(k in dex)).map(Number);
        delete result.seen;
      }
    }
    if (Array.isArray(save.pcOrder) && save.pcOrder.every((x) => typeof x === "string")) {
      const map = /* @__PURE__ */ new Map();
      mons.forEach((m, i) => {
        if (typeof m?.uid === "string" && !map.has(m.uid)) map.set(m.uid, i);
      });
      mz.o = save.pcOrder.map((uid) => map.has(uid) ? map.get(uid) : uid);
      delete result.pcOrder;
    }
    mz.r = regIdx.list;
    mz.w = whereIdx.list;
    result.mz = mz;
    result.fmt = FMT;
    return result;
  }
  function unpack(save) {
    if (!isPlainObj(save) || save.fmt !== FMT || !isPlainObj(save.mz)) return save;
    const mz = save.mz;
    const out = { ...save };
    const regs = Array.isArray(mz.r) ? mz.r : [];
    const wheres = Array.isArray(mz.w) ? mz.w : [];
    delete out.mz;
    delete out.fmt;
    out.mons = Array.isArray(mz.m) ? mz.m.map((m) => unpackMon(m, regs, wheres)) : [];
    if (mz.dx === 1 && isPlainObj(save.dex)) {
      out.dex = {};
      for (const k of Object.keys(save.dex)) out.dex[k] = unpackDex(save.dex[k], regs);
    }
    if (Array.isArray(mz.s)) {
      out.seen = {};
      const dexKeys = isPlainObj(out.dex) ? Object.keys(out.dex) : [];
      for (const k of [...dexKeys, ...mz.s]) out.seen[k] = true;
    }
    if (Array.isArray(mz.o)) {
      out.pcOrder = mz.o.map((idx) => isSafeInt(idx) ? out.mons[idx]?.uid : idx);
    }
    return out;
  }
  function same(a, b) {
    if (a === b) return true;
    if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) {
      return false;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
      return true;
    }
    const objA = a;
    const objB = b;
    const keysA = Object.keys(objA).filter((k) => objA[k] !== void 0);
    const keysB = Object.keys(objB).filter((k) => objB[k] !== void 0);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) if (!(k in objB) || !same(objA[k], objB[k])) return false;
    return true;
  }
  function wire(save, opts = {}) {
    const slimmed = opts.slim ? slim(save) : save;
    if (!opts.try) return { data: slimmed, w: "" };
    let packed;
    let ok = false;
    try {
      const clone = JSON.parse(JSON.stringify(slimmed));
      packed = pack(clone, opts.seed);
      ok = packed !== clone && same(unpack(JSON.parse(JSON.stringify(packed))), clone);
    } catch {
      ok = false;
    }
    if (ok && packed) {
      return opts.compact ? { data: packed, w: "c" } : { data: slimmed, w: "f" };
    }
    return { data: slimmed, w: "x" };
  }
  function parts(packed) {
    if (!isPlainObj(packed) || packed.fmt !== FMT || !isPlainObj(packed.mz) || !Array.isArray(packed.mz.m)) {
      return null;
    }
    const map = /* @__PURE__ */ new Map();
    for (const k of Object.keys(packed)) {
      if (k !== "mz" && packed[k] !== void 0) map.set("k:" + k, JSON.stringify(packed[k]));
    }
    for (const k of Object.keys(packed.mz)) {
      if (k !== "m" && packed.mz[k] !== void 0) map.set("z:" + k, JSON.stringify(packed.mz[k]));
    }
    const mons = packed.mz.m;
    for (let i = 0; i * CHUNK < mons.length; i++) {
      map.set("m:" + i, JSON.stringify(mons.slice(i * CHUNK, (i + 1) * CHUNK)));
    }
    return { map, n: mons.length };
  }
  function hashPart(str) {
    let h1 = 2166136261;
    let h2 = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = h2 * 31 + c | 0;
    }
    return str.length.toString(36) + "." + (h1 >>> 0).toString(36) + "." + (h2 >>> 0).toString(36);
  }
  function prints(packed) {
    const res = parts(packed);
    if (!res) return null;
    const out = {};
    for (const [k, jsonStr] of res.map) out[k] = hashPart(jsonStr);
    return out;
  }
  function delta(packed, prevH) {
    const res = parts(packed);
    if (!res || !isPlainObj(prevH)) return null;
    const s = {};
    const g = [];
    const h = {};
    for (const [k, jsonStr] of res.map) {
      const digest = hashPart(jsonStr);
      h[k] = digest;
      if (prevH[k] !== digest) s[k] = JSON.parse(jsonStr);
    }
    for (const k of Object.keys(prevH)) {
      if (!(k in h) && !k.startsWith("m:")) g.push(k);
    }
    return { p: { n: res.n, s, g }, h };
  }
  var PRINT_SKIP_KEYS = /* @__PURE__ */ new Set(["lastTick", "updatedAt", "playMs", "awayMs"]);
  function savePrint(save) {
    const s = JSON.stringify(save, (k, v) => PRINT_SKIP_KEYS.has(k) ? void 0 : v);
    let h = 0;
    for (let i = 0; i < s.length; i++) h = h * 31 + s.charCodeAt(i) | 0;
    return `${s.length}:${h}`;
  }

  // utils/cloudsync.ts
  var DEFAULT_SUPABASE_URL = "https://qglircqqrtgdvxawisoz.supabase.co";
  var DEFAULT_API_KEY = "sb_publishable_BCiE_porcfjQJ-a7-H5tIA_uj_MriW8";
  var STORAGE_KEYS = {
    SAVE: "gachamon-save-v1",
    PARTS: "pokecatch-cloud-parts",
    USER: "pokecatch-cloud-user",
    WIRE: "pokecatch-cloud-wire",
    AUTH: "sb-qglircqqrtgdvxawisoz-auth-token"
  };
  function sameTimestamp(a, b) {
    return Boolean(a && b && Date.parse(a) === Date.parse(b));
  }
  function extractUserIdFromJwt(token) {
    const segments = token.split(".");
    const payloadSeg = segments[1];
    if (!payloadSeg) return void 0;
    try {
      const padded = payloadSeg.replace(/-/g, "+").replace(/_/g, "/").padEnd(
        payloadSeg.length + (4 - payloadSeg.length % 4) % 4,
        "="
      );
      const jsonStr = typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("utf-8");
      const parsed = JSON.parse(jsonStr);
      return typeof parsed.sub === "string" ? parsed.sub : void 0;
    } catch {
      return void 0;
    }
  }
  function applyMoneyDelta(save, moneyDelta, now = Date.now()) {
    const next = structuredClone(save);
    const deltaInt = Math.round(moneyDelta);
    if (deltaInt !== 0) {
      next.money = (Number(next.money) || 0) + deltaInt;
      if (next.stats && typeof next.stats === "object") {
        next.stats.earned = (Number(next.stats.earned) || 0) + deltaInt;
        const totalMoney = (Number(next.money) || 0) + (Number(next.link?.stash?.money) || 0);
        if (next.earnSince || "moneySeen" in next.stats) {
          next.stats.moneySeen = totalMoney;
        }
      }
    }
    next.updatedAt = now;
    next.lastTick = now;
    if (next.pension && typeof next.pension === "object") {
      next.pension.tick = now;
    }
    if (next.adv?.chTime && typeof next.adv.chTime === "object") {
      const ch = Object.keys(next.adv.chTime)[0];
      if (ch) {
        next.adv.chTime[ch] = (Number(next.adv.chTime[ch]) || 0) + 5e3;
      }
    }
    return next;
  }
  function buildRpcBody(params) {
    const body = {
      base: params.base,
      fc: params.fc
    };
    if (params.useDelta && params.p) {
      body.p = params.p;
    } else {
      body.d = params.packed;
    }
    if (params.x) {
      body.x = params.x;
    }
    return body;
  }
  function prepareCloudSync(save, parts2, base, fc = "0/0/0") {
    const effectiveBase = base ?? parts2?.base ?? null;
    const seed = parts2 ? { r: parts2.r, w: parts2.w } : null;
    const { data: packed, w: wireMode } = wire(save, {
      slim: true,
      try: true,
      compact: true,
      seed
    });
    if (wireMode !== "c") {
      const requestBody2 = buildRpcBody({
        packed,
        p: null,
        x: null,
        base: effectiveBase,
        fc,
        useDelta: false
      });
      return {
        packed,
        wireMode,
        h: null,
        p: null,
        x: null,
        r: [],
        wList: [],
        useDelta: false,
        effectiveBase,
        requestBody: requestBody2
      };
    }
    const h = prints(packed);
    const canChain = Boolean(
      parts2?.x && effectiveBase && sameTimestamp(parts2.base, effectiveBase) && parts2.h && typeof parts2.h === "object"
    );
    const mode = parts2?.mode ?? "on";
    const deltaRes = canChain && (mode === "on" || mode === "shadow") && parts2?.h ? delta(packed, parts2.h) : null;
    const useDelta = Boolean(deltaRes && mode === "on");
    const x = canChain ? parts2?.x ?? null : null;
    const r = Array.isArray(packed.mz?.r) ? packed.mz.r : [];
    const wList = Array.isArray(packed.mz?.w) ? packed.mz.w : [];
    const requestBody = buildRpcBody({
      packed,
      p: deltaRes?.p ?? null,
      x,
      base: effectiveBase,
      fc,
      useDelta
    });
    return {
      packed,
      wireMode,
      h,
      p: deltaRes?.p ?? null,
      x,
      r,
      wList,
      useDelta,
      effectiveBase,
      requestBody
    };
  }
  async function postCloudSync(url, headers, body, fetchImpl) {
    const serialized = JSON.stringify(body);
    const res = await fetchImpl(url, {
      method: "POST",
      headers,
      body: serialized
    });
    const text = await res.text();
    let raw = text;
    if (text) {
      try {
        raw = JSON.parse(text);
      } catch {
      }
    }
    return { ok: res.ok, status: res.status, raw, bytes: serialized.length };
  }
  async function syncCloudSave(opts) {
    const supabaseUrl = opts.supabaseUrl ?? DEFAULT_SUPABASE_URL;
    const apiKey = opts.apiKey ?? DEFAULT_API_KEY;
    const fc = opts.fc === void 0 ? "0/0/0" : opts.fc;
    const fetchImpl = opts.fetchImpl ?? fetch;
    const prepared = prepareCloudSync(opts.save, opts.parts, opts.base, fc);
    const deltaKeys = prepared.p ? Object.keys(prepared.p.s) : [];
    const endpoint = `${supabaseUrl}/rest/v1/rpc/cloud_sync_p`;
    const headers = {
      "Content-Type": "application/json",
      "apikey": apiKey,
      "Authorization": `Bearer ${opts.accessToken}`,
      "content-profile": "public",
      "accept": "*/*",
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8,en-GB;q=0.7,en-US;q=0.6",
      "cache-control": "no-cache",
      "pragma": "no-cache",
      "origin": "https://pokecatch-online.app",
      "referer": "https://pokecatch-online.app/",
      "priority": "u=1, i",
      "x-client-info": "supabase-js-web/2.45.4, why=check;pm=on;pk=7.6"
    };
    if (opts.includeOriginHeaders) {
      headers.origin = "https://pokecatch-online.app";
      headers.referer = "https://pokecatch-online.app/";
    }
    let mode = prepared.useDelta ? "delta" : "full";
    let response = await postCloudSync(endpoint, headers, prepared.requestBody, fetchImpl);
    if (response.ok && prepared.useDelta && response.raw && typeof response.raw === "object" && response.raw.full === true) {
      mode = "delta->full";
      const fullBody = buildRpcBody({
        packed: prepared.packed,
        p: null,
        x: prepared.x,
        base: prepared.effectiveBase,
        fc,
        useDelta: false
      });
      response = await postCloudSync(endpoint, headers, fullBody, fetchImpl);
    }
    const data = response.raw && typeof response.raw === "object" ? response.raw : null;
    if (!response.ok || !data) {
      return {
        ok: false,
        status: "error",
        httpStatus: response.status,
        mode,
        wireMode: prepared.wireMode,
        deltaKeys,
        payloadBytes: response.bytes,
        rawResponse: response.raw,
        errorMessage: data && typeof data.message === "string" ? data.message : `HTTP ${response.status}`
      };
    }
    if (data.wrote && typeof data.wrote === "object" && typeof data.wrote.updated_at === "string") {
      const wrote = data.wrote;
      const resolvedUserId = opts.userId ?? opts.parts?.user ?? extractUserIdFromJwt(opts.accessToken);
      const nextMode = typeof data.delta === "string" ? data.delta : opts.parts?.mode ?? "on";
      const result = {
        ok: true,
        status: "wrote",
        httpStatus: response.status,
        mode,
        wireMode: prepared.wireMode,
        deltaKeys,
        payloadBytes: response.bytes,
        wrote,
        rawResponse: response.raw
      };
      if (prepared.h && typeof wrote.x === "string") {
        result.nextParts = {
          ...resolvedUserId ? { user: resolvedUserId } : {},
          base: wrote.updated_at,
          x: wrote.x,
          h: prepared.h,
          r: prepared.r,
          w: prepared.wList,
          mode: nextMode
        };
      }
      result.nextUser = {
        ...resolvedUserId ? { user: resolvedUserId } : {},
        base: wrote.updated_at,
        print: savePrint(opts.save),
        played: true,
        wiped: Number(opts.save.wipedAt) || 0,
        wipeId: typeof opts.save.wipeId === "string" ? opts.save.wipeId : null
      };
      return result;
    }
    if ("save" in data && data.save && typeof data.save === "object") {
      return {
        ok: false,
        status: "conflict",
        httpStatus: response.status,
        mode,
        wireMode: prepared.wireMode,
        deltaKeys,
        payloadBytes: response.bytes,
        remoteSave: unpack(data.save),
        rawResponse: response.raw,
        errorMessage: "云端存档已更新（base 过期），服务端返回了最新云端存档"
      };
    }
    return {
      ok: false,
      status: "error",
      httpStatus: response.status,
      mode,
      wireMode: prepared.wireMode,
      deltaKeys,
      payloadBytes: response.bytes,
      rawResponse: response.raw,
      errorMessage: typeof data.error === "string" ? data.error : "云端未确认写入（缺少 wrote 字段）"
    };
  }

  // userscript/src/index.ts
  var LOCKED_KEYS = /* @__PURE__ */ new Set([
    STORAGE_KEYS.SAVE,
    STORAGE_KEYS.PARTS,
    STORAGE_KEYS.USER
  ]);
  var storageLockActive = false;
  var originalSetItem = null;
  function installStorageGuard() {
    if (originalSetItem) return;
    const rawSetItem = Storage.prototype.setItem;
    originalSetItem = (key, value) => {
      rawSetItem.call(localStorage, key, value);
    };
    Storage.prototype.setItem = function guardedSetItem(key, value) {
      if (this === localStorage && storageLockActive && LOCKED_KEYS.has(key)) {
        return;
      }
      return rawSetItem.call(this, key, value);
    };
  }
  function safeSetLocalStorage(key, value) {
    installStorageGuard();
    originalSetItem?.(key, value);
  }
  function readJsonStorage(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  function findAccessToken() {
    const direct = readJsonStorage(STORAGE_KEYS.AUTH);
    if (typeof direct?.access_token === "string" && direct.access_token) {
      return direct.access_token;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !/^sb-[a-z0-9-]+-auth-token$/i.test(k)) continue;
      const parsed = readJsonStorage(k);
      if (typeof parsed?.access_token === "string" && parsed.access_token) {
        return parsed.access_token;
      }
    }
    return null;
  }
  function readBrowserSnapshot() {
    const rawSave = readJsonStorage(STORAGE_KEYS.SAVE);
    if (!rawSave) {
      throw new Error(`localStorage 中未找到 ${STORAGE_KEYS.SAVE}`);
    }
    return {
      save: unpack(rawSave),
      parts: readJsonStorage(STORAGE_KEYS.PARTS),
      user: readJsonStorage(STORAGE_KEYS.USER),
      accessToken: findAccessToken()
    };
  }
  function applyItemDelta(save, itemId, countDelta) {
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
  function commitSyncedState(save, result, autoReload) {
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
  async function runSyncWithMutator(mutator, options = {}) {
    const snap = readBrowserSnapshot();
    const base = snap.parts?.base ?? snap.user?.base ?? null;
    const draft = structuredClone(snap.save);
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
      includeOriginHeaders: false
    });
    if (result.ok) {
      commitSyncedState(nextSave, result, options.autoReload ?? true);
    }
    return { result, save: nextSave };
  }
  function exportSnapshotFile(includeToken) {
    const snap = readBrowserSnapshot();
    const payload = {
      save: snap.save,
      parts: snap.parts,
      user: snap.user,
      ...includeToken && snap.accessToken ? { accessToken: snap.accessToken } : {}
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
  function mountPanel() {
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
      "color:#e8eefc"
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
      "font-weight:600"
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
      "backdrop-filter:blur(8px)"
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
    const infoEl = panel.querySelector('[data-role="info"]');
    const logEl = panel.querySelector('[data-role="log"]');
    const moneyInput = panel.querySelector('[data-role="money"]');
    const itemIdInput = panel.querySelector('[data-role="item-id"]');
    const itemQtyInput = panel.querySelector('[data-role="item-qty"]');
    const reloadCheckbox = panel.querySelector('[data-role="auto-reload"]');
    const setLog = (msg, isError = false) => {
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
          `Token: ${snap.accessToken ? "已读取" : "未登录"} | 写保护: ${storageLockActive ? "已锁定" : "未锁定"}`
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
    panel.querySelectorAll("[data-preset]").forEach((btn) => {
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
      return (save) => {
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
    panel.querySelector('[data-act="refresh-info"]')?.addEventListener("click", () => {
      refreshInfo();
      setLog("状态已刷新。");
    });
    panel.querySelector('[data-act="reload"]')?.addEventListener("click", () => {
      window.location.reload();
    });
    panel.querySelector('[data-act="export"]')?.addEventListener("click", () => {
      try {
        exportSnapshotFile(false);
        setLog("已导出 storage.json（不含 accessToken，本地 Node 请配合环境变量 ACCESS_TOKEN 运行）。");
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });
    panel.querySelector('[data-act="preview"]')?.addEventListener("click", async () => {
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
            `请求大小: ${bytes} bytes`
          ].join("\n")
        );
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });
    panel.querySelector('[data-act="sync"]')?.addEventListener("click", async () => {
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
            autoReload ? "已写回 localStorage 并锁定防覆盖，即将自动刷新..." : "已写回 localStorage 并锁定防覆盖，请点击“刷新”生效。"
          ].join("\n")
        );
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    });
    if (typeof GM_registerMenuCommand === "function") {
      GM_registerMenuCommand("打开 / 收起 Delta 同步面板", togglePanel);
    }
  }
  var api = {
    readSnapshot: readBrowserSnapshot,
    exportSnapshot: exportSnapshotFile,
    addMoney: (deltaMoney, autoReload = true) => runSyncWithMutator(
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
      { autoReload }
    ),
    syncWith: (mutator, options) => runSyncWithMutator(mutator, options)
  };
  var targetWindow = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  targetWindow.__pokecatchSync = api;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPanel, { once: true });
  } else {
    mountPanel();
  }
})();
