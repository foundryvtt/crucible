/**
 * @import CrucibleAction from "../models/action.mjs";
 * @import CrucibleActiveEffect from "../documents/active-effect.mjs";
 * @import CrucibleActor from "../documents/actor.mjs";
 * @import CrucibleItem from "../documents/item.mjs";
 */
import {planPushMovement} from "../canvas/movement.mjs";

/**
 * Test whether an action deploys an item by recording a deployed effect which originates from it.
 * @param {CrucibleAction} action   The action being used
 * @param {CrucibleItem} item       The item which may be deployed
 * @returns {boolean}
 */
export function isDeployingItem(action, item) {
  return action.selfEvents?.all.some(event => event.effects.some(effect => (effect.origin === item.uuid)
    && new Set(effect.system?.properties).has("deployed"))) ?? false;
}

/* -------------------------------------------- */

/**
 * Interrupt an unconfirmed action after its activation cost, or refund that cost when the interruption is reversed.
 * @param {CrucibleAction} action             The action performing the interruption
 * @param {string} messageId                  The chat message ID of the action being interrupted
 * @param {object} [options]
 * @param {boolean} [options.reverse=false]   Undo the interruption instead of applying it
 * @returns {Promise<void>}
 * @throws {Error}                            If the interrupted message is not in the required confirmation state
 */
export async function interruptAction(action, messageId, {reverse=false}={}) {
  const message = game.messages.get(messageId);
  if ( !message ) return;
  const isReversed = !reverse && message.getFlag("crucible", "reversed");
  if ( (message.getFlag("crucible", "confirmed") !== reverse) || isReversed ) {
    const state = isReversed ? "Reversed" : (reverse ? "Unconfirmed" : "Confirmed");
    const errorText = _loc("ACTION.WARNINGS.CannotConfirmTarget", {
      action: action.name,
      change: _loc(`DICE.${reverse ? "Reverse" : "Confirm"}`),
      state: _loc(`ACTION.${state}`)
    });
    ui.notifications.warn(errorText);
    throw new Error(errorText);
  }
  const CrucibleAction = crucible.api.models.CrucibleAction;
  if ( !reverse ) {
    const target = CrucibleAction.fromChatMessage(message);
    target.negate(target.selfEvents.activation);
    await target.updateMessage();
  }
  await CrucibleAction.confirmMessage(message, {reverse});
}

/* -------------------------------------------- */

/**
 * Retarget a prior attack onto another actor, re-evaluating its rolls against that actor's defenses, or reverse the
 * retargeted attack when the retargeting is reversed.
 * @param {CrucibleAction} action             The reaction performing the retargeting
 * @param {string} messageId                  The chat message ID of the attack being retargeted
 * @param {object} options
 * @param {CrucibleActor} options.target      The actor who becomes the target of the attack
 * @param {TokenDocument} [options.token]     The new target's token
 * @param {boolean} [options.reverse=false]   Undo the retargeting instead of applying it
 * @returns {Promise<void>}
 */
export async function retargetAction(action, messageId, {target, token, reverse=false}={}) {
  const CrucibleAction = crucible.api.models.CrucibleAction;

  // Reversal undoes the retargeted attack, while the original attack stays reversed
  if ( reverse ) {
    const retargeted = game.messages.get(action.message?.getFlag("crucible", "rewrittenMessageId"));
    if ( retargeted?.getFlag("crucible", "confirmed") ) await CrucibleAction.confirmMessage(retargeted, {reverse: true});
    return;
  }
  const message = game.messages.get(messageId);
  if ( !message ) return;

  // Reverse the original attack, unapplying it if it was confirmed, then mark it negated (superseded by the rewrite)
  if ( message.getFlag("crucible", "confirmed") ) await CrucibleAction.confirmMessage(message, {reverse: true});
  else await message.setFlag("crucible", "reversed", true);
  const original = CrucibleAction.fromChatMessage(message);
  original.negate();
  await original.updateMessage();

  // Rewrite the event stream onto a clone, re-evaluating attacks against the new target's defenses
  const rewritten = original.clone({}, {message: null, lazy: true});
  rewritten.targets = new Map([[target, {actor: target, token, name: target.name, uuid: target.uuid}]]);
  for ( const event of original.events ) {
    if ( ((event.type === "strike") || (event.type === "spell")) && event.roll ) _retargetAttack(rewritten, event, target);
    else if ( (event.type === "activation") || (event.type === "actorUpdate") ) {
      rewritten.recordEvent({type: event.type, resources: event.resources, actorUpdates: event.actorUpdates,
        itemSnapshots: event.itemSnapshots}, {start: true});
    }
    else {
      const {type, resources, effects} = event;
      rewritten.recordEvent({type, target: (event.target === original.actor) ? original.actor : target, resources,
        effects});
    }
  }

  // Post the rewritten attack as confirmed
  await rewritten.resolveEventStream();
  const rewrittenMessage = await rewritten.toMessage({confirmed: false});
  await CrucibleAction.confirmMessage(rewrittenMessage);
  await action.message.setFlag("crucible", "rewrittenMessageId", rewrittenMessage.id);
}

