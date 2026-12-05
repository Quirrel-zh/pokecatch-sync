import {
  delta,
  prints,
  savePrint,
  unpack,
  wire,
  type AnyObj,
  type DeltaPatch,
  type WireResult,
} from "./savewire.js";

export const DEFAULT_SUPABASE_URL = "https://qglircqqrtgdvxawisoz.supabase.co";
export const DEFAULT_API_KEY = "sb_publishable_BCiE_porcfjQJ-a7-H5tIA_uj_MriW8";

export const STORAGE_KEYS = {
  SAVE: "gachamon-save-v1",
  PARTS: "pokecatch-cloud-parts",
  USER: "pokecatch-cloud-user",
  WIRE: "pokecatch-cloud-wire",
  AUTH: "sb-qglircqqrtgdvxawisoz-auth-token",
} as const;

export interface CloudPartsState {
  user?: string;
  base: string;
  x: string;
  h: Record<string, string>;
  r: string[];
  w: string[];
  mode?: string | null;
}

export interface CloudUserState {
  user?: string;
  base: string;
  print: string;
  played: boolean;
  wiped: number;
  wipeId: string | null;
}

export interface CloudWroteInfo {
  x?: string;
  tag?: string;
  name?: string;
  updated_at: string;
}

export interface PreparedSync {
  packed: AnyObj;
  wireMode: WireResult["w"];
  h: Record<string, string> | null;
  p: DeltaPatch | null;
  x: string | null;
  r: string[];
  wList: string[];
  useDelta: boolean;
  effectiveBase: string | null;
  requestBody: Record<string, unknown>;
}

export interface CloudSyncOptions {
  save: AnyObj;
  accessToken: string;
  parts?: CloudPartsState | null;
  base?: string | null;
  userId?: string | null;
  supabaseUrl?: string;
  apiKey?: string;
  fc?: string | null;
  includeOriginHeaders?: boolean;
  fetchImpl?: typeof fetch;
}

export interface CloudSyncResult {
  ok: boolean;
  status: "wrote" | "conflict" | "error";
  httpStatus: number;
  mode: "delta" | "full" | "delta->full";
  wireMode: WireResult["w"];
  deltaKeys: string[];
  payloadBytes: number;
  wrote?: CloudWroteInfo;
  nextParts?: CloudPartsState;
  nextUser?: CloudUserState;
  remoteSave?: AnyObj;
  rawResponse: unknown;
  errorMessage?: string;
}

export function sameTimestamp(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && Date.parse(a) === Date.parse(b));
}

export function extractUserIdFromJwt(token: string): string | undefined {
  const segments = token.split(".");
  const payloadSeg = segments[1];
  if (!payloadSeg) return undefined;
  try {
    const padded = payloadSeg.replace(/-/g, "+").replace(/_/g, "/").padEnd(
      payloadSeg.length + ((4 - (payloadSeg.length % 4)) % 4),
      "=",
    );
    const jsonStr = typeof atob === "function"
      ? atob(padded)
      : Buffer.from(padded, "base64").toString("utf-8");
    const parsed = JSON.parse(jsonStr) as { sub?: unknown };
    return typeof parsed.sub === "string" ? parsed.sub : undefined;
  } catch {
    return undefined;
  }
}

export function applyMoneyDelta(save: AnyObj, moneyDelta: number, now = Date.now()): AnyObj {
  const next: AnyObj = structuredClone(save);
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
      next.adv.chTime[ch] = (Number(next.adv.chTime[ch]) || 0) + 5000;
    }
  }

  return next;
}

