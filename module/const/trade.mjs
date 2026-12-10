/** @import CrucibleActor from "../documents/actor.mjs" */

/**
 * The range of a merchant's breadth of selection after restocking, as a factor of its stock rule counts.
 * @type {{min: number, max: number}}
 */
export const STOCK_BREADTH = Object.freeze({min: 0.55, max: 1.15});

/**
 * Melee weapon categories stocked by a weaponsmith.
 * @type {string[]}
 */
const MELEE_WEAPONS = ["weapon.simple1", "weapon.simple2", "weapon.light1", "weapon.light2", "weapon.balanced1",
  "weapon.balanced2", "weapon.unarmed"];

/**
 * Stock rules for a weaponsmith: plain baseline weapons punctuated by a few noteworthy pieces.
 * @param {CrucibleActor} actor             The merchant
 * @param {function(): number} random       A seeded source of random numbers in [0, 1)
 * @returns {object[]}
 */
export function weaponsmith(actor, random) {
  const level = actor.system.advancement.threatLevel;
  let quality = ["fine", "superior"];
  if ( level < 4 ) quality = ["standard"];
  else if ( level < 6 ) quality = ["standard", "fine"];
  else if ( level < 8 ) quality = ["fine"];
  return scaleStockBreadth(random, [
    {count: 12, itemTypes: MELEE_WEAPONS, quality, broken: false, enchanted: false},
    {count: 6, itemTypes: MELEE_WEAPONS, price: {min: 300 * level, max: 1200 * level}},
    {count: 2, itemTypes: MELEE_WEAPONS, price: {min: 1200 * level, max: 4000 * level}}
  ]);
}

/**
 * Scale the counts of stock rules by a random breadth of selection.
 * @param {function(): number} random       A seeded source of random numbers in [0, 1)
 * @param {object[]} rules                  Stock rules
 * @returns {object[]}
 */
function scaleStockBreadth(random, rules) {
  const breadth = STOCK_BREADTH.min + ((STOCK_BREADTH.max - STOCK_BREADTH.min) * random());
  return rules.map(rule => ({...rule, count: Math.floor((rule.count * breadth) + random())}));
}
