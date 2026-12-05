// savewire.ts — 与游戏端 a.SaveWire（app.95859f460f.js）保持 1:1 协议一致
export type AnyObj = Record<string, any>;

export interface PackSeed {
  r?: string[];
  w?: string[];
}

export interface WireOptions {
  slim?: boolean;
  try?: boolean;
  compact?: boolean;
  seed?: PackSeed | null;
}

export interface WireResult {
  data: AnyObj;
  w: "" | "c" | "f" | "x";
}

export interface DeltaPatch {
  n: number;
  s: Record<string, unknown>;
  g: string[];
}

export interface DeltaResult {
  p: DeltaPatch;
  h: Record<string, string>;
}

export const FMT = 2;
export const CHUNK = 64;

const isSafeInt = (x: unknown): x is number => Number.isSafeInteger(x);
const isPlainObj = (x: unknown): x is AnyObj => !!x && typeof x === "object" && !Array.isArray(x);

function uidPrefix(uid: unknown): number {
  return typeof uid === "string" && /^[0-9a-z]{8}/.test(uid)
    ? parseInt(uid.slice(0, 8), 36)
    : NaN;
}

function makeIndex(list: string[] = []) {
  const arr = [...list];
  const map = new Map<string, number>();
  arr.forEach((v, i) => map.has(v) || map.set(v, i));
  return {
    list: arr,
    at(v: string) {
      let i = map.get(v);
      if (i === undefined) {
        i = arr.length;
        arr.push(v);
        map.set(v, i);
      }
      return i;
    },
  };
}

function trimNull(arr: unknown[]) {
  while (arr.length && arr[arr.length - 1] === null) arr.pop();
  return arr;
}

// 宝可梦压缩
function packMon(mon: AnyObj, regIdx: ReturnType<typeof makeIndex>, whereIdx: ReturnType<typeof makeIndex>) {
  if (!isPlainObj(mon)) return mon;
  const arr: unknown[] = [null, null, null, null, null, null, null];
  const extra: AnyObj = {};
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
    else if (val !== undefined) {
      extra[key] = val;
      hasExtra = true;
    }
  }
  if (hasExtra) arr.push(extra);
  return trimNull(arr);
}

// 宝可梦解压
function unpackMon(mon: unknown, regs: string[], wheres: string[]) {
  if (!Array.isArray(mon)) return mon;
  const out: AnyObj = { shiny: false };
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

// 图鉴压缩
const DEX_KEYS = new Set(["caught", "firstAt", "regs", "shiny", "n"]);
function packDex(entry: AnyObj, regIdx: ReturnType<typeof makeIndex>) {
  if (!isPlainObj(entry)) return entry;
  for (const k of Object.keys(entry)) if (!DEX_KEYS.has(k)) return entry;
  if ((entry.caught !== undefined && !isSafeInt(entry.caught)) ||
      (entry.firstAt !== undefined && !isSafeInt(entry.firstAt)) ||
      entry.shiny === null || entry.n === null) return entry;

  let regs: number | null = null;
  if (entry.regs !== undefined) {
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
    entry.n ?? null,
  ]);
}

// 图鉴解压
function unpackDex(entry: unknown, regs: string[]) {
  if (!Array.isArray(entry)) return entry;
  const out: AnyObj = {};
  if (isSafeInt(entry[2]) && entry[2] >= 0) {
    const regMap: Record<string, number> = {};
    for (let i = 0; i < regs.length; i++) {
      const regName = regs[i];
      if (regName !== undefined && (entry[2] & (1 << i))) regMap[regName] = 1;
    }
    out.regs = regMap;
  }
  if (entry[0] != null) out.caught = entry[0];
  if (entry[1] != null) out.firstAt = entry[1];
  if (entry.length > 3 && entry[3] !== null) out.shiny = entry[3];
  if (entry.length > 4 && entry[4] !== null) out.n = entry[4];
  return out;
}

// slim：删除服务端不需要的字段
export const SLIM_PATHS: readonly (readonly string[])[] = [
  ["raids", "comps"], ["raids", "bots"], ["raids", "pick"], ["raids", "pgs"],
  ["candy", "srv"], ["adv", "gyms"],
  ...["itemIn", "itemOut", "itemSeen", "moneyIn", "moneySeen", "coinIn", "coinOut", "coinSeen", "geoIn", "geoSeen"].map(k => ["stats", k]),
  ["itemSince"], ["earnSince"], ["coinSince"],
  ["patched"], ["tradeLog"], ["mktLog"], ["mktFound"], ["mktShut"], ["mktDay"],
];