export function buildRpcBody(params: {
  packed: AnyObj;
  p: DeltaPatch | null;
  x: string | null;
  base: string | null;
  fc: string | null;
  useDelta: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    base: params.base,
    fc: params.fc,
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

export function prepareCloudSync(
  save: AnyObj,
  parts?: CloudPartsState | null,
  base?: string | null,
  fc: string | null = "0/0/0",
): PreparedSync {
  const effectiveBase = base ?? parts?.base ?? null;
  const seed = parts ? { r: parts.r, w: parts.w } : null;
  const { data: packed, w: wireMode } = wire(save, {
    slim: true,
    try: true,
    compact: true,
    seed,
  });

  if (wireMode !== "c") {
    const requestBody = buildRpcBody({
      packed,
      p: null,
      x: null,
      base: effectiveBase,
      fc,
      useDelta: false,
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
      requestBody,
    };
  }

  const h = prints(packed);
  const canChain = Boolean(
    parts?.x &&
      effectiveBase &&
      sameTimestamp(parts.base, effectiveBase) &&
      parts.h &&
      typeof parts.h === "object",
  );
  const mode = parts?.mode ?? "on";
  const deltaRes = canChain && (mode === "on" || mode === "shadow") && parts?.h
    ? delta(packed, parts.h)
    : null;
  const useDelta = Boolean(deltaRes && mode === "on");
  const x = canChain ? (parts?.x ?? null) : null;
  const r: string[] = Array.isArray(packed.mz?.r) ? packed.mz.r : [];
  const wList: string[] = Array.isArray(packed.mz?.w) ? packed.mz.w : [];

  const requestBody = buildRpcBody({
    packed,
    p: deltaRes?.p ?? null,
    x,
    base: effectiveBase,
    fc,
    useDelta,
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
    requestBody,
  };
}

async function postCloudSync(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; status: number; raw: unknown; bytes: number }> {
  const serialized = JSON.stringify(body);
  const res = await fetchImpl(url, {
    method: "POST",
    headers,
    body: serialized,
  });

  const text = await res.text();
  let raw: unknown = text;
  if (text) {
    try {
      raw = JSON.parse(text);
    } catch {
      // 保留原始文本
    }
  }
  return { ok: res.ok, status: res.status, raw, bytes: serialized.length };
}

export async function syncCloudSave(opts: CloudSyncOptions): Promise<CloudSyncResult> {
  const supabaseUrl = opts.supabaseUrl ?? DEFAULT_SUPABASE_URL;
  const apiKey = opts.apiKey ?? DEFAULT_API_KEY;
  const fc = opts.fc === undefined ? "0/0/0" : opts.fc;
  const fetchImpl = opts.fetchImpl ?? fetch;

  const prepared = prepareCloudSync(opts.save, opts.parts, opts.base, fc);
  const deltaKeys = prepared.p ? Object.keys(prepared.p.s) : [];
  const endpoint = `${supabaseUrl}/rest/v1/rpc/cloud_sync_p`;

  const headers: Record<string, string> = {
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
    "x-client-info": "supabase-js-web/2.45.4, why=check;pm=on;pk=7.6",
  };
  if (opts.includeOriginHeaders) {
    headers.origin = "https://pokecatch-online.app";
    headers.referer = "https://pokecatch-online.app/";
  }

  let mode: CloudSyncResult["mode"] = prepared.useDelta ? "delta" : "full";
  let response = await postCloudSync(endpoint, headers, prepared.requestBody, fetchImpl);

  // 服务端要求全量回退时自动重试一次（与游戏端 vs() 一致）
  if (
    response.ok &&
    prepared.useDelta &&
    response.raw &&
    typeof response.raw === "object" &&
    (response.raw as AnyObj).full === true
  ) {
    mode = "delta->full";
    const fullBody = buildRpcBody({
      packed: prepared.packed,
      p: null,
      x: prepared.x,
      base: prepared.effectiveBase,
      fc,
      useDelta: false,
    });
    response = await postCloudSync(endpoint, headers, fullBody, fetchImpl);
  }

  const data = response.raw && typeof response.raw === "object" ? (response.raw as AnyObj) : null;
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
      errorMessage: data && typeof data.message === "string"
        ? data.message
        : `HTTP ${response.status}`,
    };
  }

  if (data.wrote && typeof data.wrote === "object" && typeof data.wrote.updated_at === "string") {
    const wrote = data.wrote as CloudWroteInfo;
    const resolvedUserId = opts.userId ?? opts.parts?.user ?? extractUserIdFromJwt(opts.accessToken);
    const nextMode = typeof data.delta === "string" ? data.delta : (opts.parts?.mode ?? "on");

    const result: CloudSyncResult = {
      ok: true,
      status: "wrote",
      httpStatus: response.status,
      mode,
      wireMode: prepared.wireMode,
      deltaKeys,
      payloadBytes: response.bytes,
      wrote,
      rawResponse: response.raw,
    };

    if (prepared.h && typeof wrote.x === "string") {
      result.nextParts = {
        ...(resolvedUserId ? { user: resolvedUserId } : {}),
        base: wrote.updated_at,
        x: wrote.x,
        h: prepared.h,
        r: prepared.r,
        w: prepared.wList,
        mode: nextMode,
      };
    }

    result.nextUser = {
      ...(resolvedUserId ? { user: resolvedUserId } : {}),
      base: wrote.updated_at,
      print: savePrint(opts.save),
      played: true,
      wiped: Number(opts.save.wipedAt) || 0,
      wipeId: typeof opts.save.wipeId === "string" ? opts.save.wipeId : null,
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
      remoteSave: unpack(data.save as AnyObj),
      rawResponse: response.raw,
      errorMessage: "云端存档已更新（base 过期），服务端返回了最新云端存档",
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
    errorMessage: typeof data.error === "string" ? data.error : "云端未确认写入（缺少 wrote 字段）",
  };
}
