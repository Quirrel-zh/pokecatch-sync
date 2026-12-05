import test from "node:test";
import assert from "node:assert/strict";
import {
  CHUNK,
  delta,
  hashPart,
  merge,
  parts,
  prints,
  same,
  savePrint,
  unpack,
  wire,
  type AnyObj,
} from "../utils/savewire.js";

function makeSampleSave(monCount = 1): AnyObj {
  const mons = Array.from({ length: monCount }, (_, i) => {
    const uid = `abcd1234m${String(i).padStart(3, "0")}`;
    return {
      uid,
      id: (i % 151) + 1,
      level: 10 + (i % 20),
      xp: 100 + i,
      reg: "kanto",
      where: i % 2 === 0 ? "route-1" : "route-2",
      caughtAt: parseInt("abcd1234", 36) + 42 + i,
      shiny: false,
    };
  });
  return {
    v: 2,
    money: 5000,
    stats: {
      earned: 5000,
      moneySeen: 5000,
      moneyIn: 123,
    },
    raids: {
      comps: [1, 2],
      keepMe: true,
    },
    tradeLog: ["x"],
    mons,
    dex: {
      "1": {
        caught: 1,
        firstAt: 1700000000000,
        regs: { kanto: 1 },
      },
    },
    seen: {
      "1": true,
      "25": true,
    },
    pcOrder: [mons[0]?.uid ?? "missing", "missing-uid"],
  };
}

test("wire() strips slim paths, packs fmt:2, and round-trips cleanly via unpack()", () => {
  const input = makeSampleSave(1);
  const snapshot = structuredClone(input);
  const res = wire(input, { slim: true, try: true, compact: true });

  assert.equal(res.w, "c");
  assert.equal(res.data.fmt, 2);
  assert.ok(res.data.mz);
  assert.equal("mons" in res.data, false);
  assert.equal("seen" in res.data, false);
  assert.equal("pcOrder" in res.data, false);
  assert.equal("tradeLog" in res.data, false);
  assert.equal("moneySeen" in res.data.stats, false);
  assert.equal(res.data.stats.earned, 5000);
  assert.equal("comps" in res.data.raids, false);
  assert.equal(res.data.raids.keepMe, true);
  assert.deepEqual(res.data.mz.s, [25]);
  assert.deepEqual(res.data.mz.o, [0, "missing-uid"]);
  assert.deepEqual(res.data.mz.r, ["kanto"]);
  assert.deepEqual(res.data.mz.w, ["route-1"]);

  // unpack + same 往返一致性
  const slimmedOnly = wire(input, { slim: true }).data;
  assert.equal(same(unpack(res.data), slimmedOnly), true);

  // 不应修改原始输入对象
  assert.deepEqual(input, snapshot);
});

test("wire() returns slimmed data with mode 'f' when compact is false", () => {
  const res = wire(
    {
      mons: [{ uid: "abcd1234xyz", id: 1, level: 5, shiny: false }],
      tradeLog: ["a"],
    },
    { slim: true, try: true, compact: false },
  );

  assert.equal(res.w, "f");
  assert.equal("tradeLog" in res.data, false);
  assert.ok(Array.isArray(res.data.mons));
});

test("wire() falls back to mode 'x' when save cannot be packed", () => {
  const res = wire({ money: 100 }, { slim: true, try: true, compact: true });
  assert.equal(res.w, "x");
  assert.equal(res.data.money, 100);
});

test("wire() returns mode '' when try is omitted or false", () => {
  const res = wire({ money: 100, tradeLog: ["a"] }, { slim: true });
  assert.equal(res.w, "");
  assert.equal("tradeLog" in res.data, false);
});

test("hashPart() matches real game pokecatch-cloud-parts hashes", () => {
  const cases: Array<[unknown, string]> = [
    [1, "1.efwnq4.1d"],
    [2, "1.f9vgt1.1e"],
    [{}, "2.nf0rvp.31e"],
    [[], "2.w7k42t.28y"],
    [507661, "6.17d77o.pusd11"],
    [true, "4.lk2v39.24hvy"],
    [1796465248013, "d.13ovum5.m76awc"],
    [1796465248467, "d.o0uvmm.m76dzj"],
    [{ uid: "mx9sz365jywqv1", ko: 18 }, "w.1xa658l.7hprlw"],
    [["kanto"], "9.frgwiu.k1pp8n"],
    [[21, 27, 39, 74, 95], "g.11lje1s.14v15k3"],
    [["Labo du Prof. Chen", "Route 1", "Route 2", "Forêt de Jade", "Argenta"], "1w.g4dtci.1a3jrjr"],
  ];

  for (const [val, expected] of cases) {
    assert.equal(hashPart(JSON.stringify(val)), expected);
  }
});

test("parts(), delta(), and merge() handle CHUNK=64 splitting, edits, and deletions accurately", () => {
  assert.equal(CHUNK, 64);

  const baseSave = makeSampleSave(70);
  baseSave.extraFlag = "remove-me";
  const basePacked = wire(baseSave, { slim: true, try: true, compact: true }).data;

  const split = parts(basePacked);
  assert.ok(split);
  assert.equal(split.n, 70);
  assert.ok(split.map.has("m:0"));
  assert.ok(split.map.has("m:1"));
  assert.equal(JSON.parse(split.map.get("m:0")!).length, 64);
  assert.equal(JSON.parse(split.map.get("m:1")!).length, 6);

  const prevH = prints(basePacked);
  assert.ok(prevH);

  // 修改金钱、删除顶层字段、缩短宝可梦数量到 60（缩减掉 m:1）
  const nextSave = structuredClone(baseSave);
  nextSave.money += 10000;
  delete nextSave.extraFlag;
  nextSave.mons = nextSave.mons.slice(0, 60);

  const nextPacked = wire(nextSave, {
    slim: true,
    try: true,
    compact: true,
    seed: { r: basePacked.mz.r, w: basePacked.mz.w },
  }).data;

  const d = delta(nextPacked, prevH);
  assert.ok(d);
  assert.equal(d.p.n, 60);
  assert.equal(d.p.s["k:money"], 15000);
  assert.ok("m:0" in d.p.s);
  assert.equal("m:1" in d.p.s, false);
  // m:* 缩片不应进入 g，但被删除的 k:extraFlag 必须进入 g
  assert.deepEqual(d.p.g, ["k:extraFlag"]);

  const merged = merge(basePacked, d.p);
  assert.ok(merged);
  assert.equal(same(merged, nextPacked), true);
});

test("savePrint() ignores lastTick/updatedAt/playMs/awayMs and reflects gameplay changes", () => {
  const a = { money: 100, lastTick: 1, updatedAt: 2, stats: { earned: 100, playMs: 10, awayMs: 20 } };
  const b = { money: 100, lastTick: 999, updatedAt: 888, stats: { earned: 100, playMs: 777, awayMs: 666 } };
  const c = { money: 200, lastTick: 999, updatedAt: 888, stats: { earned: 200, playMs: 777, awayMs: 666 } };

  assert.equal(savePrint(a), savePrint(b));
  assert.notEqual(savePrint(a), savePrint(c));
  assert.match(savePrint(a), /^\d+:-?\d+$/);
});
