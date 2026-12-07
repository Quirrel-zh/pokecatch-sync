// gamedata.ts — 跨浏览器与 Node 共享的道具目录、图鉴数据、战力计算与存档修改工具
import { POKEDEX_TUPLES } from "./pokedex-data.js";
import type { AnyObj } from "./savewire.js";

export type ItemCategory = "candy" | "berry" | "bloc" | "evo" | "key" | "misc";

export interface ItemCatalogEntry {
  id: string;
  cat: ItemCategory;
  zhName: string;
  frName: string;
  desc: string;
}

export interface ItemCategoryMeta {
  id: ItemCategory | "all";
  label: string;
}

export const ITEM_CATEGORIES: readonly ItemCategoryMeta[] = [
  { id: "all", label: "全部" },
  { id: "candy", label: "糖果经验" },
  { id: "berry", label: "树果增益" },
  { id: "bloc", label: "能量方块" },
  { id: "evo", label: "进化道具" },
  { id: "key", label: "化石与关键" },
  { id: "misc", label: "代币与材料" },
];

export const ITEM_CATALOG: readonly ItemCatalogEntry[] = [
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
  { id: "soul", cat: "misc", zhName: "灵魂", frName: "Âme", desc: "收集足够数量可在夜晚唤醒神奥灵魂塔。" },
];

export const ITEM_BY_ID: ReadonlyMap<string, ItemCatalogEntry> = new Map(
  ITEM_CATALOG.map((item) => [item.id, item]),
);

const UI_BERRY_ICONS = new Set(["berry-oran", "berry-pecha", "berry-sitrus"]);

export function getItemIconPath(itemId: string): string {
  if (UI_BERRY_ICONS.has(itemId)) return `assets/ui/${itemId}.png`;
  if (itemId === "link-cable") return "assets/ui/link-cable.svg";
  if (itemId === "coin") return "assets/ui/coin-case.png";
  return `assets/items/${itemId}.png`;
}

export function getMonSpritePath(id: number, shiny = false): string {
  return shiny ? `assets/pokemon/shiny/${id}.png` : `assets/pokemon/${id}.png`;
}

export interface TypeMeta {
  zh: string;
  color: string;
}

export const TYPE_META: Readonly<Record<string, TypeMeta>> = {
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
  fairy: { zh: "妖精", color: "#D685AD" },
};

export interface RegionMeta {
  id: string;
  label: string;
  minId: number;
  maxId: number;
}

export const REGIONS: readonly RegionMeta[] = [
  { id: "kanto", label: "关都 (#1-151)", minId: 1, maxId: 151 },
  { id: "johto", label: "城都 (#152-251)", minId: 152, maxId: 251 },
  { id: "hoenn", label: "丰缘 (#252-386)", minId: 252, maxId: 386 },
  { id: "sinnoh", label: "神奥 (#387-493)", minId: 387, maxId: 493 },
  { id: "unova", label: "合众 (#494-649)", minId: 494, maxId: 649 },
];

export type TasteStat = "atk" | "def" | "spa" | "spd" | "spe";

export const TASTE_STATS: readonly { key: TasteStat; label: string }[] = [
  { key: "atk", label: "攻击" },
  { key: "def", label: "防御" },
  { key: "spa", label: "特攻" },
  { key: "spd", label: "特防" },
  { key: "spe", label: "速度" },
];

export interface MonTaste {
  h: TasteStat;
  up: Partial<Record<TasteStat, number>>;
  sw: Record<string, never>;
  n: number;
}

export interface PokedexEntry {
  id: number;
  frName: string;
  key: string;
  types: readonly string[];
  stats: {
    hp: number;
    atk: number;
    def: number;
    spa: number;
    spd: number;
    spe: number;
  };
  bst: number;
  legendary: boolean;
  mythical: boolean;
  region: string;
}

function regionOfSpeciesId(id: number): string {
  for (const r of REGIONS) {
    if (id >= r.minId && id <= r.maxId) return r.id;
  }
  return "kanto";
}

export const POKEDEX_LIST: readonly PokedexEntry[] = POKEDEX_TUPLES.map(
  ([id, frName, key, types, hp, atk, def, spa, spd, spe, rarityFlag]) => ({
    id,
    frName,
    key,
    types,
    stats: { hp, atk, def, spa, spd, spe },
    bst: hp + atk + def + spa + spd + spe,
    legendary: rarityFlag === 1,
    mythical: rarityFlag === 2,
    region: regionOfSpeciesId(id),
  }),
);

export const POKEDEX_BY_ID: ReadonlyMap<number, PokedexEntry> = new Map(
  POKEDEX_LIST.map((entry) => [entry.id, entry]),
);

// 游戏 TASTES 配置常量（与 app.95859f460f.js 一致）
const TASTE_MAX = 25;
const TASTE_CAP = 0.2;
const TASTE_LIN = 0.4;
const TASTE_DIS0 = 0.2;
const SHINY_STAT_BONUS = 0.1;
const RANK_MAX = 5;
const RANK_STAT = 1.15;
const HP_LEVEL_SCALE = 1.5;
const HP_LEVEL_MAX = 2.5;
const HP_BOOST = 1.1;
export const MAX_LEVEL = 100;

export function tasteEff(level: number): number {
  const m = Math.min(Math.max(Number(level) || 0, 0), TASTE_MAX) / TASTE_MAX;
  return TASTE_CAP * ((1 - TASTE_LIN) * (1 - (1 - m) ** 2) + TASTE_LIN * m);
}

export function tasteMult(taste: MonTaste | null | undefined, stat: TasteStat): number {
  if (!taste) return 1;
  return 1 + tasteEff(taste.up?.[stat] ?? 0) - (stat === taste.h ? TASTE_DIS0 : 0);
}

