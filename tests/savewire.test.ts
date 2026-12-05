import test from "node:test";
import assert from "node:assert/strict";
import { wire } from "../utils/savewire.js";

test("wire() strips slim paths and packs save into fmt:2 compact format", () => {
  const input = {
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
    mons: [
      {
        uid: "abcd1234xyz",
        id: 25,
        level: 10,
        xp: 100,
        reg: "kanto",
        where: "route-1",
        caughtAt: parseInt("abcd1234", 36) + 42,
        shiny: false,
      },
    ],
    dex: {
      "25": {
        caught: 1,
        firstAt: 1700000000000,
        regs: { kanto: 1 },
      },
    },
    seen: {
      "25": true,
      "1": true,
    },
    pcOrder: ["abcd1234xyz", "missing-uid"],
  };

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
  assert.deepEqual(res.data.mz.s, [1]);
  assert.deepEqual(res.data.mz.o, [0, "missing-uid"]);
  assert.deepEqual(res.data.mz.r, ["kanto"]);
  assert.deepEqual(res.data.mz.w, ["route-1"]);

  // 不应修改原始输入对象
  assert.deepEqual(input, snapshot);
});

test("wire() returns slimmed data with mode 'f' when compact is false", () => {
  const res = wire(
    {
      mons: [{ uid: "abcd1234xyz", id: 1, level: 5 }],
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
