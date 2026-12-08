// ==UserScript==
// @name         Pokecatch Delta Cloud Sync
// @namespace    https://github.com/Quirrel-zh/pokecatch-sync
// @version      0.3.1
// @description  Pokecatch 存档修改与 delta 增量同步助手（仅供学习与技术研究，对游戏存档异常及账号封禁概不负责）
// @license      MIT
// @match        https://pokecatch-online.app/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// ==/UserScript==
// 免责声明：本脚本仅供个人学习与协议研究，使用前请自行备份存档；因使用导致的存档损坏、数据丢失或账号限制/封禁等后果概不负责。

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

  // utils/pokedex-data.ts
  var POKEDEX_TUPLES = [[1, "Bulbizarre", "bulbasaur", ["grass", "poison"], 45, 49, 49, 65, 65, 45, 0], [2, "Herbizarre", "ivysaur", ["grass", "poison"], 60, 62, 63, 80, 80, 60, 0], [3, "Florizarre", "venusaur", ["grass", "poison"], 80, 82, 83, 100, 100, 80, 0], [4, "Salamèche", "charmander", ["fire"], 39, 52, 43, 60, 50, 65, 0], [5, "Reptincel", "charmeleon", ["fire"], 58, 64, 58, 80, 65, 80, 0], [6, "Dracaufeu", "charizard", ["fire", "flying"], 78, 84, 78, 109, 85, 100, 0], [7, "Carapuce", "squirtle", ["water"], 44, 48, 65, 50, 64, 43, 0], [8, "Carabaffe", "wartortle", ["water"], 59, 63, 80, 65, 80, 58, 0], [9, "Tortank", "blastoise", ["water"], 79, 83, 100, 85, 105, 78, 0], [10, "Chenipan", "caterpie", ["bug"], 45, 30, 35, 20, 20, 45, 0], [11, "Chrysacier", "metapod", ["bug"], 50, 20, 55, 25, 25, 30, 0], [12, "Papilusion", "butterfree", ["bug", "flying"], 60, 45, 50, 90, 80, 70, 0], [13, "Aspicot", "weedle", ["bug", "poison"], 40, 35, 30, 20, 20, 50, 0], [14, "Coconfort", "kakuna", ["bug", "poison"], 45, 25, 50, 25, 25, 35, 0], [15, "Dardargnan", "beedrill", ["bug", "poison"], 65, 90, 40, 45, 80, 75, 0], [16, "Roucool", "pidgey", ["normal", "flying"], 40, 45, 40, 35, 35, 56, 0], [17, "Roucoups", "pidgeotto", ["normal", "flying"], 63, 60, 55, 50, 50, 71, 0], [18, "Roucarnage", "pidgeot", ["normal", "flying"], 83, 80, 75, 70, 70, 101, 0], [19, "Rattata", "rattata", ["normal"], 30, 56, 35, 25, 35, 72, 0], [20, "Rattatac", "raticate", ["normal"], 55, 81, 60, 50, 70, 97, 0], [21, "Piafabec", "spearow", ["normal", "flying"], 40, 60, 30, 31, 31, 70, 0], [22, "Rapasdepic", "fearow", ["normal", "flying"], 65, 90, 65, 61, 61, 100, 0], [23, "Abo", "ekans", ["poison"], 35, 60, 44, 40, 54, 55, 0], [24, "Arbok", "arbok", ["poison"], 60, 95, 69, 65, 79, 80, 0], [25, "Pikachu", "pikachu", ["electric"], 35, 55, 40, 50, 50, 90, 0], [26, "Raichu", "raichu", ["electric"], 60, 90, 55, 90, 80, 110, 0], [27, "Sabelette", "sandshrew", ["ground"], 50, 75, 85, 20, 30, 40, 0], [28, "Sablaireau", "sandslash", ["ground"], 75, 100, 110, 45, 55, 65, 0], [29, "Nidoran♀", "nidoran-f", ["poison"], 55, 47, 52, 40, 40, 41, 0], [30, "Nidorina", "nidorina", ["poison"], 70, 62, 67, 55, 55, 56, 0], [31, "Nidoqueen", "nidoqueen", ["poison", "ground"], 90, 92, 87, 75, 85, 76, 0], [32, "Nidoran♂", "nidoran-m", ["poison"], 46, 57, 40, 40, 40, 50, 0], [33, "Nidorino", "nidorino", ["poison"], 61, 72, 57, 55, 55, 65, 0], [34, "Nidoking", "nidoking", ["poison", "ground"], 81, 102, 77, 85, 75, 85, 0], [35, "Mélofée", "clefairy", ["fairy"], 70, 45, 48, 60, 65, 35, 0], [36, "Mélodelfe", "clefable", ["fairy"], 95, 70, 73, 95, 90, 60, 0], [37, "Goupix", "vulpix", ["fire"], 38, 41, 40, 50, 65, 65, 0], [38, "Feunard", "ninetales", ["fire"], 73, 76, 75, 81, 100, 100, 0], [39, "Rondoudou", "jigglypuff", ["normal", "fairy"], 115, 45, 20, 45, 25, 20, 0], [40, "Grodoudou", "wigglytuff", ["normal", "fairy"], 140, 70, 45, 85, 50, 45, 0], [41, "Nosferapti", "zubat", ["poison", "flying"], 40, 45, 35, 30, 40, 55, 0], [42, "Nosferalto", "golbat", ["poison", "flying"], 75, 80, 70, 65, 75, 90, 0], [43, "Mystherbe", "oddish", ["grass", "poison"], 45, 50, 55, 75, 65, 30, 0], [44, "Ortide", "gloom", ["grass", "poison"], 60, 65, 70, 85, 75, 40, 0], [45, "Rafflesia", "vileplume", ["grass", "poison"], 75, 80, 85, 110, 90, 50, 0], [46, "Paras", "paras", ["bug", "grass"], 35, 70, 55, 45, 55, 25, 0], [47, "Parasect", "parasect", ["bug", "grass"], 60, 95, 80, 60, 80, 30, 0], [48, "Mimitoss", "venonat", ["bug", "poison"], 60, 55, 50, 40, 55, 45, 0], [49, "Aéromite", "venomoth", ["bug", "poison"], 70, 65, 60, 90, 75, 90, 0], [50, "Taupiqueur", "diglett", ["ground"], 10, 55, 25, 35, 45, 95, 0], [51, "Triopikeur", "dugtrio", ["ground"], 35, 100, 50, 50, 70, 120, 0], [52, "Miaouss", "meowth", ["normal"], 40, 45, 35, 40, 40, 90, 0], [53, "Persian", "persian", ["normal"], 65, 70, 60, 65, 65, 115, 0], [54, "Psykokwak", "psyduck", ["water"], 50, 52, 48, 65, 50, 55, 0], [55, "Akwakwak", "golduck", ["water"], 80, 82, 78, 95, 80, 85, 0], [56, "Férosinge", "mankey", ["fighting"], 40, 80, 35, 35, 45, 70, 0], [57, "Colossinge", "primeape", ["fighting"], 65, 105, 60, 60, 70, 95, 0], [58, "Caninos", "growlithe", ["fire"], 55, 70, 45, 70, 50, 60, 0], [59, "Arcanin", "arcanine", ["fire"], 90, 110, 80, 100, 80, 95, 0], [60, "Ptitard", "poliwag", ["water"], 40, 50, 40, 40, 40, 90, 0], [61, "Têtarte", "poliwhirl", ["water"], 65, 65, 65, 50, 50, 90, 0], [62, "Tartard", "poliwrath", ["water", "fighting"], 90, 95, 95, 70, 90, 70, 0], [63, "Abra", "abra", ["psychic"], 25, 20, 15, 105, 55, 90, 0], [64, "Kadabra", "kadabra", ["psychic"], 40, 35, 30, 120, 70, 105, 0], [65, "Alakazam", "alakazam", ["psychic"], 55, 50, 45, 135, 95, 120, 0], [66, "Machoc", "machop", ["fighting"], 70, 80, 50, 35, 35, 35, 0], [67, "Machopeur", "machoke", ["fighting"], 80, 100, 70, 50, 60, 45, 0], [68, "Mackogneur", "machamp", ["fighting"], 90, 130, 80, 65, 85, 55, 0], [69, "Chétiflor", "bellsprout", ["grass", "poison"], 50, 75, 35, 70, 30, 40, 0], [70, "Boustiflor", "weepinbell", ["grass", "poison"], 65, 90, 50, 85, 45, 55, 0], [71, "Empiflor", "victreebel", ["grass", "poison"], 80, 105, 65, 100, 70, 70, 0], [72, "Tentacool", "tentacool", ["water", "poison"], 40, 40, 35, 50, 100, 70, 0], [73, "Tentacruel", "tentacruel", ["water", "poison"], 80, 70, 65, 80, 120, 100, 0], [74, "Racaillou", "geodude", ["rock", "ground"], 40, 80, 100, 30, 30, 20, 0], [75, "Gravalanch", "graveler", ["rock", "ground"], 55, 95, 115, 45, 45, 35, 0], [76, "Grolem", "golem", ["rock", "ground"], 80, 120, 130, 55, 65, 45, 0], [77, "Ponyta", "ponyta", ["fire"], 50, 85, 55, 65, 65, 90, 0], [78, "Galopa", "rapidash", ["fire"], 65, 100, 70, 80, 80, 105, 0], [79, "Ramoloss", "slowpoke", ["water", "psychic"], 90, 65, 65, 40, 40, 15, 0], [80, "Flagadoss", "slowbro", ["water", "psychic"], 95, 75, 110, 100, 80, 30, 0], [81, "Magnéti", "magnemite", ["electric", "steel"], 25, 35, 70, 95, 55, 45, 0], [82, "Magnéton", "magneton", ["electric", "steel"], 50, 60, 95, 120, 70, 70, 0], [83, "Canarticho", "farfetchd", ["normal", "flying"], 52, 90, 55, 58, 62, 60, 0], [84, "Doduo", "doduo", ["normal", "flying"], 35, 85, 45, 35, 35, 75, 0], [85, "Dodrio", "dodrio", ["normal", "flying"], 60, 110, 70, 60, 60, 110, 0], [86, "Otaria", "seel", ["water"], 65, 45, 55, 45, 70, 45, 0], [87, "Lamantine", "dewgong", ["water", "ice"], 90, 70, 80, 70, 95, 70, 0], [88, "Tadmorv", "grimer", ["poison"], 80, 80, 50, 40, 50, 25, 0], [89, "Grotadmorv", "muk", ["poison"], 105, 105, 75, 65, 100, 50, 0], [90, "Kokiyas", "shellder", ["water"], 30, 65, 100, 45, 25, 40, 0], [91, "Crustabri", "cloyster", ["water", "ice"], 50, 95, 180, 85, 45, 70, 0], [92, "Fantominus", "gastly", ["ghost", "poison"], 30, 35, 30, 100, 35, 80, 0], [93, "Spectrum", "haunter", ["ghost", "poison"], 45, 50, 45, 115, 55, 95, 0], [94, "Ectoplasma", "gengar", ["ghost", "poison"], 60, 65, 60, 130, 75, 110, 0], [95, "Onix", "onix", ["rock", "ground"], 35, 45, 160, 30, 45, 70, 0], [96, "Soporifik", "drowzee", ["psychic"], 60, 48, 45, 43, 90, 42, 0], [97, "Hypnomade", "hypno", ["psychic"], 85, 73, 70, 73, 115, 67, 0], [98, "Krabby", "krabby", ["water"], 30, 105, 90, 25, 25, 50, 0], [99, "Krabboss", "kingler", ["water"], 55, 130, 115, 50, 50, 75, 0], [100, "Voltorbe", "voltorb", ["electric"], 40, 30, 50, 55, 55, 100, 0], [101, "Électrode", "electrode", ["electric"], 60, 50, 70, 80, 80, 150, 0], [102, "Noeunoeuf", "exeggcute", ["grass", "psychic"], 60, 40, 80, 60, 45, 40, 0], [103, "Noadkoko", "exeggutor", ["grass", "psychic"], 95, 95, 85, 125, 75, 55, 0], [104, "Osselait", "cubone", ["ground"], 50, 50, 95, 40, 50, 35, 0], [105, "Ossatueur", "marowak", ["ground"], 60, 80, 110, 50, 80, 45, 0], [106, "Kicklee", "hitmonlee", ["fighting"], 50, 120, 53, 35, 110, 87, 0], [107, "Tygnon", "hitmonchan", ["fighting"], 50, 105, 79, 35, 110, 76, 0], [108, "Excelangue", "lickitung", ["normal"], 90, 55, 75, 60, 75, 30, 0], [109, "Smogo", "koffing", ["poison"], 40, 65, 95, 60, 45, 35, 0], [110, "Smogogo", "weezing", ["poison"], 65, 90, 120, 85, 70, 60, 0], [111, "Rhinocorne", "rhyhorn", ["ground", "rock"], 80, 85, 95, 30, 30, 25, 0], [112, "Rhinoféros", "rhydon", ["ground", "rock"], 105, 130, 120, 45, 45, 40, 0], [113, "Leveinard", "chansey", ["normal"], 250, 5, 5, 35, 105, 50, 0], [114, "Saquedeneu", "tangela", ["grass"], 65, 55, 115, 100, 40, 60, 0], [115, "Kangourex", "kangaskhan", ["normal"], 105, 95, 80, 40, 80, 90, 0], [116, "Hypotrempe", "horsea", ["water"], 30, 40, 70, 70, 25, 60, 0], [117, "Hypocéan", "seadra", ["water"], 55, 65, 95, 95, 45, 85, 0], [118, "Poissirène", "goldeen", ["water"], 45, 67, 60, 35, 50, 63, 0], [119, "Poissoroy", "seaking", ["water"], 80, 92, 65, 65, 80, 68, 0], [120, "Stari", "staryu", ["water"], 30, 45, 55, 70, 55, 85, 0], [121, "Staross", "starmie", ["water", "psychic"], 60, 75, 85, 100, 85, 115, 0], [122, "M. Mime", "mr-mime", ["psychic", "fairy"], 40, 45, 65, 100, 120, 90, 0], [123, "Insécateur", "scyther", ["bug", "flying"], 70, 110, 80, 55, 80, 105, 0], [124, "Lippoutou", "jynx", ["ice", "psychic"], 65, 50, 35, 115, 95, 95, 0], [125, "Élektek", "electabuzz", ["electric"], 65, 83, 57, 95, 85, 105, 0], [126, "Magmar", "magmar", ["fire"], 65, 95, 57, 100, 85, 93, 0], [127, "Scarabrute", "pinsir", ["bug"], 65, 125, 100, 55, 70, 85, 0], [128, "Tauros", "tauros", ["normal"], 75, 100, 95, 40, 70, 110, 0], [129, "Magicarpe", "magikarp", ["water"], 20, 10, 55, 15, 20, 80, 0], [130, "Léviator", "gyarados", ["water", "flying"], 95, 125, 79, 60, 100, 81, 0], [131, "Lokhlass", "lapras", ["water", "ice"], 130, 85, 80, 85, 95, 60, 0], [132, "Métamorph", "ditto", ["normal"], 48, 48, 48, 48, 48, 48, 0], [133, "Évoli", "eevee", ["normal"], 55, 55, 50, 45, 65, 55, 0], [134, "Aquali", "vaporeon", ["water"], 130, 65, 60, 110, 95, 65, 0], [135, "Voltali", "jolteon", ["electric"], 65, 65, 60, 110, 95, 130, 0], [136, "Pyroli", "flareon", ["fire"], 65, 130, 60, 95, 110, 65, 0], [137, "Porygon", "porygon", ["normal"], 65, 60, 70, 85, 75, 40, 0], [138, "Amonita", "omanyte", ["rock", "water"], 35, 40, 100, 90, 55, 35, 0], [139, "Amonistar", "omastar", ["rock", "water"], 70, 60, 125, 115, 70, 55, 0], [140, "Kabuto", "kabuto", ["rock", "water"], 30, 80, 90, 55, 45, 55, 0], [141, "Kabutops", "kabutops", ["rock", "water"], 60, 115, 105, 65, 70, 80, 0], [142, "Ptéra", "aerodactyl", ["rock", "flying"], 80, 105, 65, 60, 75, 130, 0], [143, "Ronflex", "snorlax", ["normal"], 160, 110, 65, 65, 110, 30, 0], [144, "Artikodin", "articuno", ["ice", "flying"], 90, 85, 100, 95, 125, 85, 1], [145, "Électhor", "zapdos", ["electric", "flying"], 90, 90, 85, 125, 90, 100, 1], [146, "Sulfura", "moltres", ["fire", "flying"], 90, 100, 90, 125, 85, 90, 1], [147, "Minidraco", "dratini", ["dragon"], 41, 64, 45, 50, 50, 50, 0], [148, "Draco", "dragonair", ["dragon"], 61, 84, 65, 70, 70, 70, 0], [149, "Dracolosse", "dragonite", ["dragon", "flying"], 91, 134, 95, 100, 100, 80, 0], [150, "Mewtwo", "mewtwo", ["psychic"], 106, 110, 90, 154, 90, 130, 1], [151, "Mew", "mew", ["psychic"], 100, 100, 100, 100, 100, 100, 2], [152, "Germignon", "chikorita", ["grass"], 45, 49, 65, 49, 65, 45, 0], [153, "Macronium", "bayleef", ["grass"], 60, 62, 80, 63, 80, 60, 0], [154, "Méganium", "meganium", ["grass"], 80, 82, 100, 83, 100, 80, 0], [155, "Héricendre", "cyndaquil", ["fire"], 39, 52, 43, 60, 50, 65, 0], [156, "Feurisson", "quilava", ["fire"], 58, 64, 58, 80, 65, 80, 0], [157, "Typhlosion", "typhlosion", ["fire"], 78, 84, 78, 109, 85, 100, 0], [158, "Kaiminus", "totodile", ["water"], 50, 65, 64, 44, 48, 43, 0], [159, "Crocrodil", "croconaw", ["water"], 65, 80, 80, 59, 63, 58, 0], [160, "Aligatueur", "feraligatr", ["water"], 85, 105, 100, 79, 83, 78, 0], [161, "Fouinette", "sentret", ["normal"], 35, 46, 34, 35, 45, 20, 0], [162, "Fouinar", "furret", ["normal"], 85, 76, 64, 45, 55, 90, 0], [163, "Hoothoot", "hoothoot", ["normal", "flying"], 60, 30, 30, 36, 56, 50, 0], [164, "Noarfang", "noctowl", ["normal", "flying"], 100, 50, 50, 86, 96, 70, 0], [165, "Coxy", "ledyba", ["bug", "flying"], 40, 20, 30, 40, 80, 55, 0], [166, "Coxyclaque", "ledian", ["bug", "flying"], 55, 35, 50, 55, 110, 85, 0], [167, "Mimigal", "spinarak", ["bug", "poison"], 40, 60, 40, 40, 40, 30, 0], [168, "Migalos", "ariados", ["bug", "poison"], 70, 90, 70, 60, 70, 40, 0], [169, "Nostenfer", "crobat", ["poison", "flying"], 85, 90, 80, 70, 80, 130, 0], [170, "Loupio", "chinchou", ["water", "electric"], 75, 38, 38, 56, 56, 67, 0], [171, "Lanturn", "lanturn", ["water", "electric"], 125, 58, 58, 76, 76, 67, 0], [172, "Pichu", "pichu", ["electric"], 20, 40, 15, 35, 35, 60, 0], [173, "Mélo", "cleffa", ["fairy"], 50, 25, 28, 45, 55, 15, 0], [174, "Toudoudou", "igglybuff", ["normal", "fairy"], 90, 30, 15, 40, 20, 15, 0], [175, "Togepi", "togepi", ["fairy"], 35, 20, 65, 40, 65, 20, 0], [176, "Togetic", "togetic", ["fairy", "flying"], 55, 40, 85, 80, 105, 40, 0], [177, "Natu", "natu", ["psychic", "flying"], 40, 50, 45, 70, 45, 70, 0], [178, "Xatu", "xatu", ["psychic", "flying"], 65, 75, 70, 95, 70, 95, 0], [179, "Wattouat", "mareep", ["electric"], 55, 40, 40, 65, 45, 35, 0], [180, "Lainergie", "flaaffy", ["electric"], 70, 55, 55, 80, 60, 45, 0], [181, "Pharamp", "ampharos", ["electric"], 90, 75, 85, 115, 90, 55, 0], [182, "Joliflor", "bellossom", ["grass"], 75, 80, 95, 90, 100, 50, 0], [183, "Marill", "marill", ["water", "fairy"], 70, 20, 50, 20, 50, 40, 0], [184, "Azumarill", "azumarill", ["water", "fairy"], 100, 50, 80, 60, 80, 50, 0], [185, "Simularbre", "sudowoodo", ["rock"], 70, 100, 115, 30, 65, 30, 0], [186, "Tarpaud", "politoed", ["water"], 90, 75, 75, 90, 100, 70, 0], [187, "Granivol", "hoppip", ["grass", "flying"], 35, 35, 40, 35, 55, 50, 0], [188, "Floravol", "skiploom", ["grass", "flying"], 55, 45, 50, 45, 65, 80, 0], [189, "Cotovol", "jumpluff", ["grass", "flying"], 75, 55, 70, 55, 95, 110, 0], [190, "Capumain", "aipom", ["normal"], 55, 70, 55, 40, 55, 85, 0], [191, "Tournegrin", "sunkern", ["grass"], 30, 30, 30, 30, 30, 30, 0], [192, "Héliatronc", "sunflora", ["grass"], 75, 75, 55, 105, 85, 30, 0], [193, "Yanma", "yanma", ["bug", "flying"], 65, 65, 45, 75, 45, 95, 0], [194, "Axoloto", "wooper", ["water", "ground"], 55, 45, 45, 25, 25, 15, 0], [195, "Maraiste", "quagsire", ["water", "ground"], 95, 85, 85, 65, 65, 35, 0], [196, "Mentali", "espeon", ["psychic"], 65, 65, 60, 130, 95, 110, 0], [197, "Noctali", "umbreon", ["dark"], 95, 65, 110, 60, 130, 65, 0], [198, "Cornèbre", "murkrow", ["dark", "flying"], 60, 85, 42, 85, 42, 91, 0], [199, "Roigada", "slowking", ["water", "psychic"], 95, 75, 80, 100, 110, 30, 0], [200, "Feuforêve", "misdreavus", ["ghost"], 60, 60, 60, 85, 85, 85, 0], [201, "Zarbi", "unown", ["psychic"], 48, 72, 48, 72, 48, 48, 0], [202, "Qulbutoké", "wobbuffet", ["psychic"], 190, 33, 58, 33, 58, 33, 0], [203, "Girafarig", "girafarig", ["normal", "psychic"], 70, 80, 65, 90, 65, 85, 0], [204, "Pomdepik", "pineco", ["bug"], 50, 65, 90, 35, 35, 15, 0], [205, "Foretress", "forretress", ["bug", "steel"], 75, 90, 140, 60, 60, 40, 0], [206, "Insolourdo", "dunsparce", ["normal"], 100, 70, 70, 65, 65, 45, 0], [207, "Scorplane", "gligar", ["ground", "flying"], 65, 75, 105, 35, 65, 85, 0], [208, "Steelix", "steelix", ["steel", "ground"], 75, 85, 200, 55, 65, 30, 0], [209, "Snubbull", "snubbull", ["fairy"], 60, 80, 50, 40, 40, 30, 0], [210, "Granbull", "granbull", ["fairy"], 90, 120, 75, 60, 60, 45, 0], [211, "Qwilfish", "qwilfish", ["water", "poison"], 65, 95, 85, 55, 55, 85, 0], [212, "Cizayox", "scizor", ["bug", "steel"], 70, 130, 100, 55, 80, 65, 0], [213, "Caratroc", "shuckle", ["bug", "rock"], 20, 10, 230, 10, 230, 5, 0], [214, "Scarhino", "heracross", ["bug", "fighting"], 80, 125, 75, 40, 95, 85, 0], [215, "Farfuret", "sneasel", ["dark", "ice"], 55, 95, 55, 35, 75, 115, 0], [216, "Teddiursa", "teddiursa", ["normal"], 60, 80, 50, 50, 50, 40, 0], [217, "Ursaring", "ursaring", ["normal"], 90, 130, 75, 75, 75, 55, 0], [218, "Limagma", "slugma", ["fire"], 40, 40, 40, 70, 40, 20, 0], [219, "Volcaropod", "magcargo", ["fire", "rock"], 60, 50, 120, 90, 80, 30, 0], [220, "Marcacrin", "swinub", ["ice", "ground"], 50, 50, 40, 30, 30, 50, 0], [221, "Cochignon", "piloswine", ["ice", "ground"], 100, 100, 80, 60, 60, 50, 0], [222, "Corayon", "corsola", ["water", "rock"], 65, 55, 95, 65, 95, 35, 0], [223, "Rémoraid", "remoraid", ["water"], 35, 65, 35, 65, 35, 65, 0], [224, "Octillery", "octillery", ["water"], 75, 105, 75, 105, 75, 45, 0], [225, "Cadoizo", "delibird", ["ice", "flying"], 45, 55, 45, 65, 45, 75, 0], [226, "Démanta", "mantine", ["water", "flying"], 85, 40, 70, 80, 140, 70, 0], [227, "Airmure", "skarmory", ["steel", "flying"], 65, 80, 140, 40, 70, 70, 0], [228, "Malosse", "houndour", ["dark", "fire"], 45, 60, 30, 80, 50, 65, 0], [229, "Démolosse", "houndoom", ["dark", "fire"], 75, 90, 50, 110, 80, 95, 0], [230, "Hyporoi", "kingdra", ["water", "dragon"], 75, 95, 95, 95, 95, 85, 0], [231, "Phanpy", "phanpy", ["ground"], 90, 60, 60, 40, 40, 40, 0], [232, "Donphan", "donphan", ["ground"], 90, 120, 120, 60, 60, 50, 0], [233, "Porygon2", "porygon2", ["normal"], 85, 80, 90, 105, 95, 60, 0], [234, "Cerfrousse", "stantler", ["normal"], 73, 95, 62, 85, 65, 85, 0], [235, "Queulorior", "smeargle", ["normal"], 55, 20, 35, 20, 45, 75, 0], [236, "Debugant", "tyrogue", ["fighting"], 35, 35, 35, 35, 35, 35, 0], [237, "Kapoera", "hitmontop", ["fighting"], 50, 95, 95, 35, 110, 70, 0], [238, "Lippouti", "smoochum", ["ice", "psychic"], 45, 30, 15, 85, 65, 65, 0], [239, "Élekid", "elekid", ["electric"], 45, 63, 37, 65, 55, 95, 0], [240, "Magby", "magby", ["fire"], 45, 75, 37, 70, 55, 83, 0], [241, "Écrémeuh", "miltank", ["normal"], 95, 80, 105, 40, 70, 100, 0], [242, "Leuphorie", "blissey", ["normal"], 255, 10, 10, 75, 135, 55, 0], [243, "Raikou", "raikou", ["electric"], 90, 85, 75, 115, 100, 115, 1], [244, "Entei", "entei", ["fire"], 115, 115, 85, 90, 75, 100, 1], [245, "Suicune", "suicune", ["water"], 100, 75, 115, 90, 115, 85, 1], [246, "Embrylex", "larvitar", ["rock", "ground"], 50, 64, 50, 45, 50, 41, 0], [247, "Ymphect", "pupitar", ["rock", "ground"], 70, 84, 70, 65, 70, 51, 0], [248, "Tyranocif", "tyranitar", ["rock", "dark"], 100, 134, 110, 95, 100, 61, 0], [249, "Lugia", "lugia", ["psychic", "flying"], 106, 90, 130, 90, 154, 110, 1], [250, "Ho-Oh", "ho-oh", ["fire", "flying"], 106, 130, 90, 110, 154, 90, 1], [251, "Celebi", "celebi", ["psychic", "grass"], 100, 100, 100, 100, 100, 100, 2], [252, "Arcko", "treecko", ["grass"], 40, 45, 35, 65, 55, 70, 0], [253, "Massko", "grovyle", ["grass"], 50, 65, 45, 85, 65, 95, 0], [254, "Jungko", "sceptile", ["grass"], 70, 85, 65, 105, 85, 120, 0], [255, "Poussifeu", "torchic", ["fire"], 45, 60, 40, 70, 50, 45, 0], [256, "Galifeu", "combusken", ["fire", "fighting"], 60, 85, 60, 85, 60, 55, 0], [257, "Braségali", "blaziken", ["fire", "fighting"], 80, 120, 70, 110, 70, 80, 0], [258, "Gobou", "mudkip", ["water"], 50, 70, 50, 50, 50, 40, 0], [259, "Flobio", "marshtomp", ["water", "ground"], 70, 85, 70, 60, 70, 50, 0], [260, "Laggron", "swampert", ["water", "ground"], 100, 110, 90, 85, 90, 60, 0], [261, "Medhyèna", "poochyena", ["dark"], 35, 55, 35, 30, 30, 35, 0], [262, "Grahyèna", "mightyena", ["dark"], 70, 90, 70, 60, 60, 70, 0], [263, "Zigzaton", "zigzagoon", ["normal"], 38, 30, 41, 30, 41, 60, 0], [264, "Linéon", "linoone", ["normal"], 78, 70, 61, 50, 61, 100, 0], [265, "Chenipotte", "wurmple", ["bug"], 45, 45, 35, 20, 30, 20, 0], [266, "Armulys", "silcoon", ["bug"], 50, 35, 55, 25, 25, 15, 0], [267, "Charmillon", "beautifly", ["bug", "flying"], 60, 70, 50, 100, 50, 65, 0], [268, "Blindalys", "cascoon", ["bug"], 50, 35, 55, 25, 25, 15, 0], [269, "Papinox", "dustox", ["bug", "poison"], 60, 50, 70, 50, 90, 65, 0], [270, "Nénupiot", "lotad", ["water", "grass"], 40, 30, 30, 40, 50, 30, 0], [271, "Lombre", "lombre", ["water", "grass"], 60, 50, 50, 60, 70, 50, 0], [272, "Ludicolo", "ludicolo", ["water", "grass"], 80, 70, 70, 90, 100, 70, 0], [273, "Grainipiot", "seedot", ["grass"], 40, 40, 50, 30, 30, 30, 0], [274, "Pifeuil", "nuzleaf", ["grass", "dark"], 70, 70, 40, 60, 40, 60, 0], [275, "Tengalice", "shiftry", ["grass", "dark"], 90, 100, 60, 90, 60, 80, 0], [276, "Nirondelle", "taillow", ["normal", "flying"], 40, 55, 30, 30, 30, 85, 0], [277, "Hélédelle", "swellow", ["normal", "flying"], 60, 85, 60, 75, 50, 125, 0], [278, "Goélise", "wingull", ["water", "flying"], 40, 30, 30, 55, 30, 85, 0], [279, "Bekipan", "pelipper", ["water", "flying"], 60, 50, 100, 95, 70, 65, 0], [280, "Tarsal", "ralts", ["psychic", "fairy"], 28, 25, 25, 45, 35, 40, 0], [281, "Kirlia", "kirlia", ["psychic", "fairy"], 38, 35, 35, 65, 55, 50, 0], [282, "Gardevoir", "gardevoir", ["psychic", "fairy"], 68, 65, 65, 125, 115, 80, 0], [283, "Arakdo", "surskit", ["bug", "water"], 40, 30, 32, 50, 52, 65, 0], [284, "Maskadra", "masquerain", ["bug", "flying"], 70, 60, 62, 100, 82, 80, 0], [285, "Balignon", "shroomish", ["grass"], 60, 40, 60, 40, 60, 35, 0], [286, "Chapignon", "breloom", ["grass", "fighting"], 60, 130, 80, 60, 60, 70, 0], [287, "Parecool", "slakoth", ["normal"], 60, 60, 60, 35, 35, 30, 0], [288, "Vigoroth", "vigoroth", ["normal"], 80, 80, 80, 55, 55, 90, 0], [289, "Monaflèmit", "slaking", ["normal"], 150, 160, 100, 95, 65, 100, 0], [290, "Ningale", "nincada", ["bug", "ground"], 31, 45, 90, 30, 30, 40, 0], [291, "Ninjask", "ninjask", ["bug", "flying"], 61, 90, 45, 50, 50, 160, 0], [292, "Munja", "shedinja", ["bug", "ghost"], 1, 90, 45, 30, 30, 40, 0], [293, "Chuchmur", "whismur", ["normal"], 64, 51, 23, 51, 23, 28, 0], [294, "Ramboum", "loudred", ["normal"], 84, 71, 43, 71, 43, 48, 0], [295, "Brouhabam", "exploud", ["normal"], 104, 91, 63, 91, 73, 68, 0], [296, "Makuhita", "makuhita", ["fighting"], 72, 60, 30, 20, 30, 25, 0], [297, "Hariyama", "hariyama", ["fighting"], 144, 120, 60, 40, 60, 50, 0], [298, "Azurill", "azurill", ["normal", "fairy"], 50, 20, 40, 20, 40, 20, 0], [299, "Tarinor", "nosepass", ["rock"], 30, 45, 135, 45, 90, 30, 0], [300, "Skitty", "skitty", ["normal"], 50, 45, 45, 35, 35, 50, 0], [301, "Delcatty", "delcatty", ["normal"], 70, 65, 65, 55, 55, 90, 0], [302, "Ténéfix", "sableye", ["dark", "ghost"], 50, 75, 75, 65, 65, 50, 0], [303, "Mysdibule", "mawile", ["steel", "fairy"], 50, 85, 85, 55, 55, 50, 0], [304, "Galekid", "aron", ["steel", "rock"], 50, 70, 100, 40, 40, 30, 0], [305, "Galegon", "lairon", ["steel", "rock"], 60, 90, 140, 50, 50, 40, 0], [306, "Galeking", "aggron", ["steel", "rock"], 70, 110, 180, 60, 60, 50, 0], [307, "Méditikka", "meditite", ["fighting", "psychic"], 30, 40, 55, 40, 55, 60, 0], [308, "Charmina", "medicham", ["fighting", "psychic"], 60, 60, 75, 60, 75, 80, 0], [309, "Dynavolt", "electrike", ["electric"], 40, 45, 40, 65, 40, 65, 0], [310, "Élecsprint", "manectric", ["electric"], 70, 75, 60, 105, 60, 105, 0], [311, "Posipi", "plusle", ["electric"], 60, 50, 40, 85, 75, 95, 0], [312, "Négapi", "minun", ["electric"], 60, 40, 50, 75, 85, 95, 0], [313, "Muciole", "volbeat", ["bug"], 65, 73, 75, 47, 85, 85, 0], [314, "Lumivole", "illumise", ["bug"], 65, 47, 75, 73, 85, 85, 0], [315, "Rosélia", "roselia", ["grass", "poison"], 50, 60, 45, 100, 80, 65, 0], [316, "Gloupti", "gulpin", ["poison"], 70, 43, 53, 43, 53, 40, 0], [317, "Avaltout", "swalot", ["poison"], 100, 73, 83, 73, 83, 55, 0], [318, "Carvanha", "carvanha", ["water", "dark"], 45, 90, 20, 65, 20, 65, 0], [319, "Sharpedo", "sharpedo", ["water", "dark"], 70, 120, 40, 95, 40, 95, 0], [320, "Wailmer", "wailmer", ["water"], 130, 70, 35, 70, 35, 60, 0], [321, "Wailord", "wailord", ["water"], 170, 90, 45, 90, 45, 60, 0], [322, "Chamallot", "numel", ["fire", "ground"], 60, 60, 40, 65, 45, 35, 0], [323, "Camérupt", "camerupt", ["fire", "ground"], 70, 100, 70, 105, 75, 40, 0], [324, "Chartor", "torkoal", ["fire"], 70, 85, 140, 85, 70, 20, 0], [325, "Spoink", "spoink", ["psychic"], 60, 25, 35, 70, 80, 60, 0], [326, "Groret", "grumpig", ["psychic"], 80, 45, 65, 90, 110, 80, 0], [327, "Spinda", "spinda", ["normal"], 60, 60, 60, 60, 60, 60, 0], [328, "Kraknoix", "trapinch", ["ground"], 45, 100, 45, 45, 45, 10, 0], [329, "Vibraninf", "vibrava", ["ground", "dragon"], 50, 70, 50, 50, 50, 70, 0], [330, "Libégon", "flygon", ["ground", "dragon"], 80, 100, 80, 80, 80, 100, 0], [331, "Cacnea", "cacnea", ["grass"], 50, 85, 40, 85, 40, 35, 0], [332, "Cacturne", "cacturne", ["grass", "dark"], 70, 115, 60, 115, 60, 55, 0], [333, "Tylton", "swablu", ["normal", "flying"], 45, 40, 60, 40, 75, 50, 0], [334, "Altaria", "altaria", ["dragon", "flying"], 75, 70, 90, 70, 105, 80, 0], [335, "Mangriff", "zangoose", ["normal"], 73, 115, 60, 60, 60, 90, 0], [336, "Séviper", "seviper", ["poison"], 73, 100, 60, 100, 60, 65, 0], [337, "Séléroc", "lunatone", ["rock", "psychic"], 90, 55, 65, 95, 85, 70, 0], [338, "Solaroc", "solrock", ["rock", "psychic"], 90, 95, 85, 55, 65, 70, 0], [339, "Barloche", "barboach", ["water", "ground"], 50, 48, 43, 46, 41, 60, 0], [340, "Barbicha", "whiscash", ["water", "ground"], 110, 78, 73, 76, 71, 60, 0], [341, "Écrapince", "corphish", ["water"], 43, 80, 65, 50, 35, 35, 0], [342, "Colhomard", "crawdaunt", ["water", "dark"], 63, 120, 85, 90, 55, 55, 0], [343, "Balbuto", "baltoy", ["ground", "psychic"], 40, 40, 55, 40, 70, 55, 0], [344, "Kaorine", "claydol", ["ground", "psychic"], 60, 70, 105, 70, 120, 75, 0], [345, "Lilia", "lileep", ["rock", "grass"], 66, 41, 77, 61, 87, 23, 0], [346, "Vacilys", "cradily", ["rock", "grass"], 86, 81, 97, 81, 107, 43, 0], [347, "Anorith", "anorith", ["rock", "bug"], 45, 95, 50, 40, 50, 75, 0], [348, "Armaldo", "armaldo", ["rock", "bug"], 75, 125, 100, 70, 80, 45, 0], [349, "Barpau", "feebas", ["water"], 20, 15, 20, 10, 55, 80, 0], [350, "Milobellus", "milotic", ["water"], 95, 60, 79, 100, 125, 81, 0], [351, "Morphéo", "castform", ["normal"], 70, 70, 70, 70, 70, 70, 0], [352, "Kecleon", "kecleon", ["normal"], 60, 90, 70, 60, 120, 40, 0], [353, "Polichombr", "shuppet", ["ghost"], 44, 75, 35, 63, 33, 45, 0], [354, "Branette", "banette", ["ghost"], 64, 115, 65, 83, 63, 65, 0], [355, "Skelénox", "duskull", ["ghost"], 20, 40, 90, 30, 90, 25, 0], [356, "Téraclope", "dusclops", ["ghost"], 40, 70, 130, 60, 130, 25, 0], [357, "Tropius", "tropius", ["grass", "flying"], 99, 68, 83, 72, 87, 51, 0], [358, "Éoko", "chimecho", ["psychic"], 75, 50, 80, 95, 90, 65, 0], [359, "Absol", "absol", ["dark"], 65, 130, 60, 75, 60, 75, 0], [360, "Okéoké", "wynaut", ["psychic"], 95, 23, 48, 23, 48, 23, 0], [361, "Stalgamin", "snorunt", ["ice"], 50, 50, 50, 50, 50, 50, 0], [362, "Oniglali", "glalie", ["ice"], 80, 80, 80, 80, 80, 80, 0], [363, "Obalie", "spheal", ["ice", "water"], 70, 40, 50, 55, 50, 25, 0], [364, "Phogleur", "sealeo", ["ice", "water"], 90, 60, 70, 75, 70, 45, 0], [365, "Kaimorse", "walrein", ["ice", "water"], 110, 80, 90, 95, 90, 65, 0], [366, "Coquiperl", "clamperl", ["water"], 35, 64, 85, 74, 55, 32, 0], [367, "Serpang", "huntail", ["water"], 55, 104, 105, 94, 75, 52, 0], [368, "Rosabyss", "gorebyss", ["water"], 55, 84, 105, 114, 75, 52, 0], [369, "Relicanth", "relicanth", ["water", "rock"], 100, 90, 130, 45, 65, 55, 0], [370, "Lovdisc", "luvdisc", ["water"], 43, 30, 55, 40, 65, 97, 0], [371, "Draby", "bagon", ["dragon"], 45, 75, 60, 40, 30, 50, 0], [372, "Drackhaus", "shelgon", ["dragon"], 65, 95, 100, 60, 50, 50, 0], [373, "Drattak", "salamence", ["dragon", "flying"], 95, 135, 80, 110, 80, 100, 0], [374, "Terhal", "beldum", ["steel", "psychic"], 40, 55, 80, 35, 60, 30, 0], [375, "Métang", "metang", ["steel", "psychic"], 60, 75, 100, 55, 80, 50, 0], [376, "Métalosse", "metagross", ["steel", "psychic"], 80, 135, 130, 95, 90, 70, 0], [377, "Regirock", "regirock", ["rock"], 80, 100, 200, 50, 100, 50, 1], [378, "Regice", "regice", ["ice"], 80, 50, 100, 100, 200, 50, 1], [379, "Registeel", "registeel", ["steel"], 80, 75, 150, 75, 150, 50, 1], [380, "Latias", "latias", ["dragon", "psychic"], 80, 80, 90, 110, 130, 110, 1], [381, "Latios", "latios", ["dragon", "psychic"], 80, 90, 80, 130, 110, 110, 1], [382, "Kyogre", "kyogre", ["water"], 100, 100, 90, 150, 140, 90, 1], [383, "Groudon", "groudon", ["ground"], 100, 150, 140, 100, 90, 90, 1], [384, "Rayquaza", "rayquaza", ["dragon", "flying"], 105, 150, 90, 150, 90, 95, 1], [385, "Jirachi", "jirachi", ["steel", "psychic"], 100, 100, 100, 100, 100, 100, 2], [386, "Deoxys", "deoxys-normal", ["psychic"], 50, 150, 50, 150, 50, 150, 2], [387, "Tortipouss", "turtwig", ["grass"], 55, 68, 64, 45, 55, 31, 0], [388, "Boskara", "grotle", ["grass"], 75, 89, 85, 55, 65, 36, 0], [389, "Torterra", "torterra", ["grass", "ground"], 95, 109, 105, 75, 85, 56, 0], [390, "Ouisticram", "chimchar", ["fire"], 44, 58, 44, 58, 44, 61, 0], [391, "Chimpenfeu", "monferno", ["fire", "fighting"], 64, 78, 52, 78, 52, 81, 0], [392, "Simiabraz", "infernape", ["fire", "fighting"], 76, 104, 71, 104, 71, 108, 0], [393, "Tiplouf", "piplup", ["water"], 53, 51, 53, 61, 56, 40, 0], [394, "Prinplouf", "prinplup", ["water"], 64, 66, 68, 81, 76, 50, 0], [395, "Pingoléon", "empoleon", ["water", "steel"], 84, 86, 88, 111, 101, 60, 0], [396, "Étourmi", "starly", ["normal", "flying"], 40, 55, 30, 30, 30, 60, 0], [397, "Étourvol", "staravia", ["normal", "flying"], 55, 75, 50, 40, 40, 80, 0], [398, "Étouraptor", "staraptor", ["normal", "flying"], 85, 120, 70, 50, 60, 100, 0], [399, "Keunotor", "bidoof", ["normal"], 59, 45, 40, 35, 40, 31, 0], [400, "Castorno", "bibarel", ["normal", "water"], 79, 85, 60, 55, 60, 71, 0], [401, "Crikzik", "kricketot", ["bug"], 37, 25, 41, 25, 41, 25, 0], [402, "Mélokrik", "kricketune", ["bug"], 77, 85, 51, 55, 51, 65, 0], [403, "Lixy", "shinx", ["electric"], 45, 65, 34, 40, 34, 45, 0], [404, "Luxio", "luxio", ["electric"], 60, 85, 49, 60, 49, 60, 0], [405, "Luxray", "luxray", ["electric"], 80, 120, 79, 95, 79, 70, 0], [406, "Rozbouton", "budew", ["grass", "poison"], 40, 30, 35, 50, 70, 55, 0], [407, "Roserade", "roserade", ["grass", "poison"], 60, 70, 65, 125, 105, 90, 0], [408, "Kranidos", "cranidos", ["rock"], 67, 125, 40, 30, 30, 58, 0], [409, "Charkos", "rampardos", ["rock"], 97, 165, 60, 65, 50, 58, 0], [410, "Dinoclier", "shieldon", ["rock", "steel"], 30, 42, 118, 42, 88, 30, 0], [411, "Bastiodon", "bastiodon", ["rock", "steel"], 60, 52, 168, 47, 138, 30, 0], [412, "Cheniti", "burmy", ["bug"], 40, 29, 45, 29, 45, 36, 0], [413, "Cheniselle", "wormadam-plant", ["bug", "grass"], 60, 59, 85, 79, 105, 36, 0], [414, "Papilord", "mothim", ["bug", "flying"], 70, 94, 50, 94, 50, 66, 0], [415, "Apitrini", "combee", ["bug", "flying"], 30, 30, 42, 30, 42, 70, 0], [416, "Apireine", "vespiquen", ["bug", "flying"], 70, 80, 102, 80, 102, 40, 0], [417, "Pachirisu", "pachirisu", ["electric"], 60, 45, 70, 45, 90, 95, 0], [418, "Mustébouée", "buizel", ["water"], 55, 65, 35, 60, 30, 85, 0], [419, "Mustéflott", "floatzel", ["water"], 85, 105, 55, 85, 50, 115, 0], [420, "Ceribou", "cherubi", ["grass"], 45, 35, 45, 62, 53, 35, 0], [421, "Ceriflor", "cherrim", ["grass"], 70, 60, 70, 87, 78, 85, 0], [422, "Sancoki", "shellos", ["water"], 76, 48, 48, 57, 62, 34, 0], [423, "Tritosor", "gastrodon", ["water", "ground"], 111, 83, 68, 92, 82, 39, 0], [424, "Capidextre", "ambipom", ["normal"], 75, 100, 66, 60, 66, 115, 0], [425, "Baudrive", "drifloon", ["ghost", "flying"], 90, 50, 34, 60, 44, 70, 0], [426, "Grodrive", "drifblim", ["ghost", "flying"], 150, 80, 44, 90, 54, 80, 0], [427, "Laporeille", "buneary", ["normal"], 55, 66, 44, 44, 56, 85, 0], [428, "Lockpin", "lopunny", ["normal"], 65, 76, 84, 54, 96, 105, 0], [429, "Magirêve", "mismagius", ["ghost"], 60, 60, 60, 105, 105, 105, 0], [430, "Corboss", "honchkrow", ["dark", "flying"], 100, 125, 52, 105, 52, 71, 0], [431, "Chaglam", "glameow", ["normal"], 49, 55, 42, 42, 37, 85, 0], [432, "Chaffreux", "purugly", ["normal"], 71, 82, 64, 64, 59, 112, 0], [433, "Korillon", "chingling", ["psychic"], 45, 30, 50, 65, 50, 45, 0], [434, "Moufouette", "stunky", ["poison", "dark"], 63, 63, 47, 41, 41, 74, 0], [435, "Moufflair", "skuntank", ["poison", "dark"], 103, 93, 67, 71, 61, 84, 0], [436, "Archéomire", "bronzor", ["steel", "psychic"], 57, 24, 86, 24, 86, 23, 0], [437, "Archéodong", "bronzong", ["steel", "psychic"], 67, 89, 116, 79, 116, 33, 0], [438, "Manzaï", "bonsly", ["rock"], 50, 80, 95, 10, 45, 10, 0], [439, "Mime Jr.", "mime-jr", ["psychic", "fairy"], 20, 25, 45, 70, 90, 60, 0], [440, "Ptiravi", "happiny", ["normal"], 100, 5, 5, 15, 65, 30, 0], [441, "Pijako", "chatot", ["normal", "flying"], 76, 65, 45, 92, 42, 91, 0], [442, "Spiritomb", "spiritomb", ["ghost", "dark"], 50, 92, 108, 92, 108, 35, 0], [443, "Griknot", "gible", ["dragon", "ground"], 58, 70, 45, 40, 45, 42, 0], [444, "Carmache", "gabite", ["dragon", "ground"], 68, 90, 65, 50, 55, 82, 0], [445, "Carchacrok", "garchomp", ["dragon", "ground"], 108, 130, 95, 80, 85, 102, 0], [446, "Goinfrex", "munchlax", ["normal"], 135, 85, 40, 40, 85, 5, 0], [447, "Riolu", "riolu", ["fighting"], 40, 70, 40, 35, 40, 60, 0], [448, "Lucario", "lucario", ["fighting", "steel"], 70, 110, 70, 115, 70, 90, 0], [449, "Hippopotas", "hippopotas", ["ground"], 68, 72, 78, 38, 42, 32, 0], [450, "Hippodocus", "hippowdon", ["ground"], 108, 112, 118, 68, 72, 47, 0], [451, "Rapion", "skorupi", ["poison", "bug"], 40, 50, 90, 30, 55, 65, 0], [452, "Drascore", "drapion", ["poison", "dark"], 70, 90, 110, 60, 75, 95, 0], [453, "Cradopaud", "croagunk", ["poison", "fighting"], 48, 61, 40, 61, 40, 50, 0], [454, "Coatox", "toxicroak", ["poison", "fighting"], 83, 106, 65, 86, 65, 85, 0], [455, "Vortente", "carnivine", ["grass"], 74, 100, 72, 90, 72, 46, 0], [456, "Écayon", "finneon", ["water"], 49, 49, 56, 49, 61, 66, 0], [457, "Luminéon", "lumineon", ["water"], 69, 69, 76, 69, 86, 91, 0], [458, "Babimanta", "mantyke", ["water", "flying"], 45, 20, 50, 60, 120, 50, 0], [459, "Blizzi", "snover", ["grass", "ice"], 60, 62, 50, 62, 60, 40, 0], [460, "Blizzaroi", "abomasnow", ["grass", "ice"], 90, 92, 75, 92, 85, 60, 0], [461, "Dimoret", "weavile", ["dark", "ice"], 70, 120, 65, 45, 85, 125, 0], [462, "Magnézone", "magnezone", ["electric", "steel"], 70, 70, 115, 130, 90, 60, 0], [463, "Coudlangue", "lickilicky", ["normal"], 110, 85, 95, 80, 95, 50, 0], [464, "Rhinastoc", "rhyperior", ["ground", "rock"], 115, 140, 130, 55, 55, 40, 0], [465, "Bouldeneu", "tangrowth", ["grass"], 100, 100, 125, 110, 50, 50, 0], [466, "Élekable", "electivire", ["electric"], 75, 123, 67, 95, 85, 95, 0], [467, "Maganon", "magmortar", ["fire"], 75, 95, 67, 125, 95, 83, 0], [468, "Togekiss", "togekiss", ["fairy", "flying"], 85, 50, 95, 120, 115, 80, 0], [469, "Yanmega", "yanmega", ["bug", "flying"], 86, 76, 86, 116, 56, 95, 0], [470, "Phyllali", "leafeon", ["grass"], 65, 110, 130, 60, 65, 95, 0], [471, "Givrali", "glaceon", ["ice"], 65, 60, 110, 130, 95, 65, 0], [472, "Scorvol", "gliscor", ["ground", "flying"], 75, 95, 125, 45, 75, 95, 0], [473, "Mammochon", "mamoswine", ["ice", "ground"], 110, 130, 80, 70, 60, 80, 0], [474, "Porygon-Z", "porygon-z", ["normal"], 85, 80, 70, 135, 75, 90, 0], [475, "Gallame", "gallade", ["psychic", "fighting"], 68, 125, 65, 65, 115, 80, 0], [476, "Tarinorme", "probopass", ["rock", "steel"], 60, 55, 145, 75, 150, 40, 0], [477, "Noctunoir", "dusknoir", ["ghost"], 45, 100, 135, 65, 135, 45, 0], [478, "Momartik", "froslass", ["ice", "ghost"], 70, 80, 70, 80, 70, 110, 0], [479, "Motisma", "rotom", ["electric", "ghost"], 50, 50, 77, 95, 77, 91, 0], [480, "Créhelf", "uxie", ["psychic"], 75, 75, 130, 75, 130, 95, 1], [481, "Créfollet", "mesprit", ["psychic"], 80, 105, 105, 105, 105, 80, 1], [482, "Créfadet", "azelf", ["psychic"], 75, 125, 70, 125, 70, 115, 1], [483, "Dialga", "dialga", ["steel", "dragon"], 100, 120, 120, 150, 100, 90, 1], [484, "Palkia", "palkia", ["water", "dragon"], 90, 120, 100, 150, 120, 100, 1], [485, "Heatran", "heatran", ["fire", "steel"], 91, 90, 106, 130, 106, 77, 1], [486, "Regigigas", "regigigas", ["normal"], 110, 160, 110, 80, 110, 100, 1], [487, "Giratina", "giratina-altered", ["ghost", "dragon"], 150, 100, 120, 100, 120, 90, 1], [488, "Cresselia", "cresselia", ["psychic"], 120, 70, 110, 75, 120, 85, 1], [489, "Phione", "phione", ["water"], 80, 80, 80, 80, 80, 80, 2], [490, "Manaphy", "manaphy", ["water"], 100, 100, 100, 100, 100, 100, 2], [491, "Darkrai", "darkrai", ["dark"], 70, 90, 90, 135, 90, 125, 2], [492, "Shaymin", "shaymin-land", ["grass"], 100, 100, 100, 100, 100, 100, 2], [493, "Arceus", "arceus", ["normal"], 120, 120, 120, 120, 120, 120, 2], [494, "Victini", "victini", ["psychic", "fire"], 100, 100, 100, 100, 100, 100, 2], [495, "Vipélierre", "snivy", ["grass"], 45, 45, 55, 45, 55, 63, 0], [496, "Lianaja", "servine", ["grass"], 60, 60, 75, 60, 75, 83, 0], [497, "Majaspic", "serperior", ["grass"], 75, 75, 95, 75, 95, 113, 0], [498, "Gruikui", "tepig", ["fire"], 65, 63, 45, 45, 45, 45, 0], [499, "Grotichon", "pignite", ["fire", "fighting"], 90, 93, 55, 70, 55, 55, 0], [500, "Roitiflam", "emboar", ["fire", "fighting"], 110, 123, 65, 100, 65, 65, 0], [501, "Moustillon", "oshawott", ["water"], 55, 55, 45, 63, 45, 45, 0], [502, "Mateloutre", "dewott", ["water"], 75, 75, 60, 83, 60, 60, 0], [503, "Clamiral", "samurott", ["water"], 95, 100, 85, 108, 70, 70, 0], [504, "Ratentif", "patrat", ["normal"], 45, 55, 39, 35, 39, 42, 0], [505, "Miradar", "watchog", ["normal"], 60, 85, 69, 60, 69, 77, 0], [506, "Ponchiot", "lillipup", ["normal"], 45, 60, 45, 25, 45, 55, 0], [507, "Ponchien", "herdier", ["normal"], 65, 80, 65, 35, 65, 60, 0], [508, "Mastouffe", "stoutland", ["normal"], 85, 110, 90, 45, 90, 80, 0], [509, "Chacripan", "purrloin", ["dark"], 41, 50, 37, 50, 37, 66, 0], [510, "Léopardus", "liepard", ["dark"], 64, 88, 50, 88, 50, 106, 0], [511, "Feuillajou", "pansage", ["grass"], 50, 53, 48, 53, 48, 64, 0], [512, "Feuiloutan", "simisage", ["grass"], 75, 98, 63, 98, 63, 101, 0], [513, "Flamajou", "pansear", ["fire"], 50, 53, 48, 53, 48, 64, 0], [514, "Flamoutan", "simisear", ["fire"], 75, 98, 63, 98, 63, 101, 0], [515, "Flotajou", "panpour", ["water"], 50, 53, 48, 53, 48, 64, 0], [516, "Flotoutan", "simipour", ["water"], 75, 98, 63, 98, 63, 101, 0], [517, "Munna", "munna", ["psychic"], 76, 25, 45, 67, 55, 24, 0], [518, "Mushana", "musharna", ["psychic"], 116, 55, 85, 107, 95, 29, 0], [519, "Poichigeon", "pidove", ["normal", "flying"], 50, 55, 50, 36, 30, 43, 0], [520, "Colombeau", "tranquill", ["normal", "flying"], 62, 77, 62, 50, 42, 65, 0], [521, "Déflaisan", "unfezant", ["normal", "flying"], 80, 115, 80, 65, 55, 93, 0], [522, "Zébibron", "blitzle", ["electric"], 45, 60, 32, 50, 32, 76, 0], [523, "Zéblitz", "zebstrika", ["electric"], 75, 100, 63, 80, 63, 116, 0], [524, "Nodulithe", "roggenrola", ["rock"], 55, 75, 85, 25, 25, 15, 0], [525, "Géolithe", "boldore", ["rock"], 70, 105, 105, 50, 40, 20, 0], [526, "Gigalithe", "gigalith", ["rock"], 85, 135, 130, 60, 80, 25, 0], [527, "Chovsourir", "woobat", ["psychic", "flying"], 65, 45, 43, 55, 43, 72, 0], [528, "Rhinolove", "swoobat", ["psychic", "flying"], 67, 57, 55, 77, 55, 114, 0], [529, "Rototaupe", "drilbur", ["ground"], 60, 85, 40, 30, 45, 68, 0], [530, "Minotaupe", "excadrill", ["ground", "steel"], 110, 135, 60, 50, 65, 88, 0], [531, "Nanméouïe", "audino", ["normal"], 103, 60, 86, 60, 86, 50, 0], [532, "Charpenti", "timburr", ["fighting"], 75, 80, 55, 25, 35, 35, 0], [533, "Ouvrifier", "gurdurr", ["fighting"], 85, 105, 85, 40, 50, 40, 0], [534, "Bétochef", "conkeldurr", ["fighting"], 105, 140, 95, 55, 65, 45, 0], [535, "Tritonde", "tympole", ["water"], 50, 50, 40, 50, 40, 64, 0], [536, "Batracné", "palpitoad", ["water", "ground"], 75, 65, 55, 65, 55, 69, 0], [537, "Crapustule", "seismitoad", ["water", "ground"], 105, 95, 75, 85, 75, 74, 0], [538, "Judokrak", "throh", ["fighting"], 120, 100, 85, 30, 85, 45, 0], [539, "Karaclée", "sawk", ["fighting"], 75, 125, 75, 30, 75, 85, 0], [540, "Larveyette", "sewaddle", ["bug", "grass"], 45, 53, 70, 40, 60, 42, 0], [541, "Couverdure", "swadloon", ["bug", "grass"], 55, 63, 90, 50, 80, 42, 0], [542, "Manternel", "leavanny", ["bug", "grass"], 75, 103, 80, 70, 80, 92, 0], [543, "Venipatte", "venipede", ["bug", "poison"], 30, 45, 59, 30, 39, 57, 0], [544, "Scobolide", "whirlipede", ["bug", "poison"], 40, 55, 99, 40, 79, 47, 0], [545, "Brutapode", "scolipede", ["bug", "poison"], 60, 100, 89, 55, 69, 112, 0], [546, "Doudouvet", "cottonee", ["grass", "fairy"], 40, 27, 60, 37, 50, 66, 0], [547, "Farfaduvet", "whimsicott", ["grass", "fairy"], 60, 67, 85, 77, 75, 116, 0], [548, "Chlorobule", "petilil", ["grass"], 45, 35, 50, 70, 50, 30, 0], [549, "Fragilady", "lilligant", ["grass"], 70, 60, 75, 110, 75, 90, 0], [550, "Bargantua", "basculin-red-striped", ["water"], 70, 92, 65, 80, 55, 98, 0], [551, "Mascaïman", "sandile", ["ground", "dark"], 50, 72, 35, 35, 35, 65, 0], [552, "Escroco", "krokorok", ["ground", "dark"], 60, 82, 45, 45, 45, 74, 0], [553, "Crocorible", "krookodile", ["ground", "dark"], 95, 117, 80, 65, 70, 92, 0], [554, "Darumarond", "darumaka", ["fire"], 70, 90, 45, 15, 45, 50, 0], [555, "Darumacho", "darmanitan-standard", ["fire"], 105, 140, 55, 30, 55, 95, 0], [556, "Maracachi", "maractus", ["grass"], 75, 86, 67, 106, 67, 60, 0], [557, "Crabicoque", "dwebble", ["bug", "rock"], 50, 65, 85, 35, 35, 55, 0], [558, "Crabaraque", "crustle", ["bug", "rock"], 70, 105, 125, 65, 75, 45, 0], [559, "Baggiguane", "scraggy", ["dark", "fighting"], 50, 75, 70, 35, 70, 48, 0], [560, "Baggaïd", "scrafty", ["dark", "fighting"], 65, 90, 115, 45, 115, 58, 0], [561, "Cryptéro", "sigilyph", ["psychic", "flying"], 72, 58, 80, 103, 80, 97, 0], [562, "Tutafeh", "yamask", ["ghost"], 38, 30, 85, 55, 65, 30, 0], [563, "Tutankafer", "cofagrigus", ["ghost"], 58, 50, 145, 95, 105, 30, 0], [564, "Carapagos", "tirtouga", ["water", "rock"], 54, 78, 103, 53, 45, 22, 0], [565, "Mégapagos", "carracosta", ["water", "rock"], 74, 108, 133, 83, 65, 32, 0], [566, "Arkéapti", "archen", ["rock", "flying"], 55, 112, 45, 74, 45, 70, 0], [567, "Aéroptéryx", "archeops", ["rock", "flying"], 75, 140, 65, 112, 65, 110, 0], [568, "Miamiasme", "trubbish", ["poison"], 50, 50, 62, 40, 62, 65, 0], [569, "Miasmax", "garbodor", ["poison"], 80, 95, 82, 60, 82, 75, 0], [570, "Zorua", "zorua", ["dark"], 40, 65, 40, 80, 40, 65, 0], [571, "Zoroark", "zoroark", ["dark"], 60, 105, 60, 120, 60, 105, 0], [572, "Chinchidou", "minccino", ["normal"], 55, 50, 40, 40, 40, 75, 0], [573, "Pashmilla", "cinccino", ["normal"], 75, 95, 60, 65, 60, 115, 0], [574, "Scrutella", "gothita", ["psychic"], 45, 30, 50, 55, 65, 45, 0], [575, "Mesmérella", "gothorita", ["psychic"], 60, 45, 70, 75, 85, 55, 0], [576, "Sidérella", "gothitelle", ["psychic"], 70, 55, 95, 95, 110, 65, 0], [577, "Nucléos", "solosis", ["psychic"], 45, 30, 40, 105, 50, 20, 0], [578, "Méios", "duosion", ["psychic"], 65, 40, 50, 125, 60, 30, 0], [579, "Symbios", "reuniclus", ["psychic"], 110, 65, 75, 125, 85, 30, 0], [580, "Couaneton", "ducklett", ["water", "flying"], 62, 44, 50, 44, 50, 55, 0], [581, "Lakmécygne", "swanna", ["water", "flying"], 75, 87, 63, 87, 63, 98, 0], [582, "Sorbébé", "vanillite", ["ice"], 36, 50, 50, 65, 60, 44, 0], [583, "Sorboul", "vanillish", ["ice"], 51, 65, 65, 80, 75, 59, 0], [584, "Sorbouboul", "vanilluxe", ["ice"], 71, 95, 85, 110, 95, 79, 0], [585, "Vivaldaim", "deerling", ["normal", "grass"], 60, 60, 50, 40, 50, 75, 0], [586, "Haydaim", "sawsbuck", ["normal", "grass"], 80, 100, 70, 60, 70, 95, 0], [587, "Emolga", "emolga", ["electric", "flying"], 55, 75, 60, 75, 60, 103, 0], [588, "Carabing", "karrablast", ["bug"], 50, 75, 45, 40, 45, 60, 0], [589, "Lançargot", "escavalier", ["bug", "steel"], 70, 135, 105, 60, 105, 20, 0], [590, "Trompignon", "foongus", ["grass", "poison"], 69, 55, 45, 55, 55, 15, 0], [591, "Gaulet", "amoonguss", ["grass", "poison"], 114, 85, 70, 85, 80, 30, 0], [592, "Viskuse", "frillish-male", ["water", "ghost"], 55, 40, 50, 65, 85, 40, 0], [593, "Moyade", "jellicent-male", ["water", "ghost"], 100, 60, 70, 85, 105, 60, 0], [594, "Mamanbo", "alomomola", ["water"], 165, 75, 80, 40, 45, 65, 0], [595, "Statitik", "joltik", ["bug", "electric"], 50, 47, 50, 57, 50, 65, 0], [596, "Mygavolt", "galvantula", ["bug", "electric"], 70, 77, 60, 97, 60, 108, 0], [597, "Grindur", "ferroseed", ["grass", "steel"], 44, 50, 91, 24, 86, 10, 0], [598, "Noacier", "ferrothorn", ["grass", "steel"], 74, 94, 131, 54, 116, 20, 0], [599, "Tic", "klink", ["steel"], 40, 55, 70, 45, 60, 30, 0], [600, "Clic", "klang", ["steel"], 60, 80, 95, 70, 85, 50, 0], [601, "Cliticlic", "klinklang", ["steel"], 60, 100, 115, 70, 85, 90, 0], [602, "Anchwatt", "tynamo", ["electric"], 35, 55, 40, 45, 40, 60, 0], [603, "Lampéroie", "eelektrik", ["electric"], 65, 85, 70, 75, 70, 40, 0], [604, "Ohmassacre", "eelektross", ["electric"], 85, 115, 80, 105, 80, 50, 0], [605, "Lewsor", "elgyem", ["psychic"], 55, 55, 55, 85, 55, 30, 0], [606, "Neitram", "beheeyem", ["psychic"], 75, 75, 75, 125, 95, 40, 0], [607, "Funécire", "litwick", ["ghost", "fire"], 50, 30, 55, 65, 55, 20, 0], [608, "Mélancolux", "lampent", ["ghost", "fire"], 60, 40, 60, 95, 60, 55, 0], [609, "Lugulabre", "chandelure", ["ghost", "fire"], 60, 55, 90, 145, 90, 80, 0], [610, "Coupenotte", "axew", ["dragon"], 46, 87, 60, 30, 40, 57, 0], [611, "Incisache", "fraxure", ["dragon"], 66, 117, 70, 40, 50, 67, 0], [612, "Tranchodon", "haxorus", ["dragon"], 76, 147, 90, 60, 70, 97, 0], [613, "Polarhume", "cubchoo", ["ice"], 55, 70, 40, 60, 40, 40, 0], [614, "Polagriffe", "beartic", ["ice"], 95, 130, 80, 70, 80, 50, 0], [615, "Hexagel", "cryogonal", ["ice"], 80, 50, 50, 95, 135, 105, 0], [616, "Escargaume", "shelmet", ["bug"], 50, 40, 85, 40, 65, 25, 0], [617, "Limaspeed", "accelgor", ["bug"], 80, 70, 40, 100, 60, 145, 0], [618, "Limonde", "stunfisk", ["ground", "electric"], 109, 66, 84, 81, 99, 32, 0], [619, "Kungfouine", "mienfoo", ["fighting"], 45, 85, 50, 55, 50, 65, 0], [620, "Shaofouine", "mienshao", ["fighting"], 65, 125, 60, 95, 60, 105, 0], [621, "Drakkarmin", "druddigon", ["dragon"], 77, 120, 90, 60, 90, 48, 0], [622, "Gringolem", "golett", ["ground", "ghost"], 59, 74, 50, 35, 50, 35, 0], [623, "Golemastoc", "golurk", ["ground", "ghost"], 89, 124, 80, 55, 80, 55, 0], [624, "Scalpion", "pawniard", ["dark", "steel"], 45, 85, 70, 40, 40, 60, 0], [625, "Scalproie", "bisharp", ["dark", "steel"], 65, 125, 100, 60, 70, 70, 0], [626, "Frison", "bouffalant", ["normal"], 95, 110, 95, 40, 95, 55, 0], [627, "Furaiglon", "rufflet", ["normal", "flying"], 70, 83, 50, 37, 50, 60, 0], [628, "Gueriaigle", "braviary", ["normal", "flying"], 100, 123, 75, 57, 75, 80, 0], [629, "Vostourno", "vullaby", ["dark", "flying"], 70, 55, 75, 45, 65, 60, 0], [630, "Vaututrice", "mandibuzz", ["dark", "flying"], 110, 65, 105, 55, 95, 80, 0], [631, "Aflamanoir", "heatmor", ["fire"], 85, 97, 66, 105, 66, 65, 0], [632, "Fermite", "durant", ["bug", "steel"], 58, 109, 112, 48, 48, 109, 0], [633, "Solochi", "deino", ["dark", "dragon"], 52, 65, 50, 45, 50, 38, 0], [634, "Diamat", "zweilous", ["dark", "dragon"], 72, 85, 70, 65, 70, 58, 0], [635, "Trioxhydre", "hydreigon", ["dark", "dragon"], 92, 105, 90, 125, 90, 98, 0], [636, "Pyronille", "larvesta", ["bug", "fire"], 55, 85, 55, 50, 55, 60, 0], [637, "Pyrax", "volcarona", ["bug", "fire"], 85, 60, 65, 135, 105, 100, 0], [638, "Cobaltium", "cobalion", ["steel", "fighting"], 91, 90, 129, 90, 72, 108, 1], [639, "Terrakium", "terrakion", ["rock", "fighting"], 91, 129, 90, 72, 90, 108, 1], [640, "Viridium", "virizion", ["grass", "fighting"], 91, 90, 72, 90, 129, 108, 1], [641, "Boréas", "tornadus-incarnate", ["flying"], 79, 115, 70, 125, 80, 111, 1], [642, "Fulguris", "thundurus-incarnate", ["electric", "flying"], 79, 115, 70, 125, 80, 111, 1], [643, "Reshiram", "reshiram", ["dragon", "fire"], 100, 120, 100, 150, 120, 90, 1], [644, "Zekrom", "zekrom", ["dragon", "electric"], 100, 150, 120, 120, 100, 90, 1], [645, "Démétéros", "landorus-incarnate", ["ground", "flying"], 89, 125, 90, 115, 80, 101, 1], [646, "Kyurem", "kyurem", ["dragon", "ice"], 125, 130, 90, 130, 90, 95, 1], [647, "Keldeo", "keldeo-ordinary", ["water", "fighting"], 91, 72, 90, 129, 90, 108, 2], [648, "Meloetta", "meloetta-aria", ["normal", "psychic"], 100, 77, 77, 128, 128, 90, 2], [649, "Genesect", "genesect", ["bug", "steel"], 71, 120, 95, 120, 95, 99, 2]];

  // utils/gamedata.ts
  var ITEM_CATEGORIES = [
    { id: "all", label: "全部" },
    { id: "candy", label: "糖果经验" },
    { id: "berry", label: "树果增益" },
    { id: "bloc", label: "能量方块" },
    { id: "evo", label: "进化道具" },
    { id: "key", label: "化石与关键" },
    { id: "misc", label: "代币与材料" }
  ];
  var ITEM_CATALOG = [
    // 糖果经验
    { id: "rare-candy", cat: "candy", zhName: "神奇糖果", frName: "Super Bonbon", desc: "立即使一只宝可梦提升 1 级。" },
    { id: "exp-candy-s", cat: "candy", zhName: "经验糖果 S", frName: "Bonbon Exp. S", desc: "为宝可梦提供 1,000 点经验值。" },
    { id: "exp-candy-m", cat: "candy", zhName: "经验糖果 M", frName: "Bonbon Exp. M", desc: "为宝可梦提供 15,000 点经验值。" },
    { id: "exp-candy-xl", cat: "candy", zhName: "经验糖果 XL", frName: "Bonbon Exp. XL", desc: "为宝可梦提供 250,000 点经验值。" },
    { id: "exp-candy-big", cat: "candy", zhName: "超大经验糖果", frName: "Bonbon Exp. Big", desc: "为宝可梦提供 1,000,000 点经验值。" },
    // 树果增益
    { id: "berry-oran", cat: "berry", zhName: "橙橙果", frName: "Baie Oran", desc: "培育屋缩短下次产蛋时间 5 分钟（并可恢复 HP）。" },
    { id: "berry-pecha", cat: "berry", zhName: "桃桃果", frName: "Baie Pêcha", desc: "培育屋使用，下次产蛋时间缩短 15 分钟。" },
    { id: "berry-sitrus", cat: "berry", zhName: "文柚果", frName: "Baie Sitrus", desc: "培育屋使用，下次产蛋时间缩短 30 分钟。" },
    { id: "razz-berry", cat: "berry", zhName: "蔓莓果", frName: "Baie Framby", desc: "持续 60 分钟，捕获率 ×1.25。" },
    { id: "golden-razz-berry", cat: "berry", zhName: "金色蔓莓果", frName: "Baie Framby dorée", desc: "持续 60 分钟，捕获率 ×1.5。" },
    { id: "nanab-berry", cat: "berry", zhName: "蕉香果", frName: "Baie Nanab", desc: "持续 60 分钟，稀有宝可梦出现率 ×2。" },
    { id: "enigma-berry", cat: "berry", zhName: "谜芝果", frName: "Baie Enigma", desc: "持续 60 分钟，未登录图鉴宝可梦出现率 ×3。" },
    { id: "pinap-berry", cat: "berry", zhName: "凰梨果", frName: "Baie Nanana", desc: "持续 60 分钟，战斗获得经验值 ×1.25。" },
    { id: "lansat-berry", cat: "berry", zhName: "兰萨果", frName: "Baie Lansat", desc: "持续 60 分钟，获得金钱 ×1.25。" },
    { id: "starf-berry", cat: "berry", zhName: "星桃果", frName: "Baie Frista", desc: "持续 60 分钟，野生异色（闪光）概率 ×2。" },
    { id: "rowap-berry", cat: "berry", zhName: "嘉珍果", frName: "Baie Pommo", desc: "持续 60 分钟，游走传说宝可梦遭遇率 ×2。" },
    { id: "belue-berry", cat: "berry", zhName: "靛莓果", frName: "Baie Myrte", desc: "培育屋喂给百变怪，下一枚蛋的异色概率 ×2（可叠加）。" },
    // 能量方块
    { id: "mystery-candy", cat: "bloc", zhName: "彩虹能量方块", frName: "Pokébloc Arc-en-ciel", desc: "揭示或重置宝可梦口味（1 项讨厌 -20%，1 项喜欢 +10%）。" },
    { id: "taste-spicy", cat: "bloc", zhName: "红色能量方块（辣）", frName: "Pokébloc Rouge", desc: "提升喜欢辣味的宝可梦「攻击」属性（最高 +20%）。" },
    { id: "taste-sour", cat: "bloc", zhName: "黄色能量方块（酸）", frName: "Pokébloc Jaune", desc: "提升喜欢酸味的宝可梦「防御」属性（最高 +20%）。" },
    { id: "taste-dry", cat: "bloc", zhName: "蓝色能量方块（涩）", frName: "Pokébloc Bleu", desc: "提升喜欢涩味的宝可梦「特攻」属性（最高 +20%）。" },
    { id: "taste-bitter", cat: "bloc", zhName: "绿色能量方块（苦）", frName: "Pokébloc Vert", desc: "提升喜欢苦味的宝可梦「特防」属性（最高 +20%）。" },
    { id: "taste-sweet", cat: "bloc", zhName: "粉色能量方块（甜）", frName: "Pokébloc Rose", desc: "提升喜欢甜味的宝可梦「速度」属性（最高 +20%）。" },
    // 进化道具
    { id: "fire-stone", cat: "evo", zhName: "火之石", frName: "Pierre Feu", desc: "使特定火属性等宝可梦进化（六尾、卡蒂狗、伊布等）。" },
    { id: "water-stone", cat: "evo", zhName: "水之石", frName: "Pierre Eau", desc: "使特定水属性等宝可梦进化（蚊香君、海星星、伊布等）。" },
    { id: "thunder-stone", cat: "evo", zhName: "雷之石", frName: "Pierre Foudre", desc: "使特定电属性等宝可梦进化（皮卡丘、伊布、麻麻鳗等）。" },
    { id: "leaf-stone", cat: "evo", zhName: "叶之石", frName: "Pierre Plante", desc: "使特定草属性等宝可梦进化（臭臭花、口呆花、蛋蛋等）。" },
    { id: "moon-stone", cat: "evo", zhName: "月之石", frName: "Pierre Lune", desc: "使特定宝可梦进化（皮皮、胖丁、尼多力诺、尼多娜等）。" },
    { id: "sun-stone", cat: "evo", zhName: "日之石", frName: "Pierre Soleil", desc: "使特定宝可梦进化（臭臭花→美丽花、向日种子、木棉球等）。" },
    { id: "shiny-stone", cat: "evo", zhName: "光之石", frName: "Pierre Éclat", desc: "使特定宝可梦进化（波克基古、毒蔷薇、泡沫栗鼠等）。" },
    { id: "dusk-stone", cat: "evo", zhName: "暗之石", frName: "Pierre Nuit", desc: "使特定宝可梦进化（黑暗鸦、梦妖、灯火幽灵等）。" },
    { id: "dawn-stone", cat: "evo", zhName: "觉醒之石", frName: "Pierre Aube", desc: "使奇鲁莉安→艾路雷朵、雪童子→雪妖女进化。" },
    { id: "ice-stone", cat: "evo", zhName: "冰之石", frName: "Pierre Glace", desc: "使伊布→冰伊布等特定宝可梦进化。" },
    { id: "oval-stone", cat: "evo", zhName: "浑圆之石", frName: "Pierre Ovale", desc: "使小福蛋进化为吉利蛋。" },
    { id: "link-cable", cat: "evo", zhName: "联系绳", frName: "Câble Link", desc: "代替通信交换，使勇基拉、豪力、鬼斯通、隆隆石等进化。" },
    { id: "soothe-bell", cat: "evo", zhName: "安抚之铃", frName: "Grelot Zen", desc: "使亲密度进化宝可梦进化（大嘴蝠、伊布、吉利蛋、利欧路等）。" },
    { id: "kings-rock", cat: "evo", zhName: "王者之证", frName: "Roche Royale", desc: "使蚊香君→蚊香蛙皇、呆呆兽→呆呆王进化。" },
    { id: "metal-coat", cat: "evo", zhName: "金属膜", frName: "Peau Métal", desc: "使大岩蛇→大钢蛇、飞天螳螂→巨钳螳螂进化。" },
    { id: "dragon-scale", cat: "evo", zhName: "龙之鳞片", frName: "Écaille Draco", desc: "使海刺龙进化为刺龙王。" },
    { id: "up-grade", cat: "evo", zhName: "升级数据", frName: "Améliorator", desc: "使多边兽进化（多边兽Ⅱ / 多边兽 Z）。" },
    { id: "prism-scale", cat: "evo", zhName: "美丽鳞片", frName: "Bel'Écaille", desc: "使丑丑鱼进化为美纳斯。" },
    { id: "deep-sea-tooth", cat: "evo", zhName: "深海之牙", frName: "Dent Océan", desc: "使珍珠贝进化为猎斑鱼。" },
    { id: "deep-sea-scale", cat: "evo", zhName: "深海之鳞", frName: "Écaille Océan", desc: "使珍珠贝进化为樱花鱼。" },
    { id: "shed-shell", cat: "evo", zhName: "美丽空壳", frName: "Carapace Mue", desc: "使土居忍士进化为脱壳忍者。" },
    { id: "protector", cat: "evo", zhName: "护具", frName: "Protecteur", desc: "使钻角犀兽进化为超甲狂犀。" },
    { id: "electirizer", cat: "evo", zhName: "电力增幅器", frName: "Électriseur", desc: "使电击兽进化为电击魔兽。" },
    { id: "magmarizer", cat: "evo", zhName: "熔岩增幅器", frName: "Magmariseur", desc: "使鸭嘴火兽进化为鸭嘴炎兽。" },
    { id: "reaper-cloth", cat: "evo", zhName: "灵界之布", frName: "Tissu Fauche", desc: "使彷徨夜灵进化为黑夜魔灵。" },
    { id: "razor-claw", cat: "evo", zhName: "锐利之爪", frName: "Griffe Rasoir", desc: "夜晚使狃拉进化为玛狃拉。" },
    { id: "razor-fang", cat: "evo", zhName: "锐利之牙", frName: "Croc Rasoir", desc: "夜晚使天蝎进化为天蝎王。" },
    // 化石与关键道具
    { id: "dome-fossil", cat: "key", zhName: "甲壳化石", frName: "Fossile Dôme", desc: "可复活获得化石盔。" },
    { id: "helix-fossil", cat: "key", zhName: "贝壳化石", frName: "Nautile", desc: "可复活获得菊石兽。" },
    { id: "old-amber", cat: "key", zhName: "秘密琥珀", frName: "Vieil Ambre", desc: "可复活获得化石翼龙。" },
    { id: "root-fossil", cat: "key", zhName: "根状化石", frName: "Fossile Racine", desc: "可复活获得触手百合。" },
    { id: "claw-fossil", cat: "key", zhName: "爪子化石", frName: "Fossile Griffe", desc: "可复活获得太古羽虫。" },
    { id: "skull-fossil", cat: "key", zhName: "头盖化石", frName: "Fossile Crâne", desc: "可复活获得头盖龙。" },
    { id: "armor-fossil", cat: "key", zhName: "盾甲化石", frName: "Fossile Armure", desc: "可复活获得盾甲龙。" },
    { id: "cover-fossil", cat: "key", zhName: "背盖化石", frName: "Fossile Plaque", desc: "可复活获得原盖海龟。" },
    { id: "plume-fossil", cat: "key", zhName: "羽毛化石", frName: "Fossile Plume", desc: "可复活获得始祖小鸟。" },
    { id: "silph-scope", cat: "key", zhName: "西尔佛观测镜", frName: "Sylphe Scope", desc: "关键道具，用于紫苑镇宝可梦塔识别幽灵。" },
    { id: "auroraticket", cat: "key", zhName: "极光船票", frName: "Ticketaurora", desc: "解锁诞生之岛，每周可挑战不同形态的代欧奇希斯。" },
    { id: "adamant-orb", cat: "key", zhName: "金刚宝珠", frName: "Orbe Adamant", desc: "解锁帝牙卢卡传说区域的关键道具。" },
    { id: "lustrous-orb", cat: "key", zhName: "白玉宝珠", frName: "Orbe Perlé", desc: "解锁帕路奇亚传说区域的关键道具。" },
    { id: "griseous-orb", cat: "key", zhName: "白金宝珠", frName: "Orbe Platiné", desc: "骑拉帝纳传说区域与形态相关道具。" },
    { id: "gracidea", cat: "key", zhName: "葛拉西蒂亚花", frName: "Gracidée", desc: "谢米相关关键道具。" },
    { id: "light-stone", cat: "key", zhName: "光明石", frName: "Galet Blanc", desc: "解锁莱希拉姆传说遭遇。" },
    { id: "dark-stone", cat: "key", zhName: "黑暗石", frName: "Galet Noir", desc: "解锁捷克罗姆传说遭遇。" },
    { id: "dna-splicers", cat: "key", zhName: "基因之楔", frName: "Pointeau ADN", desc: "酋雷姆相关传说道具。" },
    { id: "reveal-glass", cat: "key", zhName: "现形镜", frName: "Miroir Sacré", desc: "三云神（龙卷云/雷电云/土地云）相关传说道具。" },
    { id: "douse-drive", cat: "key", zhName: "水流卡带", frName: "Module Aqua", desc: "盖诺赛克特水属性卡带。" },
    { id: "shock-drive", cat: "key", zhName: "闪电卡带", frName: "Module Choc", desc: "盖诺赛克特电属性卡带。" },
    { id: "burn-drive", cat: "key", zhName: "火焰卡带", frName: "Module Pyro", desc: "盖诺赛克特火属性卡带。" },
    { id: "chill-drive", cat: "key", zhName: "冰冻卡带", frName: "Module Cryo", desc: "盖诺赛克特冰属性卡带。" },
    { id: "axew-fang", cat: "key", zhName: "断牙", frName: "Croc brisé", desc: "集齐 10 个可在吹寄洞穴找到牙牙巢穴。" },
    { id: "rotom-oven", cat: "key", zhName: "微波炉", frName: "Four", desc: "洛托姆切换加热洛托姆形态。" },
    { id: "rotom-washer", cat: "key", zhName: "洗衣机", frName: "Lave-linge", desc: "洛托姆切换清洗洛托姆形态。" },
    { id: "rotom-fridge", cat: "key", zhName: "电冰箱", frName: "Frigo", desc: "洛托姆切换结冰洛托姆形态。" },
    { id: "rotom-fan", cat: "key", zhName: "电风扇", frName: "Ventilateur", desc: "洛托姆切换旋转洛托姆形态。" },
    { id: "rotom-mower", cat: "key", zhName: "割草机", frName: "Tondeuse", desc: "洛托姆切换切割洛托姆形态。" },
    // 代币与材料
    { id: "coin", cat: "misc", zhName: "游戏厅代币", frName: "Jetons", desc: "用于游戏厅柏青哥或兑换限定宝可梦。" },
    { id: "event-shard", cat: "misc", zhName: "地下碎片", frName: "Éclat", desc: "地下大洞窟掉落，用于兑换宝石与活动奖励。" },
    { id: "soul", cat: "misc", zhName: "灵魂", frName: "Âme", desc: "收集足够数量可在夜晚唤醒神奥灵魂塔。" }
  ];
  var ITEM_BY_ID = new Map(
    ITEM_CATALOG.map((item) => [item.id, item])
  );
  var UI_BERRY_ICONS = /* @__PURE__ */ new Set(["berry-oran", "berry-pecha", "berry-sitrus"]);
  function getItemIconPath(itemId) {
    if (UI_BERRY_ICONS.has(itemId)) return `assets/ui/${itemId}.png`;
    if (itemId === "link-cable") return "assets/ui/link-cable.svg";
    if (itemId === "coin") return "assets/ui/coin-case.png";
    return `assets/items/${itemId}.png`;
  }
  function getMonSpritePath(id, shiny = false) {
    return shiny ? `assets/pokemon/shiny/${id}.png` : `assets/pokemon/${id}.png`;
  }
  var TYPE_META = {
    normal: { zh: "一般", color: "#A8A77A" },
    fire: { zh: "火", color: "#EE8130" },
    water: { zh: "水", color: "#6390F0" },
    grass: { zh: "草", color: "#7AC74C" },
    electric: { zh: "电", color: "#F7D02C" },
    ice: { zh: "冰", color: "#96D9D6" },
    fighting: { zh: "格斗", color: "#C22E28" },
    poison: { zh: "毒", color: "#A33EA1" },
    ground: { zh: "地面", color: "#E2BF65" },
    flying: { zh: "飞行", color: "#A98FF3" },
    psychic: { zh: "超能", color: "#F95587" },
    bug: { zh: "虫", color: "#A6B91A" },
    rock: { zh: "岩石", color: "#B6A136" },
    ghost: { zh: "幽灵", color: "#735797" },
    dragon: { zh: "龙", color: "#6F35FC" },
    dark: { zh: "恶", color: "#705746" },
    steel: { zh: "钢", color: "#B7B7CE" },
    fairy: { zh: "妖精", color: "#D685AD" }
  };
  var REGIONS = [
    { id: "kanto", label: "关都 (#1-151)", minId: 1, maxId: 151 },
    { id: "johto", label: "城都 (#152-251)", minId: 152, maxId: 251 },
    { id: "hoenn", label: "丰缘 (#252-386)", minId: 252, maxId: 386 },
    { id: "sinnoh", label: "神奥 (#387-493)", minId: 387, maxId: 493 },
    { id: "unova", label: "合众 (#494-649)", minId: 494, maxId: 649 }
  ];
  var TASTE_STATS = [
    { key: "atk", label: "攻击" },
    { key: "def", label: "防御" },
    { key: "spa", label: "特攻" },
    { key: "spd", label: "特防" },
    { key: "spe", label: "速度" }
  ];
  function regionOfSpeciesId(id) {
    for (const r of REGIONS) {
      if (id >= r.minId && id <= r.maxId) return r.id;
    }
    return "kanto";
  }
  var POKEDEX_LIST = POKEDEX_TUPLES.map(
    ([id, frName, key, types, hp, atk, def, spa, spd, spe, rarityFlag]) => ({
      id,
      frName,
      key,
      types,
      stats: { hp, atk, def, spa, spd, spe },
      bst: hp + atk + def + spa + spd + spe,
      legendary: rarityFlag === 1,
      mythical: rarityFlag === 2,
      region: regionOfSpeciesId(id)
    })
  );
  var POKEDEX_BY_ID = new Map(
    POKEDEX_LIST.map((entry) => [entry.id, entry])
  );
  var TASTE_MAX = 25;
  var TASTE_CAP = 0.2;
  var TASTE_LIN = 0.4;
  var TASTE_DIS0 = 0.2;
  var SHINY_STAT_BONUS = 0.1;
  var RANK_MAX = 5;
  var RANK_STAT = 1.15;
  var HP_LEVEL_SCALE = 1.5;
  var HP_LEVEL_MAX = 2.5;
  var HP_BOOST = 1.1;
  var MAX_LEVEL = 100;
  function tasteEff(level) {
    const m = Math.min(Math.max(Number(level) || 0, 0), TASTE_MAX) / TASTE_MAX;
    return TASTE_CAP * ((1 - TASTE_LIN) * (1 - (1 - m) ** 2) + TASTE_LIN * m);
  }
  function tasteMult(taste, stat) {
    if (!taste) return 1;
    return 1 + tasteEff(taste.up?.[stat] ?? 0) - (stat === taste.h ? TASTE_DIS0 : 0);
  }
  function buildTaste(upStat, downStat, upLevel = TASTE_MAX) {
    if (!upStat || !downStat || upStat === downStat) return null;
    const clamped = Math.min(TASTE_MAX, Math.max(1, Math.round(upLevel)));
    return {
      h: downStat,
      up: { [upStat]: clamped },
      sw: {},
      n: 0
    };
  }
  function calcMonStats(species, level, shiny = false, rank = 0, taste) {
    const lv = clampLevel(level);
    const rk = clampRank(rank);
    const mult = (shiny ? 1 + SHINY_STAT_BONUS : 1) * RANK_STAT ** rk;
    const calc = (stat) => Math.floor((Math.floor(2 * species.stats[stat] * lv / 100) + 5) * mult * tasteMult(taste, stat));
    const hp = Math.floor((Math.floor(2 * species.stats.hp * lv / 100) + lv + 10) * mult);
    const hpScale = Math.min(HP_LEVEL_MAX, 1 + HP_LEVEL_SCALE * lv / 100);
    const maxHp = Math.floor(hp * hpScale * HP_BOOST);
    return {
      hp,
      maxHp,
      atk: calc("atk"),
      def: calc("def"),
      spa: calc("spa"),
      spd: calc("spd"),
      spe: calc("spe")
    };
  }
  function clampLevel(level) {
    if (!Number.isFinite(level)) return 1;
    return Math.min(MAX_LEVEL, Math.max(1, Math.round(level)));
  }
  function clampRank(rank) {
    if (!Number.isFinite(rank)) return 0;
    return Math.min(RANK_MAX, Math.max(0, Math.floor(rank)));
  }
  function generateMonUid(now = Date.now(), rand = Math.random) {
    const prefix = Math.max(0, Math.floor(now)).toString(36).padStart(8, "0");
    const suffix = rand().toString(36).slice(2, 8).padEnd(6, "0");
    return prefix + suffix;
  }
  function createMon(opts) {
    const now = opts.now ?? Date.now();
    const level = clampLevel(opts.level ?? 5);
    const rank = clampRank(opts.rank ?? 0);
    const mon = {
      uid: opts.uid ?? generateMonUid(now),
      id: opts.id,
      level,
      xp: 0,
      caughtAt: now,
      shiny: Boolean(opts.shiny),
      reg: opts.reg || regionOfSpeciesId(opts.id)
    };
    if (opts.where) mon.where = opts.where;
    if (rank > 0) mon.rank = rank;
    if (opts.taste) mon.taste = opts.taste;
    return mon;
  }
  function addItemToSave(save, itemId, deltaQty) {
    const trimmed = itemId.trim();
    const qty = Math.round(deltaQty);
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
  function addMonToSave(save, mon, opts = {}) {
    if (!Array.isArray(save.mons)) save.mons = [];
    save.mons.push(mon);
    if (Array.isArray(save.pcOrder) && typeof mon.uid === "string") {
      save.pcOrder.push(mon.uid);
    }
    if (opts.registerDex !== false) {
      const idKey = String(mon.id);
      const reg = typeof mon.reg === "string" && mon.reg ? mon.reg : regionOfSpeciesId(Number(mon.id));
      if (!save.seen || typeof save.seen !== "object") save.seen = {};
      save.seen[idKey] = true;
      if (!save.dex || typeof save.dex !== "object") save.dex = {};
      const existing = save.dex[idKey] && typeof save.dex[idKey] === "object" ? save.dex[idKey] : { caught: 0, firstAt: opts.now ?? Date.now() };
      existing.caught = (Number(existing.caught) || 0) + 1;
      if (!existing.regs || typeof existing.regs !== "object") existing.regs = {};
      existing.regs[reg] = 1;
      if (mon.shiny) {
        existing.shiny = 1;
        if (existing.n === void 0) existing.n = 0;
        if (!save.seenShiny || typeof save.seenShiny !== "object") save.seenShiny = {};
        save.seenShiny[idKey] = true;
      } else {
        existing.n = 1;
      }
      save.dex[idKey] = existing;
    }
  }
  function updateMonInSave(save, uid, patch) {
    if (!Array.isArray(save.mons)) return false;
    const mon = save.mons.find((m) => m && m.uid === uid);
    if (!mon) return false;
    if (patch.level !== void 0) {
      const nextLv = clampLevel(patch.level);
      if (mon.level !== nextLv) {
        mon.level = nextLv;
        mon.xp = 0;
        delete mon.hp;
      }
    }
    if (patch.shiny !== void 0) {
      mon.shiny = Boolean(patch.shiny);
      if (mon.shiny && mon.id != null) {
        const idKey = String(mon.id);
        if (!save.seenShiny || typeof save.seenShiny !== "object") save.seenShiny = {};
        save.seenShiny[idKey] = true;
        if (save.dex?.[idKey] && typeof save.dex[idKey] === "object") {
          save.dex[idKey].shiny = 1;
        }
      }
    }
    if (patch.rank !== void 0) {
      const rk = clampRank(patch.rank);
      if (rk > 0) {
        mon.rank = rk;
      } else {
        delete mon.rank;
      }
      delete mon.hp;
    }
    if (patch.taste !== void 0) {
      if (patch.taste === null) {
        delete mon.taste;
      } else {
        mon.taste = patch.taste;
      }
    }
    return true;
  }
  function batchSetMonLevels(save, uids, level) {
    const targetSet = new Set(uids);
    let count = 0;
    for (const uid of targetSet) {
      if (updateMonInSave(save, uid, { level })) count++;
    }
    return count;
  }
  function inferCurrentRegion(save) {
    if (typeof save.link?.to === "string" && save.link.to) return save.link.to;
    if (Array.isArray(save.mons) && save.mons.length > 0) {
      const last = save.mons[save.mons.length - 1];
      if (typeof last?.reg === "string" && last.reg) return last.reg;
    }
    return "kanto";
  }

  // userscript/src/index.ts
  var LOCKED_KEYS = /* @__PURE__ */ new Set([
    STORAGE_KEYS.SAVE,
    STORAGE_KEYS.PARTS,
    STORAGE_KEYS.USER
  ]);
  var storageLockActive = false;
  var originalSetItem = null;
  function getPageWindow() {
    return typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  }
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
  function getPageI18n() {
    const data = getPageWindow().I18N_DATA;
    if (!data || typeof data !== "object") return null;
    const lang = document.documentElement.lang || "zh-Hans";
    return data[lang] ?? data["zh-Hans"] ?? data.en ?? null;
  }
  function getMonDisplayName(id) {
    const i18nName = getPageI18n()?.pokemon?.[String(id)]?.[0];
    if (i18nName) return i18nName;
    return POKEDEX_BY_ID.get(id)?.frName ?? `#${id}`;
  }
  function getItemDisplayName(itemId) {
    const entry = ITEM_BY_ID.get(itemId);
    const i18nName = getPageI18n()?.items?.[itemId];
    return entry?.zhName ?? i18nName ?? itemId;
  }
  function escHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function applyMoneyMutation(save, deltaMoney) {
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
  function injectStyles() {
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
  function renderTypeBadges(types) {
    return types.map((t) => {
      const meta = TYPE_META[t] ?? { zh: t, color: "#607090" };
      return `<span class="pcs-badge" style="background:${meta.color}">${escHtml(meta.zh)}</span>`;
    }).join(" ");
  }
  function mountPanel() {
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
    const infoEl = panel.querySelector('[data-role="info"]');
    const bodyEl = panel.querySelector('[data-role="body"]');
    const logEl = panel.querySelector('[data-role="log"]');
    let activeTab = "items";
    let autoReload = true;
    let moneyDelta = 1e4;
    let itemListOpen = false;
    let itemCat = "all";
    let itemSearch = "";
    let selectedItemId = null;
    let selectedItemQty = 10;
    const queuedItems = /* @__PURE__ */ new Map();
    let dexFilter = "kanto";
    let dexSearch = "";
    let dexLimit = 80;
    let selectedDexId = 25;
    let dexMonLevel = 20;
    let dexMonShiny = false;
    let dexMonRank = 0;
    let dexMonReg = "";
    let dexTasteUp = "";
    let dexTasteDown = "";
    let dexRegister = true;
    let pcFilter = "all";
    let pcSort = "default";
    let pcSearch = "";
    let pcBatchLevel = 100;
    let expandedPcUid = null;
    const pcEdits = /* @__PURE__ */ new Map();
    const setLog = (msg, isError = false) => {
      if (!logEl) return;
      logEl.textContent = msg;
      logEl.style.color = isError ? "#ff9b9b" : "#9fd3a8";
    };
    const safeReadSnap = () => {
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
          `Delta: ${snap.parts?.mode ?? "未初始化"} | x: ${snap.parts?.x ?? "-"} | Token: ${snap.accessToken ? "已读取" : "未登录"}${storageLockActive ? " | 🔒写保护中" : ""}`
        ].join("\n");
      } catch (err) {
        infoEl.textContent = err instanceof Error ? err.message : String(err);
      }
    };
    const formatPreviewLog = (preview) => {
      const bytes = JSON.stringify(preview.requestBody).length;
      const keys = preview.p ? Object.keys(preview.p.s) : [];
      return [
        `[预览] 模式: ${preview.useDelta ? "delta (p)" : "full (d)"} | wire: ${preview.wireMode} | ${bytes} bytes`,
        `x: ${preview.x ?? "-"} | base: ${preview.effectiveBase ?? "-"}`,
        `变更分片 (${keys.length}): ${keys.length ? keys.join(", ") : "无变更"}`
      ].join("\n");
    };
    const executeMutator = async (mutator, dryRun, successNote, onSuccess) => {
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
            autoReload ? "已写回 localStorage 并锁定防覆盖，即将自动刷新..." : "已写回 localStorage 并锁定防覆盖，请手动刷新页面生效。"
          ].join("\n")
        );
      } catch (err) {
        setLog(err instanceof Error ? err.message : String(err), true);
      }
    };
    const renderItemsTab = (snap) => {
      if (!bodyEl) return;
      const ownedItems = snap?.save.items && typeof snap.save.items === "object" ? snap.save.items : {};
      const q = itemSearch.trim().toLowerCase();
      const filteredItems = ITEM_CATALOG.filter((it) => {
        if (itemCat !== "all" && it.cat !== itemCat) return false;
        if (!q) return true;
        const liveName = getItemDisplayName(it.id).toLowerCase();
        return liveName.includes(q) || it.zhName.toLowerCase().includes(q) || it.frName.toLowerCase().includes(q) || it.id.toLowerCase().includes(q) || it.desc.toLowerCase().includes(q);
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
      const moneyEl = bodyEl.querySelector('[data-el="money-input"]');
      moneyEl?.addEventListener("input", () => {
        const v = Number(moneyEl.value);
        if (Number.isFinite(v)) moneyDelta = v;
      });
      bodyEl.querySelectorAll("[data-money-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          moneyDelta = Number(btn.dataset.moneyPreset ?? 0);
          if (moneyEl) moneyEl.value = String(moneyDelta);
        });
      });
      bodyEl.querySelector('[data-act="toggle-item-list"]')?.addEventListener("click", () => {
        itemListOpen = !itemListOpen;
        renderActiveTab();
      });
      const searchEl = bodyEl.querySelector('[data-el="item-search"]');
      searchEl?.addEventListener("input", () => {
        itemSearch = searchEl.value;
        const pos = searchEl.selectionStart ?? itemSearch.length;
        renderActiveTab();
        const nextSearch = bodyEl.querySelector('[data-el="item-search"]');
        nextSearch?.focus();
        nextSearch?.setSelectionRange(pos, pos);
      });
      bodyEl.querySelectorAll("[data-item-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          itemCat = btn.dataset.itemCat ?? "all";
          renderActiveTab();
        });
      });
      bodyEl.querySelectorAll("[data-pick-item]").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedItemId = btn.dataset.pickItem ?? null;
          renderActiveTab();
        });
      });
      const qtyEl = bodyEl.querySelector('[data-el="item-qty"]');
      qtyEl?.addEventListener("input", () => {
        const v = Number(qtyEl.value);
        if (Number.isFinite(v)) selectedItemQty = v;
      });
      bodyEl.querySelectorAll("[data-qty-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedItemQty = Number(btn.dataset.qtyPreset ?? 1);
          if (qtyEl) qtyEl.value = String(selectedItemQty);
        });
      });
      bodyEl.querySelector('[data-act="queue-item"]')?.addEventListener("click", () => {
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
      bodyEl.querySelector('[data-act="sync-single-item"]')?.addEventListener("click", () => {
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
          `道具同步成功：${getItemDisplayName(targetId)} ${qty > 0 ? "+" : ""}${qty}`
        );
      });
      bodyEl.querySelector('[data-act="clear-item-queue"]')?.addEventListener("click", () => {
        queuedItems.clear();
        renderActiveTab();
      });
      bodyEl.querySelectorAll("[data-rm-queue]").forEach((a) => {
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
        return (save) => {
          applyMoneyMutation(save, dm);
          for (const [id, qty] of itemsSnapshot) {
            addItemToSave(save, id, qty);
          }
        };
      };
      bodyEl.querySelector('[data-act="preview-items"]')?.addEventListener("click", () => {
        try {
          void executeMutator(buildMoneyAndItemsMutator(), true, "");
        } catch (err) {
          setLog(err instanceof Error ? err.message : String(err), true);
        }
      });
      bodyEl.querySelector('[data-act="sync-items"]')?.addEventListener("click", () => {
        try {
          void executeMutator(buildMoneyAndItemsMutator(), false, "金钱/道具增量同步成功！", () => {
            queuedItems.clear();
          });
        } catch (err) {
          setLog(err instanceof Error ? err.message : String(err), true);
        }
      });
    };
    const renderDexTab = (snap) => {
      if (!bodyEl) return;
      const dexMap = snap?.save.dex && typeof snap.save.dex === "object" ? snap.save.dex : {};
      const ownedMons = Array.isArray(snap?.save.mons) ? snap.save.mons : [];
      const currentReg = dexMonReg || (snap ? inferCurrentRegion(snap.save) : "kanto");
      const q = dexSearch.trim().toLowerCase();
      const filtered = POKEDEX_LIST.filter((entry) => {
        if (dexFilter === "legend" && !entry.legendary && !entry.mythical) return false;
        if (dexFilter === "missing" && String(entry.id) in dexMap) return false;
        if (REGIONS.some((r) => r.id === dexFilter) && entry.region !== dexFilter) return false;
        if (!q) return true;
        const nameZh = getMonDisplayName(entry.id).toLowerCase();
        const typeZh = entry.types.map((t) => TYPE_META[t]?.zh ?? t).join(" ").toLowerCase();
        return String(entry.id) === q.replace(/^#/, "") || String(entry.id).includes(q.replace(/^#/, "")) || nameZh.includes(q) || entry.frName.toLowerCase().includes(q) || entry.key.toLowerCase().includes(q) || entry.types.some((t) => t.includes(q)) || typeZh.includes(q);
      });
      const visible = filtered.slice(0, dexLimit);
      const chosen = POKEDEX_BY_ID.get(selectedDexId) ?? POKEDEX_LIST[0];
      const tasteObj = buildTaste(dexTasteUp, dexTasteDown);
      const calc = calcMonStats(chosen, dexMonLevel, dexMonShiny, dexMonRank, tasteObj);
      const hasSameNonShinyInReg = !dexMonShiny && ownedMons.some((m) => m && Number(m.id) === chosen.id && !m.shiny && (m.reg || "kanto") === currentReg);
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
      bodyEl.querySelector('[data-el="dex-filter"]')?.addEventListener("change", (ev) => {
        dexFilter = ev.target.value;
        dexLimit = 80;
        renderActiveTab();
      });
      const searchEl = bodyEl.querySelector('[data-el="dex-search"]');
      searchEl?.addEventListener("input", () => {
        dexSearch = searchEl.value;
        dexLimit = 80;
        const pos = searchEl.selectionStart ?? dexSearch.length;
        renderActiveTab();
        const next = bodyEl.querySelector('[data-el="dex-search"]');
        next?.focus();
        next?.setSelectionRange(pos, pos);
      });
      bodyEl.querySelectorAll("[data-pick-dex]").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedDexId = Number(btn.dataset.pickDex ?? 25);
          renderActiveTab();
        });
      });
      bodyEl.querySelector('[data-act="dex-more"]')?.addEventListener("click", () => {
        dexLimit += 120;
        renderActiveTab();
      });
      const lvEl = bodyEl.querySelector('[data-el="dex-lv"]');
      lvEl?.addEventListener("change", () => {
        dexMonLevel = clampLevel(Number(lvEl.value));
        renderActiveTab();
      });
      bodyEl.querySelectorAll("[data-dex-lv]").forEach((btn) => {
        btn.addEventListener("click", () => {
          dexMonLevel = clampLevel(Number(btn.dataset.dexLv ?? 20));
          renderActiveTab();
        });
      });
      bodyEl.querySelector('[data-el="dex-shiny"]')?.addEventListener("change", (ev) => {
        dexMonShiny = ev.target.checked;
        renderActiveTab();
      });
      bodyEl.querySelector('[data-el="dex-rank"]')?.addEventListener("change", (ev) => {
        dexMonRank = clampRank(Number(ev.target.value));
        renderActiveTab();
      });
      bodyEl.querySelector('[data-el="dex-reg"]')?.addEventListener("change", (ev) => {
        dexMonReg = ev.target.value;
        renderActiveTab();
      });
      bodyEl.querySelector('[data-el="dex-taste-up"]')?.addEventListener("change", (ev) => {
        dexTasteUp = ev.target.value;
        renderActiveTab();
      });
      bodyEl.querySelector('[data-el="dex-taste-dn"]')?.addEventListener("change", (ev) => {
        dexTasteDown = ev.target.value;
        renderActiveTab();
      });
      bodyEl.querySelector('[data-el="dex-register"]')?.addEventListener("change", (ev) => {
        dexRegister = ev.target.checked;
      });
      const buildAddMonMutator = () => {
        if (dexTasteUp && !dexTasteDown || !dexTasteUp && dexTasteDown) {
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
          taste
        };
        const regDex = dexRegister;
        return (save) => {
          const mon = createMon(monOpts);
          addMonToSave(save, mon, { registerDex: regDex });
        };
      };
      bodyEl.querySelector('[data-act="preview-add-mon"]')?.addEventListener("click", () => {
        try {
          void executeMutator(buildAddMonMutator(), true, "");
        } catch (err) {
          setLog(err instanceof Error ? err.message : String(err), true);
        }
      });
      bodyEl.querySelector('[data-act="add-mon-sync"]')?.addEventListener("click", () => {
        try {
          void executeMutator(
            buildAddMonMutator(),
            false,
            `已获得 #${chosen.id} ${getMonDisplayName(chosen.id)} (Lv.${dexMonLevel}${dexMonShiny ? " ✨异色" : ""})！`
          );
        } catch (err) {
          setLog(err instanceof Error ? err.message : String(err), true);
        }
      });
    };
    const renderPcTab = (snap) => {
      if (!bodyEl) return;
      const mons = Array.isArray(snap?.save.mons) ? snap.save.mons : [];
      const teamSet = new Set(Array.isArray(snap?.save.team) ? snap.save.team : []);
      const q = pcSearch.trim().toLowerCase();
      const rows = mons.filter((m) => {
        if (!m || typeof m.uid !== "string") return false;
        const edit = pcEdits.get(m.uid);
        const effShiny = edit?.shiny ?? Boolean(m.shiny);
        if (pcFilter === "team" && !teamSet.has(m.uid)) return false;
        if (pcFilter === "shiny" && !effShiny) return false;
        if (!q) return true;
        const name = getMonDisplayName(Number(m.id)).toLowerCase();
        const sp = POKEDEX_BY_ID.get(Number(m.id));
        return name.includes(q) || String(m.id).includes(q.replace(/^#/, "")) || m.uid.toLowerCase().includes(q) || (sp?.key.toLowerCase().includes(q) ?? false);
      }).slice();
      if (pcSort === "lv-desc") {
        rows.sort((a, b) => ((pcEdits.get(b.uid)?.level ?? Number(b.level)) || 1) - ((pcEdits.get(a.uid)?.level ?? Number(a.level)) || 1));
      } else if (pcSort === "lv-asc") {
        rows.sort((a, b) => ((pcEdits.get(a.uid)?.level ?? Number(a.level)) || 1) - ((pcEdits.get(b.uid)?.level ?? Number(b.level)) || 1));
      } else if (pcSort === "id") {
        rows.sort((a, b) => Number(a.id) - Number(b.id));
      }
      const setMonEdit = (uid, partial) => {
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
        const effTaste = edit && "taste" in edit ? edit.taste : m.taste ?? null;
        const isDirty = Boolean(edit);
        const isExpanded = expandedPcUid === uid;
        const sp = POKEDEX_BY_ID.get(id);
        const stats = sp ? calcMonStats(sp, effLv, effShiny, effRank, effTaste) : null;
        const tasteUpKey = effTaste?.up ? Object.keys(effTaste.up)[0] ?? "" : "";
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
      const searchEl = bodyEl.querySelector('[data-el="pc-search"]');
      searchEl?.addEventListener("input", () => {
        pcSearch = searchEl.value;
        const pos = searchEl.selectionStart ?? pcSearch.length;
        renderActiveTab();
        const next = bodyEl.querySelector('[data-el="pc-search"]');
        next?.focus();
        next?.setSelectionRange(pos, pos);
      });
      bodyEl.querySelector('[data-el="pc-sort"]')?.addEventListener("change", (ev) => {
        pcSort = ev.target.value;
        renderActiveTab();
      });
      bodyEl.querySelectorAll("[data-pc-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          pcFilter = btn.dataset.pcFilter ?? "all";
          renderActiveTab();
        });
      });
      const batchLvEl = bodyEl.querySelector('[data-el="pc-batch-lv"]');
      batchLvEl?.addEventListener("input", () => {
        pcBatchLevel = clampLevel(Number(batchLvEl.value));
      });
      bodyEl.querySelector('[data-act="batch-team"]')?.addEventListener("click", () => {
        const lv = clampLevel(pcBatchLevel);
        let n = 0;
        for (const uid of teamSet) {
          setMonEdit(uid, { level: lv });
          n++;
        }
        setLog(`已暂存：当前队伍 ${n} 只宝可梦等级设为 Lv.${lv}（点击下方“同步修改”生效）。`);
        renderActiveTab();
      });
      bodyEl.querySelector('[data-act="batch-all"]')?.addEventListener("click", () => {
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
      bodyEl.querySelectorAll("[data-pc-lv]").forEach((inp) => {
        inp.addEventListener("change", () => {
          const uid = inp.dataset.pcLv;
          if (!uid) return;
          setMonEdit(uid, { level: clampLevel(Number(inp.value)) });
          renderActiveTab();
        });
      });
      bodyEl.querySelectorAll("[data-pc-lv-set]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const uid = btn.dataset.pcLvSet;
          const lv = clampLevel(Number(btn.dataset.lv ?? 100));
          if (!uid) return;
          setMonEdit(uid, { level: lv });
          renderActiveTab();
        });
      });
      bodyEl.querySelectorAll("[data-pc-expand]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const uid = btn.dataset.pcExpand ?? null;
          expandedPcUid = expandedPcUid === uid ? null : uid;
          renderActiveTab();
        });
      });
      bodyEl.querySelectorAll("[data-pc-shiny]").forEach((chk) => {
        chk.addEventListener("change", () => {
          const uid = chk.dataset.pcShiny;
          if (!uid) return;
          setMonEdit(uid, { shiny: chk.checked });
          renderActiveTab();
        });
      });
      bodyEl.querySelectorAll("[data-pc-rank]").forEach((sel) => {
        sel.addEventListener("change", () => {
          const uid = sel.dataset.pcRank;
          if (!uid) return;
          setMonEdit(uid, { rank: clampRank(Number(sel.value)) });
          renderActiveTab();
        });
      });
      const handlePcTasteChange = (uid) => {
        const upSel = bodyEl.querySelector(`[data-pc-tup="${CSS.escape(uid)}"]`);
        const dnSel = bodyEl.querySelector(`[data-pc-tdn="${CSS.escape(uid)}"]`);
        const up = upSel?.value ?? "";
        const dn = dnSel?.value ?? "";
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
      bodyEl.querySelectorAll("[data-pc-tup]").forEach((sel) => {
        sel.addEventListener("change", () => {
          if (sel.dataset.pcTup) handlePcTasteChange(sel.dataset.pcTup);
        });
      });
      bodyEl.querySelectorAll("[data-pc-tdn]").forEach((sel) => {
        sel.addEventListener("change", () => {
          if (sel.dataset.pcTdn) handlePcTasteChange(sel.dataset.pcTdn);
        });
      });
      bodyEl.querySelector('[data-act="pc-reset"]')?.addEventListener("click", () => {
        pcEdits.clear();
        setLog("已清空所有未同步的仓库修改。");
        renderActiveTab();
      });
      const buildPcMutator = () => {
        if (pcEdits.size === 0) throw new Error("尚未修改任何仓库宝可梦");
        const snapshot = [...pcEdits.entries()];
        return (save) => {
          for (const [uid, patch] of snapshot) {
            updateMonInSave(save, uid, patch);
          }
        };
      };
      bodyEl.querySelector('[data-act="pc-preview"]')?.addEventListener("click", () => {
        try {
          void executeMutator(buildPcMutator(), true, "");
        } catch (err) {
          setLog(err instanceof Error ? err.message : String(err), true);
        }
      });
      bodyEl.querySelector('[data-act="pc-sync"]')?.addEventListener("click", () => {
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
      bodyEl.querySelector('[data-el="tool-auto-reload"]')?.addEventListener("change", (ev) => {
        autoReload = ev.target.checked;
      });
      bodyEl.querySelector('[data-act="export"]')?.addEventListener("click", () => {
        try {
          exportSnapshotFile(false);
          setLog("已导出 storage.json（不含 accessToken，本地 Node 请配合环境变量 ACCESS_TOKEN 运行）。");
        } catch (err) {
          setLog(err instanceof Error ? err.message : String(err), true);
        }
      });
      bodyEl.querySelector('[data-act="reload"]')?.addEventListener("click", () => {
        window.location.reload();
      });
    };
    const renderActiveTab = () => {
      panel.querySelectorAll(".pcs-tab").forEach((t) => {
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
    panel.querySelector('[data-act="close"]')?.addEventListener("click", togglePanel);
    panel.querySelector('[data-act="refresh-all"]')?.addEventListener("click", () => {
      refreshInfo();
      renderActiveTab();
      setLog("本地存档与仓库状态已刷新。");
    });
    panel.querySelectorAll(".pcs-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.tab ?? "items";
        renderActiveTab();
      });
    });
    if (typeof GM_registerMenuCommand === "function") {
      GM_registerMenuCommand("打开 / 收起 Delta 同步面板", togglePanel);
    }
  }
  var api = {
    readSnapshot: readBrowserSnapshot,
    exportSnapshot: exportSnapshotFile,
    addMoney: (deltaMoney, autoReload = true) => runSyncWithMutator((save) => applyMoneyMutation(save, deltaMoney), { autoReload }),
    addItems: (items, autoReload = true) => runSyncWithMutator(
      (save) => {
        for (const [id, qty] of Object.entries(items)) {
          addItemToSave(save, id, qty);
        }
      },
      { autoReload }
    ),
    addMon: (opts, autoReload = true) => runSyncWithMutator(
      (save) => {
        const mon = createMon({
          ...opts,
          reg: opts.reg ?? inferCurrentRegion(save)
        });
        addMonToSave(save, mon, { registerDex: opts.registerDex ?? true });
      },
      { autoReload }
    ),
    setMonLevel: (uid, level, autoReload = true) => runSyncWithMutator(
      (save) => {
        if (!updateMonInSave(save, uid, { level })) {
          throw new Error(`未在仓库中找到 UID=${uid} 的宝可梦`);
        }
      },
      { autoReload }
    ),
    batchSetLevel: (uids, level, autoReload = true) => runSyncWithMutator(
      (save) => {
        batchSetMonLevels(save, uids, level);
      },
      { autoReload }
    ),
    syncWith: (mutator, options) => runSyncWithMutator(mutator, options)
  };
  getPageWindow().__pokecatchSync = api;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPanel, { once: true });
  } else {
    mountPanel();
  }
})();
