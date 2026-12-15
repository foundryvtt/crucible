import {LEVELS} from "./actor.mjs";
import {QUALITY_TIERS} from "./items.mjs";
import {TRADE} from "./system.mjs";

/** @import CrucibleActor from "../documents/actor.mjs" */

/**
 * Every physical item type, for merchants who stock anything their craft produces.
 * @type {string[]}
 */
const PHYSICAL_TYPES = ["accessory", "armor", "consumable", "loot", "tool", "weapon"];

/**
 * The identifiers of the supplies which gameplay needs, which a general goods merchant always stocks in depth.
 * @type {string[]}
 */
const GENERAL_STAPLES = ["rations", "torch", "lanternOil"];

/**
 * The merchant stock presets provided by the system, the defaults of `crucible.CONFIG.trade.presets`.
 * @type {Readonly<Record<string, {label: string, rules: function(CrucibleActor): object[]}>>}
 */
export const MERCHANT_PRESETS = Object.freeze({
  alchemist: {label: "TRADE.PRESETS.Alchemist", rules: alchemist},
  arcanist: {label: "TRADE.PRESETS.Arcanist", rules: arcanist},
  armorer: {label: "TRADE.PRESETS.Armorer", rules: armorer},
  bowyer: {label: "TRADE.PRESETS.Bowyer", rules: bowyer},
  general: {label: "TRADE.PRESETS.General", rules: general},
  jeweler: {label: "TRADE.PRESETS.Jeweler", rules: jeweler},
  tailor: {label: "TRADE.PRESETS.Tailor", rules: tailor},
  weaponsmith: {label: "TRADE.PRESETS.Weaponsmith", rules: weaponsmith}
});

/* -------------------------------------------- */

/**
 * The expected wealth in copper of a character at the start of a level, per the Wealth Progression rules.
 * A threat level below 1 scales the starting wealth of 25 gp, and levels beyond 18 count as 18.
 * @param {number} threatLevel      The level, or a fractional threat level below 1
 * @returns {number}
 */
export function getExpectedWealth(threatLevel) {
  if ( threatLevel < 1 ) return Math.round(2500 * threatLevel);
  const milestones = LEVELS[Math.min(Math.floor(threatLevel), 18)].milestones.start;
  return 100 * (25 + (5 * milestones * (milestones + 1)));
}

/* -------------------------------------------- */

/**
 * Stock rules for an alchemist: alchemical consumables, kept in depth since identical draws stack.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function alchemist(actor) {
  const {wealth} = getMerchantScale(actor);
  return configureTypicalStock(actor, {itemTypes: ["consumable"], craft: "alchemy"}, 16,
    {baselinePrice: 0.08 * wealth});
}

/* -------------------------------------------- */

/**
 * Stock rules for an arcanist: talismans, which are costly enough that fewer are kept on hand, and a few scrolls.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function arcanist(actor) {
  const {wealth} = getMerchantScale(actor);
  return [
    ...configureTypicalStock(actor, {itemTypes: ["weapon.talisman1", "weapon.talisman2"], craft: "jewelcraft"}, 12),
    {itemTypes: ["consumable.scroll"], count: 2, price: {max: 0.15 * wealth}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for an armorer: armor whose plain suits are capped by price, so the heaviest appear only at higher
 * levels.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function armorer(actor) {
  const {wealth} = getMerchantScale(actor);
  return configureTypicalStock(actor, {itemTypes: ["armor", "accessory", "tool"], craft: "smithing"}, 10,
    {baselinePrice: 0.15 * wealth});
}

/* -------------------------------------------- */

/**
 * Stock rules for a bowyer: anything of wood, chiefly bows, staves and light shields.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function bowyer(actor) {
  return configureTypicalStock(actor, {itemTypes: PHYSICAL_TYPES, craft: "fletching"}, 20);
}

/* -------------------------------------------- */

/**
 * Stock rules for a general goods merchant: a breadth of cheap sundries, its staples in deep stacks, smaller stacks of
 * finer consumables, plain tools which no Trade Skill makes, and a splash of anything.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function general(actor) {
  const {level, wealth} = getMerchantScale(actor);
  const baseline = {quality: getBaselineQuality(level), broken: false, enchanted: false};
  const finer = getBaselineQuality(level * 2);
  return [
    {...baseline, itemTypes: ["consumable", "loot"], count: 18, price: {max: 0.01 * wealth}},
    ...GENERAL_STAPLES.map(id => ({...baseline, ...getStack(level, baseline.quality), identifiers: [id],
      count: 2})), // Never fewer than one
    {...baseline, ...getStack(level, finer), itemTypes: ["consumable"], count: 3},
    {...baseline, itemTypes: ["tool"], craft: "", count: 4, price: {max: 0.15 * wealth}},
    {itemTypes: PHYSICAL_TYPES, count: 3, price: getChaosPrice(wealth)}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for a jeweler: inexpensive plain settings, with most of the value in enchanted pieces.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function jeweler(actor) {
  return configureTypicalStock(actor, {itemTypes: ["accessory", "consumable", "tool"], craft: "jewelcraft"}, 20);
}

/* -------------------------------------------- */

