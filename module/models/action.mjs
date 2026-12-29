import StandardCheck from "../dice/standard-check.mjs";
import ActionUseDialog from "../dice/action-use-dialog.mjs";
import CrucibleActionConfig from "../applications/config/action-config.mjs";
import CrucibleChatMessage from "../documents/chat-message.mjs";
import {resolveReferences} from "../enrichers.mjs";

/**
 * @import {DataModelConstructionContext} from "@common/abstract/_types.mjs"
 * @import {CrucibleItemSnapshot} from "../documents/item.mjs"
 * @import {ScrollingTextEvent} from "../documents/actor.mjs"
 */

/**
 * @typedef ActionContext
 * @property {string} label                 A string label providing context info
 * @property {string} icon                  A font awesome icon used to annotate the context
 * @property {Record<string, string>} tags  A record of tags which describe the context
 */

/**
 * @typedef ActionRange
 * @property {number} [minimum]             A minimum distance in feet at which the action may be used
 * @property {number} [maximum]             A maximum distance in feet at which the action may be used
 * @property {boolean} weapon               Enforce the maximum range of the used weapon
 * @property {"none"|"melee"|"ranged"} category  How the action reaches its targets, "none" without external targets.
 *                                          Inferred at the end of preparation; an action may override it in configure.
 */

/**
 * @typedef ActionTarget
 * @property {string} type                  The type of target for the action in ACTION.TARGET_TYPES
 * @property {number} [number]              The number of targets affected or size of target template
 * @property {number} [distance]            The allowed distance between the actor and the target(s)
 * @property {number} [limit]               Limit the effect to a certain number of targets.
 * @property {number} [scope]               The scope of creatures affected by an action
 * @property {boolean} isAttack             Is the action hostile toward its targets?
 *                                          Inferred at the end of preparation; an action may override it in configure.
 * @property {boolean} emanates             Does the target area emanate from the actor, reaching as far as its size?
 *                                          Derived from the target type at the end of preparation.
 */

/**
 * @typedef ActionChoice
 * @property {string} name               The name of this choice
 * @property {string} label              The label to show for this choice in the action use dialog
 * @property {string} value              The current value of this choice
 * @property {{id: string, label: string, disabled?: boolean}[]} choices  The options available for this choice
 * @property {string} [hint]             The hint to show for this choice in the action use dialog
 */

/**
 * @typedef ActionUsage
 * @property {object} actorStatus           Actor status updates applied when the action is confirmed
 * @property {object} actorUpdates          Other non-status actor data updates applied when this action is confirmed
 * @property {object} actorFlags            Actor flag updates applied when this action is used (not confirmed)
 * @property {Record<string, DiceBoon>} boons  Boons applied to this action
 * @property {Record<string, DiceBoon>} banes  Banes applied to this action
 * @property {DiceCheckBonuses} bonuses     Roll bonuses applied to this action
 * @property {ActionContext} context        Action usage context
 * @property {Record<string, string|false>} focusBlock  Per-action Focus block overrides, keyed by reason, which
 *   supersede the actor's prepared availability. Provide a string localization key for a blocking reason, or false.
 * @property {boolean} hasDice              Does this action involve the rolling a dice check?
 * @property {ActionMovementUsage} movement  Movement planning constraints configured by this action
 * @property {ActionRegionUsage} region     Overrides applied to a RegionDocument placed by this action
 * @property {Record<string, Record<string, boolean|null>>} requireActorStatus  Rules for each status id, keyed by
 *   source. The actor must (true) or must not (false) have the status, unless any source waives the rule (null).
 * @property {Record<string, Record<string, boolean|null>>} requireTargetStatus  The equivalent rules for each target,
 *   as the acting creature perceives it.
 * @property {ActionRestUsage} rest         Configuration for an action used as part of a Rest
 * @property {boolean} restoration          Default {@link AttackRollData#restoration} seeding this action's rolls
 * @property {ActionChoice[]} [additionalChoices] Additional choices selectable via dropdown in the action use dialog
 * @property {boolean} [allowFlanking]      Force flanking boons on or off, overriding the melee-attack default
 * @property {number} [availableHands]      How many hands does the actor this action is on have available?
 * @property {string} [messageMode]         A message visibility mode to apply to the chat message
 * @property {string} [defenseType]         A special defense type being targeted
 * @property {string} [skillId]             A skill ID that is being used
 * @property {CrucibleItem} [weapon]        A specific weapon item being used, or which must be used, by this action
 * @property {CrucibleItem} [consumable]    A specific consumable item being used
 * @property {number} [consumeUses=1]       Uses of the consumable item expended by this action
 * @property {string} [maintainedEffectId]  The ActiveEffect maintained by this action, otherwise the first one due
 * @property {boolean} [selfTarget]         Default to self-target if no other targets are selected
 * @property {Record<string, -1|0|1>} [resourceConstraints]  Directional limits on the acting actor's own resources,
 *   honored during event-stream resolution (a delta opposing the sign is dropped)
 * @property {ActionSummonConfiguration[]} [summons]  Creatures summoned by this action
 * @property {CrucibleAction} [targetAction]  An action being "responded" to by this action
 */

/**
 * @typedef ActionRegionUsage
 * @property {ColorSource} [color]          Region color, defaulting to the color of the User who placed it
 * @property {{bottom?: number, top?: number}} [elevation]  Vertical span, defaulting to that of the acting Token.
 *                                          When set, a placed region does not rest upon the surface beneath it.
 * @property {boolean} [wallRestriction=true]  Should the region's area be constrained by walls?
 */

/**
 * @typedef ActionRestUsage
 * @property {number} [hours]               Additional hours of world time the rest action takes
 */

/**
 * @typedef ActionMovementUsage
 * @property {string} [action]              Force all waypoints in the planned path to use a specific movement action
 * @property {string[]} [excludeTokens]     Specific token ids exempt from this action's movement collision
 * @property {(token: Token) => boolean} [excludeTokenTest]  A predicate marking tokens exempt from this action's
 *                                          movement collision, evaluated lazily on near-path candidates (e.g. by Size)
 * @property {number} [strength]            This movement's strength from {@link MOVEMENT_STRENGTHS}; it passes through
 *                                          any blocker whose blockerStrength it strictly exceeds (default NONE)
 * @property {boolean} [direct=true]        Require the planned path to be a single direct segment with no intermediate
 *                                          waypoints. Otherwise, a multi-segment path is allowed. (default true)
 * @property {object} [constrainOptions]    Movement constraint options passed to `Token#planMovement`
 * @property {object} [measureOptions]      Measurement options (e.g. `overrideCost`) for the planned movement path
 * @property {boolean} [ignoreRestrained]   Allow the movement while the actor is Restrained
 * @property {"none"|"path"|"destination"|"both"} [targeting="both"]  Which creatures the movement targets: those whose
 *                                          space the path enters, those within reach of the final waypoint, or both
 */

/**
 * @typedef CrucibleActionMovement
 * The normalized movement data attached to a movement-tagged CrucibleAction.
 * Both the planned movement (from ActionUseDialog) and the reactive movement (from Actor#useMove) conform to this shape.
 * The waypoints array never includes the origin; it contains only the steps taken after the starting position.
 * @property {string} [id]                  The movement plan ID
 * @property {TokenPosition} origin         The starting position of the movement
 * @property {TokenMovementWaypoint[]} waypoints  The movement path steps, not including the origin
 * @property {number} [cost]                The measured cost of the path in feet
 * @property {object} [plan]                The resolved result of Token#planMovement, present when movement was planned
 *                                          via ActionUseDialog.
 * @property {TokenMovementOperation} [operation]  The TokenMovementOperation provided to Actor#useMove, present when
 *                                                 movement was actualized via a drag event
 */

/**
 * @typedef ActionSummonConfiguration
 * @property {string} actorUuid
 * @property {object} [tokenData={}]
 * @property {boolean} [combatant=true]
 * @property {number} [initiative=1]
 * @property {boolean} [permanent=true]     Is this summoned creature permanent until killed? Otherwise, a corresponding
 *                                          active effect must exist to track its duration.
 * @property {string} [scene]               The id of the Scene summoned into, by default the acting Token's or viewed
 */

/**
 * @typedef ActionCost
 * @property {number} action                The cost in action points
 * @property {number} focus                 The cost in focus points
 * @property {number} heroism               The cost in heroism points
 * @property {number} [hands=0]             A number of free hands required
 * @property {boolean} [weapon]             Is the equipped weapon's action point cost added to this action's cost?
 */

/**
 * @typedef CrucibleTag
 * @property {string} label
 * @property {string} [cssClasses]
 * @property {boolean} [unmet]
 * @property {Color} [color]
 */

/**
 * @typedef ActionTags
 * @property {Record<string, string|CrucibleTag>} activation
 * @property {Record<string, string>} action
 * @property {Record<string, string>} context
 */

/**
 * @typedef ActionEffect
 * @property {string} name
 * @property {number} scope
 * @property {string[]} statuses
 * @property {object[]} changes
 * @property {EffectDurationData} duration
 * @property {{type: string, all: boolean}} result
 * @property {object} system
 */

/**
 * A single resource change recorded on a {@link CrucibleActionEvent}.
 * @typedef ActionResourceDelta
 * @property {string} resource          The resource identifier in {@link SYSTEM.RESOURCES}
 * @property {number} delta             The signed change to the resource pool (negative for damage or cost)
 * @property {boolean} [restoration]    Whether this change is restorative (healing) rather than damage
 * @property {string} [damageType]      The damage type responsible for this change, if any (see GH #1204)
 */

/**
 * @typedef {("activation"|"strike"|"spell"|"check"|"summon"|"effect"|"actorUpdate"|"movement"|"other")
 *   } CrucibleActionEventType
 * The type of event in an action's timeline.
 * - "activation": The initial resource cost of performing the action, targeting the acting actor.
 * - "strike": A weapon attack roll against a target.
 * - "spell": A spell effect roll against a target.
 * - "check": A non-attack dice check (e.g. a skill roll).
 * - "summon": A creature summoned as part of the action.
 * - "effect": Active effects applied to a target, not yet attributed to a specific roll.
 * - "actorUpdate": Data updates applied to a target actor (e.g. status flags, item drops from disarm).
 * - "movement": A planned token movement enacted at confirm time. At most one per actor.
 * - "other": A resource change not attributable to a specific roll (e.g. hook-contributed bonuses).
 */

/* -------------------------------------------- */

/**
 * An individual event in an action's timeline.
 * Events comprise a chronological stream of history for what happened during the action across all targets.
 */
class CrucibleActionEvent {
  /**
   * @param {object} data                           Event data
   * @param {CrucibleActionEventType} [data.type="other"]  The event type
   * @param {CrucibleActor} data.target             The target Actor for this event
   * @param {Roll} [data.roll=null]                 The Roll instance
   * @param {CrucibleItemSnapshot} [data.weapon]    Weapon snapshot, present for strike-type events
   * @param {{id: string, origin: TokenPosition}} [data.movement]  Movement id and pre-move origin, for movement events
   * @param {ActionSummonConfiguration} [data.summon]  Summon configuration, present for summon-type events
   * @param {object} [data.actorUpdates]            Data updates to apply to the target actor
   * @param {CrucibleItemSnapshot[]} [data.itemSnapshots]  Pre-action item state for reversal
   * @param {ActionResourceDelta[]} [data.resources=[]]  Resource changes incurred or imposed by this event
   * @param {ActionEffect[]} [data.effects=[]]      Effect changes manifested by this event
   * @param {object[]} [data.statusText]            Status text to display above the target
   * @param {boolean} [data.isCriticalSuccess]      Did this event produce a critical hit?
   * @param {boolean} [data.isCriticalFailure]      Did this event produce a critical miss?
   * @param {boolean} [data.negated=false]          Is this event negated (skipped at resolution/application)?
   * @param {CrucibleAction} action                 The parent action that owns this event
   */
  constructor(data, action) {
    this.type = data.type ?? "other";
    this.target = data.target ?? action.actor;
    this.roll = data.roll ?? null;
    this.resources = data.resources ?? [];
    this.effects = data.effects ?? [];
    this.negated = data.negated ?? false;
    if ( data.weapon ) this.weapon = data.weapon;
    if ( data.movement ) this.movement = data.movement;
    if ( data.summon ) this.summon = data.summon;
    if ( data.actorUpdates ) this.actorUpdates = data.actorUpdates;
    if ( data.itemSnapshots ) this.itemSnapshots = data.itemSnapshots;
    if ( data.statusText ) this.statusText = data.statusText;
    if ( data.isCriticalSuccess ) this.isCriticalSuccess = data.isCriticalSuccess;
    if ( data.isCriticalFailure ) this.isCriticalFailure = data.isCriticalFailure;
    this.#action = action;
  }

  /* -------------------------------------------- */

  /**
   * The parent action.
   * @type {CrucibleAction}
   */
  #action;

  /**
   * Cached reconstructed weapon Item.
   * @type {CrucibleItem|undefined}
   */
  #weaponItem;

  /* -------------------------------------------- */

  /**
   * Aggregate resource deltas keyed by resource name.
   * @type {Record<string, number>}
   */
  get resourceTotals() {
    if ( this.negated ) return {};
    return this.resources.reduce((totals, {resource, delta}) => {
      totals[resource] ??= 0;
      totals[resource] += delta;
      return totals;
    }, {});
  }

  /* -------------------------------------------- */

  /**
   * Does this event intend to deal health damage?
   * For roll events, checks whether the roll produced damage data targeting health, even if resisted to zero.
   * For non-roll events, checks whether a negative health delta exists in resources.
   * @type {boolean}
   */
  get damagesHealth() {
    const d = this.roll?.data.damage;
    if ( this.roll?.hasDamage ) return !d.restoration && ((d.resource ?? "health") === "health");
    return this.resources.some(r => (r.resource === "health") && (r.delta < 0));
  }

  /**
   * Does this event intend to deal morale damage?
   * @type {boolean}
   */
  get damagesMorale() {
    const d = this.roll?.data.damage;
    if ( this.roll?.hasDamage ) return !d.restoration && ((d.resource ?? "health") === "morale");
    return this.resources.some(r => (r.resource === "morale") && (r.delta < 0));
  }

  /**
   * Does this event intend to deal any damage (health or morale)?
   * @type {boolean}
   */
  get isDamage() {
    const d = this.roll?.data.damage;
    if ( this.roll?.hasDamage ) return !d.restoration;
    return this.resources.some(r => ((r.resource === "health") || (r.resource === "morale")) && (r.delta < 0));
  }

  /**
   * Does this event intend to restore health?
   * @type {boolean}
   */
  get healsHealth() {
    const d = this.roll?.data.damage;
    if ( this.roll?.hasDamage ) return d.restoration && ((d.resource ?? "health") === "health");
    return this.resources.some(r => (r.resource === "health") && (r.delta > 0));
  }

  /**
   * Does this event intend to restore morale?
   * @type {boolean}
   */
  get healsMorale() {
    const d = this.roll?.data.damage;
    if ( this.roll?.hasDamage ) return d.restoration && ((d.resource ?? "health") === "morale");
    return this.resources.some(r => (r.resource === "morale") && (r.delta > 0));
  }

  /**
   * Does this event intend to restore any resource (health or morale)?
   * @type {boolean}
   */
  get isHealing() {
    const d = this.roll?.data.damage;
    if ( this.roll?.hasDamage ) return !!d.restoration;
    return this.resources.some(r => ((r.resource === "health") || (r.resource === "morale")) && (r.delta > 0));
  }

  /* -------------------------------------------- */

  /**
   * Reconstructed weapon Item with point-in-time state from the weapon snapshot.
   * The live Item is cloned and the saved stateful fields are applied via updateSource.
   * @type {CrucibleItem|undefined}
   */
  get weaponItem() {
    if ( !this.weapon ) return undefined;
    if ( this.#weaponItem ) return this.#weaponItem;
    const source = this.#action.actor.items.get(this.weapon._id);
    if ( !source ) return undefined;
    const clone = source.clone({}, {keepId: true});
    clone.system.updateSource(this.weapon.system);
    return this.#weaponItem = clone;
  }

  /* -------------------------------------------- */

  /**
   * Serialize this event for inclusion in chat message flags.
   * Converts live document references to UUIDs and Roll instances to message-level roll indices.
   * @returns {object}
   */
  toObject() {
    const obj = {type: this.type, target: this.target.uuid, resources: this.resources, effects: this.effects};
    if ( this.roll ) obj.rollIndex = this.roll.data.index;
    if ( this.weapon ) obj.weapon = this.weapon;
    if ( this.movement ) obj.movement = this.movement;
    if ( this.summon ) obj.summon = this.summon;
    if ( this.actorUpdates ) obj.actorUpdates = this.actorUpdates;
    if ( this.itemSnapshots ) obj.itemSnapshots = this.itemSnapshots;
    if ( this.statusText ) obj.statusText = this.statusText;
    if ( this.isCriticalSuccess ) obj.isCriticalSuccess = this.isCriticalSuccess;
    if ( this.isCriticalFailure ) obj.isCriticalFailure = this.isCriticalFailure;
    if ( this.negated ) obj.negated = true;
    for ( const effect of obj.effects ) {
      if ( !effect.system ) continue;
      for ( const setKey of ["lights", "regions", "summons"] ) {
        if ( setKey in effect.system ) effect.system[setKey] = Array.from(effect.system[setKey]);
      }
    }
    return obj;
  }

  /* -------------------------------------------- */

  /**
   * Reconstruct an event from serialized chat message data.
   * @param {object} data                 Serialized event data from flags.crucible.events
   * @param {CrucibleAction} action       The parent action
   * @param {ChatMessage} message         The ChatMessage containing roll instances
   * @returns {CrucibleActionEvent}
   */
  static fromObject(data, action, message) {
    const {target: targetUuid, rollIndex, ...eventData} = data;
    eventData.target = foundry.utils.fromUuidSync(targetUuid);
    if ( rollIndex != null ) eventData.roll = message.rolls[rollIndex];
    return new this(eventData, action);
  }
}

/* -------------------------------------------- */

/**
 * @typedef CrucibleActionUsageOptions
 * @property {CrucibleToken} [token]  A specific Token which is performing the action
 * @property {object|boolean} [dialog]      Present an action configuration dialog, constructed with these options
 * @property {string} [messageMode]         Which message visibility mode to apply to the resulting message?
 * @property {ChatMessage} [message]        An existing ChatMessage which records the action instead
 */


/**
 * @typedef CrucibleActionHistoryEntry      A logged Action within the Actor's action history flag
 * @property {string} id                    The Action ID that was performed
 * @property {string|null} messageId        The ChatMessage ID that contains full action details
 * @property {({id: string}|CombatHistoryData)|null} combat The Combat state at the time the action occurred
 */

/**
 * @typedef CrucibleActionData
 * @property {string} id                    The action identifier
 * @property {string} name                  The action name
 * @property {string} img                   An image for the action
 * @property {string} description           Text description of the action
 * @property {string} condition             An optional condition which must be met in order for the action to be used
 * @property {Set<string>} tags             A set of tags in ACTION.TAGS which apply to this action
 * @property {ActionCost} cost              Cost data for the action
 * @property {ActionTarget} target          Target data for the action
 * @property {ActionRange} range            Range data for the action
 * @property {{actorUuid?: string, permanent?: boolean}} summon  Summon configuration embedded in this action
 * @property {ActionEffect[]} effects       Active effect templates applied when this action is used
 */

/**
 * Action-specific properties added to the core data model construction context.
 * @typedef _CrucibleActionContext
 * @property {CrucibleActor} [actor]            A specific Actor to whom this Action is bound
 * @property {CrucibleItem} [item]              A specific Item that provided this Action
 * @property {RegionDocument} [region]          A RegionDocument associated with this Action
 * @property {CrucibleTokenObject} [token]      A specific token performing this Action
 * @property {CrucibleActionMovement} [movement]  Pre-resolved movement data attached to this Action
 * @property {CrucibleChatMessage} [message]    The ChatMessage (if any) representing this Action
 * @property {object} [metadata]                Arbitrary metadata persisted to the ChatMessage flags
 * @property {ActionUsage} [usage]              Pre-configured action usage data
 * @property {boolean|Function} [autoFavorite]  Auto-populate the favorites bar; boolean or `(action) => boolean`
 */

/**
 * The construction context accepted by the {@link CrucibleAction} constructor and consumed by `_configure`.
 * @typedef {DataModelConstructionContext & _CrucibleActionContext} CrucibleActionContext
 */

/**
 * A special Set that sorts action tags in priority order.
 */
class CrucibleActionTags extends Set {
  constructor(values, action) {
    super();
    this.#action = action;
    if ( values ) {
      for ( const v of values ) this.add(v);
    }
    this.#sorted = [];
    this.#sort();
  }

  /**
   * The action that owns this set of tags.
   * @type {CrucibleAction}
   */
  #action;

  /**
   * The set tags in sorted order.
   * @type {string[]}
   */
  #sorted;

