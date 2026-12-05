import test from "node:test";
import assert from "node:assert/strict";
import {
  applyMoneyDelta,
  extractUserIdFromJwt,
  syncCloudSave,
  type CloudPartsState,
} from "../utils/cloudsync.js";
import { prints, savePrint, wire, type AnyObj } from "../utils/savewire.js";

function makeBaseSave(): AnyObj {
  return {
    v: 2,
    money: 5000,
    updatedAt: 1700000000000,
    lastTick: 1700000000000,
    pension: { mons: [], eggs: [], tick: 1700000000000 },
    stats: { earned: 5000, moneySeen: 5000 },
    earnSince: { at: 1700000000000, money: 3000 },
    adv: { chTime: { "0": 1000 } },
    mons: [{ uid: "abcd1234xyz", id: 25, level: 10, xp: 50, reg: "kanto", where: "route-1", shiny: false }],
    dex: { "25": { caught: 1, firstAt: 1700000000000, regs: { kanto: 1 } } },
    seen: { "25": true },
  };
}

function makeFakeJwt(sub: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub })).toString("base64url");
  return `${header}.${payload}.sig`;
}

test("extractUserIdFromJwt() parses sub claim from JWT", () => {
  const uid = "2ed94c78-8c43-42a2-9617-1822d323fc2d";
  assert.equal(extractUserIdFromJwt(makeFakeJwt(uid)), uid);
  assert.equal(extractUserIdFromJwt("invalid"), undefined);
});

test("syncCloudSave() sends delta patch without d and returns updated parts + user", async () => {
  const baseSave = makeBaseSave();
  const basePacked = wire(baseSave, { slim: true, try: true, compact: true }).data;
  const baseParts: CloudPartsState = {
    user: "user-123",
    base: "2026-12-05T09:59:08.365+00:00",
    x: "169364488",
    h: prints(basePacked)!,
    r: basePacked.mz.r,
    w: basePacked.mz.w,
    mode: "on",
  };

  const nextSave = applyMoneyDelta(baseSave, 10000, 1700000010000);
  const requests: Array<{ url: string; body: AnyObj; headers: Record<string, string> }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    requests.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? "{}")) as AnyObj,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return new Response(
      JSON.stringify({
        delta: "on",
        wire: true,
        head: { updated_at: "2026-12-05T10:07:28.495+00:00" },
        wrote: {
          x: "169431006",
          tag: "6355",
          name: "quirrel",
          updated_at: "2026-12-05T10:07:28.495+00:00",
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const res = await syncCloudSave({
    save: nextSave,
    accessToken: makeFakeJwt("user-123"),
    parts: baseParts,
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, "wrote");
  assert.equal(res.mode, "delta");
  assert.equal(requests.length, 1);

  const reqBody = requests[0]!.body;
  assert.equal("d" in reqBody, false);
  assert.equal(reqBody.x, "169364488");
  assert.equal(reqBody.base, "2026-12-05T09:59:08.365+00:00");
  assert.equal(reqBody.p.n, 1);
  assert.equal(reqBody.p.s["k:money"], 15000);
  assert.equal("m:0" in reqBody.p.s, false);

  assert.equal(res.nextParts?.x, "169431006");
  assert.equal(res.nextParts?.base, "2026-12-05T10:07:28.495+00:00");
  assert.equal(res.nextUser?.base, "2026-12-05T10:07:28.495+00:00");
  assert.equal(res.nextUser?.print, savePrint(nextSave));
});

test("syncCloudSave() automatically retries with full payload when server returns full: true", async () => {
  const baseSave = makeBaseSave();
  const basePacked = wire(baseSave, { slim: true, try: true, compact: true }).data;
  const baseParts: CloudPartsState = {
    user: "user-123",
    base: "2026-12-05T09:59:08.365+00:00",
    x: "169364488",
    h: prints(basePacked)!,
    r: basePacked.mz.r,
    w: basePacked.mz.w,
    mode: "on",
  };

  const bodies: AnyObj[] = [];
  const mockFetch: typeof fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as AnyObj);
    if (bodies.length === 1) {
      return new Response(JSON.stringify({ full: true, delta: "on" }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        delta: "on",
        wrote: { x: "169431999", updated_at: "2026-12-05T10:10:00.000+00:00" },
      }),
      { status: 200 },
    );
  };

  const res = await syncCloudSave({
    save: applyMoneyDelta(baseSave, 5000, 1700000010000),
    accessToken: makeFakeJwt("user-123"),
    parts: baseParts,
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.mode, "delta->full");
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0]!.p);
  assert.equal("d" in bodies[0]!, false);
  assert.ok(bodies[1]!.d);
  assert.equal("p" in bodies[1]!, false);
  assert.equal(res.nextParts?.x, "169431999");
});

test("syncCloudSave() reports conflict and unpacks remoteSave when server returns save without wrote", async () => {
  const baseSave = makeBaseSave();
  const remotePacked = wire({ ...baseSave, money: 99999 }, { slim: true, try: true, compact: true }).data;

  const mockFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ save: remotePacked }), { status: 200 });

  const res = await syncCloudSave({
    save: baseSave,
    accessToken: makeFakeJwt("user-123"),
    base: "2026-12-05T09:00:00.000+00:00",
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, false);
  assert.equal(res.status, "conflict");
  assert.equal(res.remoteSave?.money, 99999);
  assert.ok(Array.isArray(res.remoteSave?.mons));
});