/**
 * Stock rules for a tailor: anything of cloth or leather, from clothing to hide armor.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function tailor(actor) {
  return configureTypicalStock(actor, {itemTypes: PHYSICAL_TYPES, craft: "tailoring"}, 20);
}

/* -------------------------------------------- */

/**
 * Stock rules for a weaponsmith: plain baseline weapons punctuated by a few noteworthy pieces.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
function weaponsmith(actor) {
  return configureTypicalStock(actor, {itemTypes: ["weapon"], craft: "smithing"}, 20);
}

/* -------------------------------------------- */

/**
 * Stock rules for a typical merchant's stock: half plain baseline wares, three tenths a step up in rarity, a tenth
 * exceptional at two steps up, and a tenth of chaos which alone may be broken.
 * @param {CrucibleActor} actor             The merchant
 * @param {object} wares                    Rule fields which select the wares the merchant deals in
 * @param {number} count                    The number of items in a full stock
 * @param {object} [options]
 * @param {number} [options.baselinePrice]  A price cap for baseline wares
 * @returns {object[]}
 */
function configureTypicalStock(actor, wares, count, {baselinePrice}={}) {
  const {level, wealth} = getMerchantScale(actor);
  const quality = getBaselineQuality(level);
  const rarity = getBaselineRarity(quality);
  const baseline = {...wares, count: 0.5 * count, quality, broken: false, enchanted: false};
  if ( baselinePrice ) baseline.price = {max: baselinePrice};
  return [
    baseline,
    {...wares, count: 0.3 * count, rarity: {min: rarity + 1, max: rarity + 2}, broken: false},
    {...wares, count: 0.1 * count, rarity: {min: rarity + 3, max: rarity + 4}, broken: false},
    {...wares, count: 0.1 * count, price: getChaosPrice(wealth)}
  ];
}

/* -------------------------------------------- */

/**
 * The quality tiers of a merchant's plain baseline stock, which improve with its level through nine grades.
 * @param {number} level                    The merchant's threat level
 * @returns {string[]}
 */
function getBaselineQuality(level) {
  if ( level < 0.5 ) return ["shoddy"];
  if ( level < 1 ) return ["shoddy", "standard"];
  if ( level < 3 ) return ["standard"];
  if ( level < 6 ) return ["standard", "fine"];
  if ( level < 8 ) return ["fine"];
  if ( level < 12 ) return ["fine", "superior"];
  if ( level < 14 ) return ["superior"];
  if ( level < 18 ) return ["superior", "masterwork"];
  return ["masterwork"];
}

/* -------------------------------------------- */

/**
 * The overall rarity of a merchant's baseline stock, the mean rarity of its quality tiers rounded down.
 * @param {string[]} quality                The quality tiers of the baseline stock
 * @returns {number}
 */
function getBaselineRarity(quality) {
  return Math.floor(quality.reduce((total, q) => total + QUALITY_TIERS[q].rarity, 0) / quality.length);
}

/* -------------------------------------------- */

/**
 * The price range of a merchant's chaos pass, centred on the least coin it holds after a restock.
 * @param {number} wealth                   The merchant's expected wealth in copper
 * @returns {{min: number, max: number}}
 */
function getChaosPrice(wealth) {
  const purse = TRADE.coinShare * wealth;
  return {min: 0.5 * purse, max: 1.5 * purse};
}

/* -------------------------------------------- */

/**
 * The scale of a merchant's stock: its threat level, and the expected wealth in copper of a character of that level.
 * @param {CrucibleActor} actor             The merchant
 * @returns {{level: number, wealth: number}}
 */
function getMerchantScale(actor) {
  const level = actor.system.advancement.threatLevel;
  return {level, wealth: getExpectedWealth(level)};
}

/* -------------------------------------------- */

/**
 * Stack rules for consumables drawn at the best of some quality tiers, valued so that a stack holds about as many units
 * at any quality.
 * @param {number} level                    The merchant's threat level
 * @param {string[]} quality                The quality tiers of the stock pass
 * @returns {{stackable: true, quality: string[], price: {min: number, max: number}}}
 */
function getStack(level, quality) {
  const best = quality.at(-1);
  const {computePrice} = crucible.api.models.CruciblePhysicalItem;
  const rarity = QUALITY_TIERS[best].rarity;
  return {stackable: true, quality: [best], price: {
    min: computePrice(20 + (5 * level), rarity),
    max: computePrice(50 + (10 * level), rarity)
  }};
}