export function slim(data: AnyObj): AnyObj {
  if (!isPlainObj(data)) return data;
  let result = data;
  const seen = new Set<AnyObj>();
  for (const path of SLIM_PATHS) {
    const leaf = path[path.length - 1];
    if (leaf === undefined) continue;
    let cur: AnyObj = result;
    let ok = true;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      if (seg === undefined || !isPlainObj(cur[seg])) { ok = false; break; }
      cur = cur[seg];
    }
    if (!ok || !(leaf in cur)) continue;
    if (!seen.has(result)) { result = { ...result }; seen.add(result); }
    let parent = result;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      if (seg === undefined) break;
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

// pack：完整存档 → fmt:2 压缩格式
export function pack(save: AnyObj, seed?: PackSeed | null): AnyObj {
  if (!isPlainObj(save) || save.fmt !== undefined || save.mz !== undefined ||
      !Array.isArray(save.mons) || save.mons.some(Array.isArray)) return save;

  const isStrArr = (a: unknown): a is string[] =>
    Array.isArray(a) && a.every((x): x is string => typeof x === "string");
  const result = { ...save };
  const regIdx = makeIndex(isStrArr(seed?.r) && seed.r.length <= 31 ? seed.r : []);
  const whereIdx = makeIndex(isStrArr(seed?.w) ? seed.w : []);
  const mons = save.mons as AnyObj[];

  const mz: AnyObj = { m: mons.map(m => packMon(m, regIdx, whereIdx)) };
  delete result.mons;

  if (isPlainObj(save.dex) && Object.values(save.dex).every(isPlainObj)) {
    result.dex = {};
    for (const k of Object.keys(save.dex)) result.dex[k] = packDex(save.dex[k], regIdx);
    mz.dx = 1;
  }

  if (isPlainObj(save.seen)) {
    const keys = Object.keys(save.seen);
    const dex = isPlainObj(save.dex) ? save.dex : {};
    if (keys.every(k => save.seen[k] === true && /^[1-9]\d{0,5}$/.test(k)) &&
        Object.keys(dex).every(k => save.seen[k] === true)) {
      mz.s = keys.filter(k => !(k in dex)).map(Number);
      delete result.seen;
    }
  }

  if (Array.isArray(save.pcOrder) && save.pcOrder.every((x: unknown) => typeof x === "string")) {
    const map = new Map<string, number>();
    mons.forEach((m, i) => {
      if (typeof m?.uid === "string" && !map.has(m.uid)) map.set(m.uid, i);
    });
    mz.o = save.pcOrder.map((uid: string) => map.has(uid) ? map.get(uid) : uid);
    delete result.pcOrder;
  }

  mz.r = regIdx.list;
  mz.w = whereIdx.list;
  result.mz = mz;
  result.fmt = FMT;
  return result;
}

// unpack：fmt:2 压缩格式 → 完整存档
export function unpack(save: AnyObj): AnyObj {
  if (!isPlainObj(save) || save.fmt !== FMT || !isPlainObj(save.mz)) return save;
  const mz = save.mz;
  const out: AnyObj = { ...save };
  const regs: string[] = Array.isArray(mz.r) ? mz.r : [];
  const wheres: string[] = Array.isArray(mz.w) ? mz.w : [];

  delete out.mz;
  delete out.fmt;
  out.mons = Array.isArray(mz.m) ? mz.m.map((m: unknown) => unpackMon(m, regs, wheres)) : [];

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
    out.pcOrder = mz.o.map((idx: unknown) => (isSafeInt(idx) ? out.mons[idx]?.uid : idx));
  }

  return out;
}

// 深度结构相等校验（与游戏 SaveWire.same 一致）
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  const objA = a as AnyObj;
  const objB = b as AnyObj;
  const keysA = Object.keys(objA).filter(k => objA[k] !== undefined);
  const keysB = Object.keys(objB).filter(k => objB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) if (!(k in objB) || !same(objA[k], objB[k])) return false;
  return true;
}

/** 主入口：与游戏 SaveWire.wire() 行为一致（含 unpack 往返一致性校验） */
export function wire(save: AnyObj, opts: WireOptions = {}): WireResult {
  const slimmed = opts.slim ? slim(save) : save;
  if (!opts.try) return { data: slimmed, w: "" };

  let packed: AnyObj | undefined;
  let ok = false;
  try {
    const clone = JSON.parse(JSON.stringify(slimmed)) as AnyObj;
    packed = pack(clone, opts.seed);
    ok = packed !== clone && same(unpack(JSON.parse(JSON.stringify(packed)) as AnyObj), clone);
  } catch {
    ok = false;
  }

  if (ok && packed) {
    return opts.compact ? { data: packed, w: "c" } : { data: slimmed, w: "f" };
  }
  return { data: slimmed, w: "x" };
}

