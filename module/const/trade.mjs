/** @import CrucibleActor from "../documents/actor.mjs" */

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
  const wares = {itemTypes: ["weapon"], craft: "smithing"};
  return [
    {...wares, count: 12, quality, broken: false, enchanted: false},
    {...wares, count: 6, price: {min: 300 * level, max: 1200 * level}},
    {...wares, count: 2, price: {min: 1200 * level, max: 4000 * level}}
  ];
}