/* -------------------------------------------- */

/**
 * Re-evaluate an attack event against a new target's Physical Defense and record it on the rewritten action.
 * Preserves the original roll total but recomputes the defense result and damage.
 * @param {CrucibleAction} action             The rewritten action to record events on
 * @param {CrucibleActionEvent} event         The original strike or spell event
 * @param {CrucibleActor} target              The actor who receives the attack
 */
function _retargetAttack(action, event, target) {
  const CrucibleAction = crucible.api.models.CrucibleAction;
  const {GLANCE} = crucible.api.dice.AttackRoll.RESULT_TYPES;
  const roll = Object.create(event.roll); // Shallow copy
  roll.data = foundry.utils.deepClone(event.roll.data);

  // Re-evaluate defense with the new target's physical defense, discarding the original defender's adjustments
  roll.data.dc = target.system.defenses.physical.total;
  roll.data.defenseModifiers = {};
  roll.data.result = target.testDefense("physical", roll);

  // Recompute damage against the new target, or zero it if the attack does not connect
  const dmg = roll.data.damage;
  const connected = roll.data.result >= GLANCE;
  if ( connected ) {
    dmg.overflow = roll.overflow;
    dmg.resistance = target.getResistance(dmg.resource, dmg.type, dmg.restoration);
    dmg.total = CrucibleAction.computeDamage(dmg);
  }
  else dmg.total = 0;
  const effects = connected ? event.effects : [];
  target.callActorHooks("receiveAttack", action, roll);
  action.recordEvent({type: event.type, target, roll, weapon: event.weapon, effects});
}

/* -------------------------------------------- */

/**
 * Iterate over the active effects which apply damage-over-time, or restoration-over-time, to an actor.
 * @param {CrucibleActor} actor               The actor affected by damage-over-time
 * @param {object} [options]                  Options that filter the yielded results
 * @param {string} [options.damageType]         Only consider damage with a specific type
 * @param {boolean} [options.restoration]       Consider restoration instead of harmful damage
 * @param {boolean} [options.removable]         Only consider effects with a finite Removal DC
 * @yields {CrucibleActiveEffect}
 */
export function* iterateDoTEffects(actor, {damageType, restoration=false, removable=false}={}) {
  for ( const effect of actor.effects ) {
    if ( !effect.active || (removable && !Number.isFinite(effect.system.dc)) ) continue;
    const matches = effect.system.dot?.some(d => (!!d.restoration === restoration)
      && (!damageType || (d.damageType === damageType)));
    if ( matches ) yield effect;
  }
}

/* -------------------------------------------- */

/**
 * Find the active damage-over-time effect which would deal an actor the most damage over its remaining duration.
 * Damage is resisted as damage-over-time is at turn start; ties are broken by damage per round.
 * @param {CrucibleActor} actor           The actor affected by damage-over-time
 * @param {object} [options]
 * @param {string} [options.damageType]   Only consider damage with a specific type
 * @returns {CrucibleActiveEffect|null}
 */
