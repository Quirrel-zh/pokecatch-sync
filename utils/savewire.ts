// savewire.ts
type AnyObj = Record<string, any>;

const isSafeInt = (x: any): x is number => Number.isSafeInteger(x);
const isPlainObj = (x: any): x is AnyObj => !!x && typeof x === "object" && !Array.isArray(x);

function uidPrefix(uid: string): number {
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

function trimNull(arr: any[]) {
  while (arr.length && arr[arr.length - 1] === null) arr.pop();
  return arr;
}

// 宝可梦压缩
function packMon(mon: AnyObj, regIdx: ReturnType<typeof makeIndex>, whereIdx: ReturnType<typeof makeIndex>) {
  if (!isPlainObj(mon)) return mon;
  const arr: any[] = [null, null, null, null, null, null, null];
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

// 图鉴压缩
const DEX_KEYS = new Set(["caught", "firstAt", "regs", "shiny", "n"]);
function packDex(entry: AnyObj, regIdx: ReturnType<typeof makeIndex>) {
  if (!isPlainObj(entry)) return entry;
  for (const k of Object.keys(entry)) if (!DEX_KEYS.has(k)) return entry;
  if ((entry.caught !== undefined && !isSafeInt(entry.caught)) ||
      (entry.firstAt !== undefined && !isSafeInt(entry.firstAt)) ||
      entry.shiny === null || entry.n === null) return entry;

  let regs = null;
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

// slim：删除服务端不需要的字段
const SLIM_PATHS = [
  ["raids", "comps"], ["raids", "bots"], ["raids", "pick"], ["raids", "pgs"],
  ["candy", "srv"], ["adv", "gyms"],
  ...["itemIn", "itemOut", "itemSeen", "moneyIn", "moneySeen", "coinIn", "coinOut", "coinSeen", "geoIn", "geoSeen"].map(k => ["stats", k]),
  ["itemSince"], ["earnSince"], ["coinSince"],
  ["patched"], ["tradeLog"], ["mktLog"], ["mktFound"], ["mktShut"], ["mktDay"],
];

function slim(data: AnyObj): AnyObj {
  if (!isPlainObj(data)) return data;
  let result = data;
  const seen = new Set<AnyObj>();
  for (const path of SLIM_PATHS) {
    const leaf = path[path.length - 1];
    if (leaf === undefined) continue;
    let cur: any = result;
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
function pack(save: AnyObj, seed?: { r?: string[]; w?: string[] }): AnyObj {
  if (!isPlainObj(save) || save.fmt !== undefined || save.mz !== undefined ||
      !Array.isArray(save.mons) || save.mons.some(Array.isArray)) return save;

  const isStrArr = (a: any) => Array.isArray(a) && a.every(x => typeof x === "string");
  const result = { ...save };
  const regIdx = makeIndex(isStrArr(seed?.r) && seed.r!.length <= 31 ? seed.r : []);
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

  if (Array.isArray(save.pcOrder) && save.pcOrder.every((x: any) => typeof x === "string")) {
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
  result.fmt = 2;
  return result;
}

/** 主入口：与游戏 wire() 行为一致 */
export function wire(save: AnyObj, opts: { slim?: boolean; try?: boolean; compact?: boolean; seed?: any } = {}) {
  const slimmed = opts.slim ? slim(save) : save;
  if (!opts.try) return { data: slimmed, w: "" };

  let packed: AnyObj | undefined;
  let ok = false;
  try {
    const clone = JSON.parse(JSON.stringify(slimmed));
    packed = pack(clone, opts.seed);
    // 简化校验：只要 pack 成功且结构合理就认为可用
    ok = packed !== clone && packed.fmt === 2 && Boolean(packed.mz);
  } catch {
    ok = false;
  }

  if (ok && packed) {
    return opts.compact ? { data: packed, w: "c" } : { data: slimmed, w: "f" };
  }
  return { data: slimmed, w: "x" };
}