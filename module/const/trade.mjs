/** @import CrucibleActor from "../documents/actor.mjs" */

/**
 * Every physical item type, for merchants who stock anything their craft produces.
 * @type {string[]}
 */
const PHYSICAL_TYPES = ["accessory", "armor", "consumable", "loot", "tool", "weapon"];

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