export function findWorstDoT(actor, {damageType}={}) {
  let worst = null;
  let worstTotal = 0;
  let worstPerRound = 0;
  for ( const effect of iterateDoTEffects(actor, {damageType}) ) {

    // Damage per round after resistance
    let perRound = 0;
    for ( const dot of effect.system.dot ) {
      if ( dot.restoration || (damageType && (dot.damageType !== damageType)) ) continue;
      perRound += Math.clamp(dot.amount - actor.getResistance(dot.resource, dot.damageType), 0, 2 * dot.amount);
    }
    if ( !perRound ) continue;

    // Total damage over the remaining duration
    const {units, remaining} = effect.duration;
    let rounds = Infinity;
    if ( Number.isFinite(remaining) ) {
      rounds = (units === "rounds") ? remaining
        : game.time.calendar.componentsToTime({[units.slice(0, -1)]: remaining}) / SYSTEM.TIME.roundSeconds;
    }
    const total = perRound * Math.max(rounds, 1);
    if ( (total > worstTotal) || ((total === worstTotal) && (perRound > worstPerRound)) ) {
      worst = effect;
      worstTotal = total;
      worstPerRound = perRound;
    }
  }
  return worst;
}

/* -------------------------------------------- */

/**
 * Format an effect name with parenthetical context, abbreviating each long context entry.
 * @param {string} name                       The base name of the effect
 * @param {...(string|number|null)} context   Context entries, omitting any which are empty
 * @returns {string}
 */
export function formatEffectName(name, ...context) {
  const maxLength = 20;
  const entries = context.filter(c => (c ?? "") !== "").map(c => {
    const entry = String(c);
    return (entry.length > maxLength) ? `${entry.slice(0, maxLength - 3).trimEnd()}...` : entry;
  });
  if ( !entries.length ) return name;
  return _loc("ACTIVE_EFFECT.ContextName", {effect: name, context: entries.join(", ")});
}

/* -------------------------------------------- */

/**
 * Allow a restorative rune in an actor's grimoire to be cast either to restore or to deal its damage type.
 * @param {object} grimoire     The grimoire of the actor being prepared
 * @param {string} rune         The restorative rune
 */
export function applyRuneDamageChoice(grimoire, rune) {
  const component = grimoire.runes.get(rune);
  if ( !component ) return;
  grimoire.runes.set(rune, component.clone({damageTypes: [component.damageType, "restoration"]}, {once: true}));
}


/* -------------------------------------------- */

/**
 * Modify a rune in an actor's grimoire so that it scales with the provided ability.
 * @param {object} grimoire     The grimoire of the actor being prepared
 * @param {string} rune         The rune to change the scaling of
 * @param {string} scaling      The ability the rune should newly scale with
 */
export function applyRuneScalingChange(grimoire, rune, scaling) {
  const component = grimoire.runes.get(rune);
  if ( !component ) return;
  grimoire.runes.set(rune, component.clone({scaling}, {once: true}));
}

/* -------------------------------------------- */

/**
 * Modify a gesture in an actor's grimoire with the provided changes.
 * @param {object} grimoire     The grimoire of the actor being prepared
 * @param {string} gesture      The gesture to change
 * @param {object} changes      Partial gesture data to apply
 */
export function applyGestureChange(grimoire, gesture, changes) {
  const component = grimoire.gestures.get(gesture);
  if ( !component ) return;
  grimoire.gestures.set(gesture, component.clone(changes, {once: true}));
}

/* -------------------------------------------- */

/**
 * Record a forced movement which pushes a target away from, or pulls it toward, a point.
 * @param {CrucibleAction} action     The action performing the forced movement
 * @param {CrucibleActor} target      The targeted actor to displace
 * @param {Point} fromPoint           The point to push away from or pull toward
 * @param {number} distanceFeet       Signed distance in feet; positive pushes, negative pulls
 * @returns {Promise<void>}
 */
export async function recordPushMovement(action, target, fromPoint, distanceFeet) {
  const targetToken = action.targets.get(target)?.token?.object;
  if ( !targetToken ) return;
  const sourceToken = action.token?.object;
  const minGap = sourceToken ? (sourceToken.w + targetToken.w) / 2 : 0; // A pull stops base-to-base with the source
  const plan = await planPushMovement(fromPoint, targetToken, distanceFeet, {minGap});
  if ( !plan ) return;
  const {x, y, elevation} = plan.origin;
  action.recordEvent({type: "movement", target, movement: {id: plan.id, origin: {x, y, elevation}}});
}