// 拆分为增量分片（k:* 顶层字段, z:* mz元数据, m:* 每64只宝可梦一片）
export function parts(packed: AnyObj): { map: Map<string, string>; n: number } | null {
  if (!isPlainObj(packed) || packed.fmt !== FMT || !isPlainObj(packed.mz) || !Array.isArray(packed.mz.m)) {
    return null;
  }
  const map = new Map<string, string>();
  for (const k of Object.keys(packed)) {
    if (k !== "mz" && packed[k] !== undefined) map.set("k:" + k, JSON.stringify(packed[k]));
  }
  for (const k of Object.keys(packed.mz)) {
    if (k !== "m" && packed.mz[k] !== undefined) map.set("z:" + k, JSON.stringify(packed.mz[k]));
  }
  const mons: unknown[] = packed.mz.m;
  for (let i = 0; i * CHUNK < mons.length; i++) {
    map.set("m:" + i, JSON.stringify(mons.slice(i * CHUNK, (i + 1) * CHUNK)));
  }
  return { map, n: mons.length };
}

// 分片哈希（FNV-1a 32-bit + Java-style hash31 32-bit，base36 编码）
export function hashPart(str: string): string {
  let h1 = 2166136261;
  let h2 = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = (h2 * 31 + c) | 0;
  }
  return str.length.toString(36) + "." + (h1 >>> 0).toString(36) + "." + (h2 >>> 0).toString(36);
}

// 计算所有分片哈希映射（写入 pokecatch-cloud-parts.h）
export function prints(packed: AnyObj): Record<string, string> | null {
  const res = parts(packed);
  if (!res) return null;
  const out: Record<string, string> = {};
  for (const [k, jsonStr] of res.map) out[k] = hashPart(jsonStr);
  return out;
}

// 基于旧哈希表 prevH 计算 delta 增量补丁 { p: { n, s, g }, h }
export function delta(packed: AnyObj, prevH: Record<string, string>): DeltaResult | null {
  const res = parts(packed);
  if (!res || !isPlainObj(prevH)) return null;
  const s: Record<string, unknown> = {};
  const g: string[] = [];
  const h: Record<string, string> = {};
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

// 将 delta 补丁合并回基准 packed 存档（与游戏 SaveWire.merge 一致）
export function merge(basePacked: AnyObj, patch: DeltaPatch): AnyObj | null {
  if (!isPlainObj(basePacked) || basePacked.fmt !== FMT || !isPlainObj(basePacked.mz) ||
      !Array.isArray(basePacked.mz.m) || !isPlainObj(patch) || !Number.isInteger(patch.n) || !isPlainObj(patch.s)) {
    return null;
  }
  const out: AnyObj = { ...basePacked };
  const mz: AnyObj = { ...basePacked.mz };
  delete out.mz;

  for (const k of patch.g || []) {
    if (k.startsWith("k:")) delete out[k.slice(2)];
    else if (k.startsWith("z:")) delete mz[k.slice(2)];
  }

  const nextMons: unknown[] = [];
  for (const [k, v] of Object.entries(patch.s)) {
    if (k.startsWith("k:")) {
      out[k.slice(2)] = v;
    } else if (k.startsWith("z:")) {
      mz[k.slice(2)] = v;
    } else if (/^m:\d+$/.test(k) && Array.isArray(v)) {
      const start = Number(k.slice(2)) * CHUNK;
      if (v.length !== Math.min(CHUNK, patch.n - start)) return null;
      v.forEach((mon, offset) => {
        nextMons[start + offset] = mon;
      });
    } else {
      return null;
    }
  }

  for (let i = 0; i < patch.n; i++) {
    if (!(i in nextMons) && !("m:" + Math.floor(i / CHUNK) in patch.s)) {
      if (i >= basePacked.mz.m.length) return null;
      nextMons[i] = basePacked.mz.m[i];
    }
  }

  if (nextMons.length !== patch.n || Object.keys(nextMons).length !== patch.n) return null;
  mz.m = nextMons;
  out.mz = mz;
  return out.fmt === FMT ? out : null;
}

// 计算 pokecatch-cloud-user.print（与游戏端 f(save) 一致）
const PRINT_SKIP_KEYS = new Set(["lastTick", "updatedAt", "playMs", "awayMs"]);
export function savePrint(save: AnyObj): string {
  const s = JSON.stringify(save, (k, v) => (PRINT_SKIP_KEYS.has(k) ? undefined : v));
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
}