  /** @override */
  *tags() {
    for ( const tag of this.#sorted ) yield SYSTEM.ACTION.TAGS[tag];
  }

  /* -------------------------------------------- */

  #sort() {
    if ( !this.#sorted ) return;
    const TAGS = SYSTEM.ACTION.TAGS;
    this.#sorted = Array.from(this).sort((a, b) => (TAGS[a].priority ?? 0) - (TAGS[b].priority ?? 0));
  }

  /* -------------------------------------------- */

  add(value) {
    if ( this.has(value) ) return;
    const tag = SYSTEM.ACTION.TAGS[value];
    if ( !tag ) {
      let msg = `Unrecognized tag "${value}" in Action "${this.#action.id}"`;
      if ( this.#action.actor ) msg += ` for Actor "${this.#action.actor.name}" [${this.#action.actor.uuid}]`;
      console.warn(msg);
      return;
    }
    super.add(value);
    if ( tag.propagate ) {
      for ( const p of tag.propagate ) this.add(p);
    }
    this.#sort();
  }

  /* -------------------------------------------- */

  delete(value) {
    super.delete(value);
    this.#sort();
  }

  /* -------------------------------------------- */

  clear() {
    super.clear();
    this.#sort();
  }
}

/* -------------------------------------------- */

/**
 * The data model for an Action within the Crucible game system.
 *
 * Actions are a fundamental aspect of gameplay in Crucible. Every meaningful thing an actor does during combat (and
 * many things outside of combat) is expressed as an action: attacking, casting a spell, moving, activating a special
 * ability.
 *
 * ## Events
 * An action records its mechanical effects as a flat, chronological array of {@link CrucibleActionEvent} objects in
 * {@link CrucibleAction#events}. Each event represents one discrete thing that an action causes to happen: a strike
 * against a target, a resource cost paid by the attacker, ActiveEffects applied, updates to an actor. The event stream
 * is the primary source of truth for what an action did or will do.
 *
 * Events are created during the action lifecycle via {@linkcode CrucibleAction#recordEvent}. For the most part, events
 * are recorded in Actor or Action hooks. When the action's ChatMessage is created, the event stream is serialized into
 * its flags, and upon confirmation it is deserialized and the changes specified within it are executed.
 *
 * ## Action Lifecycle
 * An action's can be split into three phases. What follows is a brief (and non-exhaustive) explanation of each, and
 * which Action and Actor hooks are called in order.
 *
 * ### Phase 1: Preparation ({@linkcode CrucibleAction#prepare})
 * The majority of actions exist in a persisted state prior to being used. When an action undergoes data preparation,
 * it goes through:
 * - {@linkcode CrucibleAction#_configureUsage} - Set base cost, usage bonuses.
 *    - Action hooks called: `initialize`
 * - {@linkcode CrucibleAction#_prepare} - Call hooks, set scaling.
 *    - Action hooks called: `prepare`
 *    - Actor hooks called: `prepareAction`
 *
 * ### Phase 2: Usage (CrucibleAction##use)
 * The public entry point is {@linkcode CrucibleAction#use}, which clones the action and drives it through:
 * - {@linkcode CrucibleAction#_canUse} - Early rejection (insufficient resources, unmet tag requirements, etc.).
 *    - Action hooks called: `canUse`
 * - Actor hooks called: `useAction`
 * - {@linkcode CrucibleAction#acquireTargets} - Populate `this.targets`
 *    - Action hook called: `acquireTargets`
 *    - Actor hook called: `acquireTargets`
 * - Action hooks called: `configure`
 * - {@linkcode CrucibleAction#configureDialog} - Present the user with an {@link ActionUseDialog} (skippable).
 *    - Targets are re-acquired strictly after the dialog closes.
 *    - Action hooks called: `configure` (again, after target reacquisition)
 * - {@linkcode CrucibleAction##initializeSelfEvents} - Pre-create the self `actorUpdate` and `activation` events.
 *   Drains any pre-accumulated `usage.actorUpdates` and `usage.itemSnapshots` into the events. After this point,
 *   `preActivate` and `postActivate` hooks can access {@linkcode CrucibleAction#selfUpdateEvent} directly.
 * - {@linkcode CrucibleAction#_preActivate} - Final validation with full target knowledge. May throw to abort.
 *    - Action hooks: `preActivate`
 *    - Actor hooks: `preActivateAction`
 *    - {@linkcode CrucibleAction#_canUse} (and its corresponding action hooks) called again
 * - {@linkcode CrucibleAction#_roll} - Called once per target. This is where dice rolls happen and attack/spell/skill
 *    events are recorded.
 *    - Action hooks called: `roll`
 *    - Actor hooks called: `rollAction`
 * - {@linkcode CrucibleAction#_post} - Post-roll modification of the event stream, then settled roll outcomes.
 *    - `CrucibleAction##recordSelfEvents` - Record onto the pre-existing self events: merge `usage.actorStatus` into
 *      the actorUpdate event, compute activation costs from `this.cost`, and record summon events.
 *    - `CrucibleAction##recordEffectEvents` - Record ActiveEffect data to roll events which should result in effect
 *      application, or as standalone "effect" events.
 *    - Action hooks called: `postActivate`
 *    - `CrucibleAction##settleRollOutcomes` - Flag critical successes/failures and report whether damage or healing
 *      landed.
 *    - Actor hooks called: `applyCriticalEffects` - Critical hit effects are recorded into the event stream when
 *      the action damages or heals another target.
 * - {@linkcode CrucibleAction#_finalize} - Final recipient adjustments, then resolution of the event stream.
 *    - Actor hooks called: `receiveAction` - Each Actor, including the acting Actor, receives its own events for final
 *      adjustments to what it receives: edit, remove, or add to `event.effects` (for example, splitting a status into
 *      its own effect on the same event). Damage and its mitigation belong in `defendAttack` or `receiveAttack`, since
 *      critical effects have already been decided.
 *    - {@linkcode CrucibleAction#resolveEventStream} - Simulate the stream on an actor clone to compute final
 *      resource deltas (overflow, clamps, constraints, point-in-time statuses) and write the realized deltas back.
 *    - Actor hooks called: `finalizeAction`
 *    - `CrucibleAction##finalizeEvents` - Final authority over the event stream: invisibility, movement statuses,
 *      spell provenance on new effects, and effect-change snapshots for reversal.
 * - {@linkcode CrucibleAction#toMessage} - Serialize the action (including its event stream) into ChatMessage flags
 *   and create the message. The action is now persisted but not yet applied.
 *
 * ### Phase 3: Confirmation ({@linkcode CrucibleAction#confirm})
 * After the ChatMessage is created, a GM (or the acting player, if auto-confirm is enabled & the action targets only
 * self) may confirm the action.
 * The action is reconstituted from the ChatMessage via {@linkcode CrucibleAction.fromChatMessage}, which deserializes
 * the event stream, targets, and linked documents. Then {@linkcode CrucibleAction#confirm} drives:
 *
 * - Action hooks called: `confirm`
 *    - Receives `reverse` boolean to support undo.
 * - Actor hooks called: `confirmAction` - Called for every actor (including self) in the event stream.
 * - {@linkcode CrucibleAction#resolveEventStream} - Unless reversing, re-resolve the recorded deltas against current
 *   actor state. The result is persisted with the confirmed flag, so the applied and later reversed changes match.
 * - `CrucibleAction##applyEvents` - Walk the event stream and write each actor's resolved resource deltas literally,
 *   without re-applying resource rules. When `reverse=true`, all deltas are inverted, effects are removed, and item
 *   snapshots are restored.
 * - `CrucibleAction##recordHeroism` - Award heroism for confirmed damage-dealing actions.
 * - Action hooks called: `postConfirm`
 *    - Fires after `#applyEvents` and the message-confirmed flag flip; used for chaining actions.
 *
 * ## Guidance for Hook Authors
 * - Record events, do not mutate actor state directly. All resource changes, effects, and actor updates must be
 *   expressed as events via {@linkcode CrucibleAction#recordEvent}. Direct actor mutations within hooks will be lost
 *   or double-applied.
 * - Use `roll` hooks to create attack/spell/check events, if standard tags are insufficient. See existing `roll` hooks
 *   in `const/action.mjs` for reference.
 * - Use `postActivate` hooks to inspect and modify the event stream after all rolls are complete. This is the
 *   right place to add, remove, or modify events based on action results, and the final phase permitted to mutate
 *   roll data; later steps (critical effects, resource allocation) consume settled rolls.
 * - Use `confirm` hooks only for side effects that require the `reverse` parameter, such as committing or
 *   undoing movement. Most hooks belong in earlier lifecycle stages.
 * - If examining the effects for a specific actor, use {@linkcode CrucibleAction#eventsByActor},
 *   {@linkcode CrucibleAction#eventsByTarget}, or {@linkcode CrucibleAction#selfEvents}. These provide cached,
 *   pre-classified views.
 * - Use {@link ActorEventGroup} properties like `isSuccess`, `isCriticalSuccess`, `hasRoll` to avoid manual iteration.
 * - Use getters like {@linkcode CrucibleActionEvent#isDamage} or {@linkcode CrucibleActionEvent#healsMorale} rather
 *   than inspecting raw resource deltas or roll data. These getters correctly handle edge cases like zero-damage hits
 *   and restoration spells.
 * - Use {@linkcode CrucibleActionEvent#weaponItem} to get the weapon used, with pre-use values for stateful properties.
 *
 * ## Related References
 * - {@link SYSTEM.ACTION_HOOKS} - Defines the available action hook names, their argument signatures, and whether they
 *   are async. Tags and module hooks contribute handlers keyed to these hook names.
 * - {@link SYSTEM.ACTOR.HOOKS} - Defines the available actor hook names and their argument signatures. Actor hooks
 *   are registered by module hook or affix, and are called passing the item for which they are registered.
 * - `crucible.api.hooks` - The runtime registry where action hook handlers are defined, keyed by action/item
 *   identifier or talent ID. This is the object that module authors extend to add custom hook behavior.
 * - {@link ActionUseDialog} - The dialog presented during the "Usage" phase. Brokers target selection and action
 *   configuration before execution proceeds.
 *
 * @extends {foundry.abstract.DataModel<CrucibleActionData, CrucibleActionContext>}
 */
export default class CrucibleAction extends foundry.abstract.DataModel {
  static defineSchema() {
    const fields = foundry.data.fields;
    const {id, name, img, description, effects, tags} = CrucibleAction.defineBaseSchema();
    return {
      id,
      name,
      img,
      description,
      condition: new fields.StringField(),
      cost: new fields.SchemaField({
        action: new fields.NumberField({required: true, nullable: false, integer: true, initial: 0}),
        focus: new fields.NumberField({required: true, nullable: false, integer: true, initial: 0}),
        heroism: new fields.NumberField({required: true, nullable: false, integer: true, initial: 0}),
        hands: new fields.NumberField({required: false, nullable: false, integer: true, initial: 0, min: 0, max: 2}),
        weapon: new fields.BooleanField({initial: false})
      }),
      range: new fields.SchemaField({
        minimum: new fields.NumberField({required: true, nullable: true, integer: true, min: 1, initial: null}),
        maximum: new fields.NumberField({required: true, nullable: true, integer: true, min: 0, initial: null}),
        weapon: new fields.BooleanField({initial: false}),
        category: new fields.StringField({required: true, blank: false, initial: "none", persisted: false,
          choices: ["none", "melee", "ranged"]})
      }),
      target: new fields.SchemaField({
        type: new fields.StringField({required: true, choices: SYSTEM.ACTION.TARGET_TYPES, initial: "single"}),
        number: new fields.NumberField({required: true, nullable: false, integer: true, min: 0, initial: 1}),
        size: new fields.NumberField({required: false, nullable: false, integer: true, min: 1, initial: undefined}),
        multiple: new fields.NumberField({required: false, nullable: false, integer: true, min: 1, initial: undefined}),
        scope: new fields.NumberField({required: true, initial: SYSTEM.ACTION.TARGET_SCOPES.ALL,
          choices: SYSTEM.ACTION.TARGET_SCOPES.choices}),
        limit: new fields.NumberField({required: false, nullable: false, initial: undefined, integer: true, min: 1}),
        self: new fields.BooleanField(),
        isAttack: new fields.BooleanField({initial: false, persisted: false}),
        emanates: new fields.BooleanField({initial: false, persisted: false})
      }),
      persistRegion: new fields.BooleanField(),
      regionBehavior: new fields.SchemaField({
        name: new fields.StringField(),
        system: new fields.SchemaField(crucible.api.models.CrucibleActionRegionBehavior.defineEmbeddedSchema())
      }, {nullable: true, initial: null}),
      summon: new fields.SchemaField({
        actorUuid: new fields.DocumentUUIDField({type: "Actor"}),
        permanent: new fields.BooleanField({initial: true}),
        combatant: new fields.BooleanField({initial: true})
      }, {nullable: true, initial: null}),
      effects,
      tags
    };
  }

  /* -------------------------------------------- */

  /**
   * The base fields of a CrucibleAction which exist both on the primary action or embedded elsewhere.
   * @returns {DataSchema}
   */
  static defineBaseSchema() {
    const fields = foundry.data.fields;
    const {duration: aeDuration} = foundry.documents.ActiveEffect.defineSchema();
    const durationUnits = CONST.ACTIVE_EFFECT_DURATION_UNITS;
    aeDuration.extendFields({
      units: new fields.StringField({required: true, blank: true, initial: "", choices: durationUnits})
    });
    const effectScopes = SYSTEM.ACTION.TARGET_SCOPES.choices;
    delete effectScopes[SYSTEM.ACTION.TARGET_SCOPES.NONE]; // NONE not allowed
    return {
      id: new fields.StringField({required: true, blank: false}),
      name: new fields.StringField(),
      img: new fields.FilePathField({categories: ["IMAGE"]}),
      description: new fields.HTMLField({required: false, initial: undefined}),
      effects: new fields.ArrayField(new fields.SchemaField({
        name: new fields.StringField({blank: true, initial: ""}),
        scope: new fields.NumberField({choices: effectScopes}),
        result: new fields.SchemaField({
          type: new fields.StringField({choices: SYSTEM.ACTION.EFFECT_RESULT_TYPES, initial: "success", blank: false}),
          all: new fields.BooleanField({initial: false})
        }),
        statuses: new fields.SetField(new fields.StringField({choices: CONFIG.statusEffects})),
        duration: aeDuration,
        system: new fields.SchemaField({
          ...crucible.api.models.CrucibleBaseActiveEffect.defineSchema(),
          // Derive effect removal DC from the action's roll in CrucibleAction##finalizeEvents
          dc: new fields.NumberField({required: false, integer: true, nullable: true, initial: undefined})
        })
      })),
      tags: new fields.SetField(new fields.StringField({required: true, blank: false}))
    };
  }

  /* -------------------------------------------- */

  /**
   * A set of localization prefix paths which are used by this data model.
   * @type {string[]}
   */
  static LOCALIZATION_PREFIXES = ["ACTION"];

  /**
   * The Handlebars template used to render this Action as a line item for tooltips or as a partial.
   * @type {string}
   */
  static TOOLTIP_TEMPLATE = "systems/crucible/templates/tooltips/tooltip-action.hbs";

  /**
   * Configure the Dialog class that provides the user with an interface to configure this Action.
   * @type {typeof ActionUseDialog}
   */
  static dialogClass = ActionUseDialog;

  /**
   * Event types of which only a single instance per target is permitted in the action's event stream.
   * @type {Set<CrucibleActionEventType>}
   */
  static #SINGLETON_EVENT_TYPES = new Set(["activation", "actorUpdate", "movement"]);

  /* -------------------------------------------- */
  /*  Properties                                  */
  /* -------------------------------------------- */

  /**
   * The specific Actor to whom this Action is bound. May be undefined if the Action is unbound.
   * @type {CrucibleActor}
   */
  actor = this.actor; // Defined during _configure

  /**
   * The Affix ActiveEffect that provides this Action. Null if the Action is defined directly on an Item.
   * @type {ActiveEffect|null}
   */
  affix = this.affix; // Defined during _configure

  /**
   * The specific Item which contributed this Action. May be undefined if the Action did not originate from an Item.
   * @type {CrucibleItem}
   */
  item = this.item; // Defined during _configure

  /**
   * The message representing this action, if applicable
   * @type {CrucibleChatMessage|null}
   */
  message = this.message; // Defined during _configure

  /**
   * A planned or realized token movement associated with this action, used for movement-tagged actions.
   * @type {CrucibleActionMovement|null}
   */
  movement = this.movement; // Defined during _configure

  /**
   * The declared auto-favorite rule, a boolean or condition function. Read via the {@link autoFavorite} getter.
   * @type {boolean|Function}
   */
  _autoFavorite = this._autoFavorite; // Defined during _configure

  /**
   * Arbitrary metadata that persists to the ChatMessage flags for use during confirmation.
   * Hooks can write keys during the use phase (e.g., preActivate) and read them during confirm.
   * @type {object}
   */
  metadata = this.metadata;

  /**
   * The Actors explicitly targeted by this Action, mapped to their target data. Null before targets are acquired.
   * @type {CrucibleActionTargets|null}
   */
  targets = null;

  /**
   * The chronological event stream of outcomes resulting from this Action.
   * @type {CrucibleActionEvent[]}
   */
  events = [];

  /**
   * A specific RegionDocument, either persisted or ephemeral, used to establish area of effect for this action.
   * @type {RegionDocument|null}
   */
  region = this.region; // Defined during constructor

  /**
   * The ability scores which cause this action to scale.
   * @type {string[]}
   */
  scaling = this.scaling; // Defined during _prepareData

  /**
   * A specific Token document that is performing this Action in the context of a Scene.
   * This is the TokenDocument instance (CrucibleToken), not the canvas placeable (CrucibleTokenObject).
   * @type {CrucibleToken}
   */
  token = this.token; // Defined during constructor

  /**
   * The training types which can provide a skill bonus to use of this action.
   * @type {string[]}
   */
  training = this.training; // Defined during _prepareData

  /**
   * A sheet used to configure this Action.
   * @returns {*}
   */
  get sheet() {
    this.#sheet ||= new CrucibleActionConfig({action: this});
    return this.#sheet;
  }

  #sheet;

  /**
   * An id which includes the item id as a suffix, if necessary.
   * @type {string}
   */
  #itemAwareId = this.item?.type === "consumable" ? `${this.id}.${this.item.id}` : this.id;

  /**
   * Requirement tags this actor fails, keyed by tag id, with a reason as the value. Evaluated lazily.
   * @type {Record<string, string>}
   */
  get unmetRequirements() {
    return this._unmetRequirements ??= this.#testRequirements();
  }

  /**
   * Cleared during _prepare, which the parent constructor reaches before subclass fields initialize, so the
   * declaration must preserve whatever value was already written.
   * @internal
   */
  _unmetRequirements = this._unmetRequirements;

  /**
   * Has this action been prepared for a given Actor to use?
   * @internal
   */
  _prepared = this._prepared ?? false;

  /* -------------------------------------------- */

  /**
   * Whether this action autopopulates the actor sheet favorites bar, resolving any condition function against itself.
   * @type {boolean}
   */
  get autoFavorite() {
    if ( this._autoFavorite instanceof Function ) return this._autoFavorite(this) === true;
    return this._autoFavorite === true;
  }

  /**
   * Does this Action's target type dictate region persistence, leaving {@link persistRegion} unconfigurable?
   * @type {boolean}
   */
  get hasForcedPersistence() {
    return "ephemeral" in (SYSTEM.ACTION.TARGET_TYPES[this.target.type]?.region ?? {});
  }

  /**
   * Is this Action a favorite of the Actor which owns it?
   * @type {boolean}
   */
  get isFavorite() {
    return this.actor?.system.favorites.has(this.#itemAwareId);
  }

  /**
   * Does this action require movement planning before it can be used?
   * @type {boolean}
   */
  get requiresMovement() {
    return this.tags.has("movement") && !!this.token && !this.movement;
  }

  /**
   * Does this Action require a region placement to establish its targets?
   * @type {boolean}
   */
  get requiresRegion() {
    return SYSTEM.ACTION.TARGET_TYPES[this.target.type]?.region && !this.region;
  }

  /**
   * Does this Action require a viewed Scene to acquire its targets?
   * @type {boolean}
   */
  get requiresScene() {
    return !["none", "self"].includes(this.target.type);
  }

  /* -------------------------------------------- */

  /**
   * Should using this action expire the actor's Invisible status?
   * @type {boolean}
   */
  get breaksInvisibility() {
    if ( this.tags.has("subtle") ) return false;
    if ( this.tags.has("spell") ) return true;
    return this.target.scope > SYSTEM.ACTION.TARGET_SCOPES.SELF;
  }

  /* -------------------------------------------- */

  /**
   * Test whether this Action involves a particular Rune, either as a cast Spell or an action annotated with a Rune.
   * @param {string} runeId    The Rune identifier to test
   * @returns {boolean}
   */
  usesRune(runeId) {
    return (this.rune?.id === runeId) || (this.usage.rune === runeId);
  }

  /* -------------------------------------------- */
  /*  Events Management                           */
  /* -------------------------------------------- */

  /**
   * The first effect this actor will have created, paired with the event which carries it.
   * @typedef {object} PrimaryActorEffect
   * @property {CrucibleActionEvent} [event]  The event which carries the effect
   * @property {object} [effect]              Effect data, never a staged deletion or update of an existing effect
   */

  /**
   * @typedef {object} ActorEventGroup
   * @property {CrucibleActionEvent[]} all            All events targeting this actor in chronological order
   * @property {CrucibleActionEvent[]} roll           Events that contain dice rolls
   * @property {CrucibleActionEvent[]} effects        Events that contain effects to be created
   * @property {function(): PrimaryActorEffect} getPrimaryEffect  Resolve this actor's first created effect
   * @property {CrucibleActionEvent|null} activation  The activation event (singleton, at most one per actor)
   * @property {CrucibleActionEvent|null} actorUpdate The actor update event (singleton, at most one per actor)
   * @property {CrucibleActionEvent|null} movement    The movement event (singleton, at most one per actor)
   * @property {boolean} isSelf                       Is this actor the one performing the action?
   * @property {boolean} isTarget                     Was this actor explicitly targeted by the action?
   * @property {boolean} hasRoll                      Does this actor have at least one roll event?
   * @property {boolean} isSuccess                    Did at least one roll succeed?
   * @property {boolean} allSuccess                   Did all rolls succeed?
   * @property {boolean} isFailure                    Did at least one roll fail?
   * @property {boolean} allFailure                   Did all rolls fail?
   * @property {boolean} isCriticalSuccess            Did at least one roll critically succeed?
   * @property {boolean} isCriticalFailure            Did at least one roll critically fail?
   */

  /**
   * The event stream partitioned by actor with pre-classified accessors.
   * Built in a single pass over the events array and cached until invalidated.
   * @type {Map<CrucibleActor, ActorEventGroup>}
   */
  get eventsByActor() {
    if ( !this._eventsDirty && this.#eventsByActor ) return this.#eventsByActor;
    const eventsByActor = new Map();
    for ( const event of this.events ) {
      if ( event.negated ) continue; // Negated events are excluded from aggregates (they remain in the stream)
      let events = eventsByActor.get(event.target);
      if ( !events ) {
        events = {
          all: [],
          roll: [],
          activation: null,
          actorUpdate: null,
          movement: null,
          isSelf: event.target === this.actor,
          isTarget: this.targets?.has(event.target) ?? false,
          hasRoll: false,
          isSuccess: false,
          allSuccess: true,
          isFailure: false,
          allFailure: true,
          isCriticalSuccess: false,
          isCriticalFailure: false
        };
        Object.defineProperties(events, {
          effects: {
            get: () => events.all.filter(e => e.effects.some(f => !f._action)),
            enumerable: true
          },
          getPrimaryEffect: {
            value: () => {
              const event = events.effects[0];
              return {event, effect: event?.effects.find(f => !f._action)};
            }
          }
        });
        eventsByActor.set(event.target, events);
      }
      events.all.push(event);
      if ( event.roll ) {
        events.roll.push(event);
        events.hasRoll = true;
        if ( event.roll.isSuccess ) events.isSuccess = true;
        else events.allSuccess = false;
        if ( event.roll.isFailure ) events.isFailure = true;
        else events.allFailure = false;
        if ( event.roll.isCriticalSuccess ) events.isCriticalSuccess = true;
        if ( event.roll.isCriticalFailure ) events.isCriticalFailure = true;
      }
      if ( event.type === "activation" ) events.activation = event;
      else if ( event.type === "actorUpdate" ) events.actorUpdate = event;
      else if ( event.type === "movement" ) events.movement = event;
    }

    // allSuccess/allFailure are only meaningful when there are rolls
    for ( const events of eventsByActor.values() ) {
      if ( !events.hasRoll ) events.allSuccess = events.allFailure = false;
    }

    this._eventsDirty = false;
    return this.#eventsByActor = eventsByActor;
  }

  /**
   * The event stream filtered to only explicitly targeted actors.
   * @type {Map<CrucibleActor, ActorEventGroup>}
   */
  get eventsByTarget() {
    const map = new Map();
    for ( const [actor, group] of this.eventsByActor ) {
      if ( group.isTarget ) map.set(actor, group);
    }
    return map;
  }

  /**
   * The pre-classified event group for the actor performing this action.
   * @type {ActorEventGroup|undefined}
   */
  get selfEvents() {
    return this.eventsByActor.get(this.actor);
  }

  /**
   * Does this action have any negated events (e.g. a countered or interposed action)?
   * @type {boolean}
   */
  get isNegated() {
    return this.events.some(event => event.negated);
  }

  /**
   * The actorUpdate event for the actor performing this action.
   * Available after #initializeSelfEvents has run, before any preActivate or postActivate hooks.
   * @type {CrucibleActionEvent}
   * @throws {Error} If accessed before self events have been initialized
   */
  get selfUpdateEvent() {
    const event = this.selfEvents?.actorUpdate;
    if ( !event ) throw new Error(`selfUpdateEvent accessed before initialization for action "${this.id}"`);
    return event;
  }

  /**
   * Cached result of eventsByActor. Invalidated when events are added via recordEvent.
   * @type {Map<CrucibleActor, ActorEventGroup>|null}
   */
  #eventsByActor = null;

  /**
   * Have roll outcomes been folded into the resource deltas of the event stream?
   * @type {boolean}
   */
  #eventStreamResolved = false;

  /**
   * Targets which the immediate region Action affected as this action placed its region.
   * @type {ActionUseTarget[]}
   */
  #immediateTargets = [];

  /**
   * Flag to force rebuild of the eventsByActor cache on next access.
   * Set to true by recordEvent. Can also be set manually if the events array is mutated directly.
   * @type {boolean}
   */
  _eventsDirty = true;

  /* -------------------------------------------- */
  /*  Data Preparation                            */
  /* -------------------------------------------- */

  /**
   * One-time configuration of the CrucibleAction as part of construction.
   * @param {CrucibleActionContext} [options]     Options passed to the constructor context
   * @inheritDoc
   */
  _configure({actor=null, item=null, region=null, movement=null, token=null, message=null, metadata={}, usage={},
    autoFavorite=false, ...options}) {
    super._configure(options);
    const AffixModel = crucible.api.models.CrucibleAffixActiveEffect;
    const affix = (this.parent instanceof AffixModel) ? this.parent.parent : null;
    Object.defineProperties(this, {
      actor: {value: actor, writable: false, configurable: true},
      affix: {value: affix, writable: false, configurable: true},
      item: {value: item ?? (affix ? affix.item : this.parent?.parent), writable: false, configurable: true},
      token: {value: token, writable: false, configurable: true},
      region: {value: region, writable: false, configurable: true},
      movement: {value: movement, writable: false, configurable: true},
      message: {value: message, writable: false, configurable: true},
      _autoFavorite: {value: autoFavorite, writable: false, configurable: true},
      metadata: {value: metadata, writable: false, configurable: true}
    });

    /**
     * Dice roll bonuses which modify the usage of this action.
     * Usage data is *shared* across all clones of the same Action owned by a certain Actor.
     * This object is only initialized once and retained through future initialization workflows.
     * @type {ActionUsage}
     */
    Object.defineProperty(this, "usage", {value: foundry.utils.mergeObject(usage, {
      actorFlags: {},
      actorStatus: {},
      actorUpdates: {},
      additionalChoices: [],
      bonuses: {ability: 0, skill: 0, enchantment: 0, damageBonus: 0, multiplier: 1, criticalSuccessThreshold: 0},
      boons: {},
      banes: {},
      context: {label: undefined, icon: undefined, tags: {}},
      focusBlock: {},
      hasDice: false,
      movement: {},
      region: {},
      requireActorStatus: {},
      requireTargetStatus: {},
      rest: {},
      restoration: false
    }, {inplace: true, overwrite: false})});
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _initialize(options={}) {
    super._initialize(options);

    // Prepare base data
    this._prepareData();

    /**
     * Configured hook functions invoked by the action.
     * @type {Readonly<Record<string, AsyncFunction|Function>>}
     */
    Object.defineProperty(this, "hooks", {
      value: CrucibleAction.#prepareHooks(this.id),
      configurable: true
    });

    /**
     * Is this action triggered programmatically (e.g. Fall, Glide) and therefore hidden from the actor sheet?
     * @type {boolean}
     */
    Object.defineProperty(this, "suppressFromSheet", {
      value: crucible.api.hooks.action[this.id]?.suppressFromSheet === true,
      configurable: true
    });

    // Prepare action for actor
    if ( !options.lazy ) this.prepare();
  }

  /* -------------------------------------------- */

  /**
   * Prepare Hook functions for this Action from the module-defined hook registry.
   * @param {string} actionId
   * @returns {Record<string, AsyncFunction|Function>}
   */
  static #prepareHooks(actionId) {
    const hooks = {};
    const cfg = crucible.api.hooks.action[actionId];
    if ( cfg ) {
      for ( const hookName in SYSTEM.ACTION_HOOKS ) {
        if ( cfg[hookName] instanceof Function ) hooks[hookName] = cfg[hookName];
      }
    }
    return Object.freeze(hooks);
  }

  /* -------------------------------------------- */

  /**
   * Prepare data for the Action.
   * @protected
   */
  _prepareData() {
    const talent = this.item;
    if ( talent ) {
      this.name ||= talent.name;
      this.img ||= talent.img;
    }

    // Propagate and sort tags
    this.tags = new CrucibleActionTags(this._source.tags, this);
    this.usage.restoration = false;

    // Ability Scaling and Skill Training
    this.scaling = [];
    this.training = [];

    // Prepare Cost
    this.cost.hands ??= 0; // Number of free hands required
    if ( this.actor ) {
      const {freeHands, spellHands} = this.actor.equipment.weapons;
      this.usage.availableHands = this.tags.has("spell") ? spellHands : freeHands;
    }

    // Prepare Effects
    for ( const effect of this.effects ) {
      effect.name ||= this.name;
      effect.img ||= this.img;
      effect.tags = {};
      if ( effect.result?.type ) {
        let result = SYSTEM.ACTION.EFFECT_RESULT_TYPES[effect.result.type]?.label;
        if ( effect.result.all ) result = _loc("ACTION.AllResult", {existing: result});
        effect.tags.result = result;
      }
      effect.tags.scope = _loc("ACTION.AffectsScope", {scope: _loc(SYSTEM.ACTION.TARGET_SCOPES.label(effect.scope || this.target.scope))});
      if ( effect.duration ) {
        const label = SYSTEM.EFFECTS.formatDuration(effect.duration);
        if ( label ) effect.tags.duration = label;
        else if ( !Number.isFinite(effect.duration.value) ) effect.tags.duration = _loc("ACTION.DurationUntilEnded");
      }
    }

    // Prepare Summons
    this.usage.summons = this.summon?.actorUuid ? [{...this.summon}] : [];

    // Prepare data for a persisted regionBehavior
    this._prepareRegionBehavior();
  }

  /* -------------------------------------------- */

  /**
   * Prepare data related to a persisted RegionBehavior action that this action may have.
   * @protected
   */
  _prepareRegionBehavior() {
    const forcedEphemeral = SYSTEM.ACTION.TARGET_TYPES[this.target.type]?.region?.ephemeral;
    if ( forcedEphemeral !== undefined ) this.persistRegion = !forcedEphemeral;
  }

  /* -------------------------------------------- */

  /**
   * Bind an existing Action to a specific Actor.
   * This is an alternative to constructing a new Action instance in cases where the existing instance can be reused.
   * @param {CrucibleActor} actor     A specific Actor to whom this Action is bound
   * @returns {CrucibleAction}        This action, for chaining
   */
  bind(actor) {
    Object.defineProperty(this, "actor", {value: actor, writable: false});
    this.reset();
    return this;
  }

  /* -------------------------------------------- */

  /** @override */
  clone(updateData={}, context={}) {
    const actionData = foundry.utils.mergeObject(this.toObject(), updateData, {
      insertKeys: false,
      applyOperators: true,
      inplace: true
    });
    context.parent = this.parent;
    context.usage = context.lazy ? foundry.utils.deepClone(this.usage) : this.usage;
    context.actor ??= this.actor;
    context.item ??= this.item;
    context.token ??= this.token;
    context.region ??= this.region;
    context.movement ??= this.movement;
    context.message ??= this.message;
    context.metadata ??= foundry.utils.deepClone(this.metadata);
    context.autoFavorite ??= this._autoFavorite;
    const clone = new this.constructor(actionData, context);

    // When cloning a single action, we need to run through "prepareActions" actor hooks on the clone
    if ( this.actor && !context.lazy ) this.actor.callActorHooks("prepareActions", {[clone.id]: clone});
    return clone;
  }

  /* -------------------------------------------- */

  /**
   * Prepare the Action to be used by an Actor.
   * Happens automatically in _initialize unless the document is being constructed lazily.
   */
  prepare() {
    if ( !this.actor ) return;
    this._configureUsage();
    this._prepare();
    this._prepared = true;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  toObject(source) {
    const obj = super.toObject();
    if ( source === false ) {
      obj.tags = Array.from(this.tags); // Preserve final tags
      obj.target.isAttack = this.target.isAttack; // Preserve the final attack classification, which is not persisted
      obj.range.category = this.range.category;
    }
    return obj;
  }

  /* -------------------------------------------- */

  /**
   * Record a new event in the action's event stream.
   * Fills in default values for omitted properties, allowing callers to provide only the relevant fields.
   * @param {Partial<CrucibleActionEvent>} eventData  New event data, must include at least "type"
   * @param {object} [options]                        Options controlling event insertion
   * @param {number} [options.index]                    Splice the event to a specific index of the events array
   * @param {number} [options.temporary]                Create a `CrucibleActionEvent` instance without adding it to
   *                                                    the events array
   * @param {boolean} [options.start]                   Unshift the event to the start of the events array
   * @returns {CrucibleActionEvent}                   The recorded event object
   */
  recordEvent(eventData, {index, start, temporary}={}) {
    const event = new CrucibleActionEvent(eventData, this);
    if ( temporary ) return event;
    if ( CrucibleAction.#SINGLETON_EVENT_TYPES.has(event.type) ) {
      const existing = this.events.find(e => (e.type === event.type) && (e.target === event.target));
      if ( existing ) throw new Error(`Duplicate singleton "${event.type}" event for actor "${event.target.name}"`);
    }
    if ( start ) this.events.unshift(event);
    else if ( Number.isInteger(index) ) this.events.splice(index, 0, event);
    else this.events.push(event);
    this._eventsDirty = true;
    return event;
  }

  /* -------------------------------------------- */

  /**
   * Constrain the directions the acting actor's own resources may change during this action's resolution.
   * @param {Record<string, -1|0|1>} constraints   Per-resource directional limits (see RESOURCE_CONSTRAINTS)
   */
  constrainResources(constraints) {
    Object.assign(this.usage.resourceConstraints ??= {}, constraints);
  }

  /* -------------------------------------------- */

  /**
   * Negate a span of the event stream so the negated events are skipped during resolution and application but retained
   * for auditability. See GH #821.
   * @param {CrucibleActionEvent} [afterEvent]   The last event to keep; negation begins after it. Omit to negate from
   *                                             the start (the whole action: it occurred but was fully stopped).
   * @param {CrucibleActionEvent} [toEvent]      The last event to negate (inclusive). Omit to negate through the end.
   * @returns {CrucibleActionEvent[]}            The events that were negated
   */
  negate(afterEvent, toEvent) {
    let from = 0;
    if ( afterEvent ) {
      const index = this.events.indexOf(afterEvent);
      if ( index < 0 ) return [];
      from = index + 1;
    }
    let to = this.events.length;
    if ( toEvent ) {
      const index = this.events.indexOf(toEvent);
      if ( index < 0 ) return [];
      to = index + 1;
    }
    const negated = this.events.slice(from, to);
    for ( const event of negated ) event.negated = true;
    this._eventsDirty = true; // Rebuild aggregate caches to exclude the newly negated events
    return negated;
  }

  /* -------------------------------------------- */

  /**
   * Clear negation from every event in the stream, the inverse of {@link CrucibleAction#negate}.
   * @returns {CrucibleActionEvent[]}   The events whose negation was cleared
   */
  clearNegation() {
    const cleared = this.events.filter(event => event.negated);
    for ( const event of cleared ) event.negated = false;
    if ( cleared.length ) this._eventsDirty = true;
    return cleared;
  }

  /* -------------------------------------------- */
  /*  Action Execution Methods                    */
  /* -------------------------------------------- */

  /**
   * Display a configuration prompt which customizes the Action usage.
   * @param {object} [options]            Options passed to the dialog
   * @returns {Promise<object|null>}      The results of the configuration dialog
   */
  async configureDialog(options={}) {
    const roll = StandardCheck.fromAction(this);
    const response = await this.constructor.dialogClass.prompt({
      ...options,
      action: this,
      actor: this.actor,
      roll,
      targets: this.targets
    });
    return response || null;
  }

  /* -------------------------------------------- */

  /**
   * Execute an Action.
   * The action is cloned so that its data may be transformed throughout the workflow.
   * @param {CrucibleActionUsageOptions} [options]    Options which modify action usage
   * @param {TokenDocument} [options.token]           A specific token performing the action
   * @returns {Promise<CrucibleAction|undefined>}
   */
  async use({token, ...options}={}) {
    if ( !this._prepared ) throw new Error("A CrucibleAction must be prepared for an Actor before it can be used.");

    // Redirect to spellcasting
    if ( this.id === "cast" ) {
      const spell = crucible.api.models.CrucibleSpellAction.getDefault(this.actor);
      return spell.use({token, ...options});
    }

    // Infer the Token performing the Action
    if ( !token ) {
      let tokens = this.actor.getActiveTokens();
      if ( tokens.length > 1 ) tokens = tokens.filter(t => t.controlled);
      if ( tokens.length === 1 ) token = tokens[0]?.document;
      if ( tokens.length > 1 ) {
        throw new Error(`Multiple tokens controlled for Actor "${this.actor.name}"`);
      }
    }

    // Use a clone of the Action
    const action = this.clone({}, {parent: this.parent, actor: this.actor, token, message: options.message});
    return action.#use(options);
  }

  /* -------------------------------------------- */

  /**
   * Execute the cloned action.
   * @param {object} [options]                      Options which modify action usage
   * @param {object|boolean} [options.dialog]       Present a configuration dialog, constructed with these options
   * @param {object} [options.chatMessageOptions]   Options which are passed to Action#toMessage
   * @param {ChatMessage} [options.message]         An existing ChatMessage which records the action instead
   * @returns {Promise<CrucibleAction|null>}
   */
  async #use({chatMessageOptions={}, dialog=true, message}={}) {

    // Assert that the action could possibly be used based on its tags
    try {
      this._canUse();
      this.actor.callActorHooks("useAction", this);
    } catch(err) {
      ui.notifications.warn(err);
      return null;
    }

    // Acquire initial targets and configure the action
    this.acquireTargets({strict: false});
    this._callActionHooks("configure");
    this._configureFlanking(); // Configure hooks may override the attack classification

    // Prompt for action configuration
    if ( dialog ) {
      const configuration = await this.configureDialog((dialog === true) ? {} : dialog);
      if ( configuration === null ) return null;  // Dialog closed
      try {
        this.acquireTargets({strict: true});  // Re-acquire configured targets, strictly
      } catch(err) {
        ui.notifications.warn(err);
        return null;
      }
      this._callActionHooks("configure");
      this._configureFlanking(); // Configure hooks may override the attack classification
    }

    // Execute the action recipe, any step of which may prevent activation
    try {
      await this._activate();
      await this._finalize();
    } catch(err) {
      ui.notifications.warn(err);
      return null;
    }

    // Create the RegionDocument
    if ( this.region ) await this.#createRegion();

    // Record action history and create a ChatMessage to confirm the action
    message ??= await this.toMessage({
      ...chatMessageOptions,
      confirmed: false,
      messageMode: this.usage.messageMode || game.settings.get("core", "messageMode")
    });

    // Persist action usage flags immediately rather than waiting for action confirmation - skip for transient actors
    if ( game.actors.has(this.actor.id) ) {
      this.#recordActionHistory(message);
      await this.actor.update({"flags.crucible": this.usage.actorFlags});
    }
    return this;
  }

  /* -------------------------------------------- */

  /**
   * Create the RegionDocument placed by this action, visible to GMs and the placing user until confirmed.
   * @returns {Promise<void>}
   */
  async #createRegion() {
    const regionData = this.region.toObject();
    regionData.name = this.name;
    regionData.ownership = {default: 0, [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER};
    regionData.visibility = CONST.REGION_VISIBILITY.OBSERVER;
    const hasBehavior = regionData.behaviors.some(b => b.type === "crucible.action");
    if ( this.persistRegion && this.regionBehavior && !hasBehavior ) {
      regionData.behaviors.push(this.#prepareRegionBehaviorData());
    }
    const region = await this.region.constructor.create(regionData, {parent: canvas.scene, keepId: true});
    Object.defineProperty(this, "region", {value: region, configurable: true});
  }

  /* -------------------------------------------- */

  /**
   * Prepare creation data for the disabled Action behavior of a persisted region, which is enabled upon confirmation.
   * @returns {object}
   */
  #prepareRegionBehaviorData() {
    const behavior = {
      disabled: true,
      type: "crucible.action",
      system: {
        actor: this.actor.uuid,
        item: this.item?.uuid ?? null
      }
    };
    foundry.utils.mergeObject(behavior, this.regionBehavior);

    // Targets of the immediate region Action are already affected for the purpose of its frequency
    if ( this.regionBehavior.system.frequency !== "every" ) {
      const {getAffectedActorData} = crucible.api.models.CrucibleActionRegionBehavior;
      behavior.system.affectedActors = Object.fromEntries(this.#immediateTargets.map(({actor, token}) => {
        return [actor.uuid, getAffectedActorData(token)];
      }));
    }
    return behavior;
  }

  /* -------------------------------------------- */

  /**
   * Record this action usage to action history for the Actor.
   * @param {ChatMessage} message           The created ChatMessage that records the Action
   * @returns {CrucibleActionHistoryEntry}
   */
  #recordActionHistory(message) {
    const lastAction = {
      id: this.id,
      messageId: message?.id || null,
      combat: this.actor.inCombat ? {id: game.combat.id, ...game.combat.current} : null
    };
    const history = (this.actor.flags.crucible?.actionHistory || []).slice(0, 99); // Maximum 100 history items
    history.unshift(lastAction);
    this.usage.actorFlags.actionHistory = history;
    return lastAction;
  }

  /* -------------------------------------------- */

  /**
   * @typedef ActionUseTarget
   * @property {CrucibleToken} token
   * @property {CrucibleActor} actor
   * @property {string} name
   * @property {string} uuid
   * @property {string} [error]
   * @property {number} [flanked]   The degree to which this target is flanked by the acting actor
   */

  /**
   * @typedef {Map<CrucibleActor, ActionUseTarget>} CrucibleActionTargets
   */

  /**
   * Acquire the targets for an action activation. For each target track both the Token and the Actor.
   * @param {object} [options]      Options which affect target acquisition
   * @param {boolean} [options.strict]  Validate that targets conform to the allowed number for the action?
   * @returns {CrucibleActionTargets}
   */
  acquireTargets({strict=true}={}) {
    if ( Array.isArray(this.usage.forcedTargets) ) {
      return this.#assignTargets(this.usage.forcedTargets.map(actor => {
        const token = actor.getActiveTokens?.(true, true)[0] ?? null;
        return {actor, uuid: actor.uuid, name: actor.name, token};
      }));
    }
    let targets;
    let targetType = this.target.type;
    const targetCfg = SYSTEM.ACTION.TARGET_TYPES[targetType];
    if ( targetType === "summon" ) return this.#assignTargets([]);