export function buildTaste(
  upStat: TasteStat | "",
  downStat: TasteStat | "",
  upLevel = TASTE_MAX,
): MonTaste | null {
  if (!upStat || !downStat || upStat === downStat) return null;
  const clamped = Math.min(TASTE_MAX, Math.max(1, Math.round(upLevel)));
  return {
    h: downStat,
    up: { [upStat]: clamped },
    sw: {},
    n: 0,
  };
}

export interface CalculatedStats {
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  spa: number;
  spd: number;
  spe: number;
}

export function calcMonStats(
  species: PokedexEntry,
  level: number,
  shiny = false,
  rank = 0,
  taste?: MonTaste | null,
): CalculatedStats {
  const lv = clampLevel(level);
  const rk = clampRank(rank);
  const mult = (shiny ? 1 + SHINY_STAT_BONUS : 1) * RANK_STAT ** rk;
  const calc = (stat: TasteStat) =>
    Math.floor((Math.floor((2 * species.stats[stat] * lv) / 100) + 5) * mult * tasteMult(taste, stat));
  const hp = Math.floor((Math.floor((2 * species.stats.hp * lv) / 100) + lv + 10) * mult);
  const hpScale = Math.min(HP_LEVEL_MAX, 1 + (HP_LEVEL_SCALE * lv) / 100);
  const maxHp = Math.floor(hp * hpScale * HP_BOOST);
  return {
    hp,
    maxHp,
    atk: calc("atk"),
    def: calc("def"),
    spa: calc("spa"),
    spd: calc("spd"),
    spe: calc("spe"),
  };
}

export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 1;
  return Math.min(MAX_LEVEL, Math.max(1, Math.round(level)));
}

export function clampRank(rank: number): number {
  if (!Number.isFinite(rank)) return 0;
  return Math.min(RANK_MAX, Math.max(0, Math.floor(rank)));
}

export function generateMonUid(now = Date.now(), rand = Math.random): string {
  const prefix = Math.max(0, Math.floor(now)).toString(36).padStart(8, "0");
  const suffix = rand().toString(36).slice(2, 8).padEnd(6, "0");
  return prefix + suffix;
}

export interface CreateMonOptions {
  id: number;
  level?: number;
  shiny?: boolean;
  rank?: number;
  reg?: string;
  where?: string;
  taste?: MonTaste | null;
  now?: number;
  uid?: string;
}

export function createMon(opts: CreateMonOptions): AnyObj {
  const now = opts.now ?? Date.now();
  const level = clampLevel(opts.level ?? 5);
  const rank = clampRank(opts.rank ?? 0);
  const mon: AnyObj = {
    uid: opts.uid ?? generateMonUid(now),
    id: opts.id,
    level,
    xp: 0,
    caughtAt: now,
    shiny: Boolean(opts.shiny),
    reg: opts.reg || regionOfSpeciesId(opts.id),
  };
  if (opts.where) mon.where = opts.where;
  if (rank > 0) mon.rank = rank;
  if (opts.taste) mon.taste = opts.taste;
  return mon;
}

export function addItemToSave(save: AnyObj, itemId: string, deltaQty: number): void {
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

export function addMonToSave(
  save: AnyObj,
  mon: AnyObj,
  opts: { registerDex?: boolean; now?: number } = {},
): void {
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
    const existing = save.dex[idKey] && typeof save.dex[idKey] === "object"
      ? (save.dex[idKey] as AnyObj)
      : { caught: 0, firstAt: opts.now ?? Date.now() };
    existing.caught = (Number(existing.caught) || 0) + 1;
    if (!existing.regs || typeof existing.regs !== "object") existing.regs = {};
    existing.regs[reg] = 1;
    if (mon.shiny) {
      existing.shiny = 1;
      if (existing.n === undefined) existing.n = 0;
      if (!save.seenShiny || typeof save.seenShiny !== "object") save.seenShiny = {};
      save.seenShiny[idKey] = true;
    } else {
      existing.n = 1;
    }
    save.dex[idKey] = existing;
  }
}

export interface MonUpdatePatch {
  level?: number;
  shiny?: boolean;
  rank?: number;
  taste?: MonTaste | null;
}

export function updateMonInSave(save: AnyObj, uid: string, patch: MonUpdatePatch): boolean {
  if (!Array.isArray(save.mons)) return false;
  const mon = (save.mons as AnyObj[]).find((m) => m && m.uid === uid);
  if (!mon) return false;

  if (patch.level !== undefined) {
    const nextLv = clampLevel(patch.level);
    if (mon.level !== nextLv) {
      mon.level = nextLv;
      mon.xp = 0;
      delete mon.hp;
    }
  }

  if (patch.shiny !== undefined) {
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

  if (patch.rank !== undefined) {
    const rk = clampRank(patch.rank);
    if (rk > 0) {
      mon.rank = rk;
    } else {
      delete mon.rank;
    }
    delete mon.hp;
  }

  if (patch.taste !== undefined) {
    if (patch.taste === null) {
      delete mon.taste;
    } else {
      mon.taste = patch.taste;
    }
  }

  return true;
}

export function batchSetMonLevels(save: AnyObj, uids: Iterable<string>, level: number): number {
  const targetSet = new Set(uids);
  let count = 0;
  for (const uid of targetSet) {
    if (updateMonInSave(save, uid, { level })) count++;
  }
  return count;
}

export function inferCurrentRegion(save: AnyObj): string {
  if (typeof save.link?.to === "string" && save.link.to) return save.link.to;
  if (Array.isArray(save.mons) && save.mons.length > 0) {
    const last = save.mons[save.mons.length - 1] as AnyObj | undefined;
    if (typeof last?.reg === "string" && last.reg) return last.reg;
  }
  return "kanto";
}
