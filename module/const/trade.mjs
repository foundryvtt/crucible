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

/* -------------------------------------------- */

/**
 * Stock rules for an alchemist: alchemical consumables, kept in depth since identical draws stack.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function alchemist(actor) {
  const level = actor.system.advancement.threatLevel;
  const wares = {itemTypes: ["consumable"], craft: "alchemy", broken: false};
  return [
    {...wares, count: 12, quality: getBaselineQuality(level), price: {max: 800 * level}},
    {...wares, count: 3, price: {min: 800 * level, max: 4000 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for an arcanist: talismans, which are costly enough that fewer are kept on hand, and a few scrolls.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function arcanist(actor) {
  const level = actor.system.advancement.threatLevel;
  const wares = {itemTypes: ["weapon.talisman1", "weapon.talisman2"], craft: "jewelcraft"};
  return [
    {...wares, count: 6, quality: getBaselineQuality(level), broken: false, enchanted: false},
    {...wares, count: 4, price: {min: 300 * level, max: 1200 * level}},
    {...wares, count: 2, price: {min: 1200 * level, max: 4000 * level}},
    {itemTypes: ["consumable.scroll"], count: 2, price: {max: 1500 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for an armorer: plain armor capped by price, so the heaviest suits appear only at higher levels.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function armorer(actor) {
  const level = actor.system.advancement.threatLevel;
  const wares = {itemTypes: ["armor", "accessory", "tool"], craft: "smithing"};
  return [
    {...wares, count: 6, quality: getBaselineQuality(level), broken: false, enchanted: false,
      price: {max: 1500 * level}},
    {...wares, count: 3, price: {min: 1500 * level, max: 4000 * level}},
    {...wares, count: 1, price: {min: 4000 * level, max: 8000 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for a bowyer: anything of wood, chiefly bows, staves and light shields.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function bowyer(actor) {
  const level = actor.system.advancement.threatLevel;
  const wares = {itemTypes: PHYSICAL_TYPES, craft: "fletching"};
  return [
    {...wares, count: 10, quality: getBaselineQuality(level), broken: false, enchanted: false},
    {...wares, count: 5, price: {min: 300 * level, max: 1200 * level}},
    {...wares, count: 2, price: {min: 1200 * level, max: 4000 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for a general goods merchant: a breadth of cheap sundries, its staples in deep stacks, smaller stacks of
 * finer consumables, plain tools which no Trade Skill makes, and a few unpredictable oddities.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function general(actor) {
  const level = actor.system.advancement.threatLevel;
  const baseline = {quality: getBaselineQuality(level), broken: false, enchanted: false};
  const stack = {stackable: true, price: {min: 20 + (5 * level), max: 50 + (10 * level)}};
  return [
    {...baseline, itemTypes: ["consumable", "loot"], count: 18, price: {max: 100 * level}},
    ...GENERAL_STAPLES.map(id => ({...baseline, ...stack, identifiers: [id], count: 2})), // Never fewer than one
    {...baseline, ...stack, itemTypes: ["consumable"], quality: getBaselineQuality(level * 2), count: 3},
    {...baseline, itemTypes: ["tool"], craft: "", count: 4, price: {max: 1500 * level}},
    {itemTypes: PHYSICAL_TYPES, count: 4, price: {max: 3000 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for a jeweler: inexpensive plain settings, with most of the value in enchanted pieces.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function jeweler(actor) {
  const level = actor.system.advancement.threatLevel;
  const wares = {itemTypes: ["accessory", "consumable", "tool"], craft: "jewelcraft"};
  return [
    {...wares, count: 8, quality: getBaselineQuality(level), broken: false, enchanted: false},
    {...wares, count: 8, price: {min: 200 * level, max: 1000 * level}},
    {...wares, count: 3, price: {min: 1000 * level, max: 3000 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for a tailor: anything of cloth or leather, from clothing to hide armor.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function tailor(actor) {
  const level = actor.system.advancement.threatLevel;
  const wares = {itemTypes: PHYSICAL_TYPES, craft: "tailoring"};
  return [
    {...wares, count: 12, quality: getBaselineQuality(level), broken: false, enchanted: false},
    {...wares, count: 6, price: {min: 200 * level, max: 1000 * level}},
    {...wares, count: 2, price: {min: 1000 * level, max: 3000 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * Stock rules for a weaponsmith: plain baseline weapons punctuated by a few noteworthy pieces.
 * @param {CrucibleActor} actor             The merchant
 * @returns {object[]}
 */
export function weaponsmith(actor) {
  const level = actor.system.advancement.threatLevel;
  const wares = {itemTypes: ["weapon"], craft: "smithing"};
  return [
    {...wares, count: 12, quality: getBaselineQuality(level), broken: false, enchanted: false},
    {...wares, count: 6, price: {min: 300 * level, max: 1200 * level}},
    {...wares, count: 2, price: {min: 1200 * level, max: 4000 * level}}
  ];
}

/* -------------------------------------------- */

/**
 * The quality tiers of a merchant's plain baseline stock, which improve with its level.
 * @param {number} level                    The merchant's threat level
 * @returns {string[]}
 */
function getBaselineQuality(level) {
  if ( level < 4 ) return ["standard"];
  if ( level < 6 ) return ["standard", "fine"];
  if ( level < 8 ) return ["fine"];
  return ["fine", "superior"];
}