    // Acquire Region Targets; self if explicitly self-scoped, otherwise normal logic
    if ( targetCfg.region ) targets = (this.target.scope === SYSTEM.ACTION.TARGET_SCOPES.SELF)
      ? this.#acquireSelfTargets()
      : this.#acquireTargetsFromRegion();

    // Other Target Types
    else {
      if ( (targetType === "single") && this.target.self && !game.user.targets.some(t => t !== this.token) ) {
        targetType = "self";
      }
      switch ( targetType ) {
        case "none":
          return this.#assignTargets([]);
        case "self":
          targets = this.#acquireSelfTargets();
          break;
        case "movement":
          targets = canvas.ready ? this.#acquireTargetsFromMovement() : [];
          break;
        case "party":
          targets = this.#acquirePartyTargets();
          break;
        case "single":
          targets = canvas.ready ? this.#acquireSingleTargets(strict) : [];
          break;
        default:
          ui.notifications.warn(_loc("ACTION.WARNINGS.UnimplementedTarget", {type: this.target.type, name: this.name}));
          targets = Array.from(game.user.targets).map(CrucibleAction.#getTargetFromToken);
          break;
      }
    }

    // Finalize the acquired targets
    this.#finalizeTargets(targets);

    // Throw an error if any target had an error
    for ( const target of targets ) {
      if ( target.error && strict ) throw new Error(target.error);
    }

    return this.#assignTargets(targets);
  }

  /* -------------------------------------------- */

