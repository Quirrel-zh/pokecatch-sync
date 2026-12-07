import test from "node:test";
import assert from "node:assert/strict";
import {
  addItemToSave,
  addMonToSave,
  batchSetMonLevels,
  buildTaste,
  calcMonStats,
  createMon,
  generateMonUid,
  getItemIconPath,
  ITEM_CATALOG,
  POKEDEX_BY_ID,
  POKEDEX_LIST,
  updateMonInSave,
} from "../utils/gamedata.js";
import { delta, merge, prints, same, unpack, wire, type AnyObj } from "../utils/savewire.js";

function makeBaseSave(): AnyObj {
  return {
    v: 2,
    money: 50000,
    items: { "exp-candy-s": 5 },
    mons: [
      {
        uid: "mx9sz365jywqv1",
        id: 25,
        level: 20,
        xp: 761,
        caughtAt: parseInt("mx9sz365", 36) + 100,
        shiny: false,
        reg: "kanto",
        where: "Route 1",
        hp: 46,
      },
    ],
    team: ["mx9sz365jywqv1"],
    pcOrder: ["mx9sz365jywqv1"],
    dex: {
      "25": { caught: 1, firstAt: 1700000000000, regs: { kanto: 1 }, n: 1 },
    },
    seen: { "25": true },
    seenShiny: {},
  };
}

test("ITEM_CATALOG and POKEDEX_LIST load complete game data with valid icons", () => {
  assert.equal(POKEDEX_LIST.length, 649);
  assert.equal(POKEDEX_BY_ID.get(1)?.key, "bulbasaur");
  assert.equal(POKEDEX_BY_ID.get(384)?.legendary, true);
  assert.equal(POKEDEX_BY_ID.get(649)?.mythical, true);

  assert.ok(ITEM_CATALOG.length >= 80);
  assert.equal(getItemIconPath("berry-oran"), "assets/ui/berry-oran.png");
  assert.equal(getItemIconPath("link-cable"), "assets/ui/link-cable.svg");
  assert.equal(getItemIconPath("coin"), "assets/ui/coin-case.png");
  assert.equal(getItemIconPath("rare-candy"), "assets/items/rare-candy.png");
});

test("createMon + addMonToSave produces SaveWire-valid save and clean delta/merge round-trip", () => {
  const baseSave = makeBaseSave();
  const basePacked = wire(baseSave, { slim: true, try: true, compact: true }).data;
  const prevH = prints(basePacked)!;

  const nextSave = structuredClone(baseSave);
  const taste = buildTaste("atk", "spa");
  assert.ok(taste);

  const uid = generateMonUid(1796500000000, () => 0.123456);
  assert.match(uid, /^[0-9a-z]{8}/);

  const rayquaza = createMon({
    id: 384,
    level: 100,
    shiny: true,
    rank: 5,
    reg: "hoenn",
    taste,
    uid,
    now: 1796500000000,
  });

  addMonToSave(nextSave, rayquaza, { registerDex: true, now: 1796500000000 });
  addItemToSave(nextSave, "rare-candy", 50);

  assert.equal(nextSave.mons.length, 2);
  assert.equal(nextSave.pcOrder.length, 2);
  assert.equal(nextSave.seen["384"], true);
  assert.equal(nextSave.seenShiny["384"], true);
  assert.equal(nextSave.dex["384"].shiny, 1);
  assert.equal(nextSave.items["rare-candy"], 50);

  const wired = wire(nextSave, {
    slim: true,
    try: true,
    compact: true,
    seed: { r: basePacked.mz.r, w: basePacked.mz.w },
  });
  assert.equal(wired.w, "c");
  assert.equal(same(unpack(wired.data), nextSave), true);

  const d = delta(wired.data, prevH);
  assert.ok(d);
  assert.equal(d.p.n, 2);
  assert.ok("m:0" in d.p.s);
  assert.ok("k:dex" in d.p.s);
  assert.ok("k:items" in d.p.s);

  const merged = merge(basePacked, d.p);
  assert.ok(merged);
  assert.equal(same(merged, wired.data), true);
});

test("updateMonInSave and batchSetMonLevels update level/attributes cleanly and reset xp/hp", () => {
  const save = makeBaseSave();
  const updated = updateMonInSave(save, "mx9sz365jywqv1", {
    level: 100,
    shiny: true,
    rank: 3,
    taste: buildTaste("spe", "def"),
  });
  assert.equal(updated, true);

  const mon = save.mons[0];
  assert.equal(mon.level, 100);
  assert.equal(mon.xp, 0);
  assert.equal("hp" in mon, false);
  assert.equal(mon.shiny, true);
  assert.equal(mon.rank, 3);
  assert.equal(save.seenShiny["25"], true);
  assert.equal(save.dex["25"].shiny, 1);

  const wired = wire(save, { slim: true, try: true, compact: true });
  assert.equal(wired.w, "c");

  const changedCount = batchSetMonLevels(save, ["mx9sz365jywqv1", "missing"], 80);
  assert.equal(changedCount, 1);
  assert.equal(save.mons[0].level, 80);
});

test("calcMonStats reflects shiny, rank, and taste multipliers accurately", () => {
  const pikachu = POKEDEX_BY_ID.get(25)!;
  const normal = calcMonStats(pikachu, 50, false, 0, null);
  const boosted = calcMonStats(pikachu, 50, true, 5, buildTaste("spe", "def"));

  assert.ok(boosted.maxHp > normal.maxHp);
  assert.ok(boosted.spe > normal.spe * 2);
  assert.ok(boosted.atk > normal.atk);
});