  /**
   * Finalize candidate targets, allowing hooks to change them before testing target status requirements.
   * @param {ActionUseTarget[]} targets   The candidate targets, which may be mutated
   */
  #finalizeTargets(targets) {
    this._callActionHooks("acquireTargets", targets);
    this.actor.callActorHooks("acquireTargets", this, targets);
    this._testTargetStatus(targets);
  }

  /* -------------------------------------------- */

  /**
   * Record the targets acquired by this Action and derive the target-dependent portion of its usage.
   * @param {ActionUseTarget[]} targets   The acquired targets
   * @returns {Map<CrucibleActor, ActionUseTarget>}
   */
  #assignTargets(targets) {
    this._configureFlanking(targets);
    this.targets = new Map(targets.map(t => [t.actor, t]));
    return this.targets;
  }

  /* -------------------------------------------- */

  /**
   * Convert a Token into a ActionUseTarget data structure.
   * @param {CrucibleToken|CrucibleTokenObject} token
   * @returns {ActionUseTarget}
   */
  static #getTargetFromToken(token) {
    if ( token instanceof foundry.canvas.placeables.Token ) token = token.document;
    const {actor, name} = token;
    return {token, actor, uuid: actor?.uuid, name};
  }

  /* -------------------------------------------- */

  /**
   * Acquire target tokens from the actor's planned movement path.
   * Depending on usage.movement.targeting, a token is targeted if the movement path intersects its hitbox, if it is
   * within reach of the terminal waypoint, or either.
   * Targets are returned in path-traversal order and capped to the action's defined maximum targets.
   * @returns {ActionUseTarget[]}
   */
  #acquireTargetsFromMovement() {
    const targeting = this.usage.movement.targeting ?? "both";
    if ( !this.movement || (targeting === "none") ) return [];
    const sparseWaypoints = this.movement.waypoints;
    if ( !sparseWaypoints.length ) return [];
    const targetPath = (targeting === "path") || (targeting === "both");
    const targetDestination = (targeting === "destination") || (targeting === "both");

    // Expand sparse waypoints into every intermediate grid cell traversed
    const expandedWaypoints = sparseWaypoints.map(w => (w.action === "blink" ? {...w, action: "walk"} : w));
    const waypoints = this.token.getCompleteMovementPath([this.movement.origin, ...expandedWaypoints]).slice(1);
    if ( !waypoints.length ) return [];

    // Grid spaces occupied by the starting position are never targeted
    const originSpaces = new Set();
    for ( const {i, j, k} of this.token.getOccupiedGridSpaceOffsets(this.movement.origin) ) {
      originSpaces.add(`${i},${j},${k}`);
    }

    // Reach in feet for detecting targets at the terminal waypoint
    let reachFeet = 1;
    if ( this.range.weapon ) reachFeet = Math.max(reachFeet, this.usage.weaponRange ?? 0);
    const reachPad = reachFeet * (canvas.dimensions.size / canvas.dimensions.distance);
    const finalRect = this.#getMovementFootprintRect([waypoints.at(-1)], reachPad);

    // Determine the superset of candidate targets filtered by disposition and visibility
    const broadBounds = this.#getMovementFootprintRect(waypoints, reachPad);
    const targetDispositions = this.#getTargetDispositions();
    const candidates = canvas.tokens.quadtree.getObjects(broadBounds, {collisionTest: o => {
      const tokenDoc = o.t.document;
      if ( !this.target.self && (tokenDoc.actor === this.actor) ) return false;
      if ( !targetDispositions.includes(tokenDoc.disposition) ) return false;
      return !tokenDoc.hidden;
    }});

    // Walk the path in order, recording the first step at which each candidate is targeted
    const encounterStep = new Map();
    for ( let w = 0; w < waypoints.length; w++ ) {
      const isFinal = w === (waypoints.length - 1);
      const occupied = new Set();
      for ( const {i, j, k} of this.token.getOccupiedGridSpaceOffsets(waypoints[w]) ) {
        const key = `${i},${j},${k}`;
        if ( !originSpaces.has(key) ) occupied.add(key);
      }
      for ( const token of candidates ) {
        if ( encounterStep.has(token) ) continue;
        const footprint = token.document.getOccupiedGridSpaceOffsets(token.document._source);
        const intersects = targetPath && footprint.some(({i, j, k}) => occupied.has(`${i},${j},${k}`));
        const withinReach = targetDestination && isFinal && finalRect.overlaps(token.bounds);
        if ( intersects || withinReach ) encounterStep.set(token, w);
      }
    }

    // Sort targets by encounter step, tie-breaking by center-to-center distance
    const finalCenter = {x: finalRect.x + (finalRect.width / 2), y: finalRect.y + (finalRect.height / 2)};
    const d2 = t => Math.pow(t.center.x - finalCenter.x, 2) + Math.pow(t.center.y - finalCenter.y, 2);
    let ordered = Array.from(encounterStep.keys()).sort((a, b) => {
      return (encounterStep.get(a) - encounterStep.get(b)) || (d2(a) - d2(b));
    });

    // Limit maximum affected targets, skipping those which are already dead
    if ( this.target.limit && (ordered.length > this.target.limit) ) {
      ordered = ordered.filter(token => !token.actor?.system.isDead).slice(0, this.target.limit);
    }
    return ordered.map(token => CrucibleAction.#getTargetFromToken(token.document));
  }

  /* -------------------------------------------- */

  /**
   * Compute the bounding rectangle of the token's grid footprint across one or more waypoints, optionally padded.
   * @param {object[]} waypoints    Waypoint positions to bound
   * @param {number} [pad=0]        Pixel padding applied to every side
   * @returns {PIXI.Rectangle}
   */
  #getMovementFootprintRect(waypoints, pad=0) {
    let minI = Infinity;
    let minJ = Infinity;
    let maxI = -Infinity;
    let maxJ = -Infinity;
    for ( const wp of waypoints ) {
      for ( const {i, j} of this.token.getOccupiedGridSpaceOffsets(wp) ) {
        if ( i < minI ) minI = i;
        if ( j < minJ ) minJ = j;
        if ( i > maxI ) maxI = i;
        if ( j > maxJ ) maxJ = j;
      }
    }
    const {x: x0, y: y0} = canvas.grid.getTopLeftPoint({i: minI, j: minJ});
    const {x: x1, y: y1} = canvas.grid.getTopLeftPoint({i: maxI + 1, j: maxJ + 1});
    return new PIXI.Rectangle(x0 - pad, y0 - pad, (x1 - x0) + (2 * pad), (y1 - y0) + (2 * pad));
  }

  /* -------------------------------------------- */

  /**
   * Acquire the members of the party, including the Actor performing this Action only if it may target itself.
   * @returns {ActionUseTarget[]}
   */
  #acquirePartyTargets() {
    const members = crucible.party?.system.actors;
    if ( !members?.has(this.actor) ) return [];
    const targets = [];
    for ( const actor of members ) {
      if ( (actor === this.actor) && !this.target.self ) continue;
      const token = actor.getActiveTokens(true, true)[0] ?? null;
      targets.push({actor, uuid: actor.uuid, name: actor.name, token});
    }
    return targets;
  }

  /* -------------------------------------------- */

  /**
   * Acquire the Actor performing this Action as its only target, preferring their Token when one is on the canvas.
   * @returns {ActionUseTarget[]}
   */
  #acquireSelfTargets() {
    const tokenTargets = this.actor.getActiveTokens(true, true).map(CrucibleAction.#getTargetFromToken);
    if ( tokenTargets.length ) return [tokenTargets[0]];
    return [{actor: this.actor, uuid: this.actor.uuid, name: this.actor.name, token: null}];
  }

  /* -------------------------------------------- */

  /**
   * Acquire targets from the Tokens within this action's region which match its target scope.
   * @returns {ActionUseTarget[]}
   */
  #acquireTargetsFromRegion() {
    const targetDispositions = this.#getTargetDispositions();
    const targets = [];
    for ( const tokenDoc of this.#getRegionTokens() ) {
      if ( !this.target.self && (tokenDoc.actor === this.actor) ) continue;       // Exclude self
      if ( !targetDispositions.includes(tokenDoc.disposition) ) continue;         // Require correct disposition
      targets.push(CrucibleAction.#getTargetFromToken(tokenDoc));
    }

    // Unlimited targets
    if ( !this.target.limit ) return targets;

    // If the target type is limited in the number it can affect, sort on proximity to the region origin
    const origin = this.region.shapes[0];
    for ( const t of targets ) {
      const c = t.token.getCenterPoint(t.token._source);
      t._d2 = Math.pow(c.x - origin.x, 2) + Math.pow(c.y - origin.y, 2);
    }
    targets.sort((a, b) => a._d2 - b._d2);
    return targets.slice(0, this.target.limit);
  }

  /* -------------------------------------------- */

  /**
   * Identify the visible Tokens contained within this action's region.
   * This needs to work with an ephemeral RegionDocument, so it cannot utilize RegionDocument#tokens directly.
   * A region resting upon a surface of another level also contains tokens on that level.
   * @returns {TokenDocument[]}
   */
  #getRegionTokens() {
    if ( !this.region ) return [];
    const targetLevel = this.region.flags.crucible?.targetLevel;
    const regionLevel = this.region.levels.first();
    const tokens = [];
    for ( const token of canvas.tokens.quadtree.getObjects(this.region.bounds) ) {
      const tokenDoc = token.document;
      if ( tokenDoc.hidden ) continue;
      const onTargetLevel = !!targetLevel && (tokenDoc._source.level === targetLevel);
      const position = onTargetLevel ? {...tokenDoc._source, level: regionLevel} : tokenDoc._source;
      if ( tokenDoc.testInsideRegion(this.region, position) ) tokens.push(tokenDoc);
    }
    return tokens;
  }

  /* -------------------------------------------- */

  /**
   * Acquire and validate the targets for a Single target action.
   * @param {boolean} strict
   * @returns {ActionUseTarget[]}
   */
  #acquireSingleTargets(strict) {
    const tokens = game.user.targets;
    const targetDispositions = this.#getTargetDispositions();
    let errorAll;

    // Too few targets
    if ( tokens.size < 1 ) {
      if ( strict ) throw new Error(_loc("ACTION.WARNINGS.InvalidTarget", {
        number: this.target.number,
        type: this.target.type,
        action: this.name
      }));
      return [];
    }

    // Too many targets
    if ( tokens.size > this.target.number ) {
      errorAll = _loc("ACTION.WARNINGS.IncorrectTargets", {
        number: this.target.number,
        type: this.target.type,
        action: this.name
      });
    }

    // Test each target
    const targets = [];
    for ( const token of tokens ) {
      const t = CrucibleAction.#getTargetFromToken(token);
      if ( errorAll ) t.error = errorAll;
      targets.push(t);
      if ( !this.token ) continue;
      // `token` is a placeable from game.user.targets while this.token is a TokenDocument, so compare by id
      if ( (token.id === this.token.id) && !this.target.self ) {
        t.error = _loc("ACTION.WARNINGS.CannotTargetSelf");
        continue;
      }
      // Enforce the action's target scope by disposition (an empty set means scope NONE/SELF, which is unrestricted here)
      if ( targetDispositions.length && !targetDispositions.includes(token.document.disposition) ) {
        t.error ||= _loc("ACTION.WARNINGS.InvalidTargetScope", {action: this.name});
        continue;
      }
      const range = crucible.api.canvas.grid.getLinearRangeCost(this.token.object, token);
      if ( this.range.minimum && (range < this.range.minimum) ) {
        t.error ||= _loc("ACTION.WARNINGS.MinimumRange", {min: this.range.minimum});
      }
      if ( this.range.maximum && (range > this.range.maximum) ) {
        t.error ||= _loc("ACTION.WARNINGS.MaximumRange", {max: this.range.maximum});
      }
    }
    return targets;
  }

  /* -------------------------------------------- */

  /**
   * Identify whether an action can be auto-confirmed by the Actor (User) who initiated it.
   * Actions are considered to affect another actor if they contain successful rolls or cause effects.
   * @returns {boolean}                           Can it be auto-confirmed?
   */
  canAutoConfirm() {
    const autoConfirm = game.settings.get("crucible", "autoConfirm");

    // No Auto-Confirm, not GM, or an irreversible action which a Gamemaster must confirm manually
    if ( !game.user.isGM || !autoConfirm || this.tags.has("irreversible") ) return false;

    // All Actions
    if ( autoConfirm === 2 ) return true;

    // Non-Offensive Actions Only
    for ( const actor of this.targets.keys() ) {
      if ( actor !== this.actor ) return false;
    }
    return true;
  }

  /* -------------------------------------------- */

  /**
   * Does this Action's target scope permit it to affect a certain Actor?
   * @param {CrucibleActor} actor   The Actor being considered as a target
   * @returns {boolean}
   */
  canTargetActor(actor) {
    if ( actor === this.actor ) return this.target.self || (this.target.scope === SYSTEM.ACTION.TARGET_SCOPES.SELF);
    const token = actor.getActiveTokens?.(true, true)[0] ?? null;
    if ( !token ) return false;
    const targets = [{token, actor, name: actor.name, uuid: actor.uuid}];
    this.#finalizeTargets(targets);
    const target = targets.find(t => t.actor === actor); // Hooks may remove or replace the candidate
    if ( !target || target.error ) return false;
    return this.#getTargetDispositions().includes(token.disposition);
  }

  /* -------------------------------------------- */

  /**
   * Determine the Token dispositions which this action's target scope permits.
   * @returns {number[]}
   */
  #getTargetDispositions() {
    const D = CONST.TOKEN_DISPOSITIONS;
    const S = SYSTEM.ACTION.TARGET_SCOPES;
    const scope = this.target.scope;
    if ( [S.NONE, S.SELF].includes(scope) ) return [];
    if ( S.ALL === scope ) return [D.FRIENDLY, D.NEUTRAL, D.HOSTILE];
    const groups = crucible.api.documents.CrucibleActor.getDispositionGroups(this.actor.getDisposition());
    return S.ALLIES === scope ? groups.ally : groups.enemy;
  }

  /* -------------------------------------------- */

  /**
   * Compute the degree to which a target is flanked by this Action's actor.
   * @param {CrucibleActor} target      An actor which this Action targets
   * @param {CrucibleToken} [token]     The Token being targeted, required before this Action's targets are assigned
   * @returns {number}                  The flanked stage which applies to this attacker, zero if none applies
   */
  computeFlanking(target, token=this.targets.get(target)?.token) {
    const attacker = this.token?.object;
    const defender = token?.object;
    if ( attacker && (attacker === defender) ) return 0; // A creature never flanks itself
    if ( !attacker || !defender ) return target.imposedFlanking;
    return attacker.getFlankingAgainst(defender, {includeSelf: this.target.type === "movement"}).flanked;
  }

  /* -------------------------------------------- */

  /**
   * Record the flanking each acquired target affords, and preview the boon it will award before the Action is used.
   * The best flanking among the targets is previewed, while each target is still rolled against its own.
   * Usage is shared between clones of a bound Action, so a boon which no longer applies is actively removed.
   * @param {Iterable<ActionUseTarget>} [targets]   Targets to annotate with flanking stages
   * @internal
   */
  _configureFlanking(targets=this.targets.values()) {
    delete this.usage.boons.flanked;
    let best = 0;
    for ( const target of targets ) {
      target.flanked = this.computeFlanking(target.actor, target.token);
      best = Math.max(best, target.flanked);
    }
    const eligible = this.usage.allowFlanking ?? (this.target.isAttack && (this.range.category === "melee"));
    if ( !best || !eligible ) return;
    this.usage.boons.flanked = {label: SYSTEM.RULES.condition.flanked.name, number: best};
  }

  /* -------------------------------------------- */

  /**
   * Classify whether this Action is an attack and its range category, from its fully prepared state.
   * An Action which disagrees overrides target.isAttack or range.category in its configure hook.
   * @protected
   */
  _classifyAttack() {
    // Static helpers: prepare() can run inside the DataModel constructor, before instance private members exist
    this.target.isAttack = CrucibleAction.#classifyIsAttack(this);
    const {region} = SYSTEM.ACTION.TARGET_TYPES[this.target.type];
    this.target.emanates = (region?.anchor === "self") && (region.shape !== "line");
    this.range.category = CrucibleAction.#classifyRangeCategory(this);
  }

  /* -------------------------------------------- */

  /**
   * Classify whether an Action is hostile: it can reach an enemy and either damages it or applies an effect to it.
   * @param {CrucibleAction} action
   * @returns {boolean}
   */
  static #classifyIsAttack(action) {
    const {SELF, ENEMIES, ALL} = SYSTEM.ACTION.TARGET_SCOPES;
    const reachesEnemies = scope => (scope === ENEMIES) || (scope === ALL);
    if ( SYSTEM.ACTION.TARGET_TYPES[action.target.type].scope <= SELF ) return false; // No external creature
    if ( !reachesEnemies(action.target.scope ?? ALL) ) return false;
    const damages = action.usage.hasDice && !action.usage.restoration && !action.tags.has("harmless");
    return damages || action.effects.some(e => reachesEnemies(e.scope));
  }

  /* -------------------------------------------- */

  /**
   * Classify how an Action reaches its targets from its target type, used weapons, and range.
   * @param {CrucibleAction} action
   * @returns {"none"|"melee"|"ranged"}
   */
  static #classifyRangeCategory(action) {
    const {type, scope, size, emanates} = action.target;
    const {SELF, ALL} = SYSTEM.ACTION.TARGET_SCOPES;
    if ( (SYSTEM.ACTION.TARGET_TYPES[type].scope <= SELF) || ((scope ?? ALL) <= SELF) ) return "none";
    if ( type === "party" ) return "none";
    if ( type === "movement" ) return "melee";
    const weapons = action.usage.strikes ?? [];
    if ( action.range.weapon ) {
      return ((weapons.length > 0) && weapons.every(w => w.config.category.ranged)) ? "ranged" : "melee";
    }

    // Compare the farthest distance reached from the actor, measured as the target region is drawn
    const extent = (emanates ? (size ?? action.range.maximum) : action.range.maximum) ?? 0;
    if ( extent <= 1 ) return "melee";
    if ( weapons.some(w => w.config.category.ranged) ) return "ranged";
    const reach = weapons.length ? Math.min(...weapons.map(w => w.system.range)) : 1;
    return (extent > reach) ? "ranged" : "melee";
  }

  /* -------------------------------------------- */

  /**
   * Pre-create the self actorUpdate and activation events before preActivate hooks run.
   * Drains any pre-accumulated usage.actorUpdates and usage.itemSnapshots into the events.
   */
  #initializeSelfEvents() {
    const actorUpdates = foundry.utils.expandObject(this.usage.actorUpdates);
    actorUpdates.items ??= [];
    const itemSnapshots = this.usage.itemSnapshots?.length ? this.usage.itemSnapshots : [];
    this.recordEvent({type: "actorUpdate", actorUpdates, itemSnapshots}, {start: true});
    this.recordEvent({type: "activation", resources: []}, {start: true});
  }

  /* -------------------------------------------- */

  /**
   * Record actor status, activation costs, and summons onto the pre-existing self events.
   */
  #recordSelfEvents() {

    // Finalize actor status on the pre-existing actorUpdate event
    const updateEvent = this.selfUpdateEvent;
    updateEvent.actorUpdates.system ||= {};
    if ( updateEvent.actorUpdates.system.status ) {
      console.error(`Crucible | "system.status" key present in actorUpdate event: ${this.name}`);
    }
    updateEvent.actorUpdates.system.status = Object.assign(
      updateEvent.actorUpdates.system.status || {}, {lastAction: this.id},
      foundry.utils.expandObject(this.usage.actorStatus));

    // Finalize activation costs on the pre-existing activation event
    const activationEvent = this.selfEvents.activation;
    for ( const [k, v] of Object.entries(this.cost) ) {
      if ( v && (k in SYSTEM.RESOURCES) ) activationEvent.resources.push({resource: k, delta: -v});
    }

    // Record summons
    if ( Array.isArray(this.usage.summons) ) {
      for ( const summon of this.usage.summons ) {
        this.recordEvent({type: "summon", summon});
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Record effect events for each target in the event stream based on the action's defined effects.
   * Effects are attached to qualifying roll events where possible, or recorded as standalone effect events.
   * If action creates a non-ephemeral region, ensure at least one self-effect to record it.
   */
  #recordEffectEvents() {

    // A tracking effect is only meaningful once a region has actually been placed
    let regionEffectRequired = !!this.region && this.persistRegion;
    if ( !this.effects.length && !regionEffectRequired ) return;

    // Bake @ref annotations now, last chance to do so
    const description = resolveReferences(this.description, this);
    const eventsByActor = this.eventsByActor;
    const allActors = Array.from(this.targets.keys());
    if ( !this.targets.has(this.actor) ) allActors.push(this.actor);
    for ( const target of allActors ) {
      const events = eventsByActor.get(target);
      for ( const [i, effectData] of this.effects.entries() ) {
        const event = this.#getQualifyingEvent(target, events, eventsByActor, effectData);
        if ( !event ) continue;
        if ( regionEffectRequired && (target === this.actor) ) regionEffectRequired = false;
        // Ensure each target has an independent copy of effect data
        const {_id, name, duration, statuses: origStatuses, system={}, showIcon} = foundry.utils.deepClone(effectData);
        const statuses = new Set(origStatuses);

        // Keep countdown (units-based) and event-expiry durations; drop empty durations, invalid for the core AE schema
        const effectDuration = duration.units ? duration : (duration.expiry ? {expiry: duration.expiry} : undefined);
        const effect = {
          _id: _id || SYSTEM.EFFECTS.getEffectId(this.id, {suffix: this.effects.length > 1 ? String(i) : ""}),
          name: name || this.name,
          description,
          img: this.img,
          origin: this.actor.uuid,
          duration: effectDuration,
          system,
          // TODO: Store more action information than just identifier, likely on data model rather than flags
          flags: {crucible: {originAction: this.#itemAwareId}}
        };
        if ( showIcon !== undefined ) effect.showIcon = showIcon; // Honor a per-effect icon-visibility override

        // Automatically configure damage-over-time or other generator-having statuses
        for ( const status of origStatuses ) {
          const fn = SYSTEM.EFFECTS[status];
          if ( typeof fn !== "function" ) continue;
          const ability = this.scaling.length ? this.scaling : undefined;
          const damageType = event?.roll?.data?.damage?.type || this.usage.damageType;
          const statusEffect = fn(this.actor, {ability, damageType});
          if ( statusEffect.system?.dot && !effect.system.dot?.length ) effect.system.dot = statusEffect.system.dot;
          if ( statusEffect.system?.changes && !effect.system.changes?.length ) {
            effect.system.changes = statusEffect.system.changes;
          }
          if ( statusEffect.statuses ) {
            for ( const s of statusEffect.statuses ) statuses.add(s);
          }
        }
        effect.statuses = Array.from(statuses);

        // Attach the effect to the qualifying event, or record a standalone effect event
        if ( event instanceof CrucibleActionEvent ) event.effects.push(effect);
        else this.recordEvent({type: "effect", target, effects: [effect]});
      }

      // If no self effect to track non-ephemeral region on, create one
      if ( regionEffectRequired && (target === this.actor) ) {
        const trackingId = this.gesture ? `${this.gesture.id} ${this.rune?.id ?? ""}` : this.id; // One per rune
        this.recordEvent({type: "effect", target, effects: [{
          _id: SYSTEM.EFFECTS.getEffectId(trackingId),
          name: this.name,
          description,
          img: this.img,
          origin: this.actor.uuid,
          showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS,
          system: {},
          flags: {crucible: {originAction: this.#itemAwareId}}
        }]});
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Perform an immediate region Action against the eligible Actors within the region, recording its events here.
   * @returns {Promise<void>}
   */
  async #recordImmediateRegionEvents() {
    const system = this.regionBehavior?.system;
    if ( !this.region || !this.persistRegion || !system?.immediate ) return;
    const behaviorData = this.schema.getField("regionBehavior.system").toObject(system);
    const behavior = new crucible.api.models.CrucibleActionRegionBehavior(behaviorData);
    const candidates = new Set(this.#getRegionTokens().map(t => t.actor).filter(Boolean));
    const regionAction = await behavior.activateImmediately({actor: this.actor, item: this.item, token: this.token,
      candidates: Array.from(candidates)});
    if ( !regionAction ) return;

    // Adopt its targets, then its events, omitting singleton events which this action already records
    for ( const [actor, target] of regionAction.targets ) {
      if ( !this.targets.has(actor) ) this.targets.set(actor, target);
    }
    for ( const event of regionAction.events ) {
      const isSingleton = CrucibleAction.#SINGLETON_EVENT_TYPES.has(event.type);
      if ( isSingleton && this.events.some(e => (e.type === event.type) && (e.target === event.target)) ) continue;
      Object.assign(this.recordEvent({type: event.type, target: event.target}), event);
    }
    this.#immediateTargets = Array.from(regionAction.targets.values());
  }

  /* -------------------------------------------- */

  /**
   * Identify the qualifying CrucibleActionEvent which enables an ActionEffect to be applied.
   * Return true if the effect may be applied unconditionally, or false if qualifications are unmet.
   * @param {CrucibleActor} target                               The target actor
   * @param {ActorEventGroup|undefined} events                   The pre-classified event group for this target
   * @param {Map<CrucibleActor, ActorEventGroup>} eventsByActor  Full events-by-actor map
   * @param {ActionEffect} effectData                            Effect data to consider
   * @returns {CrucibleActionEvent|true|false}
   */
  #getQualifyingEvent(target, events, eventsByActor, effectData) {
    const scopes = SYSTEM.ACTION.TARGET_SCOPES;
    const scope = effectData.scope ?? this.target.scope;
    const {type: resultType, all: resultAll} = effectData.result;

    // Eliminate conditions where the effect cannot apply
    if ( scope === scopes.NONE ) return false;
    if ( (scope === scopes.SELF) && !events?.isSelf ) return false;
    if ( events?.isSelf ) {
      const canAffectSelf = (scope === scopes.SELF) || (events.isTarget && (scope === scopes.ALL));
      if ( !canAffectSelf ) return false;
    }

    // When this actor rolled, the effect gates on those rolls
    if ( events?.roll.length ) return CrucibleAction.#testEventResult(events.roll, resultType, resultAll);

    // A SELF effect whose actor never rolled (its strikes are recorded against the targets) instead conditions on the
    // targets' rolls. Return true so the effect applies to SELF as a separate event.
    if ( (scope === scopes.SELF) && events && !events.isTarget ) {
      let actionHasRolls = false;
      for ( const [actor, otherEvents] of eventsByActor ) {
        if ( (actor === target) || !otherEvents.roll.length ) continue;
        actionHasRolls = true;
        if ( CrucibleAction.#testEventResult(otherEvents.roll, resultType, resultAll) ) return true;
      }
      if ( actionHasRolls ) return false; // Other targets rolled but none qualified
    }

    // No rolls for this actor (and none among other targets for a SELF effect): apply the no-rolls result
    return CrucibleAction.#testEventResult([], resultType, resultAll);
  }

  /* -------------------------------------------- */

  /**
   * Test whether an action effect should apply based on roll results in a set of events.
   * @param {CrucibleActionEvent[]} events      Events with rolls to test
   * @param {string} resultType                 The required result type
   * @param {boolean} resultAll                 Whether all rolls must match
   * @returns {CrucibleActionEvent|true|false}  The qualifying event, true for unconditional, or false for unmet
   */
  static #testEventResult(events, resultType, resultAll) {
    const hasRolls = events.length > 0;
    // Any result can be always applied
    if ( resultType === "any" ) return true;
    // Custom result types are never applied, for hooks only
    if ( resultType === "custom" ) return false;
    // If an "all" result is required, there must be rolls
    if ( resultAll && !hasRolls ) return false;
    // Special case: allow success (not "all") without rolls
    if ( (resultType === "success") && !resultAll && !hasRolls ) return true;

    // Define the test function for this result type
    const test = {
      success: r => r.isSuccess,
      successCritical: r => r.isCriticalSuccess,
      failure: r => r.isFailure,
      failureCritical: r => r.isCriticalFailure
    }[resultType];
    if ( !test ) return false;

    // All rolls must match: return the last event if all qualify
    if ( resultAll ) return events.every(e => test(e.roll)) ? events.at(-1) : false;

    // Any roll must match: return the first qualifying event
    return events.find(e => test(e.roll)) ?? false;
  }

  /* -------------------------------------------- */

  /**
   * Settle roll outcomes by flagging critical results, and report whether the action dealt damage or healing.
   * Runs after postActivate, the final phase permitted to mutate roll data.
   * @returns {boolean}    Whether this action dealt damage or healing to a target other than the actor.
   */
  #settleRollOutcomes() {
    let dealsDamage = false;
    for ( const event of this.events ) {
      if ( event.roll ) {
        if ( event.roll.isCriticalSuccess ) event.isCriticalSuccess = true;
        else if ( event.roll.isCriticalFailure ) event.isCriticalFailure = true;
      }
      dealsDamage ||= ((event.target !== this.actor) && (event.isDamage || event.isHealing));
    }
    return dealsDamage;
  }

  /* -------------------------------------------- */

  /**
   * Get the most recent attack to which this reaction responds, throwing a warning for the first requirement it fails.
   * @param {object} [options]
   * @param {CrucibleActor|null} [options.target]  The actor who must have been attacked, or null for the sole target
   * @param {number[]} [options.results]           Accepted results in AttackRoll.RESULT_TYPES, any if omitted
   * @param {string|string[]} [options.defense]    The defense, or one of the defenses, the attack must have targeted
   * @param {boolean} [options.melee=false]        Require a melee attack
   * @param {boolean} [options.strike=false]       Require a weapon Strike
   * @param {boolean} [options.single=false]       Require an attack with a single target
   * @param {boolean} [options.unconfirmed=false]  Require an attack which has not yet been confirmed
   * @returns {{action: CrucibleAction, target: CrucibleActor, events: CrucibleActionEvent[]}}  The attack, its
   *   attacked actor, and that actor's attack events which satisfy the requirements
   * @throws {Error} If the most recent action does not satisfy every requirement
   */
  requirePriorAttack({target=this.actor, results, defense, melee=false, strike=false, single=false,
    unconfirmed=false}={}) {
    const fail = (key, data={}) => {
      throw new Error(_loc(`ACTION.WARNINGS.${key}`, {action: this.name, ...data}));
    };
    const either = labels => new Intl.ListFormat(game.i18n.lang, {style: "long", type: "disjunction"}).format(labels);
    const action = ChatMessage.implementation.getLastAction();
    if ( unconfirmed && action?.message.flags.crucible.confirmed ) fail("AlreadyConfirmed");
    if ( !action?.target.isAttack ) fail("MustReactAttack");
    if ( strike && !action.tags.has("strike") ) fail("MustReactStrike");
    if ( melee && (action.range.category !== "melee") ) fail("MustReactMelee");
    const attacked = Array.from(action.eventsByTarget.keys());
    if ( (single || (target === null)) && (attacked.length !== 1) ) fail("MustReactSingleTarget");
    target ??= attacked[0];
    if ( !action.eventsByTarget.has(target) ) fail("MustReactTargeted");

    // The attacked actor's attack rolls which targeted the required defense with an accepted result
    let events = action.eventsByTarget.get(target).roll;
    if ( defense ) {
      const defenses = [defense].flat();
      events = events.filter(e => defenses.includes(e.roll.data.defenseType));
      if ( !events.length ) fail("MustReactDefense", {defense: either(defenses.map(d => _loc(SYSTEM.DEFENSES[d].label)))});
    }
    if ( results ) {
      events = events.filter(e => results.includes(e.roll.data.result));
      const labels = results.map(r => _loc(crucible.api.dice.AttackRoll.RESULT_TYPE_LABELS[r]));
      if ( !events.length ) fail("MustReactResult", {results: either(labels)});
    }
    return {action, target, events};
  }

  /* -------------------------------------------- */

  /**
   * Resolve the event stream against an ephemeral simulation of each affected actor. Each event's intended resource
   * deltas are applied to the actor's clone in chronological order - honoring pool overflow, clamps, status- and
   * action-scoped constraints, and statuses applied by earlier events - and the realized change is written back so the
   * recorded stream is exact and reverses accurately.
   * Resolving again treats the realized deltas as intended, re-resolving them against each actor's current state.
   * @param {object} [options]
   * @param {boolean} [options.dryRun=false]  Simulate without recording realized deltas or marking the stream resolved
   * @returns {Promise<Map<CrucibleActor, CrucibleActor>>}  The simulated end state of each affected actor
   */
  async resolveEventStream({dryRun=false}={}) {
    const outcomes = await this.#simulateEventStream({record: !dryRun});
    if ( !dryRun ) this.#eventStreamResolved = true;
    return outcomes;
  }

  /* -------------------------------------------- */

  /**
   * Simulate the event stream on a clone of each affected actor, in chronological order.
   * @param {object} options
   * @param {boolean} options.record    Write each event's realized resource deltas back onto the event
   * @param {Set<CrucibleActor>} [options.actors]  Only simulate these actors; each actor's clone is independent
   * @returns {Promise<Map<CrucibleActor, CrucibleActor>>}  The simulated end state of each affected actor
   */
  async #simulateEventStream({record, actors}) {
    const clones = new Map();
    const cloneFor = actor => {
      if ( !clones.has(actor) ) {
        const clone = actor.clone({}, {keepId: true});

        // Prevent unintended side effects on dependent tokens (like specialStatusEffects)
        for ( const scene of clone._dependentTokens.keys() ) clone._dependentTokens.delete(scene);
        clones.set(actor, clone);
      }
      return clones.get(actor);
    };

    for ( const event of this.events ) {
      if ( event.negated ) continue; // Negated events contribute nothing to the simulated state
      const actor = event.target;
      if ( actors && !actors.has(actor) ) continue;

      // Gather this event's intended resource deltas and their damage annotations
      const intended = {};
      const annotations = {};
      if ( event.roll && !this.#eventStreamResolved ) {
        const damage = event.roll.data.damage || {};
        if ( !damage.harmless ) {
          const resource = damage.resource ?? "health";
          const cfg = SYSTEM.RESOURCES[resource];
          const restoration = !!damage.restoration;
          intended[resource] = (intended[resource] ?? 0) + ((damage.total ?? 0) * (restoration ? 1 : -1)
            * (cfg.type === "reserve" ? -1 : 1));
          annotations[resource] = {damageType: damage.type, restoration}; // Damage type annotation, see GH #1204
        }
      }
      for ( const entry of event.resources ) {
        intended[entry.resource] = (intended[entry.resource] ?? 0) + entry.delta;
        annotations[entry.resource] ??= {damageType: entry.damageType, restoration: entry.restoration};
      }

      // Targets without a simulable Actor keep their raw deltas (e.g. the transient Environment actor)
      if ( !actor?.system ) {
        if ( record ) event.resources = Object.entries(intended).map(([resource, delta]) => ({resource, delta,
          damageType: annotations[resource]?.damageType, restoration: annotations[resource]?.restoration}));
        continue;
      }

      // Apply the intended resource changes to the simulation, diffing the prior state against the mutated clone
      const clone = cloneFor(actor);
      const constraints = (actor === this.actor) ? this.usage.resourceConstraints : undefined;
      const before = foundry.utils.deepClone(clone.system.resources);
      if ( !foundry.utils.isEmpty(intended) ) await clone.alterResources(intended, {}, {commit: false, constraints});
      const after = clone.system.resources;

      // Write realized per-resource deltas back (intended pools always recorded; overflowed reserve pools added)
      if ( record ) {
        const resources = new Set(Object.keys(intended));
        for ( const k in after ) if ( after[k].value !== before[k].value ) resources.add(k);
        event.resources = Array.from(resources, resource => {
          const ann = annotations[resource] ?? annotations[SYSTEM.RESOURCES[resource]?.sibling] ?? {};
          return {resource, delta: after[resource].value - before[resource].value,
            damageType: ann.damageType, restoration: ann.restoration};
        });
      }

      // Apply this event's effects so subsequent events observe the resulting statuses (point-in-time)
      if ( event.effects.length ) await clone._applyActionEffects(event.effects, {commit: false});
    }
    return clones;
  }

  /* -------------------------------------------- */

  /**
   * The final authority over the event stream before persistence. Stage the last system-level effect changes
   * (break invisibility, derive post-movement statuses incl. grapple breaks), then snapshot the pre-action state of
   * every deleted/updated effect so the change can be reversed.
   */
  #finalizeEvents() {

    // Remove an invisibility effect if this action breaks it
    this.#expireInvisibility();

    // Targets of an attack become aware of it
    this.#expireUnaware();

    // Attach derived movement-based statuses
    for ( const event of this.events ) {
      if ( event.type === "movement" ) this.#deriveMovementStatus(event);
    }

    // Finalize effect data
    for ( const event of this.events ) {
      for ( const effect of event.effects ) {

        // An UNSTOPPABLE movement-blocker cannot be knocked Prone
        if ( effect.statuses?.length && (effect._action !== "delete")
          && (event.target?.system.movement.blockerStrength >= SYSTEM.ACTOR.MOVEMENT_STRENGTHS.UNSTOPPABLE) ) {
          effect.statuses = effect.statuses.filter(s => s !== "prone");
        }

        // Snapshot current state for deletions and updates so reversal is possible
        if ( (effect._action === "delete") || (effect._action === "update") ) {
          const live = event.target?.effects.get(effect._id);
          if ( live ) effect._snapshot = live.toObject();
        }

        // Annotate effects
        else {
          const d = event.roll?.data;
          effect.system ??= {};
          const properties = new Set(effect.system.properties);

          // Spell-applied effects gain the magical property
          if ( this.tags.has("spell") || this.tags.has("iconicSpell") ) properties.add("magical");

          // Populate effect removal difficulty unless it is fixed or forbidden
          if ( effect.system.dc === undefined ) {
            effect.system.dc = d
              ? SYSTEM.PASSIVE_BASE + (d.ability ?? 0) + (d.skill ?? 0) + (d.enchantment ?? 0)
              : SYSTEM.PASSIVE_BASE + (this.actor?.system.advancement?.level ?? 0);
          }
          if ( Number.isFinite(effect.system.dc) ) properties.add("removable");
          effect.system.properties = Array.from(properties);
        }
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Stage deletion of the Invisible status on the acting actor if this action breaks invisibility.
   */
  #expireInvisibility() {
    if ( !this.actor?.statuses.has("invisible") ) return;
    if ( !this.breaksInvisibility ) return;
    const activation = this.selfEvents.activation;
    for ( const effect of this.actor.effects ) {
      if ( !effect.statuses.has("invisible") ) continue;
      activation.effects.push({_id: effect.id, _action: "delete"});
    }
  }

  /* -------------------------------------------- */

  /**
   * Stage removal of the Unaware status from every target of an attack once the action resolves.
   */
  #expireUnaware() {
    if ( !this.target.isAttack ) return;
    for ( const target of this.targets.keys() ) {
      if ( !target.statuses?.has("unaware") ) continue;
      const effects = target.effects.map(e => e.planStatusRemoval("unaware")).filter(Boolean);
      if ( effects.length ) this.recordEvent({type: "effect", target, effects});
    }
  }

  /* -------------------------------------------- */

  /**
   * Compute the amount of damage dealt by a certain action
   * @param {DamageData} damage     The component details of the damage dealt
   * @returns {number}              The total damage dealt
   */
  static computeDamage({overflow=1, multiplier=1, base=0, bonus=0, resistance=0, restoration=false}={}) {

    // Compute damage before any mitigation
    if ( overflow < 0 ) multiplier = 1; // A miss is never scaled by the multiplier
    const preMitigation = (overflow * multiplier) + base + bonus;
    if ( preMitigation <= 0 ) return 0; // If the pre-mitigation amount did no damage, not increased by vulnerability

    // Resistance and Vulnerability does not apply to Restoration
    const postMitigation = restoration ? preMitigation : preMitigation - resistance;

    // Constrain total damage between 0 and 2x the pre-mitigation value
    return Math.clamp(postMitigation, 0, 2 * preMitigation);
  }

  /* -------------------------------------------- */
  /*  Weapon Selection                            */
  /* -------------------------------------------- */

  /**
   * Does this Action offer a choice of which weapon to use?
   * @returns {boolean}
   */
  get allowWeaponChoice() {
    if ( !this.usage.weaponChoices ) return false;
    return !!this.actor?.equipment.weapons.hasChoice;
  }

  /* -------------------------------------------- */

  /**
   * @typedef CrucibleActionWeaponChoice
   * @property {CrucibleItem} item    The candidate weapon Item
   * @property {string} id            The choice identifier: the weapon id, or "mainhandUnarmed"/"offhandUnarmed"
   * @property {string} label         A display label including the equipment slot
   * @property {boolean} viable       Whether the weapon is VALID for this action (passes requirement tags)
   */

  /**
   * Enumerate the VALID weapons for this action - structurally usable, regardless of their current availability.
   * Requirement tags further restrict viability during action preparation.
   * Load state, range, cost, and dropped status are availability concerns (_getWeaponAvailability).
   * An exception for `reload` actions: only reloadable weapons which currently unloaded are valid.
   * @returns {CrucibleActionWeaponChoice[]|null}  The candidate weapons, or null when no choice is presented
   * @protected
   */
  _prepareWeaponChoices() {
    const isWeaponAction = this.tags.has("strike") || this.tags.has("reload");
    const isForced = ["mainhand", "offhand", "twohand"].some(t => this.tags.has(t))
      || (this.tags.has("strike") && this.usage.weapon); // A specific weapon is required
    if ( !isWeaponAction || isForced ) return null;
    const w = this.actor.equipment.weapons;
    const isReload = this.tags.has("reload");

    const choices = [];
    const addChoice = (weapon, id, slotLabel) => {
      if ( !weapon ) return;
      if ( isReload && (!weapon.config.category.reload || !weapon.system.needsReload) ) return;
      choices.push({item: weapon, id, label: `${weapon.name} (${slotLabel})`, viable: true});
    };
    addChoice(w.mainhand, w.mainhand?.id || "mainhandUnarmed", SYSTEM.WEAPON.SLOTS.labels.MAINHAND);
    addChoice(w.offhand, w.offhand?.id || "offhandUnarmed", SYSTEM.WEAPON.SLOTS.labels.OFFHAND);
    for ( const n of w.natural ) addChoice(n, n.id, SYSTEM.WEAPON.PROPERTIES.natural.label);

    // Dropped weapons remain valid choices (but unavailable) so the player is reminded their weapon is dropped
    if ( !isReload ) {
      addChoice(w.dropped.mainhand, w.dropped.mainhand?.id, SYSTEM.WEAPON.SLOTS.labels.MAINHAND);
      addChoice(w.dropped.offhand, w.dropped.offhand?.id, SYSTEM.WEAPON.SLOTS.labels.OFFHAND);
    }
    return choices;
  }

  /* -------------------------------------------- */

  /**
   * Get the VALID weapon choices for this action (those which pass requirement tags). Availability is evaluated
   * separately via {@link _getWeaponAvailability}.
   * @returns {CrucibleActionWeaponChoice[]}
   */
  getValidWeaponChoices() {
    return (this.usage.weaponChoices ?? []).filter(c => c.viable);
  }

  /* -------------------------------------------- */

  /**
   * Choose which VALID weapon this action uses, honoring an explicit weapon choice if one was made.
   * Candidates are ordered by availability rank, then by preference.
   * @returns {CrucibleItem|undefined}
   * @internal
   */
  _chooseBestWeapon() {
    const choices = this.getValidWeaponChoices();
    const locked = this.usage.weaponChoice ? choices.find(c => c.id === this.usage.weaponChoice) : null;
    if ( locked ) return locked.item;

    // Rank candidates against the first user target
    const target = (canvas.ready && this.token?.object && game.user.targets.size)
      ? game.user.targets.values().next().value : null;
    let best;
    for ( const {item} of choices ) {
      const {rank} = this._getWeaponAvailability(item, {target});
      const preference = this._getWeaponPreference(item);
      if ( !best || (rank > best.rank) || ((rank === best.rank) && (preference > best.preference)) ) {
        best = {item, rank, preference};
      }
    }
    return best?.item;
  }

  /* -------------------------------------------- */

  /**
   * Evaluate whether a VALID weapon can currently be used for this action against an optional target.
   * Checks run in a fixed priority order (range, cost, load, dropped) - unavailability is explained by the first
   * failed check, while the availability rank is defined by the number of checks passed.
   * @param {CrucibleItem} weapon                     The candidate weapon
   * @param {object} [options]
   * @param {CrucibleTokenObject} [options.target]    The target token object, used for the range check
   * @returns {{available: boolean, reason: string|null, rank: number}}
   * @internal
   */
  _getWeaponAvailability(weapon, {target}={}) {
    let rank = 0;

    // Out of range (skipped when range is indeterminate: no target or no rendered canvas)
    if ( target && this.token?.object && canvas.ready ) {
      const dist = crucible.api.canvas.grid.getLinearRangeCost(this.token.object, target);
      let max = this.range.maximum ?? 0;
      if ( this.range.weapon ) max = (this._source.range.maximum ?? 0) + (weapon.system.range ?? 0);
      else if ( this.tags.has("thrown") ) max = (this._source.range.maximum ?? 0) + weapon.system.thrownRange;
      const min = this._source.range.minimum ?? 0;
      if ( (max && (dist > max)) || (min && (dist < min)) ) return {available: false, reason: "outOfRange", rank};
    }
    rank++;

    // Unaffordable
    const base = this.usage.baseActionCost ?? this.cost.action;
    const cost = this.cost.weapon ? (base + (weapon.system.actionCost || 0)) : this.cost.action;
    if ( cost > this.actor.resources.action.value ) return {available: false, reason: "unaffordable", rank};
    rank++;

    // Not loaded
    if ( weapon.system.needsReload ) return {available: false, reason: "notLoaded", rank};
    rank++;

    // Dropped
    if ( weapon.system.dropped ) return {available: false, reason: "dropped", rank};
    rank++;
    return {available: true, reason: null, rank};
  }

  /* -------------------------------------------- */

  /**
   * Score how strongly this action prefers a VALID weapon among candidates of equal availability.
   * @param {CrucibleItem} weapon     The candidate weapon
   * @returns {number}                A higher score is preferred
   * @protected
   */
  _getWeaponPreference(weapon) {
    let preference = 0;
    if ( this.tags.has(weapon.system.damageType) ) preference += 2; // Matches a damage type tag
    if ( !weapon.system.properties.has("natural") ) preference += 1; // Equipped over natural
    return preference;
  }

  /* -------------------------------------------- */
  /*  Action Lifecycle Methods                    */
  /* -------------------------------------------- */

  /**
   * A generator which provides the test conditions for action lifecycle.
   * @yields {Record<string, function>}
   * @protected
   */
  * _tests() {
    yield* this.tags.tags();
    yield this.hooks;
  }

  /* -------------------------------------------- */

  /**
   * Synchronously invoke an action hook across all tag handlers and this action's own hooks, bound to the action.
   * @param {string} hookName     The hook name in {@link SYSTEM.ACTION_HOOKS}
   * @param {...*} args           Arguments forwarded to each handler
   * @throws {Error}              If the hook is async, or a handler throws and the hook's metadata sets throws.
   * @protected
   */
  _callActionHooks(hookName, ...args) {
    const cfg = SYSTEM.ACTION_HOOKS[hookName];
    if ( !cfg ) throw new Error(`Invalid Action hook "${hookName}"`);
    if ( cfg.async ) throw new Error(`Action hook "${hookName}" is async; use _callActionHooksAsync`);
    for ( const test of this._tests() ) {
      const fn = test[hookName];
      if ( !(fn instanceof Function) ) continue;
      if ( CONFIG.debug.crucibleHooks ) console.debug(`Calling "${hookName}" action hook for Action "${this.id}"`);
      try {
        fn.call(this, ...args);
      } catch(err) {
        if ( cfg.throws ) throw err;
        console.error(new Error(`The "${hookName}" action hook failed for Action "${this.id}"`, {cause: err}));
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Asynchronously invoke an action hook across all tag handlers and this action's own hooks, awaiting each in order.
   * @param {string} hookName     The hook name in {@link SYSTEM.ACTION_HOOKS}
   * @param {...*} args           Arguments forwarded to each handler
   * @returns {Promise<void>}
   * @throws {Error}              If a handler throws and the hook's metadata sets throws.
   * @protected
   */
  async _callActionHooksAsync(hookName, ...args) {
    const cfg = SYSTEM.ACTION_HOOKS[hookName];
    if ( !cfg ) throw new Error(`Invalid Action hook "${hookName}"`);
    for ( const test of this._tests() ) {
      const fn = test[hookName];
      if ( !(fn instanceof Function) ) continue;
      if ( CONFIG.debug.crucibleHooks ) console.debug(`Calling "${hookName}" action hook for Action "${this.id}"`);
      try {
        await fn.call(this, ...args);
      } catch(err) {
        if ( cfg.throws ) throw err;
        console.error(new Error(`The "${hookName}" action hook failed for Action "${this.id}"`, {cause: err}));
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Configure aspects of action usage before the action is prepared.
   * @protected
   */
  _configureUsage() {
    // Reset flags that are determined during action preparation
    this.usage.hasDice = false;
    delete this.usage.consumeUses;

    // Reset cost fields to their source values so that repeated prepare() calls do not accumulate costs
    const sc = this._source.cost;
    this.cost.action = sc.action;
    this.cost.focus = sc.focus;
    this.cost.heroism = sc.heroism;
    this.cost.hands = sc.hands;

    // Reset bonuses for the same reason; tag and hook contributions below are accumulated onto these baselines
    Object.assign(this.usage.bonuses, {
      ability: 0,
      skill: 0,
      enchantment: 0,
      damageBonus: 0,
      multiplier: 1,
      criticalSuccessThreshold: 0
    });

    // Configure tags
    if ( this.target.type === "movement" ) this.tags.add("movement");
    if ( this.target.type === "party" ) this.tags.add("party");
    if ( this.target.type === "summon" ) this.tags.add("summon");

    // Configure bonuses
    this.usage.bonuses.ability = this.actor.getAbilityBonus(this.scaling);
    this.usage.bonuses.skill = this.actor.getSkillBonus(this.training);

    // Call configuration hooks
    this._callActionHooks("initialize");

    // An action provided by a weapon strikes with that weapon, unless a hook designated another
    if ( (this.item?.type === "weapon") && this.tags.has("strike") ) this.usage.weapon ??= this.item;

    // Build the weapon choice set now so requirement tags can filter it during the later prepare pass
    this.usage.weaponChoices = this._prepareWeaponChoices();
  }

  /* -------------------------------------------- */

  /**
   * Preparation, the first step in the Action life-cycle.
   * @protected
   */
  _prepare() {
    this._unmetRequirements = undefined;

    // Global preparation rules
    if ( this.actor.statuses.has("disoriented") && this.cost.focus ) this.cost.focus += 1;

    // Persistent-region-specific preparation
    if ( this.persistRegion && this.regionBehavior ) {
      const defaultBehavior = {
        name: this.name,
        system: {
          action: {
            id: crucible.api.methods.generateId(`${this.id}Region`),
            name: this.name,
            img: this.img,
            description: this.description
          }
        }
      };
      this.regionBehavior = foundry.utils.mergeObject(defaultBehavior, this.regionBehavior);
    }

    // Action-specific preparation
    this._callActionHooks("prepare");
    this.actor?.callActorHooks("prepareAction", this);

    // Dedupe ability scaling
    const scaling = new Set(this.scaling);
    this.scaling.length = 0;
    this.scaling.push(...scaling);

    // Final cost overrides
    if ( this.actor.statuses.has("limitless") ) {
      this.cost.action = 0;
      this.cost.focus = 0;
      this.cost.heroism = 0;
    }

    // Substitute unspendable Focus with Heroism, only when the added Heroism is affordable
    else if ( this.cost.focus > 0 ) {
      const spendableFocus = this._focusBlockReason() ? 0 : this.actor.resources.focus.value;
      const shortfall = Math.max(0, this.cost.focus - spendableFocus);
      if ( (shortfall > 0) && (this.actor.resources.heroism.value >= (shortfall + this.cost.heroism)) ) {
        this.cost.focus -= shortfall;
        this.cost.heroism += shortfall;
      }
    }

    // Classify attack intent and range category once every tag and hook has prepared the action
    this._classifyAttack();
  }

  /* -------------------------------------------- */

  /**
   * Test which requirement tags this actor fails.
   * @returns {Record<string, string>}
   */
  #testRequirements() {
    const unmet = {};
    if ( !this.actor ) return unmet;
    for ( const tag of this.tags.tags() ) {
      if ( !(tag.canUse instanceof Function) ) continue;
      try {
        if ( tag.canUse.call(this) === false ) unmet[tag.tag] = tag.tooltip ? _loc(tag.tooltip) : "";
      } catch(err) {
        unmet[tag.tag] = err.message;
      }
    }
    return unmet;
  }

  /* -------------------------------------------- */

  /**
   * Test whether an action can be performed before it has been fully configured.
   * This test should provide an early rejection that prevents the configuration dialog from being presented.
   * This test can only rely on initially known tags, for example preventing a reaction from occurring on your own turn.
   * @throws {Error}                          An error if the action cannot be taken
   * @protected
   */
  _canUse() {
    const r = this.actor.system.resources;

    // Cannot act while incapacitated, except involuntarily
    if ( this.actor.isIncapacitated && !this.tags.has("involuntary") ) {
      throw new Error(_loc("ACTION.WARNINGS.Incapacitated", {name: this.actor.name}));
    }

    // Cannot act with a forbidden status or without a required one
    this._testActorStatus();

    // Cannot spend focus
    if ( this.cost.focus ) {
      const blockReason = this._focusBlockReason();
      if ( blockReason ) throw new Error(_loc("ACTION.WARNINGS.CannotSpendFocus", {
        name: this.actor.name,
        status: _loc(blockReason)
      }));
    }

    // Cannot afford action cost
    if ( this.cost.action > r.action.value ) {
      throw new Error(_loc("ACTION.WARNINGS.CannotAffordCost", {
        name: this.actor.name,
        resource: SYSTEM.RESOURCES.action.label,
        action: this.name
      }));
    }

    // Cannot afford focus cost
    if ( this.cost.focus > r.focus.value ) {
      throw new Error(_loc("ACTION.WARNINGS.CannotAffordCost", {
        name: this.actor.name,
        resource: SYSTEM.RESOURCES.focus.label,
        action: this.name
      }));
    }

    // Cannot afford heroism cost
    if ( this.cost.heroism > r.heroism.value ) {
      throw new Error(_loc("ACTION.WARNINGS.CannotAffordCost", {
        name: this.actor.name,
        resource: SYSTEM.RESOURCES.heroism.label,
        action: this.name
      }));
    }

    // Cannot afford hands cost
    if ( this.cost.hands > this.usage.availableHands ) {
      const plurals = new Intl.PluralRules(game.i18n.lang);
      const error = this.tags.has("spell") ? "SPELL.WARNINGS.CannotAffordHands" : "ACTION.WARNINGS.CannotAffordHands";
      throw new Error(_loc(`${error}.${plurals.select(this.cost.hands)}`, {
        name: this.actor.name,
        hands: this.cost.hands,
        action: this.name
      }));
    }

    // Cannot use physical scaling
    if ( !this.actor.abilities.strength.value && this.scaling.length && this.scaling.every(s => ["strength", "toughness", "dexterity"].includes(s)) ) {
      throw new Error(_loc("ACTION.WARNINGS.NoAbility", {
        actor: this.actor.name,
        ability: SYSTEM.ABILITIES.strength.label,
        action: this.name
      }));
    }

    // Cannot use mental scaling
    if ( !this.actor.abilities.wisdom.value && this.scaling.length && this.scaling.every(s => ["wisdom", "presence", "intellect"].includes(s)) ) {
      throw new Error(_loc("ACTION.WARNINGS.NoAbility", {
        actor: this.actor.name,
        ability: SYSTEM.ABILITIES.wisdom.label,
        action: this.name
      }));
    }

    // Test each action tag
    for ( const test of this._tests() ) {
      if ( !(test.canUse instanceof Function) ) continue;
      let errorReason;
      let blocked = false;
      let errorOptions = {};
      try {
        const can = test.canUse.call(this);
        if ( can === false ) {
          blocked = true;
          if ( test.label ) errorReason = _loc("ACTION.WARNINGS.CannotUseTagGeneric", {tag: test.label});
        }
      } catch(err) {
        blocked = true;
        errorReason = err.message;
        errorOptions = {cause: err};
      }
      if ( blocked ) {
        const key = errorReason ? "ACTION.WARNINGS.CannotUseReason" : "ACTION.WARNINGS.CannotUse";
        throw new Error(_loc(key, {
          name: this.actor.name,
          action: this.name,
          reason: errorReason
        }, errorOptions));
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Identify the first reason why focus expenditure is blocked, if any.
   * @returns {string}
   * @protected
   */
  _focusBlockReason() {
    const block = {...this.actor.resources.focus.block};
    for ( const [reason, blocked] of Object.entries(this.usage.focusBlock) ) block[reason] = blocked || "";
    return Object.values(block).find(Boolean) ?? "";
  }

  /* -------------------------------------------- */

  /**
   * Test whether the acting creature satisfies the status requirements of this action.
   * @throws {Error}                          An error if a status requirement is unmet
   * @protected
   */
  _testActorStatus() {
    const rules = this.usage.requireActorStatus;
    if ( foundry.utils.isEmpty(rules) ) return;
    const unmet = CrucibleAction.#findUnmetStatus(rules, this.actor.getEffectiveStatuses(this.token));
    if ( !unmet ) return;
    const warning = unmet.hasStatus ? "ACTION.WARNINGS.BadStatus" : "ACTION.WARNINGS.RequiresActorStatus";
    throw new Error(_loc(warning, {action: this.name, status: unmet.label}));
  }

  /* -------------------------------------------- */

  /**
   * Test whether each target satisfies the status requirements of this action, recording an error on any which do not.
   * @param {ActionUseTarget[]} targets       The candidate targets
   * @protected
   */
  _testTargetStatus(targets) {
    const rules = this.usage.requireTargetStatus;
    if ( foundry.utils.isEmpty(rules) ) return;
    for ( const target of targets ) {
      if ( !target.actor || target.error ) continue;
      const statuses = target.actor.getEffectiveStatuses(target.token, this.token);
      const unmet = CrucibleAction.#findUnmetStatus(rules, statuses);
      if ( !unmet ) continue;
      const warning = unmet.hasStatus ? "ACTION.WARNINGS.BadTargetStatus" : "ACTION.WARNINGS.RequiresStatus";
      target.error = _loc(warning, {action: this.name, status: unmet.label});
    }
  }

  /* -------------------------------------------- */

  /**
   * Find the first status rule which a set of statuses does not satisfy.
   * @param {Record<string, Record<string, boolean|null>>} rules  Rules for each status id, keyed by source
   * @param {Set<string>} statuses                                The effective statuses to test
   * @returns {{label: string, hasStatus: boolean}|null}          The unmet status, or null if every rule is satisfied
   */
  static #findUnmetStatus(rules, statuses) {
    for ( const [id, sources] of Object.entries(rules) ) {
      const requirements = Object.values(sources);
      if ( requirements.includes(null) ) continue; // Any source may waive the rule
      const hasStatus = statuses.has(id);
      if ( requirements.includes(!hasStatus) ) return {label: _loc(SYSTEM.RULES.condition[id]?.name ?? id), hasStatus};
    }
    return null;
  }

  /* -------------------------------------------- */

  /**
   * Should this Action be displayed on a character sheet as available for use?
   * @returns {boolean}                 Should the action be displayed?
   * @internal
   */
  _displayOnSheet() {
    try {
      this._testActorStatus();
      for ( const test of this._tests() ) {
        if ( !(test.canUse instanceof Function) ) continue;
        if ( test.canUse.call(this) === false ) return false;
      }
    } catch(err) {
      return false;
    }
    return true;
  }

  /* -------------------------------------------- */

  /**
   * Activate the configured action against its targets, recording its events up to their resolution.
   * @throws {Error}                          An error which prevents action activation
   * @protected
   */
  async _activate() {
    this.#initializeSelfEvents(); // Before pre-activation hooks, which may record onto self events
    await this._preActivate();
    for ( const [actor, {token}] of this.targets ) await this._roll(actor, token);
    await this._post();
  }

  /* -------------------------------------------- */

  /**
   * Pre-activation steps which happen after dialog configuration of the action but before the action is evaluated.
   * This could be used to mutate the array of targets which are affected by the action.
   *
   * This is also the ideal lifecycle event within which to throw an error which prevents action usage conditional
   * on the selected array of targets.
   *
   * @throws {Error}                          An error which prevents action activation
   * @protected
   */
  async _preActivate() {
    await this._callActionHooksAsync("preActivate");
    this.actor.callActorHooks("preActivateAction", this);
    this._canUse();
  }

  /* -------------------------------------------- */

  /**
   * Handle execution of dice rolls associated with the Action.
   * Tag and hook roll methods create events directly via recordEvent.
   * @param {CrucibleActor} target        The target actor for this roll sequence
   * @param {CrucibleToken} [token]       The target's token document
   * @protected
   */
  async _roll(target, token) {
    await this._callActionHooksAsync("roll", target, token);
    await this.actor.callActorHooksAsync("rollAction", this, target, token);
  }

  /* -------------------------------------------- */

  /**
   * Record self and effect events, apply post-roll hooks to the event stream, then settle roll outcomes.
   * Each hook receives the full action context via `this` and can access the event stream, eventsByTarget, etc.
   * @returns {Promise<void>}
   * @protected
   */
  async _post() {
    this.#recordSelfEvents();
    this.#recordEffectEvents();
    await this._callActionHooksAsync("postActivate");
    const dealsDamage = this.#settleRollOutcomes();
    if ( dealsDamage ) this.actor.callActorHooks("applyCriticalEffects", this);
  }

  /* -------------------------------------------- */

  /**
   * Give each recipient a final say over the events it receives, then resolve and finalize the event stream.
   * @returns {Promise<void>}
   * @protected
   */
  async _finalize() {
    await this.#recordImmediateRegionEvents();
    for ( const [actor, group] of Array.from(this.eventsByActor) ) { // Hooks may record or negate events
      actor.callActorHooks("receiveAction", this, group.all);
    }
    await this.resolveEventStream();
    this.actor.callActorHooks("finalizeAction", this);
    await this.#recordEffectSuppression();
    this.#validateDependentEffects();
    this.#finalizeEvents();
  }

  /* -------------------------------------------- */

  /**
   * Record suppression for ActiveEffects which are indirectly deactivated as a result of this action.
   * @returns {Promise<void>}
   */
  async #recordEffectSuppression() {

    // Identify actors who have some maintained effects that are at risk
    const candidates = new Set();
    for ( const actor of this.eventsByActor.keys() ) {
      if ( !actor.isIncapacitated && actor.maintainedEffects?.length ) candidates.add(actor);
    }
    if ( !candidates.size ) return;

    // Simulate event stream for those actors to see if they lose concentration on their maintained effects
    const simulated = await this.#simulateEventStream({record: false, actors: candidates});
    for ( const [actor, clone] of simulated ) {
      if ( actor.isIncapacitated || !clone.isIncapacitated ) continue;
      const deleted = new Set(this.eventsByActor.get(actor)?.all.flatMap(e => e.effects)
        .filter(f => f._action === "delete").map(f => f._id));
      const effects = actor.maintainedEffects.filter(e => !deleted.has(e.id) && !e.system.suppression?.incapacitated)
        .map(e => ({_id: e.id, _action: "update", system: {suppression: {incapacitated: true}}}));
      if ( effects.length ) this.recordEvent({type: "effect", target: actor, effects});
    }
  }

  /* -------------------------------------------- */

  /**
   * Reject recorded dependent effects which would form a cycle, where an effect transitively depends on itself.
   * @throws {Error}    If a cycle exists among recorded and existing dependent effects
   */
  #validateDependentEffects() {
    const recorded = new Map();
    for ( const event of this.events ) {
      if ( event.negated || !event.target ) continue;
      for ( const effect of event.effects ) {
        if ( (effect._action === "delete") || !effect.system?.effects ) continue;
        recorded.set(`${event.target.uuid}.ActiveEffect.${effect._id}`, effect.system.effects);
      }
    }
    if ( !recorded.size ) return;

    // Depth-first search from each recorded effect, following recorded dependents ahead of existing ones
    const dependentsOf = uuid => recorded.get(uuid) ?? fromUuidSync(uuid)?.system?.effects ?? [];
    const visit = (uuid, path) => {
      if ( path.has(uuid) ) throw new Error(_loc("ACTION.WARNINGS.CyclicEffects", {action: this.name}));
      path.add(uuid);
      for ( const dependent of dependentsOf(uuid) ) visit(dependent, path);
      path.delete(uuid);
    };
    for ( const uuid of recorded.keys() ) visit(uuid, new Set());
  }

  /* -------------------------------------------- */

  /**
   * Confirm an action, enacting its event stream to apply Actor changes, create ActiveEffects, or manage
   * RegionDocuments. Action confirmation happens after ChatMessage persistence and after the action has been
   * recreated via `CrucibleAction.fromChatMessage`.
   * @param {object} [options]                  Options which affect the confirmation workflow
   * @param {boolean} [options.reverse]           Reverse the action instead of applying it?
   * @returns {Promise<boolean>}                false if not actually confirmed/reversed, otherwise true
   */
  async confirm({reverse=false}={}) {
    if ( !this._prepared ) throw new Error("A CrucibleAction must be prepared for an Actor before it can be confirmed.");
    if ( !this.events.length ) throw new Error(`Cannot confirm Action ${this.id} which has no recorded events.`);

    // Custom Action confirmation steps
    for ( const test of this._tests() ) {
      if ( !(test.confirm instanceof Function) ) continue;
      try {
        await test.confirm.call(this, reverse);
      } catch(err) {
        console.error(new Error(`"${this.id}" action confirmation failed`, {cause: err}));
        return false;
      }
    }

    // A region persists only while some effect references it, so give a persistent region a self-effect to track it
    if ( this.region && this.persistRegion ) {
      const retained = this.events.some(e =>
        !e.negated && e.effects?.some(f => f.system?.regions?.includes(this.region.uuid)));
      const regionEffect = retained ? null : this.selfEvents.getPrimaryEffect().effect;
      if ( regionEffect ) {
        regionEffect.system.regions ??= [];
        regionEffect.system.regions.push(this.region.uuid);
      }
    }

    // Per-target confirmation hooks; awaited in turn so async hooks (e.g. spell interrupts) resolve before events apply
    for ( const actor of this.eventsByActor.keys() ) {
      await actor.callActorHooksAsync("confirmAction", this, {reverse});
    }

    // Re-resolve against current actor state, which other confirmations may have changed since use
    if ( !reverse ) await this.resolveEventStream();

    // Apply action events
    await this.#applyEvents({reverse});

    // Keep the region only while a live effect retains it. Runs after #applyEvents so the behavior origin can
    // reference an ActiveEffect which now exists
    if ( this.region && !reverse ) {
      const allActors = Array.from(this.targets.keys());
      if ( !this.targets.has(this.actor) ) allActors.push(this.actor);
      const retainedEffect = allActors.flatMap(a => [...a.effects]).find(e => e.system?.regions?.has(this.region.uuid));
      if ( retainedEffect ) {
        const actionBehavior = this.region.behaviors.find(b => b.type === "crucible.action");
        await this.region.update({visibility: CONST.REGION_VISIBILITY.ALWAYS});
        await actionBehavior?.update({disabled: false, system: {origin: retainedEffect.uuid}});
        if ( !foundry.utils.isEmpty(actionBehavior?.system.affectedActors) ) await actionBehavior.system.trackCombat();
      }
      else await this.region.delete();
    }

    // Record heroism
    try {
      await this.#recordHeroism(reverse);
    } catch(err) {
      console.error(new Error(`Failed to record Heroism from Action "${this.id}"`, {cause: err}));
    }

    // Re-persist the confirmed event stream and mark the message as confirmed or reversed
    await this.updateMessage({confirmed: !reverse, reversed: reverse});

    // Defer postConfirm hooks until VFX playback concludes, capped at 4 seconds
    if ( !reverse && this.message?._vfxPlayback ) {
      const maxWait = new Promise(resolve => { setTimeout(resolve, 3000); });
      await Promise.race([this.message._vfxPlayback.catch(() => {}), maxWait]);
    }

    // Post-confirm hooks after #applyEvents has completed and committed changes. Useful for chaining actions.
    await this._callActionHooksAsync("postConfirm", reverse);
    for ( const actor of this.eventsByActor.keys() ) {
      await actor.callActorHooksAsync("postConfirmAction", this, {reverse});
    }

    // Settle any movement-driven follow-ups (currently: trigger a fall for any moved token left hovering)
    if ( !reverse ) await this.#settleMovement();
    return true;
  }

  /* -------------------------------------------- */

  /**
   * Apply the action's event stream to target actors.
   * Iterates events once, staging per-actor batches, then commits each batch in a single operation.
   * @param {object} options
   * @param {boolean} options.reverse         Reverse the action instead of applying it?
   */
  async #applyEvents({reverse}) {

    // Stage per-actor batches from the event stream
    const batches = new Map();
    for ( const event of this.events ) {
      if ( event.negated ) continue;
      const actor = event.target;
      if ( !batches.has(actor) ) batches.set(actor, {
        events: [], resources: {}, effects: [], actorUpdates: {}, itemSnapshots: [], movementId: null
      });
      const batch = batches.get(actor);
      batch.events.push(event);

      // Accumulate resources
      for ( const {resource, delta} of event.resources ) {
        batch.resources[resource] ??= 0;
        batch.resources[resource] += delta;
      }

      // Accumulate effects as copies
      if ( event.effects.length ) batch.effects.push(...foundry.utils.deepClone(event.effects));

      // Accumulate actor updates
      if ( event.actorUpdates ) foundry.utils.mergeObject(batch.actorUpdates, event.actorUpdates);

      // Accumulate item snapshots
      if ( event.itemSnapshots ) batch.itemSnapshots.push(...event.itemSnapshots);

      // Stage planned movement; on reverse, also clear free-move bookkeeping if this consumed it
      if ( (event.type === "movement") && event.movement ) {
        batch.movementId = event.movement.id;
        if ( reverse && (event.movement.id === actor.system.status?.freeMovementId) ) {
          foundry.utils.setProperty(batch.actorUpdates, "system.status.hasMoved", false);
          foundry.utils.setProperty(batch.actorUpdates, "system.status.freeMovementId", null);
        }
      }
    }

    // Apply each actor's batch - skip non-persisted actors (e.g. the transient Environment actor used by hazards)
    for ( const [actor, batch] of batches ) {
      if ( !game.actors.has(actor.id) ) continue;
      if ( reverse && batch.itemSnapshots.length ) this.#reverseItemSnapshots(batch);

      // Enact or reverse planned movement before committing resources, update token position and free movement state
      if ( batch.movementId ) await this.#applyMovement(actor, batch.movementId, reverse);

      // Commit the resolved stream literally, since resolution already applied the resource rules to each change
      const r = actor.system.resources;
      const resources = {};
      for ( const [id, delta] of Object.entries(batch.resources) ) {
        if ( !delta || !(id in r) ) continue;
        resources[id] = {value: Math.clamp(r[id].value + (reverse ? -delta : delta), 0, r[id].max)};
      }
      const updates = foundry.utils.mergeObject(batch.actorUpdates, {system: {resources}});
      const textEvents = this.#composeTextEvents(actor, batch.events, {reverse});
      const scrollingText = reverse || !this.message?.getFlag("crucible", "vfxConfig");
      await actor.update(updates, {textEvents, scrollingText});
      if ( batch.effects.length ) await actor._applyActionEffects(batch.effects, {reverse});
    }
  }

  /* -------------------------------------------- */

  /**
   * Compose scrolling text events to display above a target actor on action confirmation.
   * @param {CrucibleActor} actor              The target actor
   * @param {CrucibleActionEvent[]} events     Events targeting this actor, in stream order
   * @param {object} options
   * @param {boolean} options.reverse            Reverse direction of change?
   * @returns {ScrollingTextEvent[]}
   */
  #composeTextEvents(actor, events, {reverse}) {
    return this.constructor.composeTextEvents(actor, events, {reverse});
  }

  /* -------------------------------------------- */

  /**
   * Compose scrolling text events for a target actor from a slice of an action's event stream.
   * Public for use by VFX configurators that bake per-target text into a VFXEffect.
   * @param {CrucibleActor} actor
   * @param {object[]} events
   * @param {{reverse: boolean}} options
   * @returns {ScrollingTextEvent[]}
   */
  static composeTextEvents(actor, events, {reverse}) {
    const textEvents = [];
    const sign = reverse ? -1 : 1;
    const resources = actor.system.resources;
    const ActorCls = crucible.api.documents.CrucibleActor;
    const AttackRollCls = crucible.api.dice.AttackRoll;
    const T = AttackRollCls.RESULT_TYPES;

    for ( const event of events ) {
      if ( event.negated ) continue;
      if ( event.statusText?.length ) {
        if ( reverse ) textEvents.push(...event.statusText.map(st => ({...st, text: `-(${st.text})`})));
        else textEvents.push(...event.statusText);
      }
      const result = event.roll?.data?.result;
      const isAttackResult = (typeof result === "number") && (result in AttackRollCls.RESULT_TYPE_LABELS);
      const isHit = (result === T.HIT) || (result === T.GLANCE);
      if ( isAttackResult && !isHit ) {
        const label = game.i18n.localize(AttackRollCls.RESULT_TYPE_LABELS[result]);
        textEvents.push({text: label, fontSize: 28, fillColor: "#cccccc"});
        continue;
      }

      // Record individual resource changes for hits
      for ( const {resource: name, delta: rawDelta, restoration} of event.resources ) {
        const delta = rawDelta * sign;
        const attr = resources[name];
        if ( !attr ) continue;
        const effective = Math.clamp(attr.value + delta, 0, attr.max) - attr.value;
        textEvents.push(ActorCls.formatScrollingResource(name, effective, attr.max, {restoration}));
      }
    }
    return textEvents;
  }

  /* -------------------------------------------- */

  /**
   * Derive the resting movement status (flying/burrowing/falling) for one movement event and attach the changes to
   * that event's own `effects`, so the move and its status apply and reverse together.
   * @param {CrucibleActionEvent} event   A movement event whose `effects` are mutated in place.
   */
  #deriveMovementStatus(event) {
    const {burrowing, falling, flying} = CONFIG.statusEffects;
    const {BURROW, FLY} = CONFIG.specialStatusEffects;
    const actor = event.target;

    // Resolve the moved token; movement statuses only apply on microgrid scenes
    const isSelf = actor === this.actor;
    const token = isSelf ? this.token
      : (this.targets?.get(actor)?.token ?? actor.getActiveTokens?.(true, true)?.[0]);
    if ( !token?.parent?.useMicrogrid ) return;

    // A grappled target cannot be moved except by the grappler
    const grapple = crucible.api.hooks.action.grapple;
    const grappled = actor.effects.get(grapple._GRAPPLED_EFFECT_ID);
    if ( grappled && (grappled.origin !== this.actor.uuid) ) {
      event.movement = null;
      return;
    }

    // A grappler who voluntarily or involuntarily moves breaks the grapple
    const grappling = actor.effects.get(grapple._GRAPPLING_EFFECT_ID);
    if ( grappling ) {
      event.effects.push({_id: grapple._GRAPPLING_EFFECT_ID, _action: "delete"});
      const captive = grappling.origin ? fromUuidSync(grappling.origin) : null;
      if ( captive ) this.recordEvent({type: "effect", target: captive,
        effects: [{_id: grapple._GRAPPLED_EFFECT_ID, _action: "delete"}]});
    }

    // Resolve the planned movement, matched by movement id
    const plan = (token.movement?.id === event.movement.id) ? token.movement : null;
    if ( !plan ) return;

    // Planned movement "destination" remains the origin until executed; the final waypoint is the true destination
    const finalWaypoint = [...(plan.passed.waypoints ?? []), ...(plan.pending.waypoints ?? [])].at(-1);
    const destination = finalWaypoint ? {...plan.origin, ...finalWaypoint} : plan.destination;

    // Test the movement state at the destination; a moved target that was flying or burrowing stays suspended
    const action = isSelf ? finalWaypoint?.action : null;
    const suspended = !isSelf && (actor.statuses.has(FLY) || actor.statuses.has(BURROW));
    const state = token._testRestingMovementState(destination, {action, suspended});
    const toAdd = state ? CONFIG.statusEffects[state] : undefined;

    // Add a derived status effect change
    const clearable = isSelf ? [burrowing.id, falling.id, flying.id] : [falling.id];
    if ( toAdd && !actor.statuses.has(toAdd.id) ) {
      const {_id, id, img, name} = toAdd;
      event.effects.push({_id, img, name: _loc(name), statuses: [id], showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS});
    }

    // Clear prior movement status effects
    for ( const id of clearable ) {
      if ( (id !== toAdd?.id) && actor.statuses.has(id) ) {
        event.effects.push({_id: CONFIG.statusEffects[id]._id, _action: "delete"});
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Resolve falling for any moved actor carrying the falling status by triggering a follow-up fall action.
   * The status itself is assigned by {@link #deriveMovementStatus}.
   */
  async #settleMovement() {
    const fallers = [];
    for ( const event of this.events ) {
      if ( event.type !== "movement" ) continue;
      const actor = event.target;
      if ( !actor.statuses.has(CONFIG.statusEffects.falling.id) ) continue;
      const isSelf = actor === this.actor;
      const token = isSelf ? this.token
        : (this.targets?.get(actor)?.token ?? actor.getActiveTokens?.(true, true)?.[0]);
      if ( !token ) continue;
      fallers.push({actor, token});
    }
    for ( const {actor, token} of fallers ) {
      // A dismissed Fall dialog (null) clears the status so the actor is not left perpetually falling
      const result = await actor.actions.fall.use({token});
      if ( result === null ) await actor.toggleStatusEffect("falling", {active: false});
    }
  }

  /* -------------------------------------------- */

  /**
   * Enact or reverse a single planned movement recorded as a `type: "movement"` event in this action.
   * @param {CrucibleActor} actor      The actor whose token is being moved
   * @param {string} movementId        The id of the planned movement
   * @param {boolean} reverse          Reverse the movement instead of enacting it?
   */
  async #applyMovement(actor, movementId, reverse) {
    const isSelf = actor === this.actor;
    const token = isSelf ? this.token
      : (this.targets?.get(actor)?.token ?? actor.getActiveTokens?.(true, true)?.[0]);
    if ( !token ) return;
    const isPlanned = (token.movement?.id === movementId) && (token.movement?.state === "planned");
    if ( reverse ) {
      if ( isPlanned ) await token.stopMovement();
      else await token.revertRecordedMovement(movementId);
      return;
    }
    if ( isPlanned ) {
      (token._confirmedMovements ??= new Set()).add(movementId);
      await token.startMovement(movementId);
    }
  }

  /* -------------------------------------------- */

  /**
   * Replace forward item changes in a batch with pre-action snapshots for reversal.
   * Snapshots are iterated in reverse order so the oldest snapshot per item wins.
   * Snapshot entries replace any forward change with the same _id. Other item changes are preserved.
   * @param {object} batch    The per-actor batch being applied
   */
  #reverseItemSnapshots(batch) {
    const restorations = new Map();
    for ( let i=batch.itemSnapshots.length-1; i>=0; i-- ) {
      const snap = batch.itemSnapshots[i];
      restorations.set(snap._id, snap);
    }
    const items = batch.actorUpdates.items ??= [];
    for ( const [i, {_id}] of items.entries() ) {
      if ( restorations.has(_id) ) {
        items[i] = restorations.get(_id);
        restorations.delete(_id);
      }
    }
    items.push(...Array.from(restorations.values()));
  }

  /* -------------------------------------------- */

  /**
   * Record actions which generate heroism.
   * @param {boolean} reverse
   */
  async #recordHeroism(reverse) {
    if ( !this.#canGenerateHeroism() ) return;
    const h = game.combat.system.heroism;
    const delta = this.cost.action * (reverse ? -1 : 1);
    const actions = h.actions + delta;

    // Update Combat
    const combatUpdate = {system: {heroism: {actions}}};
    let award = 0;
    if ( (actions >= h.next) && (actions > h.awarded) ) {
      combatUpdate.system.heroism.awarded = actions;
      award = 1;
    }
    else if ( (actions < h.previous) && (actions < h.awarded) ) {
      combatUpdate.system.heroism.awarded = actions;
      award = -1;
    }
    await game.combat.update(combatUpdate);

    // Award Heroism
    if ( award === 0 ) return;
    for ( const {actor} of game.combat.combatants ) {
      const maxH = actor.system.resources?.heroism?.max || 0;
      if ( maxH > 0 ) await actor.alterResources({heroism: award});
    }
  }

  /* -------------------------------------------- */

  /**
   * Can this Action generate heroism?
   * @returns {boolean}
   */
  #canGenerateHeroism() {
    if ( !this.actor.inCombat ) return false;
    if ( !this.actor.abilities.wisdom.value ) return false;
    for ( const event of this.events ) {
      if ( event.target === this.actor ) continue;
      if ( event.effects.length || event.isHealing || event.isDamage ) return true;
    }
    return false;
  }

  /* -------------------------------------------- */
  /*  VFX Integration                             */
  /* -------------------------------------------- */

  /**
   * Configure a VFXEffect instance for this Action by delegating to tag-defined configureVFX hooks.
   * Each hook receives the current configuration and may modify or replace it. The return value of
   * each hook is passed as input to the next, allowing downstream tags to augment the effect.
   * @returns {object|null}
   */
  configureVFXEffect() {
    let vfxConfig = null;
    for ( const test of this._tests() ) {
      if ( !(test.configureVFX instanceof Function) ) continue;
      const result = test.configureVFX.call(this, vfxConfig);
      if ( result === false ) return null; // A handler may suppress the action's VFX outright
      vfxConfig = result ?? vfxConfig;
    }
    return vfxConfig;
  }

  /* -------------------------------------------- */

  /**
   * Configure a VFXEffect for this Action by proxy, reusing the VFX of a composed spell or another Action.
   * @param {string} id               A composed spell id like "spell.flame.arrow", or another Action id
   * @param {object} [options]        Options exposed to the proxied VFX handlers as vfxOptions
   * @returns {object|null}           The proxied VFX configuration, or null if the proxy produced none
   */
  configureVFXProxy(id, options={}) {
    if ( this.vfxProxy ) return null;
    const proxy = this.#resolveVFXProxy(id, options);
    if ( !proxy ) {
      if ( CONFIG.debug.vfx ) console.debug(`${this.id} | VFX proxy "${id}" is unknown or incompatible`);
      return null;
    }
    let vfxConfig = null;
    for ( const handler of proxy.handlers ) {
      if ( !(handler.configureVFX instanceof Function) ) continue;
      vfxConfig = handler.configureVFX.call(proxy.view, vfxConfig) ?? vfxConfig;
    }
    if ( !vfxConfig ) return null;
    vfxConfig.proxy = {id, options};
    return vfxConfig;
  }

  /* -------------------------------------------- */

  /**
   * Construct and play a configured VFXEffect on every client after the Action is confirmed.
   * @param {foundry.canvas.vfx.VFXEffectData & {proxy?: {id: string, options: object}}} vfxConfig
   * @param {Record<string, any>} references
   * @returns {Promise<void>}
   */
  async playVFXEffect({proxy: proxyData, ...vfxConfig}, references) {
    if ( !this.token?.parent.isView ) return;

    // Reconstruct the proxy which configured the effect
    const proxy = proxyData ? this.#resolveVFXProxy(proxyData.id, proxyData.options) : null;
    if ( proxyData && !proxy ) {
      console.warn(new Error(`Failed to resolve VFX proxy "${proxyData.id}" for Action "${this.id}"`));
      return;
    }

    // Construct the VFXEffect instance
    let vfxEffect;
    try {
      vfxEffect = new foundry.canvas.vfx.VFXEffect(vfxConfig);
    } catch(cause) {
      console.warn(new Error(`Failed to construct provided Action VFX config for Action "${this.id}"`));
      return;
    }

    // Always include the action actor and token
    references.actor ??= this.actor;
    references.token ??= this.token;

    // Pass 1 - resolve UUID references that start with @
    for ( const [k, v] of Object.entries(references) ) {
      if ( (typeof v === "string") && (v[0] === "@") ) {
        references[k] = fromUuidSync(v.slice(1));
      }
    }

    // Pass 2 - resolve indirect references that start with ^
    for ( const [k, v] of Object.entries(references) ) {
      if ( (typeof v === "string") && (v[0] === "^") ) {
        references[k] = foundry.utils.getProperty(references, v.slice(1)) ?? null;
      }
    }

    // Construct point source polygons from references declared as {polygon: {x, y, type, radius}}
    for ( const [k, v] of Object.entries(references) ) {
      if ( !v?.polygon || (v.constructor !== Object) ) continue;
      const {x, y, type, radius} = v.polygon;
      references[k] = CONFIG.Canvas.polygonBackends[type].create({x, y}, {type, radius});
    }

    // Pass 3 - delegate to tag-defined resolveVFX hooks for computing reference values
    this.#callVFXHooks("resolveVFX", proxy, vfxEffect, references);

    // Resolve VFXReferenceField values using the now-complete references map
    // FIXME: restore the line below and delete #resolveVFXReferences once the minimum core build exceeds 14.363
    // vfxEffect.resolveReferences(references);
    CrucibleAction.#resolveVFXReferences(vfxEffect, references);

    // Pass 4 - delegate to tag-defined finalizeVFX hooks for play-time component configuration.
    // References are frozen to enforce the contract that finalizeVFX must not modify them.
    Object.freeze(references);
    this.#callVFXHooks("finalizeVFX", proxy, vfxEffect, references);

    // Play the effect. Sound is orchestrated by positionalSound components within the timeline,
    // so preload and playback are handled internally by VFXEffect#play alongside the visuals.
    if ( CONFIG.debug.vfx ) console.debug(`${this.id} | playVFXEffect`, {components: Object.keys(vfxEffect.components), references});
    try {
      return await vfxEffect.play(references);
    } catch(err) {
      console.error(`${this.id} | VFX play failed:`, err);
    }
  }

  /* -------------------------------------------- */

  /**
   * Invoke a play-time VFX hook, dispatching to the handlers of a VFX proxy in place of this Action's own.
   * @param {"resolveVFX"|"finalizeVFX"} hookName
   * @param {{handlers: object[], view: CrucibleAction}|null} proxy
   * @param {...*} args
   */
  #callVFXHooks(hookName, proxy, ...args) {
    if ( !proxy ) return this._callActionHooks(hookName, ...args);
    for ( const handler of proxy.handlers ) {
      if ( !(handler[hookName] instanceof Function) ) continue;
      try {
        handler[hookName].call(proxy.view, ...args);
      } catch(err) {
        console.error(new Error(`The proxied "${hookName}" hook failed for Action "${this.id}"`, {cause: err}));
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Resolve the VFX handlers of a proxy target and the view of this Action which those handlers receive.
   * A composed spell id is served by the composed tag with the spell's rune and gesture presented on the view.
   * @param {string} id
   * @param {object} options
   * @returns {{handlers: object[], view: CrucibleAction}|null}
   */
  #resolveVFXProxy(id, options) {
    const overrides = {vfxProxy: {id, options}, vfxOptions: options};
    let handlers;
    const [prefix, runeId, gestureId] = id.split(".");
    if ( prefix === "spell" ) {
      overrides.rune = SYSTEM.SPELL.RUNES[runeId];
      overrides.gesture = SYSTEM.SPELL.GESTURES[gestureId];
      if ( !overrides.rune || !overrides.gesture ) return null;
      if ( this.target.type !== overrides.gesture.target.type ) return null;
      overrides.vfxOptions = {charge: false, ...options};
      handlers = [SYSTEM.ACTION.TAGS.composed];
    }
    else {
      const hooks = crucible.api.hooks.action[id];
      if ( !hooks ) return null;
      handlers = [hooks];
    }
    const view = new Proxy(this, {
      get: (target, key) => (key in overrides) ? overrides[key] : Reflect.get(target, key, target)
    });
    return {handlers, view};
  }

  /* -------------------------------------------- */

  /**
   * Resolve VFXReferenceField values into a complete data tree before core resolution runs.
   * FIXME: core commit b5fd29e7 fixes VFXEffect#resolveReferences dropping array element sibling data.
   * Delete this shim and call vfxEffect.resolveReferences(references) once the minimum core build exceeds 14.363.
   * @param {foundry.canvas.vfx.VFXEffect} vfxEffect       The constructed effect awaiting reference resolution
   * @param {Record<string, any>} references               The complete references map
   */
  static #resolveVFXReferences(vfxEffect, references) {
    const {VFXReferenceField} = foundry.canvas.vfx.fields;
    let resolved = false;
    const resolvedUpdates = vfxEffect.schema.apply(function(source, _options) {
      if ( !(this instanceof VFXReferenceField) ) return source;
      if ( !VFXReferenceField.isReference(source) ) return source;
      resolved = true;
      return this.resolve(source, references);
    }, vfxEffect._source, {partial: true});
    if ( resolved ) vfxEffect.updateSource(resolvedUpdates);
  }

  /* -------------------------------------------- */
  /*  Display and Formatting Methods              */
  /* -------------------------------------------- */

  /**
   * Package this Action into drag data used to create a hotbar Macro which re-uses the Action.
   * @returns {{type: "crucible.action", macroData: object}}
   */
  toMacroDragData() {
    return {
      type: "crucible.action",
      macroData: {
        type: "script",
        scope: "actor",
        name: this.name,
        img: this.img,
        command: `game.system.api.documents.CrucibleActor.macroAction(actor, "${this.#itemAwareId}");`
      }
    };
  }

  /* -------------------------------------------- */

  /**
   * Obtain an object of tags which describe the Action.
   * @returns {ActionTags}
   */
  getTags() {
    const tags = {
      activation: new ActionTagGroup({icon: "fa-solid fa-banner", tooltip: _loc("ACTION.TAGS.Activation")}),
      action: new ActionTagGroup({icon: "fa-solid fa-lightning-bolt", tooltip: _loc("ACTION.TAGS.Action")}),
      context: new ActionTagGroup({icon: "fa-solid fa-bullseye", tooltip: _loc("ACTION.TAGS.Context")})
    };

    // Action Tags
    for ( const t of this.tags ) {
      const tag = SYSTEM.ACTION.TAGS[t];
      if ( tag.internal ) continue;
      tags.action[tag.tag] = this.#formatActionTag(tag);
    }

    // Context Tags
    const ctx = this.usage.context;
    tags.context = new ActionTagGroup({icon: ctx.icon || "fa-solid fa-bullseye", tooltip: ctx.label || _loc("ACTION.TAGS.Context")});
    for ( const [k, v] of Object.entries(ctx.tags) ) {
      tags.context[k] = v;
    }

    // Target
    if ( this.target.type !== "none" ) {
      const parts = [SYSTEM.ACTION.TARGET_TYPES[this.target.type].label];
      if ( this.target.number > 1 ) parts.unshift(`${this.target.number}x`);
      if ( this.range.maximum ) {
        let r = this.range.maximum;
        if ( this.range.weapon && !this.actor ) r = `+${r}`;
        parts.push(r);
      }
      if ( this.target.limit > 0 ) parts.push(_loc("ACTION.TAGS.TargetLimit", {limit: this.target.limit}));
      if ( this.target.multiple > 1 ) parts.push(`x${this.target.multiple}`);
      tags.activation.target = parts.join(" ");
    }

    // Cost
    const cost = this._trueCost || this.cost;
    const ap = cost.action ?? 0;
    if ( this.cost.weapon && !this.usage.strikes?.length ) { // Strike sequence not yet determined
      if ( ap === 0 ) tags.activation.ap = _loc("ACTION.TAG.CostWeapon");
      else tags.activation.ap = _loc("ACTION.TAG.CostWeaponAction", {action: ap.signedString()});
    }
    else tags.activation.ap = _loc("ACTION.TAG.CostAction", {action: ap});
    if ( ap ) {
      const unmet = ap > this.actor?.resources.action.value;
      const label = tags.activation.ap;
      tags.activation.ap = {label, unmet};
    }
    if ( Number.isFinite(cost.focus) && (cost.focus !== 0) ) {
      const unmet = cost.focus > this.actor?.resources.focus.value;
      const label = _loc("ACTION.TAG.CostFocus", {focus: cost.focus});
      tags.activation.fp = {label, unmet};
    }
    if ( Number.isFinite(cost.heroism) && cost.heroism ) {
      const unmet = cost.heroism > this.actor?.resources.heroism.value;
      const label = _loc("ACTION.TAG.CostHeroism", {heroism: cost.heroism});
      tags.activation.hp = {label, unmet};
    }
    if ( Number.isFinite(cost.health) && (cost.health !== 0) ) {
      const unmet = cost.health > this.actor?.resources.health.value; // Blood Magic, for example
      const label = _loc("ACTION.TAG.CostHealth", {health: cost.health});
      tags.activation.health = {label, unmet};
    }
    if ( Number.isFinite(cost.morale) && (cost.morale !== 0) ) {
      const unmet = cost.morale > this.actor?.resources.morale.value; // Eldritch Bargain, for example
      const label = _loc("ACTION.TAG.CostMorale", {morale: cost.morale});
      tags.activation.morale = {label, unmet};
    }
    if ( !(tags.activation.ap || tags.activation.fp || tags.activation.hp || tags.activation.health
      || tags.activation.morale) ) tags.activation.ap = "Free";
    if ( cost.hands ) {
      const unmet = cost.hands > this.usage.availableHands;
      const plurals = new Intl.PluralRules(game.i18n.lang);
      const label = _loc(`ACTION.TAG.CostHand.${plurals.select(cost.hands)}`, {hands: cost.hands});
      tags.activation.hands = {label, unmet};
    }
    return tags;
  }

  /* -------------------------------------------- */

  /**
   * Render one action tag, marking it unmet if this actor fails its requirement.
   * @param {ActionTag} tag   The tag configuration being rendered
   * @returns {string|{label: string, unmet: boolean, tooltip: string}}
   */
  #formatActionTag(tag) {
    const label = _loc(tag.label);
    if ( !this.actor || !(tag.canUse instanceof Function) ) return label;
    const reason = this.unmetRequirements[tag.tag];
    if ( reason === undefined ) return label;
    return {label, unmet: true, tooltip: reason || undefined};
  }

  /* -------------------------------------------- */

  /**
   * Render this Action as HTML for a tooltip card.
   * @returns {Promise<string>}
   */
  async renderCard() {
    await foundry.applications.handlebars.loadTemplates([this.constructor.TOOLTIP_TEMPLATE]);
    const descriptionHTML = await CONFIG.ux.TextEditor.enrichHTML(this.description, {relativeTo: this});
    return foundry.applications.handlebars.renderTemplate(this.constructor.TOOLTIP_TEMPLATE, {
      action: this,
      descriptionHTML,
      tags: this.getTags()
    });
  }

  /* -------------------------------------------- */

  /**
   * Serialize this used action into data from which {@link CrucibleAction.fromData} can reconstruct it.
   * @returns {{data: object, rolls: Roll[]}}   The serialized usage and the rolls its events index into
   */
  serializeUsage() {
    const data = {
      actor: this.actor.uuid,
      action: this.toObject(false) // Finalized action data rather than source
    };
    if ( this.item ) data.item = this.item.uuid;
    if ( this.movement ) data.movement = this.movement.id;
    if ( this.region?.persisted ) data.region = this.region.uuid;
    if ( this.token ) data.token = this.token.uuid;
    if ( this.targets ) data.targets = Array.from(this.targets).map(([actor, t]) => {
      return {actor: actor.uuid, token: t.token?.uuid ?? null};
    });
    if ( !foundry.utils.isEmpty(this.metadata) ) data.metadata = this.metadata;

    // Collect rolls from the event stream and assign indices for serialization
    const rolls = [];
    const targetActors = new Set();
    for ( const event of this.events ) {
      if ( !event.roll ) continue;
      const isNewTarget = !targetActors.has(event.target);
      if ( isNewTarget ) targetActors.add(event.target);
      event.roll.data.newTarget = isNewTarget && (this.eventsByTarget.size > 1);
      event.roll.data.index = rolls.length;
      rolls.push(event.roll);
    }

    // Serialize the canonical event stream (roll.data.index was assigned above)
    data.events = this.#serializeEvents();
    return {data, rolls};
  }

  /* -------------------------------------------- */

  /**
   * Create the ChatMessageData object to be used for an action's chat message creation
   * @param {ActionUseTarget[]} targets   Targets affected by this action usage
   * @param {object} options              Context options for ChatMessage creation
   * @param {boolean} options.confirmed   Was the action auto-confirmed?
   * @returns {Promise<ChatMessageData>}
   * @protected
   */
  async _prepareMessage({confirmed}={}) {

    // Prepare action data
    const {data: actionData, rolls} = this.serializeUsage();
    actionData.confirmed = confirmed;
    actionData.vfxConfig = this.configureVFXEffect();
    if ( CONFIG.debug.vfx ) console.debug(`${this.id} | configureVFXEffect`, actionData.vfxConfig);

    // Group per-target rolls + non-cost resource/effect changes into sections for the chat card
    const sections = this.#prepareCardSections();
    if ( sections.length ) actionData.sections = sections;

    // Derive target list for chat message rendering
    let targets;
    if ( this.target.type === "summon" ) {
      targets = (this.usage.summons || []).map(({actorUuid}) => ({
        uuid: actorUuid,
        name: fromUuidSync(actorUuid).name ?? "Unknown"
      }));
    }
    else targets = Array.from(this.targets?.values() ?? []);

    // Render HTML template
    const tags = this.getTags();
    const templatePath = "systems/crucible/templates/dice/action-use-chat.hbs";
    const descriptionHTML = await CONFIG.ux.TextEditor.enrichHTML(this.description, {relativeTo: this});
    let content = await foundry.applications.handlebars.renderTemplate(templatePath, {
      action: this,
      actor: this.actor,
      context: this.usage.context,
      descriptionHTML,
      hasActionTags: !tags.action.empty,
      hasContextTags: !tags.context.empty,
      // Target pills only when there are no per-target outcome sections to name them (e.g. an all-confirm-time payload)
      hasTargetTags: !!(targets.length && !sections.length),
      hasTargets: !["self", "none"].includes(this.target.type),
      tags,
      targets,
      region: this.region
    });

    // Allow action hooks to manipulate message content via the DOM. The element is parsed lazily on first
    // registered hook, and serialized back out only if it was parsed.
    let element = null;
    for ( const test of this._tests() ) {
      if ( !(test.prepareMessage instanceof Function) ) continue;
      element ??= foundry.utils.parseHTML(content);
      await test.prepareMessage.call(this, element);
    }
    if ( element ) content = element.outerHTML;

    // Return message data
    return {
      content,
      speaker: ChatMessage.getSpeaker({actor: this.actor}),
      rolls: rolls,
      flags: {crucible: actionData}
    };
  }

  /* -------------------------------------------- */

  /**
   * Build per-target chat-card sections: each affected actor's roll indices, non-cost resource changes, and effects.
   * The acting actor's own section, if present, is ordered first.
   * @returns {{uuid: string, name: string, isSelf: boolean, hasSecondary: boolean,
   *   rollIndices: number[], resources: object[], effects: object[]}[]}
   */
  #prepareCardSections() {
    const activation = this.selfEvents.activation;
    const sections = new Map();
    const sectionFor = actor => {
      if ( !sections.has(actor) ) sections.set(actor, {
        uuid: actor.uuid, name: actor.name, isSelf: actor === this.actor,
        rollIndices: [], resources: [], effects: []
      });
      return sections.get(actor);
    };
    const formatDuration = d => {
      const label = SYSTEM.EFFECTS.formatDuration(d);
      if ( label ) return label;
      return _loc(d?.expiry === "combatEnd" ? "ACTIVE_EFFECT.DURATION.Combat" : "ACTIVE_EFFECT.DURATION.Infinite");
    };
    for ( const event of this.events ) {
      const target = event.target;
      if ( !target ) continue;
      const section = sectionFor(target);

      // Dice roll for this target
      if ( event.roll && Number.isInteger(event.roll.data.index) ) section.rollIndices.push(event.roll.data.index);

      // Resource changes other than the primary cost and the action's primary damage
      const primaryType = event.roll?.data?.damage?.type; // The roll's own damage, already shown in its breakdown
      if ( event !== activation ) {
        for ( const {resource, delta, damageType} of event.resources ) {
          if ( !delta ) continue;
          if ( event.roll && (damageType === primaryType) ) continue;
          const resCfg = SYSTEM.RESOURCES[resource];
          if ( !resCfg ) continue;
          section.resources.push({
            label: resCfg.label,
            typeLabel: damageType ? (SYSTEM.DAMAGE_TYPES[damageType]?.label ?? null) : null,
            magnitude: Math.abs(delta),
            isHeal: Math.sign(delta) === ((resCfg.type === "active") ? 1 : -1)
          });
        }
      }

      // Effect changes (gained or removed)
      for ( const effect of event.effects ) {
        if ( effect._action === "delete" ) {
          const existing = target.effects.get(effect._id);
          const name = existing?.name ?? effect.name ?? effect._id;
          section.effects.push({name, img: existing?.img ?? effect.img, gained: false});
        }
        else if ( (effect._action === "update") && effect.name ) {
          const existing = target.effects.get(effect._id);
          const oldName = existing?.name;
          if ( oldName ) section.effects.push({name: oldName, img: existing.img, gained: false});
          const duration = formatDuration(effect.duration ?? existing.duration);
          section.effects.push({name: effect.name, img: effect.img ?? existing.img, gained: true, duration});
        }

        // Report suppression changes as a gained or lost effect
        else if ( (effect._action === "update") && effect.system?.suppression ) {
          const existing = target.effects.get(effect._id);
          const reasons = Object.entries(effect.system.suppression);
          const suppressed = reasons.some(([, v]) => v);
          const [reason] = reasons.find(([, v]) => !!v === suppressed) ?? reasons[0] ?? [];
          section.effects.push({name: existing?.name ?? effect._id, img: existing?.img, gained: !suppressed,
            suppression: _loc(SYSTEM.EFFECTS.SUPPRESSION_REASONS[reason]?.label ?? reason)});
        }

        // Fallback to presenting effects as gained
        else if ( !effect._action ) {
          const duration = formatDuration(effect.duration);
          section.effects.push({name: effect.name ?? effect._id, img: effect.img, gained: true, duration});
        }
      }
    }

    // Keep sections with content; flag secondary changes; order the acting actor's section first
    const all = Array.from(sections.values())
      .filter(s => s.rollIndices.length || s.resources.length || s.effects.length);
    for ( const s of all ) s.hasSecondary = !!(s.resources.length || s.effects.length);
    all.sort((a, b) => Number(b.isSelf) - Number(a.isSelf)); // Stable sort keeps appearance order; self floats to first
    return all;
  }

  /* -------------------------------------------- */

  /**
   * Serialize the event stream for inclusion in chat message flags.
   * Converts live document references to UUIDs and Roll instances to message-level roll indices.
   * Must be called after roll.data.index values have been assigned by _prepareMessage.
   * @returns {object[]}    The serialized events array
   */
  #serializeEvents() {
    return this.events.map(event => event.toObject());
  }

  /* -------------------------------------------- */

  /**
   * Deserialize the event stream from chat message flags.
   * Converts UUID strings back to live document references and reconnects Roll instances from the message.
   * @param {object[]} serializedEvents   The serialized events from flags.crucible.events
   * @param {ChatMessage} message         The ChatMessage containing the roll instances
   */
  #deserializeEvents(serializedEvents, message) {
    if ( !serializedEvents?.length ) return;
    for ( const data of serializedEvents ) {
      this.events.push(CrucibleActionEvent.fromObject(data, this, message));
    }
  }

  /* -------------------------------------------- */

  /**
   * Render the action to a chat message including contained rolls and results
   * @param {ActionUseTarget[]} targets           Targets affected by this action usage
   * @param {object} options                      Context options for ChatMessage creation
   * @param {boolean} [options.confirmed]           Was the action auto-confirmed?
   * @returns {Promise<ChatMessage>}              The created ChatMessage document
   */
  async toMessage(options={}) {
    const messageData = await this._prepareMessage(options);
    return ChatMessage.create(messageData, {chatBubble: false, ...options});
  }

  /* -------------------------------------------- */

  /**
   * Persist in-place changes to this action's event stream back onto its ChatMessage by re-serializing the events.
   * Roll indices, dropped when an action is reconstructed, are re-assigned from event order (which the caller must
   * preserve); intended for edits such as negation where the message's roll set is unchanged.
   * @param {object} [state]                Confirmation state to write in the same update
   * @param {boolean} [state.confirmed]       Has the action been confirmed?
   * @param {boolean} [state.reversed]        Has the action been reversed? A reversed stream is not re-persisted.
   * @returns {Promise<ChatMessage|void>}   The updated message, if this action has one
   */
  async updateMessage({confirmed, reversed}={}) {
    if ( !this.message ) return;
    const flags = {};
    if ( confirmed !== undefined ) flags.confirmed = confirmed;
    if ( reversed !== undefined ) flags.reversed = reversed;
    if ( !reversed ) {
      let index = 0;
      for ( const event of this.events ) {
        if ( event.roll ) event.roll.data.index = index++;
      }
      flags.events = this.#serializeEvents();
    }
    return this.message.update({flags: {crucible: flags}});
  }

  /* -------------------------------------------- */

  /**
   * Confirm the result of an Action that was recorded as a ChatMessage.
   * @param {CrucibleChatMessage} message
   * @param {object} options
   * @param {CrucibleAction} [options.action]
   * @param {boolean} [options.reverse=false]
   */
  static async confirmMessage(message, {action, reverse=false}={}) {
    if ( !(message instanceof CrucibleChatMessage) ) throw new Error("Can only confirm a CrucibleChatMessage");
    if ( message._confirming ) return;                      // Confirmation or reversal already in progress
    if ( message.getFlag("crucible", "reversed") ) return;  // A reversed action cannot be confirmed
    if ( message.getFlag("crucible", "confirmed") !== reverse ) return; // Already handled
    message._confirming = true;
    try {
      action ||= this.fromChatMessage(message);
      if ( reverse && action.tags.has("irreversible") ) {
        ui.notifications.warn(_loc("ACTION.WARNINGS.CannotReverse", {action: action.name}));
        return;
      }
      await action.confirm({reverse});
    } finally {
      message._confirming = false;
    }
  }

  /* -------------------------------------------- */

  /**
   * Reconstitute an Action from a ChatMessage which contains it.
   * The reconstituted Action is constructed lazily and has not been prepared for a particular Actor.
   * @param {ChatMessage} message     The ChatMessage instance containing a used Action
   * @returns {CrucibleAction|null}   The reconstituted Action instance
   */
  static fromChatMessage(message) {
    const data = message.flags.crucible || {};
    if ( !data.action ) throw new Error(`ChatMessage ${message.id} does not contain CrucibleAction data`);
    return this.fromData(data, message);
  }

  /* -------------------------------------------- */

  /**
   * Reconstitute an Action from usage data produced by {@link CrucibleAction#serializeUsage}.
   * The reconstituted Action is constructed lazily and has not been prepared for a particular Actor.
   * @param {object} data             The serialized usage data
   * @param {ChatMessage} message     The ChatMessage which records the usage and contains its rolls
   * @returns {CrucibleAction}        The reconstituted Action instance
   */
  static fromData(data, message) {
    const {
      actor: actorUuid,
      item: itemUuid,
      movement: movementId,
      token: tokenUuid,
      action: actionData,
      metadata,
      region: regionUuid,
      events: serializedEvents,
      targets: serializedTargets
    } = data;

    // Reference linked documents
    // Reconstruct a transient environment actor for unresolved actors or hazards.
    let actor = fromUuidSync(actorUuid) || ChatMessage.getSpeakerActor(message.speaker);
    if ( !actor && (!actorUuid || actionData.tags?.includes("hazard")) ) actor = Actor.implementation.createEnvironment();
    const item = fromUuidSync(itemUuid);
    const token = fromUuidSync(tokenUuid);
    const region = fromUuidSync(regionUuid);

    // Rebuild movement data for the action
    let movement = null;
    if ( movementId && token ) {
      let waypoints;
      let origin;
      if ( token.movement?.id === movementId ) {  // Use most recent movement data
        const m = token.movement;
        waypoints = [...(m.passed.waypoints ?? []), ...(m.pending.waypoints ?? [])];
        origin = m.origin;
      }

      // Reconstruct movement data from history
      // Unfortunately requires double iteration, first to find the subpathId then to reconstruct it
      // The movement origin is the last waypoint prior to this movement, unless this is the first movement
      else {
        const subpathId = token.movementHistory.find(w => w.movementId === movementId)?.subpathId;
        let firstIdx;
        waypoints = token.movementHistory.filter((w, i) => {
          if ( w.subpathId === subpathId ) {
            firstIdx ??= i;
            return true;
          }
          return false;
        });
        origin = token.movementHistory[firstIdx - 1] || waypoints[0];
      }
      if ( waypoints.length ) {
        const movementCost = waypoints.reduce((t, w) => t + (w.cost ?? 0), 0);
        // FIXME we have a design problem here, there could be multiple movementIds in the waypoints for a subpath
        movement = /** @type {CrucibleActionMovement} */ {id: movementId, origin, waypoints, cost: movementCost};
      }
    }

    // Rebuild action from explicit data
    const actionId = actionData.id;
    const actionContext = {parent: item?.system, actor, item, token, region, movement, message, metadata, lazy: true};
    let action;
    // An unprepared actor has no `actions` map (e.g. getLastAction called during data prep); reconstruct from the
    // serialized action data instead
    if ( actor?.actions && (actionId in actor.actions) ) action = actor.actions[actionId].clone({}, actionContext);
    else if ( actionId.startsWith("spell.") ) {
      action = new game.system.api.models.CrucibleSpellAction(actionData, actionContext);
    }
    else action = new this(actionData, actionContext);
    action.prepare();

    // Restore the attack classification as used, which may include overrides applied by configure hooks
    if ( typeof actionData.target?.isAttack === "boolean" ) action.target.isAttack = actionData.target.isAttack;
    if ( actionData.range?.category ) action.range.category = actionData.range.category;

    // Reconstruct targets and the canonical event stream
    if ( serializedTargets ) {
      action.targets = new Map(serializedTargets.map(t => {
        const actor = fromUuidSync(t.actor);
        const token = t.token ? fromUuidSync(t.token) : null;
        return [actor, {actor, token, name: actor.name, uuid: actor.uuid}];
      }));
    }
    action.#deserializeEvents(serializedEvents, message);
    action.#eventStreamResolved = true; // Serialized streams were resolved when the action was used
    return action;
  }

  /* -------------------------------------------- */

  /**
   * Handle cleanup when a chat message representing an action is deleted.
   * @param {ChatMessage} message     The ChatMessage document that will be deleted
   * @param {object} _options         Options which modify message deletion
   * @param {string} _userId          The ID of the deleting user
   * @returns {Promise<void>}
   */
  static async onDeleteChatMessage(message, _options, _userId) {
    const regionUuid = message.flags.crucible?.region;
    const region = await fromUuid(regionUuid);
    if ( region ) await region.delete();
  }

  /* -------------------------------------------- */

  /**
   * Create an environmental hazard action.
   * @param {object} [options={}]           Options which modify hazard creation
   * @param {CrucibleActor} [options.actor]   A particular Actor responsible for the hazard.
   * @param {number} [options.danger=0]       The hazard's danger level (drives the attack roll's ability bonus).
   * @param {string[]} [options.tags]         Tag identifiers applied to the hazard action.
   * @param {string} [options.defenseType]    The defense the hazard targets (defaults to "physical").
   * @param {string} [options.damageType]     The damage type inflicted by the hazard.
   * @param {string} [options.resource]       The resource the hazard damages (defaults to "health").
   * @param {string} [options.name]           A custom display name for the hazard.
   * @param {string} [options.description]    A custom enrichable description.
   * @returns {CrucibleAction}              The resulting CrucibleAction that provides the configured hazard
   */
  static createHazard({actor, danger=0, tags, defenseType, damageType, resource, name, description, ...actionData}={}) {
    actor ||= Actor.implementation.createEnvironment({level: danger});
    tags = Array.isArray(tags) ? tags.filter(t => t !== "hazard") : [];
    tags.unshift("hazard");
    return new this({
      id: "environmentAttack",
      name: name || _loc("HAZARD.DefaultName"),
      img: "icons/skills/wounds/injury-body-pain-gray.webp",
      description: description ?? "",
      target: {type: "single", scope: 4, self: true},
      ...actionData,
      tags
    }, {actor, usage: {danger, defenseType, damageType, resource}});
  }

  /* -------------------------------------------- */

  /**
   * Construct an ephemeral CrucibleAction for a system default action by id.
   * Used for actor-less references such as the `@Action[default <id>]` enricher.
   * @param {string} actionId       Id of an entry in {@link SYSTEM.ACTION.DEFAULT_ACTIONS}
   * @returns {CrucibleAction|null}
   */
  static getDefaultAction(actionId) {
    const ad = SYSTEM.ACTION.DEFAULT_ACTIONS.find(a => a.id === actionId);
    if ( !ad ) return null;
    return new this(foundry.utils.deepClone(ad), {autoFavorite: ad.autoFavorite});
  }

  /* -------------------------------------------- */

  /**
   * Toggles the favorite state of this action, if on an actor.
   */
  async toggleFavorite() {
    if ( !this.actor ) return;

    // Restrict favorites to actions which still exist
    const favorites = this.actor.system.favorites.filter(id => id in this.actor.actions);

    // Toggle favorite state for this action
    if ( favorites.has(this.#itemAwareId) ) favorites.delete(this.#itemAwareId);
    else favorites.add(this.#itemAwareId);
    await this.actor.update({"system.favorites": favorites});
  }

  /* -------------------------------------------- */
  /*  Deprecations and Compatibility              */
  /* -------------------------------------------- */

  /** @override */
  static migrateData(source) {
    for ( const effect of source.effects ?? [] ) {
      foundry.documents.ActiveEffect.migrateData(effect);
    }
    if ( source.summon && !source.summon.actorUuid ) source.summon = null; // Slim unused summon configs to null
    return source;
  }
}

/* -------------------------------------------- */

/**
 * An object used to represent a set of tags.
 */
class ActionTagGroup {
  constructor({icon, tooltip}) {
    Object.defineProperties(this, {
      icon: {value: icon, enumerable: false},
      tooltip: {value: tooltip, enumerable: false}
    });
  }

  get empty() {
    return !Object.keys(this).length;
  }
}
