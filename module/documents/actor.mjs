import AttackRoll from "../dice/attack-roll.mjs";
import CrucibleAction from "../models/action.mjs";
import CrucibleSpellAction from "../models/spell-action.mjs";
import {SYSTEM} from "../const/system.mjs";
import {getExpectedWealth} from "../const/trade.mjs";
import {TEMPLATES} from "../chat.mjs";
import {getEquipmentIndex, migrateEquipmentItem} from "../migrations.mjs";
const {DialogV2} = foundry.applications.api;

/**
 * @import {TokenMovementOperation} from "@client/documents/_types.mjs";
 * @import {GroupCheckSkillConfig} from "../dice/group-check.mjs";
 */

/**
 * @typedef ActorRoundStatus
 * @property {boolean} hasMoved
 * @property {string} freeMovementId
 */

/**
 * A scrolling text entry displayed above an Actor's tokens.
 * @typedef ScrollingTextEvent
 * @property {string} text                 Display string
 * @property {number} [fontSize=32]        Font size in pixels
 * @property {Color|string|number} [fillColor=0xFFFFFF]   Fill color
 */

/**
 * A Talent granted by a detail item, optionally gated by level.
 * @typedef CrucibleDetailTalentGrant
 * @property {string} item            The UUID of the granted Talent
 * @property {number|null} level      The level at which the Talent is granted
 */

/**
 * The original and replacement UUIDs of a background talent grant which the ancestry duplicates.
 * An Array of these is stored in `flags.crucible.substitutions`.
 * @typedef {[original: string, replacement: string]} CrucibleTalentSubstitution
 */

/**
 * The Actor document subclass in the Crucible system which extends the behavior of the base Actor class.
 */
export default class CrucibleActor extends Actor {

  /**
   * The Item types which are stored as a data snapshot under `system.details` rather than as an owned Item.
   * @type {readonly string[]}
   */
  static #DETAIL_ITEM_TYPES = Object.freeze(["ancestry", "archetype", "background", "taxonomy"]);

  /**
   * A shared transient Environment actor at its default level, created on first use.
   * @type {CrucibleActor}
   */
  static get environment() {
    return CrucibleActor.#environment ??= CrucibleActor.createEnvironment();
  }

  static #environment;

  /**
   * The Actions which this Actor has available to use.
   */
  get actions() {
    return this.system.actions;
  }

  /**
   * The ancestry of the Actor.
   * @returns {*}
   */
  get ancestry() {
    return this.system.details.ancestry;
  }

  /**
   * The prepared object of actor attributes
   * @type {object}
   */
  get abilities() {
    return this.system.abilities;
  }

  /**
   * The background of the Actor.
   * @returns {*}
   */
  get background() {
    return this.system.details.background;
  }

  /**
   * If this Actor has a singular Combatant in the current Combat encounter, return it.
   * @type {Combatant|null}
   */
  get combatant() {
    const combatants = game.combat?.getCombatantsByActor(this);
    return combatants?.length === 1 ? combatants[0] : null;
  }

  /**
   * The prepared object of actor defenses
   * @type {object}
   */
  get defenses() {
    return this.system.defenses;
  }

  /**
   * Current equipment state for the Actor.
   */
  get equipment() {
    return this.system.equipment;
  }

  /**
   * Known spells and spellcraft components for the Actor.
   */
  get grimoire() {
    return this.system.grimoire;
  }

  /**
   * Does this Actor currently contribute any prepareToken hooks?
   * Token documents linked to this actor consult this flag in `_onRelatedUpdate` to decide whether to re-prepare token
   * derived data when actor state changes.
   * @type {boolean}
   */
  get hasTokenHooks() {
    return this.system.actorHooks?.prepareToken?.length > 0;
  }

  /**
   * A Flanked stage which this Actor suffers by condition rather than by the positions of creatures surrounding it.
   * @returns {number}
   */
  get imposedFlanking() {
    return this.statuses.has("overrun") ? 1 : 0;
  }

  /**
   * Actor resources.
   * @returns {Record<string, {value: number, max: number}>}
   */
  get resources() {
    return this.system.resources;
  }

  /** @inheritDoc */
  get inCombat() {
    return super.inCombat && game.combat.started;
  }

  /**
   * Is this actor currently "level zero"
   * @returns {boolean}
   */
  get isL0() {
    return this.system.advancement.level === 0;
  }

  /**
   * Is this Actor incapacitated and unable to act?
   * @type {boolean}
   */
  get isIncapacitated() {
    return this.system.isIncapacitated;
  }

  /**
   * A convenience reference to the Actor level.
   * @type {number}
   */
  get level() {
    return this.system.advancement.level;
  }

  /**
   * The effects this Actor maintains, independent of whether maintenance is currently due.
   * @type {CrucibleActiveEffect[]}
   */
  get maintainedEffects() {
    return this.effects.filter(e => e.system.properties?.has("maintained"));
  }

  /**
   * Adjusted threat level of this Actor.
   * @type {number}
   */
  get threat() {
    return this.system.advancement.threat;
  }


  get points() {
    return this.system.points;
  }

  /**
   * The prepared object of actor resistances
   * @returns {object}
   */
  get resistances() {
    return this.system.resistances;
  }

  /**
   * The prepared object of actor skills
   * @returns {object}
   */
  get skills() {
    return this.system.skills;
  }

  /**
   * A convenience reference to the size of the Actor.
   * @type {number}
   */
  get size() {
    return this.system.movement.size;
  }

  /**
   * The prepared object of actor status data
   * @returns {ActorRoundStatus}
   */
  get status() {
    return this.system.status;
  }

  /**
   * Arbitrary state which persists for the duration of a Combat encounter, cleared when that encounter ends.
   * @type {Record<string, unknown>}
   */
  get encounterFlags() {
    return this.flags.crucible?.encounter ?? {};
  }

  /**
   * The IDs of purchased talents.
   * A convenience reference to CrucibleBaseActor#talentIds
   */
  get talentIds() {
    return this.system.talentIds;
  }

  /**
   * The items this Actor can give in a trade: its tradeable items, and a merchant's generated stock not yet purchased.
   * Generated stock is included once this session has generated it with {@link CrucibleActor#generateStock}.
   * @type {Collection<string, CrucibleItem>}
   */
  get tradeWares() {
    return this.#tradeWares ??= this.#prepareTradeWares();
  }

  #tradeWares = null;

  /**
   * A merchant's generated stock for this session, keyed by the seed and rules it derives from.
   * @type {{key: string, promise: Promise<object[]>, sources: object[]|null}|null}
   */
  #tradeStock = null;

  /**
   * The tracked action history for this Actor.
   * The array is ordered with most-recent first.
   * @returns {CrucibleActionHistoryEntry[]}
   */
  get actionHistory() {
    return this.flags.crucible?.actionHistory || [];
  }

  /**
   * The last confirmed action used by this Actor.
   * @type {CrucibleAction|null}
   */
  get lastConfirmedAction() {
    const history = this.flags.crucible?.actionHistory || [];
    for ( const record of history ) {
      const message = game.messages.get(record.messageId);
      if ( !message ) continue;
      const isRest = message.type === "rest";
      const {action: actionData, confirmed} = message.flags.crucible ?? {};
      if ( isRest ? (message.system.status !== "complete") : !(actionData && confirmed) ) continue;
      if ( this.#lastConfirmedAction.messageId !== message.id ) {
        const action = isRest ? message.system.getAction(this) : CrucibleAction.fromChatMessage(message);
        if ( !action ) continue;
        this.#lastConfirmedAction = {messageId: message.id, action};
      }
      return this.#lastConfirmedAction.action;
    }
    return null;
  }

  #lastConfirmedAction = {messageId: null, action: null};

  /**
   * Track any groups that this Actor belongs to.
   * This is populated during data preparation of group actors.
   * @type {Set<CrucibleActor>}
   * @internal
   */
  _groups = new Set();

  /**
   * Prior resource values that can be used to establish diffs.
   * This is stored on the Actor because the system data object is reconstructed each time preparation occurs.
   * @type {Record<string, number|boolean>}
   * @internal
   */
  _cachedResources = {};

  /* -------------------------------------------- */
  /*  Data Preparation                            */
  /* -------------------------------------------- */

  /** @inheritdoc */
  applyActiveEffects(phase) {
    // Owned Item preparation happens prior to the initial active effect application phase
    if ( phase === "initial" ) this.system.prepareItems(this.itemTypes);
    super.applyActiveEffects(phase);
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  prepareDerivedData() {
    super.prepareDerivedData();
    this._updateCachedResources(false);
    if ( #tradeWares in this ) this.#tradeWares = null; // Absent while the base constructor prepares a synthetic actor
  }

  /* -------------------------------------------- */
  /*  Talent Hooks                                */
  /* -------------------------------------------- */

  /**
   * Call all synchronous actor hooks registered for a certain event name, in registration order.
   * @param {string} hook     The hook name to call
   * @param {...*} args       Arguments passed to the hooked function
   * @throws {Error}          If the hook type is async; call {@link CrucibleActor#callActorHooksAsync} instead
   */
  callActorHooks(hook, ...args) {
    if ( !("actorHooks" in this.system) ) return;
    const hookConfig = SYSTEM.ACTOR.HOOKS[hook];
    if ( !hookConfig ) throw new Error(`Invalid Actor hook function "${hook}"`);
    if ( hookConfig.async ) throw new Error(`Actor hook "${hook}" is async; use callActorHooksAsync`);
    const hooks = this.system.actorHooks[hook] ||= [];
    for ( const {item, fn} of hooks ) {
      if ( CONFIG.debug.crucibleHooks ) console.debug(`Calling ${hook} hook for Item ${item.name}`);
      try {
        fn.call(this, item, ...args);
      } catch(err) {
        if ( hookConfig.throws ) throw err;
        const msg = `The "${hook}" hook defined by Item "${item.uuid}" failed evaluation in Actor [${this.id}]`;
        console.error(msg, err);
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Call all actor hooks registered for a certain event name, awaiting each in registration order so async hooks
   * resolve deterministically and may build upon one another.
   * @param {string} hook     The hook name to call
   * @param {...*} args       Arguments passed to the hooked function
   * @returns {Promise<void>}
   */
  async callActorHooksAsync(hook, ...args) {
    if ( !("actorHooks" in this.system) ) return;
    const hookConfig = SYSTEM.ACTOR.HOOKS[hook];
    if ( !hookConfig ) throw new Error(`Invalid Actor hook function "${hook}"`);
    const hooks = this.system.actorHooks[hook] ||= [];
    for ( const {item, fn} of hooks ) {
      if ( CONFIG.debug.crucibleHooks ) console.debug(`Calling ${hook} hook for Item ${item.name}`);
      try {
        await fn.call(this, item, ...args);
      } catch(err) {
        if ( hookConfig.throws ) throw err;
        const msg = `The "${hook}" hook defined by Item "${item.uuid}" failed evaluation in Actor [${this.id}]`;
        console.error(msg, err);
      }
    }
  }

  /* -------------------------------------------- */
  /*  Dice Rolling Methods                        */
  /* -------------------------------------------- */

  /**
   * Compute the ability score bonus for a given scaling mode.
   * @param {string|string[]} scaling                 Ability id, dot-separated ids, or array of ability ids
   * @param {object|number} [options]                 Options object, or a number as shorthand for {divisor}
   * @param {number} [options.divisor=2]              Divisor applied to the aggregate ability value
   * @param {"average"|"best"} [options.type="average"]  How to aggregate when multiple abilities are provided
   * @returns {number}                                The ability bonus
   */
  getAbilityBonus(scaling, options={}) {
    if ( typeof options === "number" ) options = {divisor: options};
    const {divisor=2, type="average"} = options;
    if ( typeof scaling === "string" ) scaling = scaling.split(".");
    if ( !scaling.length ) return 0;
    const abilities = this.system.abilities;
    if ( type === "best" ) {
      const best = scaling.reduce((b, k) => abilities[k].value > abilities[b].value ? k : b);
      return Math.round(abilities[best].value / divisor);
    }
    return Math.round(scaling.reduce((x, t) => x + abilities[t].value, 0) / (scaling.length * divisor));
  }

  /* -------------------------------------------- */

  /**
   * Get the skill bonus that this Actor has in a certain training area.
   * @param {string[]} training
   * @param {object} [options]
   * @param {boolean} [options.intuitive]   Resolve the bonus as though one further training point were invested
   * @returns {number}
   */
  getSkillBonus(training, {intuitive=false}={}) {
    if ( !training.length ) return 0; // A use which demands no training is never penalized for lacking it
    const points = intuitive ? 1 : 0;
    let bonus = -Infinity;
    for ( const t of training ) {
      const invested = this.system.training[t]?.points ?? 0;
      bonus = Math.max(bonus, SYSTEM.PROFICIENCY.getRankBonus(invested + points));
    }
    return bonus;
  }

  /* -------------------------------------------- */

  /**
   * Configure attack roll options contributed by the acting actor based on their status conditions.
   * @param {CrucibleAction} action    The action being performed
   * @param {AttackRollData} rollData  The mutable roll data for the attack
   * @internal
   */
  _configureAttackerRollData(action, rollData) {
    const {boons, banes} = rollData;
    const {isAttack} = action.target;
    const statuses = CONFIG.statusEffects;

    // Global conditions
    if ( this.statuses.has("broken") ) banes.broken = {label: statuses.broken.name, number: 2};
    if ( this.statuses.has("hexed") ) banes.hexed = {label: statuses.hexed.name, number: 1};

    // Attack-related conditions
    if ( isAttack ) {
      if ( this.statuses.has("blinded") ) banes.blind = {label: statuses.blinded.name, number: 2};
      // TODO: a future action tag for attacks that aren't affected by physical restraints could skip prone/restrained?
      if ( this.statuses.has("prone") ) banes.prone = {label: statuses.prone.name, number: 1};
      if ( this.statuses.has("restrained") ) banes.restrained = {label: statuses.restrained.name, number: 2};
    }

    // Temporary boons and banes stored as Actor rollBonuses
    const rollBonuses = this.system.rollBonuses;
    for ( const [id, boon] of Object.entries(rollBonuses.boons) ) {
      if ( id in boons ) boons[id].number = Math.max(boons[id].number, boon.number);
      else boons[id] = boon;
    }
    for ( const [id, bane] of Object.entries(rollBonuses.banes) ) {
      if ( id in banes ) banes[id].number = Math.max(banes[id].number, bane.number);
      else banes[id] = bane;
    }

    // Call attacker hooks
    this.callActorHooks("prepareStandardCheck", rollData);
  }

  /* -------------------------------------------- */

  /**
   * Configure attack roll options contributed by the target actor based on their status conditions.
   * @param {CrucibleAction} action    The action being performed
   * @param {AttackRollData} rollData  The mutable roll data for the attack
   * @internal
   */
  _configureTargetRollData(action, rollData) {
    const {boons, banes, defenseType, restoration=false} = rollData;
    const rangeCategory = action.range.category;
    const statuses = CONFIG.statusEffects;

    // Create a data structure for recording per-roll adjustments to physical defense components
    rollData.defenseModifiers = {armor: {}, block: {}, dodge: {}, parry: {}};

    // Attack-related conditions apply to hostile rolls only, never to a roll which restores its target
    if ( !action.target.isAttack ) return;
    if ( restoration ) {
      delete boons.flanked; // Discard the flanking boon previewed for the attack as a whole
      return;
    }

    // Blinded and guarded targets
    // TODO: a future action tag for attacks which do not rely on sight could exempt them from a blinded target
    if ( this.statuses.has("blinded") ) boons.blind = {label: statuses.blinded.name, number: 2};
    if ( this.statuses.has("guarded") ) banes.guarded = {label: statuses.guarded.name, number: 1};

    // Prone targets cannot evade a Reflex attack and are harder to strike physically from range
    if ( this.statuses.has("prone") ) {
      const prone = {label: statuses.prone.name, number: 1};
      if ( defenseType === "reflex" ) boons.prone = prone;
      else if ( defenseType === "physical" ) {
        if ( rangeCategory === "melee" ) boons.prone = prone;
        else if ( rangeCategory === "ranged" ) banes.prone = prone;
      }
    }

    // Flanking is per-target, so the optimistic boon previewed in action usage is replaced or cleared here
    rollData.flanked = action.targets.get(this)?.flanked ?? 0;
    const allowFlanking = action.usage.allowFlanking ?? (rangeCategory === "melee");
    if ( allowFlanking && rollData.flanked ) {
      boons.flanked = {label: SYSTEM.RULES.condition.flanked.name, number: rollData.flanked};
    }
    else delete boons.flanked;
  }

  /* -------------------------------------------- */

  /**
   * Configure attack roll options contributed by attacker & target based on status conditions & hooks.
   * @param {CrucibleAction} action   The action being performed
   * @param {CrucibleActor} actor     The actor performing the attack
   * @param {CrucibleActor} target    The target actor being attacked
   * @param {AttackRollData} rollData The mutable roll data for the attack
   * @internal
   */
  static _configureRollData(action, actor, target, rollData) {
    actor._configureAttackerRollData(action, rollData);
    target._configureTargetRollData(action, rollData);
    actor.callActorHooks("prepareAttack", action, target, rollData);  // The attacker customizes the attack
    target.callActorHooks("defendAttack", action, actor, rollData);   // The defender registers special defenses
    actor.callActorHooks("finalizeAttack", action, target, rollData); // The attacker controls final bonuses
  }

  /* -------------------------------------------- */

  /**
   * Get a creature's effective resistance against a certain damage type dealt to a certain resource.
   * @param {string} resource       The resource targeted in SYSTEM.RESOURCES
   * @param {string} damageType     The damage type dealt in SYSTEM.DAMAGE_TYPES
   * @param {boolean} [restoration=false] Does the ability cause restoration?
   */
  getResistance(resource, damageType, restoration=false) {
    if ( restoration ) return 0;

    // Damage against a pool which does not exist is fully resisted and treated as immune
    if ( this.system.resources?.[resource]?.max === 0 ) return Infinity;

    // Damage type resistance and status immunities
    let r = this.resistances[damageType]?.total ?? 0;
    switch ( resource ) {
      case "health":
      case "wounds":
        if ( this.statuses.has("invulnerable") ) r = Infinity;
        break;
      case "morale":
        if ( this.statuses.has("resolute") || this.statuses.has("asleep") ) r = Infinity;
        break;
      case "madness":
        if ( this.statuses.has("resolute") ) r = Infinity;
        break;
    }
    return r;
  }

  /* -------------------------------------------- */

  /**
   * Get the action cost of performing a certain movement.
   * @param {number} costFeet     The cost of the movement in feet, inclusive of difficult terrain and other modifiers.
   * @param {object} options      Options which modify cost calculation
   * @param {boolean} [options.useFreeMove] Consume a free move, if available
   * @returns {{cost: number, useFreeMove: boolean}}
   */
  getMovementActionCost(costFeet, {useFreeMove=true}={}) {
    if ( costFeet <= 0 ) return {distance: costFeet, cost: 0, useFreeMove: false};
    const stride = this.system.movement.stride ?? 8;
    let ap = Math.ceil(costFeet / stride);
    const useFree = useFreeMove && this.system.hasFreeMove;
    if ( useFree ) ap -= 1;
    return {distance: costFeet, cost: ap, useFreeMove: useFree};
  }

  /* -------------------------------------------- */

  /**
   * Use the Movement action to travel a certain measured distance.
   * @param {number} costFeet                                 The cost of the movement in feet, inclusive of terrain
   *                                                          modifiers.
   * @param {object & CrucibleActionUsageOptions} [options]   Options which configure the movement action usage.
   * @param {TokenMovementOperation} options.movement           The movement operation from which waypoints and
   *                                                            actions are derived.
   * @returns {Promise<void>}
   */
  async useMove(costFeet, {movement, ...useOptions}={}) {

    // Build the Crucible-shaped movement object and derive actions from the TokenMovementOperation.
    const waypoints = [];
    const actions = new Set();
    for ( const w of movement.passed.waypoints ) {
      waypoints.push(w);
      actions.add(w.action);
    }
    for ( const w of movement.pending.waypoints ) {
      waypoints.push(w);
      actions.add(w.action);
    }

    // Annotate movement actions
    if ( !actions.size ) actions.add("walk"); // Should never happen?
    const actionLabels = [];
    const actionDescriptions = [];
    for ( const a of actions ) {
      const cfg = CONFIG.Token.movement.actions[a];
      if ( !cfg ) continue;
      const label = _loc(cfg.label);
      const desc = _loc(`TOKEN.MOVEMENT.ACTIONS.${a}.description`);
      actionLabels.push(label);
      actionDescriptions.push(`<p><strong>${label}:</strong> ${desc}</p>`);
    }

    // Adjust action name and description
    const move = this.actions.move;
    const crucibleMovement = {id: movement.id, origin: movement.origin, waypoints, cost: costFeet, operation: movement};
    const action = move.clone({
      name: `${move._source.name} (${actionLabels.join(", ")})`,
      description: `<p>${move._source.description}</p>${actionDescriptions.join("")}`
    }, {movement: crucibleMovement});
    await action.use(useOptions);
  }

  /* -------------------------------------------- */

  /**
   * Create a skill check for the Actor.
   * @param {string} skillId
   * @param {object} options
   * @param {number} [options.banes]
   * @param {number} [options.boons]
   * @param {number|null} [options.dc]
   * @param {boolean} [options.passive]
   * @param {object} [options.usage]       Context flags for the use of the check, copied into its roll data
   * @returns {PassiveCheck|StandardCheck}
   */
  getSkillCheck(skillId, {banes=0, boons=0, dc=null, passive=false, usage={}}={}) {
    const skill = this.system.skills[skillId];
    if ( !skill ) throw new Error(`Invalid skill ID ${skillId}`);
    const {boons: systemBoons={}, banes: systemBanes={}} = this.system.rollBonuses;
    if ( game.user.isGM ) dc ||= 15;

    // Prepare check data
    const rollData = {
      passive,
      actorId: this.id,
      banes: {...systemBanes},
      boons: {...systemBoons},
      dc: dc,
      ability: skill.abilityBonus,
      skill: skill.skillBonus,
      enchantment: skill.enchantmentBonus,
      type: skillId,
      usage: foundry.utils.deepClone(usage)
    };
    if ( boons ) rollData.boons.special = {label: "Special", number: boons};
    if ( banes ) rollData.banes.special = {label: "Special", number: banes};
    if ( this.statuses.has("hexed") ) {
      rollData.banes.hexed = {label: CONFIG.statusEffects.hexed.name, number: 1};
    }

    // Apply talent hooks
    this.callActorHooks("prepareStandardCheck", rollData);
    this.callActorHooks("prepareSkillCheck", skill, rollData);

    // Create Roll
    const rollCls = passive ? crucible.api.dice.PassiveCheck : crucible.api.dice.StandardCheck;
    return new rollCls(rollData);
  }

  /* -------------------------------------------- */

  /**
   * Identify the actor's best skill from a set of candidates, ranked by passive score.
   * @param {Iterable<string>} skillIds    The candidate skill IDs
   * @returns {string}                     The chosen skill ID
   */
  getBestSkill(skillIds) {
    return Array.from(skillIds)
      .map(id => ({id, passive: this.system.skills[id]?.passive ?? 0}))
      .sort((a, b) => b.passive - a.passive)[0].id;
  }

  /* -------------------------------------------- */

  /**
   * Find a connected player who can roll for this actor, preferring an assigned character match then any
   * non-GM owner. Unlike {@link CrucibleActor#getDesignatedUser}, this does not fall back to the GM.
   * @returns {User|null}    The active player, or null if none is connected
   */
  getActivePlayerUser() {
    const assigned = game.users.find(user => user.active && (user.character === this));
    return assigned ?? game.users.getDesignatedUser(user => {
      if ( !user.active || user.isGM ) return false;
      return this.testUserPermission(user, "OWNER");
    }) ?? null;
  }

  /* -------------------------------------------- */

  /**
   * Find the best active user to roll on this actor's behalf, preferring an assigned character match then any
   * owner, falling back to the active GM.
   * @returns {User|null}    The designated user, or null if none is found
   */
  getDesignatedUser() {
    return this.getActivePlayerUser() ?? game.users.activeGM;
  }

  /* -------------------------------------------- */

  /**
   * Test whether an Actor has a specific knowledge type.
   * @param {string} knowledgeId
   * @returns {boolean}
   */
  hasKnowledge(knowledgeId) {
    return this.system.details?.knowledge?.has(knowledgeId) ?? false;
  }

  /* -------------------------------------------- */

  /**
   * Roll a skill check for a given skill ID.
   * @param {string} [skillId]            The skill to roll, e.g. "stealth". Omit to use the first of `dialog.skills`.
   * @param {object} [options]            Options which modify how the skill is rolled
   * @param {number} [options.banes=0]      A number of special banes applied to the roll
   * @param {number} [options.boons=0]      A number of special boons applied to the roll
   * @param {number} [options.dc]           A known target DC
   * @param {string} [options.messageMode]  The roll visibility mode to use, default is the current dropdown choice
   * @param {object} [options.usage]        Context flags for the use of the check, e.g. {barter: {}}
   * @param {object|boolean} [options.dialog]  Present a configuration dialog with these options; pass true for the
   *                                        default dialog, or omit for none
   * @param {string} [options.dialog.title]               The dialog window title
   * @param {boolean} [options.dialog.configurable=true]  Whether the dialog allows GM configuration
   * @param {Record<string, GroupCheckSkillConfig>} [options.dialog.skills]  Allowed skills offered as choices
   * @param {boolean} [options.chatMessage=false]  Post the evaluated roll to chat
   * @returns {Promise<StandardCheck|null>} The evaluated roll, or null if a displayed dialog was cancelled
   */
  async rollSkill(skillId, {banes=0, boons=0, dc, messageMode, usage, dialog, chatMessage=false}={}) {
    if ( dialog === true ) dialog = {};

    // Resolve the initial skill and DC from a multi-skill choice set
    const skills = dialog?.skills;
    if ( skills ) {
      skillId ??= Object.keys(skills)[0];
      dc ??= skills[skillId].dc;
    }
    let check = this.getSkillCheck(skillId, {banes, boons, dc, usage, passive: false});
    if ( messageMode ) check.data.messageMode = messageMode;
    let flavor = _loc("ACTION.SkillCheck", {skill: SYSTEM.SKILLS[skillId].label});

    // Optionally prompt the user with a configuration dialog
    if ( dialog ) {
      const {title, configurable=true} = dialog;
      const dialogOptions = {flavor, messageMode, title, configurable, usage};
      if ( skills && (Object.keys(skills).length > 1) ) dialogOptions.skills = skills;
      const response = await check.dialog(dialogOptions);
      if ( response === null ) return null;

      // Adopt the roll returned by the dialog, which may have swapped to a different skill from a multi-skill set
      check = response;
      skillId = check.data.type;
      flavor = _loc("ACTION.SkillCheck", {skill: SYSTEM.SKILLS[skillId].label});
    }

    // Evaluate the roll, disallowing interactive evaluation for blind rolls
    await check.evaluate({allowInteractive: check.data.messageMode !== "blind"});

    // Optionally post the evaluated roll to chat
    if ( chatMessage ) await check.toMessage({flavor, flags: {crucible: {skill: skillId}}});
    return check;
  }

  /* -------------------------------------------- */

  /**
   * Test the Actor's defense, determining which defense type is used to avoid an attack.
   * @param {string} defenseType      The defense type to test
   * @param {AttackRoll} roll         The AttackRoll instance
   * @returns {AttackRoll.RESULT_TYPES}
   */
  testDefense(defenseType, roll) {
    const d = this.system.defenses;
    const s = this.system.skills;
    if ( (defenseType !== "physical") && !(defenseType in d) && !(defenseType in s) ) {
      throw new Error(`Invalid defense type "${defenseType}" passed to Actor#testDefense`);
    }
    if ( !(roll instanceof AttackRoll) ) {
      throw new Error("You must pass an AttackRoll instance to Actor#testDefense");
    }
    const results = AttackRoll.RESULT_TYPES;
    let dc;

    // Physical Defense
    if ( defenseType === "physical" ) {
      const components = roll._getDefenseComponents(this);
      const dodge = components.dodge;
      const parry = dodge + components.parry;
      const block = parry + components.block;
      const physical = block + components.armor;
      dc = roll.data.dc ?? physical;

      // Hit
      if ( roll.total > dc ) return results.HIT;

      // Allocate a miss according to each component's contribution to total physical defense
      const r = foundry.dice.MersenneTwister.random() * physical;
      if ( r < dodge ) return results.DODGE;
      if ( r < parry ) return results.PARRY;
      if ( r < block ) return results.BLOCK;
      return roll.isCriticalFailure ? results.ARMOR : results.GLANCE;
    }

    // Other Defenses
    if ( defenseType in s ) dc = roll.data.dc ?? s[defenseType].passive;
    else dc = roll.data.dc ?? d[defenseType].total;
    if ( roll.total > dc ) return AttackRoll.RESULT_TYPES.HIT;
    else return AttackRoll.RESULT_TYPES.RESIST;
  }

  /* -------------------------------------------- */

  /**
   * Classify token dispositions relative to a reference disposition into allied and enemy groups.
   * @param {number} disposition   A value in CONST.TOKEN_DISPOSITIONS
   * @returns {{ally: number[], enemy: number[]}}
   */
  static getDispositionGroups(disposition) {
    const D = CONST.TOKEN_DISPOSITIONS;
    switch ( disposition ) {
      case D.HOSTILE: return {ally: [D.HOSTILE], enemy: [D.NEUTRAL, D.FRIENDLY]};
      case D.NEUTRAL:
      case D.FRIENDLY: return {ally: [D.NEUTRAL, D.FRIENDLY], enemy: [D.HOSTILE]};
      default: return {ally: [], enemy: []}; // SECRET or unset dispositions have no allegiances
    }
  }

  /* -------------------------------------------- */

  /**
   * The effective token disposition of this Actor: its first active token, or the prototype token as a fallback.
   * @returns {number}
   */
  getDisposition() {
    return this.getActiveTokens(true, true)[0]?.disposition ?? this.prototypeToken.disposition;
  }

  /* -------------------------------------------- */

  /**
   * Determine this Actor's allegiance toward another Actor based on their token dispositions.
   * The returned value is a CONST.TOKEN_DISPOSITIONS code expressing the relationship: HOSTILE toward an enemy,
   * FRIENDLY toward an ally, or NEUTRAL when there is no allegiance (e.g. a secret disposition is involved).
   * @param {CrucibleActor} other   The other Actor
   * @returns {number}              A CONST.TOKEN_DISPOSITIONS value: HOSTILE, FRIENDLY, or NEUTRAL
   */
  getDispositionTowards(other) {
    const D = CONST.TOKEN_DISPOSITIONS;
    const {ally, enemy} = CrucibleActor.getDispositionGroups(this.getDisposition());
    const od = other.getDisposition();
    if ( enemy.includes(od) ) return D.HOSTILE;
    if ( ally.includes(od) ) return D.FRIENDLY;
    return D.NEUTRAL;
  }

  /* -------------------------------------------- */

  /**
   * Get this Actor's statuses along with those, like Flanked, which are derived from a point of view.
   * @param {CrucibleToken} [token]       This Actor's token, without which only imposed flanking applies
   * @param {CrucibleToken} [observer]    The observing token, by default this Actor's own
   * @returns {Set<string>}               A new Set, separate from Actor#statuses
   */
  getEffectiveStatuses(token, observer=token) {
    const statuses = new Set(this.statuses);
    if ( this.#isFlanked(token?.object, observer?.object) ) statuses.add("flanked");
    return statuses;
  }

  /* -------------------------------------------- */

  /**
   * Is this Actor flanked, whether by imposition or by the positions of creatures which an observer perceives?
   * @param {CrucibleTokenObject} [token]       This Actor's token
   * @param {CrucibleTokenObject} [observer]    The observing token
   * @returns {boolean}
   */
  #isFlanked(token, observer) {
    if ( this.imposedFlanking ) return true;
    if ( !token?.engagement.enemies.size || !observer ) return false;
    const {flanked} = (observer === token)
      ? token.constructor.computeFlanking(token.engagement, {observer})
      : observer.getFlankingAgainst(token);
    return flanked > 0;
  }

  /* -------------------------------------------- */

  /**
   * Use an available Action.
   * @param {string} actionId     The action to use
   * @param {object} [options]    Options which configure action usage
   * @returns {Promise<Roll[]>}
   */
  async useAction(actionId, options={}) {
    const action = this.actions[actionId];
    if ( !action ) throw new Error(`Action ${actionId} does not exist in Actor ${this.id}`);
    let token = this.token || null;
    if ( !token ) {
      const speaker = ChatMessage.getSpeaker({actor: this});
      if ( speaker.scene && speaker.token ) token = game.scenes.get(speaker.scene).tokens.get(speaker.token);
    }
    return action.use({dialog: true, ...options, token});
  }

  /* -------------------------------------------- */

  /**
   * A wrapper around CrucibleActor#useAction which encapsulates some Macro hotbar behaviors.
   * @param {CrucibleActor} actor   The Actor which should take action
   * @param {string} actionId       The Action ID to be performed
   * @returns {Promise<void>}
   */
  static async macroAction(actor, actionId) {
    if ( !actor ) return ui.notifications.warn(_loc("ACTOR.WARNINGS.MacroNoToken"));
    let action = actor.actions[actionId];
    if ( !action && actionId.startsWith("spell.") ) action = CrucibleSpellAction.fromId(actionId, {actor});
    if ( !action ) return ui.notifications.warn(_loc("ACTOR.WARNINGS.NoAction", {actor: actor.name, action: actionId}));
    await action.use();
  }

  /* -------------------------------------------- */


  /**
   * Perform a spell attack as part of an action.
   * @param {CrucibleSpellAction} spell               The spell action being performed
   * @param {CrucibleActor} target                    The target actor being attacked
   * @param {Partial<AttackRollData>} [options]       Per-attack options that override action-level defaults
   * @returns {Promise<AttackRoll|null>}
   */
  async spellAttack(spell, target, options={}) {
    if ( !spell.usage.hasDice ) return null;
    if ( !(target instanceof CrucibleActor) ) throw new Error("You must define a target Actor for the spell.");

    // Coalesce AttackRollData from spell usage and per-attack options
    const {bonuses} = spell.usage;
    const defenseType = options.defenseType || spell.usage.defenseType;
    const rollData = {
      actorId: this.id,
      spellId: spell.id,
      target: target.uuid,
      ability: bonuses.ability,
      skill: bonuses.skill,
      enchantment: bonuses.enchantment,
      boons: {...spell.usage.boons, ...options.boons},
      banes: {...spell.usage.banes, ...options.banes},
      defenseType,
      dc: options.dc ?? spell.usage.dc ?? target.defenses[defenseType].total,
      resource: options.resource || spell.rune.resource,
      damageType: options.damageType || spell.damage.type,
      damageBonus: options.damageBonus || spell.damage.bonus || 0,
      multiplier: options.multiplier || ((spell.damage.multiplier ?? 1) * (bonuses.multiplier ?? 1)),
      restoration: options.restoration ?? spell.usage.restoration
    };

    // Actor configuration and hooks
    CrucibleActor._configureRollData(spell, this, target, rollData);

    // Create and evaluate the AttackRoll instance, then resolve its outcome and structured damage
    const roll = new AttackRoll(rollData);
    await roll.evaluate();
    roll.resolveDamage(this, target, {
      multiplier: rollData.multiplier,
      base: spell.damage.base,
      bonus: rollData.damageBonus + (this.system.rollBonuses.damage?.[rollData.damageType] ?? 0),
      resource: rollData.resource,
      damageType: rollData.damageType,
      restoration: rollData.restoration
    });
    target.callActorHooks("receiveAttack", spell, roll);
    return roll;
  }

  /* -------------------------------------------- */

  /**
   * Cause this Actor to be the recipient of an environmental hazard attack.
   * @param {object} hazardData
   * @returns {Promise<CrucibleAction>}
   */
  async hazardAttack(hazardData) {
    const action = CrucibleAction.createHazard({...hazardData, actor: this});
    return action.use();
  }

  /* -------------------------------------------- */

  /**
   * Cause this actor to receive the effects of an Action.
   * @param {CrucibleAction} action                   The action being received
   * @param {Partial<AttackRollData>} [options]       Per-attack options that override action-level defaults
   * @returns {Promise<AttackRoll>}
   */
  async receiveAttack(action, options={}) {
    if ( !(action instanceof CrucibleAction) ) throw new Error("The provided action must be a CrucibleAction instance");
    const {bonuses} = action.usage;

    // Coalesce AttackRollData from action usage and per-attack options
    const defenseType = options.defenseType || action.usage.defenseType;
    const rollData = {
      actorId: this.id,
      target: this.uuid,
      ability: bonuses.ability,
      skill: bonuses.skill,
      enchantment: bonuses.enchantment,
      boons: {...action.usage.boons, ...options.boons},
      banes: {...action.usage.banes, ...options.banes},
      defenseType,
      dc: options.dc ?? action.usage.dc ?? this.defenses[defenseType].total,
      resource: options.resource || action.usage.resource || "health",
      damageType: options.damageType || action.usage.damageType,
      damageBonus: options.damageBonus || 0,
      multiplier: options.multiplier || 1,
      restoration: options.restoration ?? action.usage.restoration
    };

    // A hazard's actor is the environment or the creature which triggered it, never an attacker with its own hooks
    if ( action.tags.has("hazard") ) {
      this._configureTargetRollData(action, rollData);
      this.callActorHooks("defendAttack", action, action.actor, rollData);
    }
    else CrucibleActor._configureRollData(action, action.actor, this, rollData);

    // Create and evaluate the AttackRoll instance, resolving its outcome and damage result
    const roll = new AttackRoll(rollData);
    await roll.evaluate();
    roll.resolveDamage(null, this, {
      multiplier: rollData.multiplier,
      base: bonuses.base ?? 0,
      bonus: rollData.damageBonus,
      resource: rollData.resource,
      damageType: rollData.damageType,
      restoration: rollData.restoration
    });
    this.callActorHooks("receiveAttack", action, roll);
    return roll;
  }

  /* -------------------------------------------- */

  /**
   * Perform a Skill Attack targeting a specific creature.
   * @param {CrucibleAction} action                       The Skill Attack action being performed
   * @param {CrucibleActor} target                        The target actor being attacked
   * @param {Partial<AttackRollData>} [options]           Per-attack options that override action-level defaults
   * @returns {Promise<AttackRoll|null>}                  A created AttackRoll instance or null
   */
  async skillAttack(action, target, options={}) {
    const {bonuses} = action.usage;

    // A per-attack skill other than the action's own derives its bonuses from this actor's training in that skill
    const skillId = options.type || action.usage.skillId;
    const skill = (skillId === action.usage.skillId) ? bonuses : {ability: this.skills[skillId].abilityBonus,
      skill: this.skills[skillId].skillBonus, enchantment: this.skills[skillId].enchantmentBonus};

    // Coalesce AttackRollData from action usage and per-attack options
    let defenseType = options.defenseType || action.usage.defenseType;
    let dc;
    if ( defenseType in target.defenses ) dc = options.dc ?? action.usage.dc ?? target.defenses[defenseType].total;
    else {
      if ( !(defenseType in target.skills) ) defenseType = skillId; // Opposed by the passive score of the same skill
      dc = options.dc ?? action.usage.dc ?? target.skills[defenseType].passive;
    }
    const rollData = {
      actorId: this.id,
      type: skillId,
      target: target.uuid,
      ability: skill.ability,
      skill: skill.skill,
      enchantment: skill.enchantment,
      boons: {...action.usage.boons, ...options.boons},
      banes: {...action.usage.banes, ...options.banes},
      defenseType,
      dc,
      resource: options.resource || action.usage.resource || "health",
      damageType: options.damageType || action.usage.damageType,
      damageBonus: options.damageBonus || bonuses.damageBonus || 0,
      multiplier: options.multiplier || bonuses.multiplier || 1,
      restoration: options.restoration ?? action.usage.restoration
    };

    // Actor configuration and hooks
    CrucibleActor._configureRollData(action, this, target, rollData);

    // Create and evaluate the skill attack roll, then resolve its outcome and structured damage
    const roll = new AttackRoll(rollData);
    await roll.evaluate();
    roll.resolveDamage(this, target, {
      multiplier: rollData.multiplier,
      base: bonuses.base ?? 0,
      bonus: rollData.damageBonus,
      resource: rollData.resource,
      damageType: rollData.damageType,
      restoration: rollData.restoration
    });
    target.callActorHooks("receiveAttack", action, roll);
    return roll;
  }

  /* -------------------------------------------- */

  /**
   * Perform an Action which makes an attack using a Weapon.
   * @param {CrucibleAction} action                         The action being performed
   * @param {CrucibleItem} weapon                           The weapon used in the attack
   * @param {CrucibleActor} target                          The target actor being attacked
   * @param {Partial<AttackRollData>} [options]     Per-attack options that override action-level defaults
   * @returns {Promise<AttackRoll|null>}                    An evaluated attack roll, or null if no attack is performed
   */
  async weaponAttack(action, weapon, target, options={}) {
    if ( !(weapon instanceof crucible.api.documents.CrucibleItem) || (weapon?.type !== "weapon") ) {
      throw new Error(`Weapon attack Action "${action.name}" did not specify which weapon is used in the attack`);
    }

    // Coalesce CrucibleAttackRollOptions with CrucibleAction#usage to construct roll data
    const {actionBonuses, damage} = weapon.system;
    const defenseType = options.defenseType || action.usage.defenseType || "physical";
    const rollData = {
      actorId: this.id,
      itemId: weapon.id,
      target: target.uuid,
      ability: actionBonuses.ability,
      skill: actionBonuses.skill,
      enchantment: actionBonuses.enchantment,
      boons: {...action.usage.boons, ...options.boons},
      banes: {...action.usage.banes, ...options.banes},
      defenseType,
      dc: options.dc ?? action.usage.dc ?? target.defenses[defenseType].total,
      criticalSuccessThreshold: damage.criticalSuccessThreshold + (action.usage.bonuses.criticalSuccessThreshold ?? 0),
      criticalFailureThreshold: damage.criticalFailureThreshold,
      resource: options.resource || action.usage.resource || "health",
      damageType: options.damageType || action.usage.damageType || weapon.system.damageType,
      damageBonus: options.damageBonus || action.usage.bonuses.damageBonus || 0,
      multiplier: options.multiplier || action.usage.bonuses.multiplier || 1,
      restoration: options.restoration ?? action.usage.restoration,
      strike: options.strike
    };

    // Actor configuration and hooks
    CrucibleActor._configureRollData(action, this, target, rollData);

    // Create and evaluate the AttackRoll instance, then resolve its outcome and structured damage
    const roll = new AttackRoll(rollData);
    await roll.evaluate();
    roll.resolveDamage(this, target, {
      multiplier: rollData.multiplier,
      base: weapon.system.damage.weapon,
      bonus: weapon.system.damage.bonus + rollData.damageBonus,
      resource: rollData.resource,
      damageType: rollData.damageType,
      restoration: rollData.restoration
    });

    // Finalize the attack and return; hooks fire for every result so talents can react to misses, dodges, and parries
    target.callActorHooks("receiveAttack", action, roll);
    return roll;
  }

  /* -------------------------------------------- */

  /**
   * Delay your turn in combat, dropping to a lower initiative value
   * @param {number} initiative       The target initiative to which the actor is delaying
   * @param {object} actorUpdates     Additional actor updates that should be persisted as part of the delay action
   * @returns {Promise<void>}
   */
  async delay(initiative, actorUpdates={}) {
    const combatant = this.combatant;
    if ( !combatant ) throw new Error(`Actor [${this.id}] does not have a single Combatant in the current Combat.`);
    const maximum = combatant.initiative - 1;
    if ( !initiative || !Number.isInteger(initiative) || !initiative.between(1, maximum) ) {
      throw new Error(`You may only delay to an initiative value between 1 and ${maximum}`);
    }
    await this.update(foundry.utils.mergeObject(actorUpdates, {"flags.crucible.delay": {
      round: game.combat.round,
      from: combatant.initiative,
      fromTurn: combatant.turnNumber ?? 0,
      to: initiative
    }
    }));
    await game.combat.update({turn: game.combat.turn, combatants: [{_id: combatant.id, initiative}]}, {diff: false});
  }

  /* -------------------------------------------- */

  /**
   * Perform the Recover action, restoring resource pools as a thin shortcut to {@link CrucibleActor#useAction}.
   * @returns {Promise<CrucibleAction|null>}
   */
  async recover() {
    return this.useAction("recover", {dialog: false});
  }

  /* -------------------------------------------- */

  /**
   * Perform the Rest action, restoring resource pools and reducing wounds/madness, as a thin shortcut to
   * {@link CrucibleActor#useAction}.
   * @returns {Promise<CrucibleAction|null>}
   */
  async rest() {
    return this.useAction("rest", {dialog: false});
  }

  /* -------------------------------------------- */

  /**
   * Build a resource update payload that fills every non-reserve resource pool to its current maximum.
   * Used during initial actor creation and as part of level/ability change simulation.
   * @returns {object}
   * @internal
   */
  _getRecoveryData() {
    const updates = {system: {resources: {}}};
    for ( const [id, resource] of Object.entries(this.system.resources) ) {
      const cfg = SYSTEM.RESOURCES[id];
      if ( !cfg || (cfg.type === "reserve") ) continue;
      updates.system.resources[id] = {value: resource.max};
    }
    updates.system.resources.heroism = {value: 0};
    return updates;
  }

  /* -------------------------------------------- */

  /**
   * Alter the resource pools of the actor using an object of change data.
   * @param {Record<string, number>} deltas                Resource name -> signed delta
   * @param {object} [updates]                             Additional Actor updates to commit in the same transaction
   * @param {object} [options]                             Options forwarded to the update method
   * @param {boolean} [options.reverse]                      Reverse the direction of change?
   * @param {ScrollingTextEvent[]} [options.statusText]      Additive scrolling text appended to cache-diff scrolls
   * @param {ScrollingTextEvent[]} [options.textEvents]      Canonical scrolling text events; overrides cache-diff
   * @param {boolean} [options.scrollingText=true]           When false, fully suppress scrolling text display
   *                                                          for this update. Used when a VFXEffect (or other
   *                                                          orchestrator) will dispatch the text itself.
   * @param {Record<string, -1|0|1>} [options.constraints]  Per-resource directional limit. A delta not matching the
   *                                                          sign is zeroed (not forced): -1 may not increase, +1 may
   *                                                          not decrease, 0 may not change.
   * @param {boolean} [options.commit=true]                 When false, apply to the source in-memory via updateSource
   *                                                          (no persistence/scrolling text), for simulation.
   * @returns {Promise<CrucibleActor>}                     The updated Actor (or this, mutated, when commit is false)
   */
  async alterResources(deltas, updates={}, {reverse=false, statusText, textEvents, scrollingText=true, constraints,
    commit=true}={}) {
    const r = this.system.resources;

    // Apply resource updates
    const changes = {};
    for ( let [resourceName, delta] of Object.entries(deltas) ) {
      if ( !(resourceName in r) || (delta === 0) ) continue;
      const resource = r[resourceName];
      const cfg = SYSTEM.RESOURCES[resourceName];
      changes[resourceName] ||= {value: resource.value};
      if ( reverse ) delta *= -1;

      // Handle Infinity
      if ( delta === Infinity ) {
        changes[resourceName] = {value: 999999};
        continue;
      }
      else if ( delta === -Infinity ) {
        changes[resourceName] = {value: -999999};
        continue;
      }

      // Frightened and Diseased
      const clamp = (cfg.type === "reserve") ? Math.max : Math.min;
      switch ( resourceName ) {
        case "action":
          if ( this.isIncapacitated ) delta = Math.min(delta, 0);
          break;
        case "health":
        case "wounds":
          if ( this.statuses.has("diseased") ) delta = clamp(delta, 0);
          break;
        case "morale":
        case "madness":
          if ( this.statuses.has("frightened") ) delta = clamp(delta, 0);
          break;
      }

      // Enforce directional resource change constraints
      const constraint = constraints?.[resourceName];
      if ( (constraint !== undefined) && (Math.sign(delta) !== Math.sign(constraint)) ) delta = 0;

      // Handle overflow
      const uncapped = changes[resourceName].value + delta;
      const overflow = Math.min(uncapped, 0);

      // An active pool overflows its deficit into its reserve sibling (Health -> Wounds, Morale -> Madness)
      const reserveName = (cfg.type === "active") ? cfg.sibling : null;
      if ( reserveName && (overflow !== 0) && this.system.usesReserveResources ) {
        changes[reserveName] ||= {value: r[reserveName].value};
        changes[reserveName].value -= overflow;
      }

      // Regular updates
      changes[resourceName].value = uncapped;
    }

    // Constrain and merge changes
    for ( const [id, obj] of Object.entries(changes) ) {
      obj.value = Math.clamp(obj.value, 0, r[id].max);
    }
    updates = foundry.utils.mergeObject(updates, {"system.resources": changes});
    if ( !commit ) {
      this.updateSource(updates);
      return this;
    }
    return this.update(updates, {statusText, textEvents, scrollingText});
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async modifyTokenAttribute(attribute, value, isDelta=false, isBar=true) {
    const reserveResources = {"resources.health": "health", "resources.morale": "morale"};
    const resourceName = reserveResources[attribute];
    if ( resourceName && this.system.usesReserveResources ) {
      const resource = this.system.resources[resourceName];
      const delta = isDelta ? value : (value - resource.value);
      return this.alterResources({[resourceName]: delta});
    }
    return super.modifyTokenAttribute(attribute, value, isDelta, isBar);
  }

  /* -------------------------------------------- */
  /*  Action Event Management                     */
  /* -------------------------------------------- */

  /**
   * Create the Folder for the creatures this Actor summons within the top-level Summons Folder, unless both exist.
   * @returns {Promise<Folder>}
   */
  async createSummonsFolder() {
    const parentId = SYSTEM.ACTION.SUMMONS_FOLDER_ID;
    const parent = game.folders.get(parentId);
    const existing = parent?.getSubfolders().find(f => f.name === this.name);
    if ( existing ) return existing;

    // Create the summoner's Folder, and the top-level Summons Folder if it is missing
    const toCreate = [];
    if ( !parent ) toCreate.push({_id: parentId, name: _loc("ACTION.SummonsFolder"), type: "Actor", color: "#561206"});
    const _id = foundry.utils.randomID();
    toCreate.push({_id, name: this.name, type: "Actor", folder: parentId, color: "#380d05"});
    await Folder.implementation.createDocuments(toCreate, {keepId: true});
    return game.folders.get(_id);
  }

  /* -------------------------------------------- */

  /**
   * Apply or reverse ActiveEffect changes from an action's event stream.
   * @param {ActionEffect[]} effects                The effect data array to apply
   * @param {object} [options]                      Options which configure how the effects are applied
   * @param {boolean} [options.reverse=false]       Reverse the effects instead of applying them?
   * @param {boolean} [options.commit=true]         When false, apply to this document's source in-memory and
   *                                                re-derive, without persistence, for ephemeral simulation
   * @returns {Promise<void>}
   * @internal
   */
  async _applyActionEffects(effects, {reverse=false, commit=true}={}) {
    if ( !effects.length ) return;
    const toCreate = [];
    const toUpdate = [];
    const toDelete = [];
    for ( const effectData of effects ) {
      const existing = this.effects.get(effectData._id);
      const forceDelete = effectData._action === "delete";
      const forceUpdate = effectData._action === "update";
      if ( effectData.statuses?.length ) effectData.showIcon ??= CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS;

      // Reverse: restore the pre-action snapshot of a delete/update, or undo a creation by deleting it
      if ( reverse ) {
        if ( forceUpdate ) {
          if ( !existing ) continue; // Deleted since by something other than this action
          if ( effectData._snapshot ) toUpdate.push(effectData._snapshot);
          else toDelete.push(effectData._id);
        }
        else if ( forceDelete ) {
          if ( effectData._snapshot && !existing ) toCreate.push(effectData._snapshot);
        }
        else if ( existing ) toDelete.push(effectData._id);
        continue;
      }

      // Forward
      if ( existing && !forceDelete ) toUpdate.push(effectData);
      else if ( existing && forceDelete ) toDelete.push(effectData._id);
      else if ( !forceDelete ) toCreate.push(effectData);
    }

    // Simulate application without persistence
    if ( !commit ) {
      for ( const data of toCreate ) {
        const effectData = this.effects.createDocument(foundry.utils.deepClone(data)); // Clean copy
        this.effects.set(data._id, effectData);
      }
      for ( const data of toUpdate ) this.effects.get(data._id)?.updateSource(data);
      for ( const id of toDelete ) this.effects.delete(id);
      this.reset();
      return;
    }

    // Persist effect changes
    const batchOperations = this.defineBatchOperations({}, {
      createEffects: {changes: toCreate, options: {keepId: true}},
      updateEffects: toUpdate,
      deleteEffects: toDelete
    });
    if ( batchOperations.length ) await foundry.documents.modifyBatch(batchOperations);
  }

  /* -------------------------------------------- */
  /*  Combat Encounters and Turn Order            */
  /* -------------------------------------------- */

  /**
   * @typedef CrucibleTurnChangeConfig
   * @property {object} actorUpdates
   * @property {toCreate: object[], toUpdate: object[], toDelete: string[], toExpire: string[]} effectChanges
   * @property {Record<string, {label: string|null, amount: number}[]>} resourceChanges
   * @property {string[]} statusText
   */

  /**
   * Actions that occur at the beginning of an Actor's turn in Combat.
   * This method is only called for one User who has ownership permission over the Actor.
   *
   * Turn start workflows proceed in the following order:
   * 1. Damage-Over-Time values are collected
   * 2. Active Effects are modified
   * 3. Resource recovery (& modification, in the case of Damage-Over-Time effects) occurs
   * @param {CombatTurnEventContext} context Context for the turn change
   * @returns {Promise<void>}
   */
  async onStartTurn(context) {

    // Plan actor changes
    const statusText = [];
    const resourceChanges = {action: [{label: null, amount: Infinity}]};
    for ( const resource of Object.keys(SYSTEM.RESOURCES) ) resourceChanges[resource] ??= [];
    if ( this.statuses.has("unaware") ) statusText.push({
      text: _loc("ACTIVE_EFFECT.STATUSES.Unaware"),
      fillColor: SYSTEM.RESOURCES.action.color.css
    });

    // Plan turn start workflows
    const actorUpdates = {system: {status: null}, flags: {crucible: {actionHistory: []}}};
    const effectChanges = {toCreate: [], toUpdate: [], toDelete: [], toExpire: []};
    const turnStartConfig = /** @type {CrucibleTurnChangeConfig & {dot: CrucibleActiveEffect[]}} */ {resourceChanges,
      actorUpdates, effectChanges, statusText, dot: []};

    // Actor turn start configuration hook
    this.#prepareTurnStartConfig(turnStartConfig, context);
    this.callActorHooks("startTurn", turnStartConfig, context);

    // Remove any no-longer-expiring effects from `effectChanges.toExpire`
    for ( const effectUpdate of effectChanges.toUpdate ) {
      const currEffect = this.effects.get(effectUpdate._id);
      if ( !currEffect ) continue;
      if ( !effectChanges.toExpire.includes(effectUpdate._id) ) continue;
      const {value=0, remaining=0} = currEffect.duration;
      const newRemaining = (effectUpdate.duration?.value ?? 0) - value + remaining;
      if ( newRemaining > 0 ) effectChanges.toExpire.findSplice(i => i === effectUpdate._id);
    }

    // Calculate damage-over-time
    try {
      await this.#applyDamageOverTime(turnStartConfig); // Applies on its final turn before expiring!
    } catch(cause) {
      console.error(new Error(`Failed to apply turn start damage-over-time effects for Actor ${this.id}.`, {cause}));
    }

    // Generate summary chat card data prior to effect deletion
    const summaryChatData = await this.#createTurnChangeSummaryData(true, turnStartConfig);

    // Apply active effect changes
    try {
      await this.#applyActiveEffectChanges(effectChanges);
    } catch(cause) {
      console.error(new Error(`Failed to apply turn start ActiveEffect changes for Actor ${this.id}.`, {cause}));
    }

    // Recover resources (and apply damage-over-time)
    const resourceDeltas = Object.entries(resourceChanges).reduce((acc, [key, changes]) => {
      if ( changes.length ) acc[key] = changes.reduce((sum, {amount}) => sum + amount, 0);
      return acc;
    }, {});
    try {
      await this.alterResources(resourceDeltas, actorUpdates, {statusText});
    } catch(cause) {
      console.error(new Error(`Failed to apply turn start resource recovery for Actor ${this.id}.`, {cause}));
    }

    // Re-render the actor sheet & post summary card, if necessary
    this._sheet?.render(false);
    if ( summaryChatData ) await ChatMessage.implementation.create(summaryChatData);
  }

  /* -------------------------------------------- */

  /**
   * Identify changes to ActiveEffects which occur at the start of a Combatant's turn.
   * Damage-over-time effects are identified.
   * Effects which core will expire are identified.
   * Unaware effect is primed for deletion.
   * Effects with a maintenance cost are suppressed until their maintenance is paid.
   * @param {CrucibleTurnChangeConfig & {dot: CrucibleActiveEffect[]}} turnStartConfig
   * @param {CombatTurnEventContext} context
   */
  #prepareTurnStartConfig(turnStartConfig, context) {
    const {effectChanges, dot} = turnStartConfig;
    for ( const effect of this.effects ) {

      // Gather damage-over-time effects
      if ( effect.system.dot?.length ) dot.push(effect);

      // Gather effects which are about to expire naturally
      if ( (effect.updateDuration(context).remaining <= 0) && effect.isExpiryEvent("turnStart", context) ) {
        effectChanges.toExpire.push(effect.id);
        continue; // No need to maintain an effect which is about to expire naturally
      }

      // Remove unaware at turn start
      if ( effect.isStatusOnly("unaware") ) {
        effectChanges.toDelete.push(effect.id);
        continue;
      }

      // Suppress maintained effects until their maintenance is paid
      if ( effect.system.properties?.has("maintained") ) {
        effectChanges.toUpdate.push({_id: effect.id, system: {suppression: {maintenance: true}}});
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Actions that occur at the end of an Actor's turn in Combat.
   * This method is only called for one User who has ownership permission over the Actor.
   *
   * Turn end workflows proceed in the following order:
   * 1. Active Effects are modified
   * 2. Resource recovery occurs
   * @param {CombatTurnEventContext} context Context for the turn change
   * @returns {Promise<void>}
   */
  async onEndTurn(context) {

    // Plan actor changes
    const actorUpdates = {};
    const effectChanges = {toCreate: [], toUpdate: [], toDelete: [], toExpire: []};
    const resourceChanges = {};
    for ( const resource of Object.keys(SYSTEM.RESOURCES) ) resourceChanges[resource] = [];
    const statusText = [];
    const turnEndConfig = /** @type {CrucibleTurnChangeConfig} */ {effectChanges, resourceChanges, actorUpdates,
      statusText};

    // Configure turn end workflows
    this.#prepareTurnEndConfig(turnEndConfig, context);
    this.callActorHooks("endTurn", turnEndConfig, context);

    // Remove any no-longer-expiring effects from `effectChanges.toExpire`
    for ( const effectUpdate of effectChanges.toUpdate ) {
      const currEffect = this.effects.get(effectUpdate._id);
      if ( !currEffect ) continue;
      if ( !effectChanges.toExpire.includes(effectUpdate._id) ) continue;
      const {value=0, remaining=0} = currEffect.duration;
      const newRemaining = (effectUpdate.duration?.value ?? 0) - value + remaining;
      if ( newRemaining > 0 ) effectChanges.toExpire.findSplice(i => i === effectUpdate._id);
    }

    // Generate summary chat card data prior to effect deletion
    const summaryChatData = await this.#createTurnChangeSummaryData(false, turnEndConfig);

    // Apply active effect changes
    try {
      await this.#applyActiveEffectChanges(effectChanges);
    } catch(cause) {
      console.error(new Error(`Failed to apply turn end ActiveEffect changes for Actor ${this.id}.`, {cause}));
    }

    // Recover resources
    const resourceDeltas = Object.entries(resourceChanges).reduce((acc, [key, changes]) => {
      if ( changes.length ) acc[key] = changes.reduce((sum, {amount}) => sum + amount, 0);
      return acc;
    }, {});
    try {
      await this.alterResources(resourceDeltas, actorUpdates, {statusText});
    } catch(cause) {
      console.error(new Error(`Failed to apply turn end resource recovery for Actor ${this.id}.`, {cause}));
    }

    // Re-render the actor sheet & post summary card, if necessary
    this._sheet?.render(false);
    if ( summaryChatData ) await ChatMessage.implementation.create(summaryChatData);
  }

  /* -------------------------------------------- */

  /**
   * Identify changes that should occur as part of a turn end workflow.
   * Delay flag is reset.
   * Effects which core will expire are identified.
   * Maintained effects whose maintenance went unpaid are primed for deletion.
   * @param {CrucibleTurnChangeConfig} turnEndConfig
   * @param {CombatTurnEventContext} context
   */
  #prepareTurnEndConfig(turnEndConfig, context) {
    const {actorUpdates, effectChanges} = turnEndConfig;
    if ( this.flags.crucible?.delay ) actorUpdates["flags.crucible.delay"] = _del;
    for ( const effect of this.effects ) {

      // Gather effects which are about to expire naturally
      if ( (effect.updateDuration(context).remaining <= 0) && effect.isExpiryEvent("turnEnd", context) ) {
        effectChanges.toExpire.push(effect.id);
        continue; // No need to manually delete an effect which is about to expire naturally
      }

      // Delete maintained effects which remain suppressed, whether their maintenance went unpaid or for another reason
      const suppressed = Object.values(effect.system.suppression ?? {}).some(v => v);
      if ( suppressed && effect.system.properties?.has("maintained") ) effectChanges.toDelete.push(effect.id);
    }
  }

  /* -------------------------------------------- */

  /**
   * Post a chat message with a summary of any effect creation/deletion or atypical resource changes
   * @param {boolean} isStart
   * @param {CrucibleTurnChangeConfig} turnChangeConfig
   * @returns {Promise<Partial<ChatMessageData>|null>}
   */
  async #createTurnChangeSummaryData(isStart, turnChangeConfig) {
    const {effectChanges, resourceChanges} = turnChangeConfig;
    const pipColors = new Set();

    // Prepare resource context entries
    const resources = [];
    for ( const [resource, entries] of Object.entries(resourceChanges) ) {
      const cfg = SYSTEM.RESOURCES[resource];
      if ( !cfg ) continue;
      for ( const {label, amount} of entries ) {
        if ( !label ) continue;
        let color;
        if ( foundry.utils.isPlainObject(cfg.color) ) {
          color = ((amount > 0) === (cfg.type === "active")) ? cfg.color.heal : cfg.color.high;
          pipColors.add(cfg.color.high.css);
        } else {
          color = cfg.color;
          pipColors.add(color.css);
        }
        resources.push({sourceLabel: label, amount: amount.signedString(), resourceLabel: cfg.label,
          colorStyle: color.toRGBA(0.25)});
      }
    }

    // Prepare effect context entries
    const effects = [];
    for ( const deletedId of [...effectChanges.toDelete, ...effectChanges.toExpire] ) {
      effects.push({name: this.effects.get(deletedId)?.name ?? deletedId,
        changeLabel: _loc("COMBAT.SUMMARY.EffectExpired")});
    }
    for ( const updated of effectChanges.toUpdate ) {
      const effect = this.effects.get(updated._id);
      for ( const [reason, suppressed] of Object.entries(updated.system?.suppression ?? {}) ) {
        if ( !suppressed ) continue;
        const entry = {name: effect?.name ?? updated._id};

        // Maintenance due renders as a button which pays it
        const action = (reason === "maintenance") ? effect?.system.getMaintainAction() : null;
        if ( action ) {
          entry.changeLabel = _loc("BASE_EFFECT.ACTIONS.Maintain");
          const {focus} = action.cost;
          entry.maintain = {uuid: effect.uuid, tooltip: focus ? _loc("BASE_EFFECT.ACTIONS.MaintainCost", {cost: focus})
            : _loc("BASE_EFFECT.ACTIONS.Maintain")};
        }
        else entry.changeLabel = SYSTEM.EFFECTS.SUPPRESSION_REASONS[reason]?.label ?? reason;
        effects.push(entry);
      }
    }
    for ( const created of effectChanges.toCreate ) {
      const duration = SYSTEM.EFFECTS.formatDuration(created.duration);
      effects.push({name: created.name,
        changeLabel: _loc(`COMBAT.SUMMARY.EffectGained${duration ? "Duration" : ""}`, {duration})});
    }

    // Bail out if there are no changes to track
    if ( !resources.length && !effects.length ) return null;

    // Render template and prepare final ChatMessageData
    const content = await foundry.applications.handlebars.renderTemplate(TEMPLATES.turnSummary, {
      resources,
      pipColors,
      effects,
      resourcesTitle: _loc("COMBAT.SUMMARY.TableTitleResources"),
      effectsTitle: _loc("COMBAT.SUMMARY.TableTitleEffects")
    });
    const speaker = ChatMessage.getSpeaker({actor: this});
    speaker.alias = _loc(`COMBAT.SUMMARY.Header${isStart ? "Start" : "End"}`, {actor: this.name});
    return {content, speaker, "flags.crucible.isTurnChangeSummary": true};
  }

  /* -------------------------------------------- */

  /**
   * A helper function to return actor updates that should take place upon exiting combat.
   * @returns {object}
   */
  prepareLeaveCombatUpdates() {
    const updates = {};
    if ( this.resources.heroism.value ) updates["system.resources.heroism.value"] = 0;
    const crucibleFlags = this.flags.crucible ?? {};
    if ( "delay" in crucibleFlags ) updates["flags.crucible.delay"] = _del;
    if ( "encounter" in crucibleFlags ) updates["flags.crucible.encounter"] = _del;
    return updates;
  }

  /* -------------------------------------------- */

  /**
   * GM-executed actions that occur when this Actor leaves a Combat encounter.
   * @param {CrucibleCombat} combat The Combat encounter being left
   * @returns {Promise<void>}
   */
  async onLeaveCombat(combat) {

    // Only if combat is ongoing (combatant deleted, not combat)
    if ( combat.started && (combat.turn !== null) ) {
      const updates = this.prepareLeaveCombatUpdates();
      if ( !foundry.utils.isEmpty(updates) ) await this.update(updates);
    }

    // Prompt designated user to pick up dropped items
    // TODO: Consider whether to extend this dialog to an Owner who does not have this actor as their character
    const itemUpdates = [];
    const deployedIds = [];
    const designatedUser = game.users.getDesignatedUser(user => {
      return user.active && (user.character === this);
    });
    const droppedItems = this.items.filter(i => i.system.dropped);
    if ( !this.isIncapacitated && droppedItems.length ) {
      const pickUp = await DialogV2.query(designatedUser ?? game.user, "confirm", {
        window: { title: "ITEM.ACTIONS.RecoverAllTitle" },
        content: _loc("ITEM.ACTIONS.RecoverAllContent", {actor: this.name})
      });
      if ( pickUp ) {
        for ( const item of droppedItems ) {
          itemUpdates.push({_id: item.id, "system.dropped": false});
          for ( const effect of item.system.deployedEffects() ) deployedIds.push(effect.id);
        }
      }
    }

    // Reload any equipped weapons
    const {mainhand, offhand} = this.equipment.weapons;
    for ( const weapon of [mainhand, offhand] ) {
      if ( weapon?.system.needsReload ) {
        itemUpdates.push({
          _id: weapon.id,
          "system.loaded": true
        });
      }
    }
    if ( !this.isIncapacitated && itemUpdates.length ) {
      await foundry.documents.modifyBatch(this.defineBatchOperations({}, {
        updateItems: itemUpdates,
        deleteEffects: deployedIds
      }));
    }
  }

  /* -------------------------------------------- */

  /**
   * Apply damage over time effects which are currently active on the Actor to the turn start config.
   * Normal damage-over-time is applied as damage and is mitigated by resistance or amplified by vulnerability.
   * Restoration damage-over-time is applied as healing and is unaffected by resistances or vulnerabilities.
   * @param {CrucibleTurnChangeConfig} turnStartConfig  The turn start config to be mutated
   * @returns {Promise<void>}
   */
  async #applyDamageOverTime(turnStartConfig) {
    for ( const effect of turnStartConfig.dot ) {
      const dot = effect.system.dot;
      if ( !dot?.length ) continue;

      // Categorize damage
      for ( let {amount, damageType, resource, restoration} of dot ) {
        if ( !restoration ) amount = Math.clamp(amount - this.getResistance(resource, damageType), 0, 2 * amount);
        amount *= (restoration ? -1 : 1) * (SYSTEM.RESOURCES[resource]?.type === "reserve" ? 1 : -1);
        turnStartConfig.resourceChanges[resource].push({label: effect.name, amount});
      }
      const status = {text: effect.name, fillColor: SYSTEM.RESOURCES.health.color.high.css};
      turnStartConfig.statusText.push(status);
    }
  }

  /* -------------------------------------------- */

  /**
   * Expire active effects whose durations have concluded at the end of the Actor's turn.
   * @param {{toCreate: object[], toUpdate: object[], toDelete: string[]}} [effectChanges]
   * @returns {Promise<void>}
   */
  async #applyActiveEffectChanges({toCreate, toUpdate, toDelete}) {
    const batchOperations = this.defineBatchOperations({}, {
      createEffects: {changes: toCreate, options: {keepId: true}},
      updateEffects: toUpdate,
      deleteEffects: toDelete
    });
    if ( batchOperations.length ) await foundry.documents.modifyBatch(batchOperations);
  }

  /* -------------------------------------------- */
  /*  Character Creation Methods                  */
  /* -------------------------------------------- */

  /**
   * Test whether an Actor is able to learn a new Iconic Spell.
   * @param {CrucibleItem} spell    The spell desired to know
   * @throws {Error}                An error if the Actor cannot learn the spell
   */
  canLearnIconicSpell(spell) {
    const {iconicSpells, iconicSlots} = this.grimoire;
    if ( iconicSpells.length >= iconicSlots ) {
      throw new Error(_loc("SPELL.WARNINGS.IconicNoSlots", {actor: this.name}));
    }
    if ( this.items.get(spell._id) ) {
      throw new Error(_loc("SPELL.WARNINGS.IconicAlreadyKnown", {actor: this.name, spell: spell.name}));
    }
    if ( !spell.system.canKnowSpell(this.system.grimoire) ) {
      throw new Error(_loc("SPELL.WARNINGS.IconicNotSatisfied", {actor: this.name, spell: spell.name}));
    }
  }

  /* -------------------------------------------- */

  /**
   * Toggle display of the Talent Tree.
   * @param {boolean} active
   */
  async toggleTalentTree(active) {
    if ( this.type !== "hero" ) return;
    const tree = game.system.tree;
    if ( (tree.actor === this) && (active !== true) ) return game.system.tree.close();
    else if ( active !== false ) return game.system.tree.open(this);
  }

  /* -------------------------------------------- */

  /**
   * Reset all Talents for the Actor.
   * @param {object} [options]        Options which modify how talents are reset
   * @param {boolean} [options.dialog]    Present the user with a confirmation dialog?
   * @returns {Promise<void>}         A Promise which resolves once talents are reset or the dialog is declined
   */
  async resetTalents({dialog=true}={}) {

    // Prompt for confirmation
    if ( dialog ) {
      const confirm = await DialogV2.confirm({
        window: {
          title: _loc("ACTOR.ACTIONS.ResetTalentsTitle", {actor: this.name}),
          icon: "fa-solid fa-undo"
        },
        content: _loc("ACTOR.ACTIONS.ResetTalentsContent"),
        yes: {
          default: true
        }
      });
      if ( !confirm ) return;
    }

    // Remove all non-permanent talents
    const deleteIds = this.items.reduce((arr, i) => {
      if ( (i.type === "talent") && !this.system.permanentTalentIds.has(i.id) ) arr.push(i.id);
      return arr;
    }, []);
    await this.deleteEmbeddedDocuments("Item", deleteIds);

    // Refund purchases of empty nodes
    if ( this.system.advancement?.talentNodes?.size ) {
      await this.update({"system.advancement.talentNodes": []});
    }
  }

  /* -------------------------------------------- */

  /**
   * Reclaim every Proficiency Point this Actor has allocated to training.
   * Only allocated increases are refunded; training granted by ancestry, background, or talents is untouched.
   * @param {object} [options]        Options which modify how training is reset
   * @param {boolean} [options.dialog]    Present the user with a confirmation dialog?
   * @returns {Promise<void>}         A Promise which resolves once training is reset or the dialog is declined
   */
  async resetTraining({dialog=true}={}) {

    // Prompt for confirmation
    if ( dialog ) {
      const confirm = await DialogV2.confirm({
        window: {
          title: _loc("ACTOR.ACTIONS.ResetProficiencyTitle", {actor: this.name}),
          icon: "fa-solid fa-undo"
        },
        content: _loc("ACTOR.ACTIONS.ResetProficiencyContent"),
        yes: {
          default: true
        }
      });
      if ( !confirm ) return;
    }

    // Zero every allocation
    const update = {};
    for ( const [id, t] of Object.entries(this.system.training) ) {
      if ( t.increases ) update[`system.training.${id}.increases`] = 0;
    }
    if ( foundry.utils.isEmpty(update) ) return;

    // Temporary modification for ephemeral Actor
    if ( !this._id ) this.updateSource(update);
    else await this.update(update);
  }

  /* -------------------------------------------- */

  /**
   * @typedef CrucibleDetailSyncConfig
   * @property {string} type          The detail type being synchronized
   * @property {CrucibleItem} item    The item which will be applied; mutate via updateSource to alter what is written
   * @property {object} current       The Actor's existing snapshot of this detail, for reference only
   */

  /**
   * Re-apply this Actor's detail items from the current compendium versions of the documents they were built from.
   * Detail items are rediscovered by their `system.identifier` among the configured packs.
   * A detail which cannot be rediscovered is left alone and not replaced.
   * Each applied detail is passed through the `"crucible.preSyncDetailItem"` hook, which may mutate the item which
   * will be written or return false to skip that detail. The hook is not called during a dry run.
   * @param {object} [options]
   * @param {boolean} [options.performUpdates=true]   Whether to actually apply the resolved detail items
   * @param {string[]} [options.types]                Restrict synchronization to specific detail types
   * @returns {Promise<{applied: string[], unresolved: string[], cancelled: string[]}>}  Outcome per detail type
   */
  async syncDetailItems({performUpdates=true, types}={}) {
    const applied = [];
    const unresolved = [];
    const cancelled = [];
    for ( const type of (types ?? CrucibleActor.#DETAIL_ITEM_TYPES) ) {
      const detail = this.system.details[type];
      if ( !detail?.identifier ) continue;
      const item = await CrucibleActor.#findDetailItem(type, detail.identifier);
      if ( !item ) {
        unresolved.push(type);
        continue;
      }
      if ( !performUpdates ) {
        applied.push(type);
        continue;
      }
      const config = {type, item: this.#preserveDetailState(item, detail), current: detail};
      if ( Hooks.call("crucible.preSyncDetailItem", this, config) === false ) {
        cancelled.push(type);
        continue;
      }
      applied.push(type);
      const substitutions = (type === "background") ? this._validateTalentSubstitutions(config.item) : undefined;
      await this._applyDetailItem(config.item, {type, notify: false, substitutions});
    }
    return {applied, unresolved, cancelled};
  }

  /* -------------------------------------------- */

  /**
   * Return the upstream detail item with any fields it declares as character state restored from the current snapshot.
   * Equipment synchronization preserves its own stateful fields the same way; see {@link CruciblePhysicalItem}.
   * @param {CrucibleItem} item     The upstream detail item resolved from a compendium
   * @param {object} detail         The Actor's current snapshot of that detail
   * @returns {CrucibleItem}        A clone of the item to apply, which the preSyncDetailItem hook may safely mutate
   */
  #preserveDetailState(item, detail) {
    const system = {};
    for ( const field of (item.system.constructor.STATEFUL_FIELDS ?? []) ) {
      if ( detail[field] !== undefined ) system[field] = foundry.utils.deepClone(detail[field]);
    }
    return item.clone({system}); // Always cloned: the compendium document must never be mutated by a listener
  }

  /* -------------------------------------------- */

  /**
   * Find the compendium document which a detail snapshot was built from, matching on `system.identifier`.
   * @param {string} type           The detail item type
   * @param {string} identifier     The identifier recorded on the Actor's detail snapshot
   * @returns {Promise<CrucibleItem|null>}
   */
  static async #findDetailItem(type, identifier) {

    // Scan each configured pack for a matching detail item
    for ( const packId of crucible.CONFIG.packs[type] ?? [] ) {
      const pack = game.packs.get(packId);
      if ( !pack ) continue;
      await pack.getIndex();
      const entry = pack.index.find(e => (e.type === type) && (e.system?.identifier === identifier));
      if ( entry ) return pack.getDocument(entry._id);
    }

    // If no taxonomy was provided, check if it was converted from an ancestry
    if ( type === "taxonomy" ) {
      const entry = await CrucibleActor.#findDetailItem("ancestry", identifier);
      if ( entry ) return entry.system.toTaxonomy();
    }
    return null;
  }

  /* -------------------------------------------- */

  /**
   * Re-sync all Talent data on this actor with updated source data.
   * @param {object} [options]
   * @param {boolean} [options.performUpdates]   Whether to actually perform the updates
   * @returns {Promise<{toCreate: object[], toUpdate: object[], toDelete: string[], actorUpdates: object}>}
   */
  async syncTalents({performUpdates=true}={}) {
    const toCreate = [];
    const toUpdate = [];
    const toDelete = [];
    const actorUpdates = {};
    const packs = [];
    const migrations = SYSTEM.TALENT.TALENT_ID_MIGRATIONS;
    for ( const packId of crucible.CONFIG.packs.talent ) {
      const pack = game.packs.get(packId);
      if ( pack ) packs.push(pack);
    }

    // Identify updates to perform
    for ( const item of this._source.items ) {
      if ( item.type !== "talent" ) continue;
      let talent;

      // Known talent ID migration
      if ( item._id in migrations ) {
        const uuid = migrations[item._id];
        talent = uuid ? await fromUuid(uuid) : null;
        if ( !talent || this.items.has(talent.id) ) {
          toDelete.push(item._id);
          continue;
        }
      }

      // Search for the talent ID in a source pack
      for ( const pack of packs ) {
        if ( pack.index.has(item._id) ) talent = await pack.getDocument(item._id);
      }

      // Search for the upstream talent from its compendium source
      if ( !talent && item._stats.compendiumSource ) talent = await fromUuid(item._stats.compendiumSource);
      if ( !talent ) continue;

      // Either update or delete+create
      if ( talent.id === item._id ) toUpdate.push(this._cleanItemData(talent));
      else {
        toDelete.push(item._id);
        if ( !this.items.has(talent._id) ) toCreate.push(this._cleanItemData(talent));
      }
    }

    // Ensure all details "items" are using migrated UUID values
    const detailItemTypes = CrucibleActor.#DETAIL_ITEM_TYPES;
    for ( const detailType of detailItemTypes ) {
      const oldTalents = this.system.details[detailType]?.talents;
      if ( !oldTalents ) continue;
      const talents = [];
      let needsUpdate = false;
      for ( const {item, level} of oldTalents ) {
        const talentId = foundry.utils.parseUuid(item).id;
        const migratedUuid = migrations[talentId];
        if ( migratedUuid !== undefined ) {
          needsUpdate ||= true;
          if ( migratedUuid ) talents.push({item: migratedUuid, level});
          continue;
        }
        talents.push({item, level});
      }
      if ( needsUpdate ) foundry.utils.setProperty(actorUpdates, `system.details.${detailType}.talents`, talents);
    }

    // Create, update, and delete talents
    if ( performUpdates ) {
      const batchOperations = this.defineBatchOperations(actorUpdates, {
        createItems: {changes: toCreate, options: {keepId: true}},
        updateItems: {changes: toUpdate, options: {diff: false, recursive: false, noHook: true}},
        deleteItems: toDelete
      });
      if ( batchOperations.length ) await foundry.documents.modifyBatch(batchOperations);
    }
    return {toCreate, toUpdate, toDelete, actorUpdates};
  }

  /* -------------------------------------------- */

  /**
   * Re-sync all Spell data on this actor with updated source data.
   * @param {object} [options]
   * @param {boolean} [options.performUpdates]   Whether to actually perform the updates
   * @returns {Promise<{toCreate: object[], toUpdate: object[], toDelete: string[]}>}
   */
  async syncIconicSpells({performUpdates=true}={}) {
    const toCreate = [];
    const toUpdate = [];
    const toDelete = [];
    const packs = [];
    for ( const packId of crucible.CONFIG.packs.spell ) {
      const pack = game.packs.get(packId);
      if ( pack ) packs.push(pack);
    }

    // Identify updates to perform
    for ( const item of this._source.items ) {
      if ( item.type !== "spell" ) continue;
      let spell;

      // Search for the spell ID in a source pack
      for ( const pack of packs ) {
        if ( pack.index.has(item._id) ) spell = await pack.getDocument(item._id);
      }

      // Search for the upstream spell from its compendium source
      if ( !spell && item._stats.compendiumSource ) spell = await fromUuid(item._stats.compendiumSource);
      if ( !spell ) continue;

      // Either update or delete+create
      if ( spell.id === item._id ) toUpdate.push(this._cleanItemData(spell));
      else {
        toDelete.push(item._id);
        toCreate.push(this._cleanItemData(spell));
      }
    }

    // Create, update, and delete spells
    if ( performUpdates ) {
      const batchOperations = this.defineBatchOperations({}, {
        createItems: {changes: toCreate, options: {keepId: true}},
        updateItems: {changes: toUpdate, options: {diff: false, recursive: false, noHook: true}},
        deleteItems: toDelete
      });
      if ( batchOperations.length ) await foundry.documents.modifyBatch(batchOperations);
    }
    return {toCreate, toUpdate, toDelete};
  }

  /* -------------------------------------------- */

  /**
   * Re-sync physical inventory Items on this actor with updated equipment compendium data.
   * @param {object} [options]
   * @param {boolean} [options.performUpdates]                  Whether to actually perform the updates
   * @param {Record<string, CrucibleItem>} [options.index]      A prepared equipment index, built if not provided
   * @returns {Promise<{toUpdate: object[]}>}
   */
  async syncInventoryItems({performUpdates=true, index}={}) {
    index ??= await getEquipmentIndex();
    const toUpdate = [];
    for ( const item of this.items ) {
      const update = migrateEquipmentItem(item, index);
      if ( !update ) continue;
      toUpdate.push(update);
      console.debug(`Syncing equipment: ${item.name} in Actor ${this.name} [${item.uuid}]`);
    }
    if ( performUpdates && toUpdate.length ) {
      await this.updateEmbeddedDocuments("Item", toUpdate, {diff: false, recursive: false, noHook: true,
        _crucibleSync: true});
    }
    return {toUpdate};
  }

  /* -------------------------------------------- */

  /**
   * Handle requests to add a new Talent to the Actor.
   * Confirm that the Actor meets the requirements to add the Talent, and if so create it on the Actor
   * @param {CrucibleItem} talent     The Talent item to add to the Actor
   * @param {object} [options]        Options which configure how the Talent is added
   * @param {boolean} [options.dialog]        Prompt the user with a confirmation dialog?
   * @param {boolean} [options.warnUnusable]  Warn the user in-dialog if the talent would be currently unusable
   * @returns {Promise<CrucibleItem|null>} The created talent Item or null if no talent was added
   */
  async addTalent(talent, {dialog=false, warnUnusable=false}={}) {

    // Confirm that the Actor meets the requirements to add the Talent
    try {
      talent.system.assertPrerequisites(this);
    } catch(err) {
      ui.notifications.warn(err.message);
      return null;
    }

    // Confirmation dialog
    if ( dialog ) {
      let content = _loc("TALENT.ACTIONS.Purchase", {name: talent.name});
      try {
        const canUse = this.canUtilizeTalent(talent);
        if ( (canUse === false) && warnUnusable ) {
          content += `<div class="notification warning">${_loc("TALENT.WARNINGS.CannotUse")}</div>`;
        }
      } catch(err) {
        if ( warnUnusable ) {
          content += `<div class="notification warning">${err.message}</div>`;
        }
      }
      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: {title: _loc("TALENT.ACTIONS.PurchaseTitle", {name: talent.name})},
        content,
        yes: {default: true},
        no: {default: false}
      });
      if ( !confirm ) return null;

      // Re-confirm after the dialog has been submitted to prevent queuing up multiple additions
      try {
        talent.system.assertPrerequisites(this);
      } catch(err) {
        ui.notifications.warn(err.message);
        return null;
      }
    }

    // Add temporarily to an ephemeral Actor
    const talentData = this._cleanItemData(talent);
    if ( !this._id ) {
      const talentCopy = talent.constructor.fromSource(talentData, {parent: this});
      this.items.set(talentCopy.id, talentCopy);
      this.reset();
      if ( crucible.tree.actor === this ) crucible.tree.refresh();
      return talentCopy;
    }

    // Add permanently to a persisted Actor
    return talent.constructor.create(talentData, {parent: this, keepId: true});
  }

  /* -------------------------------------------- */

  /**
   * Remove a Talent from this Actor.
   * @param {CrucibleItem} talent     The Talent item to remove from the Actor
   * @param {object} [options]        Options which configure how the Talent is added
   * @param {boolean} [options.dialog]    Prompt the user with a confirmation dialog?
   * @returns {Promise<CrucibleItem|null>} The removed talent Item or null
   */
  async removeTalent(talent, {dialog=false}={}) {
    const ownedTalent = this.items.get(talent.id);
    if ( !ownedTalent ) throw new Error(`Talent "${ownedTalent.id}" is not owned by Actor "${this.id}"`);
    if ( dialog ) {
      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: {title: _loc("TALENT.ACTIONS.RemoveTitle", {name: ownedTalent.name})},
        content: _loc("TALENT.ACTIONS.Remove", {name: ownedTalent.name}),
        yes: {default: true},
        no: {default: false}
      });
      if ( !confirm ) return null;
    }

    // Remove temporarily from an ephemeral Actor
    if ( !this._id ) {
      this.items.delete(ownedTalent.id);
      this.reset();
      if ( crucible.tree.actor === this ) crucible.tree.refresh();
    }

    // Remove permanently from a persisted Actor
    else await ownedTalent.delete();
    return ownedTalent;
  }

  /* -------------------------------------------- */

  /**
   * Test whether this Actor would be able to use a Talent once purchased
   * @param {CrucibleItem} talent   The Talent item
   * @returns {boolean}             Whether the Talent would be usable
   */
  canUtilizeTalent(talent) {
    // Can't use a Gesture or Inflection without knowing a Rune
    const {type} = SYSTEM.SPELL.COMPONENTS[talent.system.spellcraft] ?? {};
    if ( type && (type !== "rune") && !this.system.grimoire.runes.size ) {
      throw new Error(_loc(`TALENT.WARNINGS.RequiresRune${type.capitalize()}`));
    }
    return true;
  }

  /* -------------------------------------------- */

  /**
   * Advance the Actor a certain number of levels (or decrease level with a negative delta).
   * When advancing in level, resources are restored and advancement progress is reset.
   * @param {number} delta                The number of levels to advance or decrease
   * @returns {Promise<CrucibleActor>}    The modified Actor
   */
  async levelUp(delta=1) {
    if ( delta === 0 ) return;

    // Confirm that character creation is complete
    if ( this.isL0 ) {
      const steps = [
        this.system.details.ancestry?.name,
        this.system.details.background?.name,
        !this.points.ability.requireInput,
        this.points.talent.available <= 0
      ];
      if ( !steps.every(k => k) ) return ui.notifications.warn(_loc("WALKTHROUGH.LevelZeroIncomplete"));
    }

    // Commit the update
    const level = Math.clamp(this.level + delta, 0, 24);
    const update = {"system.advancement.level": level};
    return this.update(update);
  }

  /* -------------------------------------------- */

  /**
   * Purchase an ability score increase or decrease for the Actor
   * @param {string} ability      The ability id to increase
   * @param {number} delta        A number in [-1, 1] for the direction of the purchase
   * @returns {Promise}
   */
  async purchaseAbility(ability, delta=1) {
    delta = Math.sign(delta);
    const a = this.system.abilities[ability];
    if ( !a || !delta ) return;

    // Can the ability be purchased?
    if ( !this.canPurchaseAbility(ability, delta) ) {
      return ui.notifications.warn(_loc(`WARNING.AbilityCannot${delta > 0 ? "Increase" : "Decrease"}`));
    }

    // Modify the ability
    let update;
    if ( this.isL0 ) update = {[`system.abilities.${ability}.base`]: Math.max(a.base + delta, 0)};
    else update = {[`system.abilities.${ability}.increases`]: a.increases + delta};

    // Temporary modification for ephemeral Actor
    if ( !this._id ) this.updateSource(update);
    else await this.update(update);
  }

  /* -------------------------------------------- */

  /**
   * Test whether this Actor can modify an ability score in a certain direction.
   * @param {string} ability      A value in ABILITIES
   * @param {number} delta        A number in [-1, 1] for the direction of the purchase
   * @returns {boolean}           Can the ability score be changed?
   */
  canPurchaseAbility(ability, delta=1) {
    if ( !this.system.points ) return false;
    delta = Math.sign(delta);
    const points = this.points.ability;
    const a = this.system.abilities[ability];
    if ( !a || !delta ) return false;

    // Case 1 - Point Buy
    if ( this.isL0 ) {
      if ( (delta > 0) && ((a.base === 3) || (points.pool < 1)) ) return false;
      else if ( (delta < 0) && (a.base === 0) ) return false;
      return true;
    }

    // Case 2 - Regular Increase
    else {
      if ( (delta > 0) && ((a.value === 12) || (points.available < 1)) ) return false;
      else if ( (delta < 0) && (a.increases === 0) ) return false;
      return true;
    }
  }

  /* -------------------------------------------- */

  /**
   * Allocate or reclaim a training point for the Actor.
   * @param {string} type         The training type id to advance
   * @param {number} delta        A number in [-1, 1] for the direction of the allocation
   * @returns {Promise}
   */
  async purchaseTraining(type, delta=1) {
    delta = Math.sign(delta);
    const t = this.system.training[type];
    if ( !t || !delta ) return;

    // Can the training point be allocated?
    if ( !this.canPurchaseTraining(type, delta) ) {
      return ui.notifications.warn(_loc(`WARNING.TrainingCannot${delta > 0 ? "Increase" : "Decrease"}`));
    }

    // Modify the allocation
    const update = {[`system.training.${type}.increases`]: t.increases + delta};

    // Temporary modification for ephemeral Actor
    if ( !this._id ) this.updateSource(update);
    else await this.update(update);
  }

  /* -------------------------------------------- */

  /**
   * Test whether this Actor can modify a training point allocation in a certain direction.
   * @param {string} type         A value in TRAINING.TYPES
   * @param {number} delta        A number in [-1, 1] for the direction of the allocation
   * @returns {boolean}           Can the allocation be changed?
   */
  canPurchaseTraining(type, delta=1) {
    if ( !this.system.points ) return false;
    delta = Math.sign(delta);
    const t = this.system.training[type];
    if ( !t || !delta ) return false;

    // Case 1 - Refund, which may only reclaim points that were allocated
    if ( delta < 0 ) return t.increases > 0;

    // Case 2 - Allocate a point, which must be affordable and must fit beneath the cap
    if ( this.points.proficiency.available < 1 ) return false;
    return t.points < this.system.details.progression.trainingCap;
  }

  /* -------------------------------------------- */
  /*  Detail Items: Ancestry, Background, etc...  */
  /* -------------------------------------------- */

  /**
   * Is an owned equipment Item granted by one of this Actor's detail items, and still synchronized with that grant?
   * @param {CrucibleItem} item     The owned Item
   * @returns {boolean}
   */
  isSyncedGrant(item) {
    if ( item.getFlag("crucible", "customized")?.mechanics ) return false;
    return Object.values(this.system.details).some(detail => {
      return CrucibleActor.#getGrantedEquipmentIds(detail?.equipment).flat().includes(item.id);
    });
  }

  /* -------------------------------------------- */

  /**
   * Apply actor detail data.
   * This is an internal helper method not intended for external use.
   * @param {CrucibleItem|null} item          An Item document, object of Item data, or null to clear data
   * @param {object} [options]                Options which affect how details are applied
   * @param {string} [options.type]             Assert a particular type of detail item. Required when clearing
   * @param {boolean} [options.canApply]        Allow new detail data to be applied?
   * @param {boolean} [options.canClear]        Allow the prior data to be cleared if null is passed?
   * @param {boolean} [options.local=false]     Apply the item locally without saving changes to the database
   * @param {boolean} [options.notify=true]     Display a notification about the application result?
   * @param {CrucibleTalentSubstitution[]} [options.substitutions]  Background talent substitutions
   * @returns {Promise<void>}
   * @internal
   */
  async _applyDetailItem(item, {type, canApply=true, canClear=false, local=false, notify=true, substitutions}={}) {
    const {updateData, deleteItemIds, message} = await this._prepareDetailItem(item, {type, canApply, canClear,
      substitutions});

    // Update locally (for example during character creation)
    if ( local ) {
      for ( const itemId of deleteItemIds ) this.items.delete(itemId);
      this.updateSource(updateData);
      return;
    }

    // Commit the update. Deletion first, intentionally.
    if ( deleteItemIds.size ) await this.deleteEmbeddedDocuments("Item", Array.from(deleteItemIds));
    await this.update(updateData, {keepEmbeddedIds: true, _crucibleSync: true});
    if ( message && notify ) ui.notifications.info(message);
  }

  /* -------------------------------------------- */

  /**
   * Prepare the changes which apply or clear actor detail data, without applying them.
   * This is an internal helper method not intended for external use.
   * @param {CrucibleItem|null} item          An Item document, object of Item data, or null to clear data
   * @param {object} [options]                Options which affect how details are prepared
   * @param {string} [options.type]             Assert a particular type of detail item. Required when clearing
   * @param {boolean} [options.canApply]        Allow new detail data to be applied?
   * @param {boolean} [options.canClear]        Allow the prior data to be cleared if null is passed?
   * @param {CrucibleTalentSubstitution[]} [options.substitutions]  Background talent substitutions
   * @returns {Promise<{updateData: object, deleteItemIds: Set<string>, message: string}>}
   * @internal
   */
  async _prepareDetailItem(item, {type, canApply=true, canClear=false, substitutions}={}) {
    type ??= item?.type;
    if ( item ) {
      if ( !canApply ) throw new Error(`You are not allowed to apply ${type} data to Actor ${this.name}`);
      const validType = (type === item.type) && (type in this.system.details);
      if ( !validType ) throw new Error(`Incorrect detail item type ${type} for Actor type ${this.type}`);
    }
    else {
      if ( !type ) throw new Error("You must specify the type of detail item to clear.");
      if ( !canClear ) throw new Error(`You are not allowed to clear the ${type} item from Actor ${this.name}`);
    }

    // Remove items granted by the detail being replaced, preserving those granted elsewhere
    const existing = this.system.details[type];
    const deleteItemIds = this.#detailGrantedItemIds(existing);
    for ( const [otherType, otherDetail] of Object.entries(this.system.details) ) {
      if ( otherType === type ) continue;
      for ( const id of this.#detailGrantedItemIds(otherDetail) ) deleteItemIds.delete(id);
    }

    // Keep equipment detached if it has authored mechanical changes
    for ( const id of deleteItemIds ) {
      if ( this.items.get(id)?.getFlag("crucible", "customized")?.mechanics ) deleteItemIds.delete(id);
    }

    // Record intentional background talent substitutions
    const key = `system.details.${type}`;
    const updateData = {};
    if ( type !== "background" ) substitutions = undefined;
    if ( substitutions ) updateData["flags.crucible.substitutions"] = substitutions;

    // Clear the detail data
    let message;
    if ( !item ) {
      updateData[key] = _replace(null);
      message = _loc("ACTOR.ACTIONS.ClearedDetailItem", {type, actor: this.name});
    }

    // Add new detail data
    else {
      const itemData = item.toObject();
      const detail = Object.assign(itemData.system, {name: itemData.name, img: itemData.img});
      detail.talents = CrucibleActor.#substituteTalentGrants(detail.talents || [], substitutions);
      updateData[key] = _replace(detail);
      const updateItems = [];

      // Grant Talents
      const talents = detail.talents;
      const {toCreate: talentsToCreate, toKeep: talentsToKeep} = await this.#prepareGrantedDetailTalents(talents);
      for ( const id of talentsToKeep ) deleteItemIds.delete(id); // Talent already owned
      updateItems.push(...talentsToCreate);                       // Add new Talent

      // Grant Equipment, skipping over equipment that has authored mechanical changes
      const equipment = detail.equipment || [];
      const equipmentIds = CrucibleActor.#getGrantedEquipmentIds(equipment);
      for ( const [i, {item: uuid, quantity, equipped, autoScale}] of equipment.entries() ) {
        const item = await CrucibleActor.#resolveGrant(this, uuid, "Equipment");
        if ( !item ) continue;
        const stackable = item.system.properties?.has("stackable");
        const units = crucible.api.models.CruciblePhysicalItem.unstackItemData(this._cleanItemData(item), quantity);
        for ( const [u, itemData] of units.entries() ) {
          itemData._id = equipmentIds[i][u];
          const owned = this.items.get(itemData._id);
          if ( owned?.getFlag("crucible", "customized")?.mechanics ) {
            deleteItemIds.delete(owned.id);
            continue;
          }
          if ( owned ) {
            owned._retainCustomizations(itemData);
            if ( !stackable ) itemData.system.quantity = 1; // Repair a prior grant which stacked separate items
          }
          else {
            itemData.system.equipped = equipped;
            if ( item.system.requiresInvestment && equipped ) itemData.system.invested = true;
          }
          if ( autoScale ) {
            itemData.system.quality = SYSTEM.ITEM.QUALITY_SCALING.getQuality(this.system.advancement.level, item.type);
          }
          updateItems.push(itemData);
        }
      }

      // Grant Spells
      for ( const {item: uuid} of (detail.spells || []) ) {
        const item = await CrucibleActor.#resolveGrant(this, uuid, "Spell"); // TODO: Respect level when granting
        if ( !item ) continue;
        if ( this.items.has(item.id) ) deleteItemIds.delete(item.id); // Spell already known
        else updateItems.push(this._cleanItemData(item));             // Add new Spell
      }

      // Include granted items in Actor update
      if ( updateItems.length ) updateData.items = updateItems;

      // A detail item with a trader preset makes the actor willing to trade
      if ( detail.tradePreset ) updateData["system.trade.enabled"] = true;
      message = _loc("ACTOR.ACTIONS.AppliedDetailItem", {name: detail.name, type, actor: this.name});
    }
    return {updateData, deleteItemIds, message};
  }

  /* -------------------------------------------- */

  /**
   * Identify the IDs of currently owned items granted by a detail's data (talents, equipment, spells).
   * @param {object} detail               The detail data, e.g. system.details.ancestry
   * @returns {Set<string>}               Granted item IDs provided by the detail item
   */
  #detailGrantedItemIds(detail) {
    const grantedIds = new Set();
    if ( !detail ) return grantedIds;
    const add = uuid => {
      const id = foundry.utils.parseUuid(uuid)?.documentId;
      if ( id && this.items.has(id) ) grantedIds.add(id);
    };
    for ( const {item} of (detail.talents || []) ) add(item);
    for ( const {item} of (detail.spells || []) ) add(item);
    for ( const id of CrucibleActor.#getGrantedEquipmentIds(detail.equipment).flat() ) {
      if ( this.items.has(id) ) grantedIds.add(id);
    }
    return grantedIds;
  }

  /* -------------------------------------------- */

  /**
   * Assign deterministic item IDs to each unit of equipment granted by a detail.
   * The first unit of an item keeps its compendium ID. Further units, counted across the whole detail, overwrite the
   * end of that ID with their index: clawHammer000000, clawHammer000001, and so on.
   * @param {object[]} [equipment]    The equipment grants of a detail
   * @returns {string[][]}            The IDs of each grant's units, aligned with the equipment array
   */
  static #getGrantedEquipmentIds(equipment) {
    const counts = {};
    return (equipment ?? []).map(({item, quantity}) => {
      const baseId = foundry.utils.parseUuid(item)?.documentId;
      if ( !baseId ) return [];
      return Array.from({length: quantity}, () => {
        const index = counts[baseId] = (counts[baseId] ?? -1) + 1;
        if ( !index ) return baseId;
        const suffix = String(index);
        return baseId.slice(0, baseId.length - suffix.length) + suffix;
      });
    });
  }

  /* -------------------------------------------- */

  /**
   * Get the current background data with any substituted talent grants restored to their originals.
   * @returns {object|null}
   */
  #getOriginalBackground() {
    const background = this._source.system.details.background; // Preparation substitutes a default when absent
    if ( !background ) return null;
    const originals = new Map((this.#getTalentSubstitutions() ?? []).map(([o, r]) => [r, o]));
    const talents = (background.talents || []).map(grant => {
      const original = originals.get(grant.item);
      return original ? {...grant, item: original} : grant;
    });
    return {...foundry.utils.deepClone(background), talents};
  }

  /* -------------------------------------------- */

  /**
   * Get the recorded background talent substitutions with both UUIDs of each passed through talent ID migrations.
   * Substitutions involving a talent which was retired without replacement are discarded.
   * @returns {CrucibleTalentSubstitution[]|undefined}
   */
  #getTalentSubstitutions() {
    const recorded = this.getFlag("crucible", "substitutions");
    if ( !recorded ) return;
    const {migrateTalentUuid} = SYSTEM.TALENT;
    return recorded.reduce((arr, [original, replacement]) => {
      original = migrateTalentUuid(original);
      replacement = migrateTalentUuid(replacement);
      if ( original && replacement ) arr.push([original, replacement]);
      return arr;
    }, []);
  }

  /* -------------------------------------------- */

  /**
   * Prompt for replacements of background talent grants which the ancestry also grants.
   * Each replacement is chosen from the other talents which share a talent tree node with the duplicated talent.
   * @param {object} [details]
   * @param {object|null} [details.ancestry]      Ancestry data, defaulting to the current ancestry
   * @param {object|null} [details.background]    Background data with its original grants, defaulting to the current
   *                                              background
   * @returns {Promise<CrucibleTalentSubstitution[]|null>}  The substitutions to record, or null if dismissed
   * @internal
   */
  async _promptTalentSubstitutions({ancestry=this.system.details.ancestry,
    background=this.#getOriginalBackground()}={}) {
    const substitutions = [];
    if ( !background ) return substitutions;
    const prior = new Map(this.#getTalentSubstitutions() ?? []);

    // Talents which cannot be chosen as a replacement
    const ancestryIds = CrucibleActor.#grantedTalentIds(ancestry);
    const excludedIds = new Set([...ancestryIds, ...CrucibleActor.#grantedTalentIds(background)]);
    const detailIds = new Set([...CrucibleActor.#grantedTalentIds(this.system.details.ancestry),
      ...CrucibleActor.#grantedTalentIds(this.system.details.background)]);
    for ( const i of this.items ) {
      if ( (i.type === "talent") && !detailIds.has(i.id) ) excludedIds.add(i.id);
    }

    // Offer a choice of replacement for each duplicated grant
    const {StringField} = foundry.data.fields;
    const fields = {};
    const originals = {};
    for ( const {item: uuid} of background.talents ) {
      const id = foundry.utils.parseUuid(uuid)?.documentId;
      if ( !ancestryIds.has(id) || (id in fields) ) continue;
      originals[id] = uuid;
      const talent = await CrucibleActor.#resolveGrant(this, uuid, "Talent");
      if ( !talent ) continue;
      const choices = {};
      for ( const node of talent.system.nodes ) {
        for ( const t of node.talents ) {
          if ( !excludedIds.has(t.id) ) choices[t.uuid] = t.name;
        }
      }
      if ( foundry.utils.isEmpty(choices) ) continue;
      const initial = (prior.get(uuid) in choices) ? prior.get(uuid) : undefined;
      fields[id] = new StringField({required: true, blank: false, choices, initial, label: talent.name});
    }
    if ( foundry.utils.isEmpty(fields) ) return substitutions;

    // Prompt for replacements
    const content = document.createElement("div");
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = _loc("ACTOR.SUBSTITUTION.Hint");
    content.append(hint);
    for ( const [name, field] of Object.entries(fields) ) {
      content.append(field.toFormGroup({}, {name, value: field.initial, sort: true}));
    }
    const response = await DialogV2.input({
      window: {title: _loc("ACTOR.SUBSTITUTION.Title"), icon: "fa-solid fa-shuffle"},
      ok: {label: _loc("ACTOR.SUBSTITUTION.Confirm"), icon: "fa-solid fa-shuffle"},
      content
    });
    if ( !response ) return null;
    for ( const [id, replacement] of Object.entries(response) ) substitutions.push([originals[id], replacement]);
    return substitutions;
  }

  /* -------------------------------------------- */

  /**
   * Re-apply the current background with new talent substitutions, restoring its original grants first.
   * @param {CrucibleTalentSubstitution[]} substitutions   The background talent substitutions
   * @param {object} [options]
   * @param {boolean} [options.local=false]     Apply the background locally without saving changes to the database
   * @returns {Promise<void>}
   * @internal
   */
  async _reapplyBackground(substitutions, {local=false}={}) {
    const background = this.#getOriginalBackground();
    if ( !background ) return;
    const cls = getDocumentClass("Item");
    const item = new cls({name: background.name, img: background.img, type: "background", system: background});
    await this._applyDetailItem(item, {type: "background", local, notify: false, substitutions});
  }

  /* -------------------------------------------- */

  /**
   * Retain recorded background talent substitutions only while a background still grants the replaced talent and
   * the ancestry still duplicates it.
   * @param {CrucibleItem} background     The background being applied in place of the current one
   * @returns {CrucibleTalentSubstitution[]|undefined}  Retained substitutions, if any were recorded
   * @internal
   */
  _validateTalentSubstitutions(background) {
    const recorded = this.#getTalentSubstitutions();
    if ( !recorded ) return;
    const granted = new Set(background.system.talents.map(g => g.item));
    const ancestry = new Set((this.system.details.ancestry?.talents || []).map(g => g.item));
    return recorded.filter(([original]) => granted.has(original) && ancestry.has(original));
  }

  /* -------------------------------------------- */

  /**
   * View actor detail data as an editable item.
   * This is an internal helper method not intended for external use.
   * @param {string} type         The data type, either "archetype" or "taxonomy"
   * @param {object} [options]    Options that configure how the data is viewed
   * @param {boolean} [options.editable]    Is the detail item editable?
   * @returns {Promise<void>}
   * @internal
   */
  async _viewDetailItem(type, {editable=false}={}) {
    if ( !(type in this.system.details) ) {
      throw new Error(`Incorrect detail item type ${type} for Actor type ${this.type}`);
    }
    const data = this.toObject().system.details[type];

    // View current data
    if ( data?.name ) {
      const cls = getDocumentClass("Item");
      const item = new cls({
        name: data.name,
        img: data.img,
        type: type,
        system: foundry.utils.deepClone(data)
      }, {parent: this});
      item.sheet.render(true, {editable});
      return;
    }

    // Browse every configured compendium pack for the detail item type
    if ( this.isL0 || !data?.name ) {
      for ( const packId of crucible.CONFIG.packs[type] ?? [] ) game.packs.get(packId)?.render(true);
    }
  }

  /* -------------------------------------------- */

  /**
   * Identify the IDs of talents granted by detail data.
   * @param {object|null} detail          The detail data
   * @returns {Set<string>}
   */
  static #grantedTalentIds(detail) {
    return new Set((detail?.talents || []).map(g => foundry.utils.parseUuid(g.item)?.documentId));
  }

  /* -------------------------------------------- */

  /**
   * Replace talent grants with their substitutions.
   * @param {CrucibleDetailTalentGrant[]} talents     The talent grants of the detail item
   * @param {CrucibleTalentSubstitution[]} [substitutions]  Substitutions to apply
   * @returns {CrucibleDetailTalentGrant[]}
   */
  static #substituteTalentGrants(talents, substitutions=[]) {
    const replacements = new Map(substitutions);
    return talents.map(grant => {
      const replacement = replacements.get(grant.item);
      return replacement ? {...grant, item: replacement} : grant;
    });
  }

  /* -------------------------------------------- */
  /*  Equipment Management Methods                */
  /* -------------------------------------------- */

  /**
   * @typedef CrucibleEquipItemOptions
   * @property {boolean} [dropped]          Has the Item been dropped?
   * @property {boolean} [equipped]         Whether the Item should be equipped (true) or unequipped (false)
   * @property {number} [slot]              A specific equipment slot in SYSTEM.WEAPON.SLOTS
   */

  /**
   * A generic wrapper around various equip methods.
   * @param {CrucibleItem|string} item      The owned Item id to equip
   * @param {CrucibleEquipItemOptions} [options] Options which configure how the Item is equipped
   * @returns {Promise}                      A Promise which resolves once the Item has been equipped or un-equipped
   * @throws {Error}                        An Error if the Item cannot be equipped
   */
  async equipItem(item, {slot, dropped=false, equipped=true}={}) {
    if ( typeof item === "string" ) item = this.items.get(item);
    if ( !(item instanceof foundry.documents.Item) || (item.parent !== this) ) {
      throw new Error(`Invalid Item "${item?.uuid}" cannot be equipped`);
    }

    // Verify whether equipment can occur
    let stowDropped = false;
    let result;
    try {
      result = this.canEquipItem(item, {slot, dropped, equipped});
      if ( result.equipped === item.system.equipped ) return; // No change needed
    } catch(err) {
      if ( item.system.dropped && (slot === undefined) ) stowDropped = true;
      else throw err;
    }

    // If necessary, pop an individual unit off a stacked quantity that can be individually equipped.
    if ( equipped && !stowDropped && item.isStackable({requiredQuantity: 1}) ) {
      item = await item.splitStack(1, {equipped: false});
    }

    // Configure and use the equipItem action if we are in Combat
    slot = (equipped && !stowDropped) ? result.slot : undefined;
    const action = equipped ? this.#equipItemAction(item, slot) : this.#unequipItemAction(item, dropped);
    if ( this.inCombat ) await action.use();

    // Outside of combat, make item updates directly and support automatic stack combination
    else if ( action?.usage.actorUpdates.items.length ) {
      const deployedIds = item.system.dropped ? Array.from(item.system.deployedEffects(), e => e.id) : [];
      await foundry.documents.modifyBatch(this.defineBatchOperations({}, {
        updateItems: action.usage.actorUpdates.items,
        deleteEffects: deployedIds
      }));
      if ( !equipped && !dropped ) await item.combineStack();
    }
  }

  /* -------------------------------------------- */

  /**
   * Perform an action to un-equip or drop a weapon.
   * @param {CrucibleItem} item         An item being equipped
   * @param {boolean} [dropped]         Has the weapon been dropped?
   * @returns {CrucibleAction|null}
   */
  #unequipItemAction(item, dropped) {
    if ( !item.system.equipped ) return null;
    let ap = dropped ? 0 : 1;
    if ( item.system.properties.has("ambush") ) ap = Math.max(ap - 1, 0);
    const typeLabel = _loc(CONFIG.Item.typeLabels[item.type]);
    const action = new CrucibleAction({
      id: "equipItem",
      name: _loc(`ITEM.ACTIONS.${dropped ? "Drop" : "UnEquip"}`, {typeLabel}),
      img: item.img,
      cost: {action: ap},
      description: _loc(`ITEM.ACTIONS.${dropped ? "Drop" : "UnEquip"}Detail`, {item: item.name}),
      target: {type: "self", scope: 1}
    }, {actor: this});

    action.usage.itemSnapshots ||= [];
    action.usage.itemSnapshots.push(item.snapshot());
    const update = {_id: item.id, system: {equipped: false}};
    if ( dropped ) update.system.dropped = true;
    if ( (this.type === "adversary") && item.system.invested ) update.system.invested = false;
    if ( item.type === "weapon" ) Object.assign(action.usage.actorStatus, {unequippedWeapon: true});
    Object.assign(action.usage.actorUpdates, {items: [update]});
    return action;
  }

  /* -------------------------------------------- */

  /**
   * Perform an action to equip or recover an Item.
   * @param {CrucibleItem} item       An item being equipped
   * @param {number|null} [slot]      A requested equipment slot in SYSTEM.WEAPON.SLOTS or null for natural weapons
   * @returns {CrucibleAction|null}
   */
  #equipItemAction(item, slot) {
    let ap = 1;
    if ( !item.system.dropped && item.system.properties.has("ambush") ) ap -= 1;

    // Create the action
    const typeLabel = _loc(CONFIG.Item.typeLabels[item.type]);
    const action = new CrucibleAction({
      id: "equipItem",
      name: _loc(`ITEM.ACTIONS.${item.system.dropped ? "Recover" : "Equip"}`, {typeLabel}),
      img: item.img,
      cost: {action: ap, hands: this.inCombat ? 1 : 0},
      description: _loc(`ITEM.ACTIONS.${item.system.dropped ? "Recover" : "Equip"}Detail`, {item: item.name}),
      target: {type: "self", scope: 1}
    }, {actor: this});

    // Equip the weapon as a follow-up actor update
    action.usage.itemSnapshots ||= [];
    action.usage.itemSnapshots.push(item.snapshot());
    action.usage.actorUpdates ||= {};
    action.usage.actorUpdates.items ||= [];
    const update = {_id: item.id, system: {dropped: false, equipped: true}};
    if ( slot !== undefined ) update.system.slot = slot;
    else update.system.equipped = false;
    if ( update.system.equipped && (this.type === "adversary") && item.system.requiresInvestment ) {
      update.system.invested = true; // Manual investment is a hero workflow
    }
    action.usage.actorUpdates.items.push(update);
    return action;
  }

  /* -------------------------------------------- */

  /**
   * Test whether the Actor is able to equip a certain Item.
   * @param {CrucibleItem} item           The Item to be equipped, unequipped, or dropped
   * @param {CrucibleEquipItemOptions} [options] Options which configure how the Item is equipped
   * @returns {CrucibleEquipItemOptions}  The configured equipment result
   * @throws {Error}                      An error explaining why the weapon cannot be equipped
   */
  canEquipItem(item, {equipped=true, dropped=false, slot}={}) {
    if ( dropped ) equipped = false;
    const result = {equipped, dropped, slot};
    if ( equipped === item.system.equipped ) return result;
    if ( !SYSTEM.ITEM.EQUIPABLE_ITEM_TYPES.has(item.type) ) return {};

    // Taxonomies which cannot use equipment must have the natural tag
    if ( (this.type === "adversary") && !this.system.usesEquipment ) {
      const canEquip = ["armor", "weapon"].includes(item.type) && item.system.properties.has("natural");
      if ( !canEquip ) throw new Error(_loc("WARNING.CannotEquipTaxonomy",
        {actor: this.name, item: item.name, taxonomy: this.system.details.taxonomy.name}));
    }

    // Type-specific handling
    switch ( item.type ) {
      case "weapon":
        if ( item.system.properties.has("natural") ) result.dropped = false;
        if ( equipped ) result.slot = this.#getAvailableWeaponSlot(item, slot);
        return result;
      case "armor":
        const {armor} = this.equipment;
        if ( equipped && armor.id ) {
          throw new Error(_loc("WARNING.CannotEquipSlotInUse", {
            actor: this.name,
            item: item.name,
            type: _loc("TYPES.Item.armor")
          }));
        }
        if ( this.inCombat ) {
          throw new Error(_loc("WARNING.CannotEquipInCombat", {
            actor: this.name,
            item: item.name
          }));
        }
        result.slot = null;
        return result;
      case "accessory":
        const {accessories, accessorySlots} = this.equipment;
        if ( equipped && (accessories.length >= accessorySlots) ) {
          throw new Error(_loc("WARNING.CannotEquipSlotInUse", {
            actor: this.name,
            item: item.name,
            type: _loc("TYPES.Item.accessory")
          }));
        }
        result.slot = null;
        return result;
      case "consumable":
      case "tool":
        const {toolbelt, toolbeltSlots} = this.equipment;
        if ( equipped && (toolbelt.length === toolbeltSlots) ) {
          throw new Error(_loc("WARNING.CannotEquipSlotInUse", {
            actor: this.name,
            item: item.name,
            type: _loc(`TYPES.Item.${item.type}`)
          }));
        }
        result.slot = null;
        return result;
      default:
        throw new Error(`Items with type "${item.type}" are not equippable.`);
    }
  }

  /* -------------------------------------------- */

  /**
   * Assert that the Actor is able to currently equip a certain Weapon.
   * @param {CrucibleItem} weapon     A weapon being equipped
   * @param {number} slot             A requested equipment slot in SYSTEM.WEAPON.SLOTS
   * @returns {number|null}           A numbered slot in SYSTEM.WEAPON.SLOTS where the weapon can be equipped.
   * @throws {Error}                  An error explaining why the weapon cannot be equipped
   */
  #getAvailableWeaponSlot(weapon, slot) {
    const category = weapon.config.category; // Unequipped weapons prefer their base category
    const slots = SYSTEM.WEAPON.SLOTS;
    const {mainhand, offhand} = this.equipment.weapons;

    // Natural weapons don't require any slot
    if ( weapon.system.properties.has("natural") ) return null;

    // Identify the target equipment slot
    if ( slot === undefined ) {
      const offhand = weapon.system.allowedSlots.includes(slots.OFFHAND);
      if ( category.hands === 2 ) slot = slots.TWOHAND;
      else if ( category.main ) slot = mainhand?.id && offhand ? slots.OFFHAND : slots.MAINHAND;
      else if ( offhand ) slot = slots.OFFHAND;
    }

    // Confirm the target slot is available
    let occupied;
    switch ( slot ) {
      case slots.TWOHAND:
        if ( mainhand?.id ) occupied = mainhand;
        else if ( offhand?.id ) occupied = offhand;
        break;
      case slots.MAINHAND:
        if ( mainhand?.id ) occupied = mainhand;
        break;
      case slots.OFFHAND:
        if ( offhand?.id ) occupied = offhand;
        else if ( mainhand?.system.activeCategory.hands === 2 ) occupied = mainhand;
        break;
    }

    // Throw an error if equipment is not possible
    if ( occupied ) throw new Error(_loc("WARNING.CannotEquipSlotInUse", {
      actor: this.name,
      item: weapon.name,
      type: _loc(slots.label(slot))
    }));
    return slot;
  }

  /* -------------------------------------------- */
  /*  Currency Management                         */
  /* -------------------------------------------- */

  /**
   * Convert an amount of currency expressed in configured denominations into a numeric amount for data storage.
   * @param {Record<keyof crucible.CONFIG.currency, number>} amounts
   * @returns {number}
   */
  static convertCurrency(amounts={}) {
    if ( typeof amounts !== "object" ) {
      throw new Error("The amounts passed to CrucibleActor#convertCurrency must be an object");
    }
    let amount = 0;
    for ( const [k, v] of Object.entries(amounts) ) {
      const d = crucible.CONFIG.currency[k];
      if ( !d ) continue;
      amount += Math.round(v * d.multiplier);
    }
    return amount;
  }

  /* -------------------------------------------- */

  /**
   * Allocate an amount of currency into configured denominations, favoring larger denominations over smaller.
   * This function does not guarantee that the entire input amount is allocated. Depending on the configured
   * denominations which are available, there might be some unallocated remainder.
   * @param {number} amount             The amount in base currency units
   * @param {string} [denomination]     Prefer allocation in a specific denomination
   * @returns {Record<keyof crucible.CONFIG.currency, number>}
   */
  static allocateCurrency(amount=0, denomination) {
    const allocated = {};
    const ds = Object.entries(crucible.CONFIG.currency).toSorted((a, b) => b[1].multiplier - a[1].multiplier);
    let reachedDenomination = false;
    for ( const [k, v] of ds ) {
      allocated[k] = 0;
      if ( denomination ) {
        if ( k === denomination ) reachedDenomination = true;
        if ( !reachedDenomination ) continue;
      }
      allocated[k] = Math.floor(amount / v.multiplier);
      amount = (amount % v.multiplier);
    }
    return allocated;
  }

  /* -------------------------------------------- */

  /**
   * Flatten an iterable of actors, replacing any group-type actor with its constituent member actors.
   * @param {Iterable<CrucibleActor>} actors
   * @returns {CrucibleActor[]}
   */
  static expandGroups(actors) {
    const expanded = [];
    for ( const actor of actors ) {
      if ( !actor ) continue;
      if ( actor.type === "group" ) {
        for ( const m of actor.system.members ) {
          if ( m.actor ) expanded.push(m.actor);
        }
      }
      else expanded.push(actor);
    }
    return expanded;
  }

  /* -------------------------------------------- */

  /**
   * Modify the amount of currency owned by this actor by a certain amount.
   * The input amount can be provided either as a raw integer or as an object of currency denominations.
   * Returns the amount of currency that was added or subtracted.
   * @param {number|Record<keyof crucible.CONFIG.currency, number>} amounts
   * @returns {number}
   */
  async modifyCurrency(amounts) {
    const priorAmount = this.system.currency;
    const delta = typeof amounts === "number" ? amounts : this.constructor.convertCurrency(amounts);
    const currency = Math.max(priorAmount + delta, 0);
    await this.update({system: {currency}});
    return currency - priorAmount;
  }

  /* -------------------------------------------- */
  /*  Merchant Stock                              */
  /* -------------------------------------------- */

  /**
   * Generate a merchant's current stock, once per session, restocking first on a Gamemaster's client if due.
   * Stock is due a restock when it has none, its time has expired, or its seed no longer generates the same items.
   * @param {object} [options]
   * @param {boolean} [options.restock=false]     Restock regardless of whether stock is due
   * @returns {Promise<Collection<string, CrucibleItem>>}   The Actor's trade wares
   */
  async generateStock({restock=false}={}) {
    if ( !this.system.trade?.enabled ) return this.tradeWares;
    const {seed, untilTime, hash} = this.system.trade.stock;
    if ( !game.user.isGM ) {
      await this.#loadStock(seed);
      return this.tradeWares;
    }
    restock ||= (seed === null) || (game.time.worldTime >= untilTime);
    restock ||= CrucibleActor.#hashStock(await this.#loadStock(seed)) !== hash;
    if ( restock ) await this.#restock();
    return this.tradeWares;
  }

  /* -------------------------------------------- */

  /**
   * The rules which generate a merchant's stock from a seed, its own or its preset's, scaled by its stock breadth.
   * @param {number} seed                 The stock seed
   * @returns {object[]}
   */
  #getStockRules(seed) {
    const twister = new foundry.dice.MersenneTwister(seed + 1); // Independent of the item generation sequence
    const random = () => twister.random();
    const {min, max} = SYSTEM.TRADE.stockBreadth;
    const breadth = min + ((max - min) * random());
    const {rules, preset} = this.system.trade.stock;
    let stockRules = rules;
    if ( !rules.length ) {
      stockRules = crucible.api.models.CrucibleTradeMessage.getTradePreset(preset)?.rules ?? [];
      if ( typeof stockRules === "function" ) stockRules = stockRules(this, random);
    }
    return stockRules.map(rule => ({...rule, count: Math.floor((rule.count * breadth) + random())}));
  }

  /* -------------------------------------------- */

  /**
   * Load the stock generated by a seed, generating it if this session has not already.
   * @param {number|null} seed            The stock seed
   * @returns {Promise<object[]>}         Generated item data, including entries already purchased
   */
  #loadStock(seed) {
    if ( seed === null ) return Promise.resolve([]);
    const rules = this.#getStockRules(seed);
    const key = CrucibleActor.#getStockKey(seed, rules);
    if ( this.#tradeStock?.key === key ) return this.#tradeStock.promise;
    const stock = this.#tradeStock = {key, promise: CrucibleActor.#generateStock(seed, rules), sources: null};
    stock.promise.then(sources => {
      stock.sources = sources;
      this.#tradeWares = null;
    });
    return stock.promise;
  }

  /* -------------------------------------------- */

  /**
   * Prepare the items this Actor can give in a trade.
   * @returns {Collection<string, CrucibleItem>}
   */
  #prepareTradeWares() {
    const wares = new foundry.utils.Collection();
    for ( const item of this.items ) {
      if ( item.isTradeable ) wares.set(item.id, new Item.implementation(item.toObject(), {preview: true}));
    }
    const trade = this.system.trade;
    if ( !trade?.enabled || !this.#tradeStock?.sources ) return wares;
    const {seed, purchased} = trade.stock;
    if ( (seed === null) || (this.#tradeStock.key !== CrucibleActor.#getStockKey(seed, this.#getStockRules(seed))) ) {
      return wares;
    }
    for ( const data of this.#tradeStock.sources ) {
      const quantity = data.system.quantity - (purchased[data._id] ?? 0);
      if ( quantity <= 0 ) continue;
      wares.set(data._id, new Item.implementation({...data, system: {...data.system, quantity}}, {preview: true}));
    }
    return wares;
  }

  /* -------------------------------------------- */

  /**
   * Replace a merchant's stock with a newly generated one and reset its coin to the rest of its expected net worth,
   * so a richer stock leaves less coin.
   * @returns {Promise<void>}
   */
  async #restock() {
    const seed = Math.floor(Math.random() * (2 ** 31));
    const sources = await this.#loadStock(seed);
    const wealth = getExpectedWealth(this.system.advancement.threatLevel);
    const value = sources.reduce((total, data) => total + (new Item.implementation(data, {parent: this}).system.price
      * data.system.quantity), 0);
    await this.update({system: {
      currency: Math.round(Math.max(wealth - value, SYSTEM.TRADE.coinShare * wealth)),
      trade: {stock: {
        seed,
        untilTime: game.time.worldTime + SYSTEM.TRADE.restockSeconds,
        hash: CrucibleActor.#hashStock(sources),
        purchased: foundry.data.operators.ForcedReplacement.create({})
      }}
    }});
  }

  /* -------------------------------------------- */

  /**
   * Generate stock item data from a seed and stock rules, stacking identical items and deriving ids from the seed.
   * @param {number} seed                 The stock seed
   * @param {object[]} rules              The stock rules
   * @returns {Promise<object[]>}
   */
  static async #generateStock(seed, rules) {
    const twister = new foundry.dice.MersenneTwister(seed);
    const random = () => twister.random();
    const sources = [];
    for ( const {count, price, identifiers=[], itemTypes=[], craft, quality, rarity, broken, enchanted, stackable,
      baseUuid} of rules ) {
      const config = {price, identifiers: [...identifiers], itemTypes: [...itemTypes],
        craft: craft instanceof Set ? [...craft] : craft,
        quality: quality instanceof Set ? [...quality] : quality, rarity, broken: broken ?? undefined,
        enchanted: enchanted ?? undefined, stackable: stackable ?? undefined, baseUuid: baseUuid ?? undefined,
        random};
      const items = await Item.implementation.randomizeMany(config, count);
      for ( const item of items ) sources.push(item.toObject());
    }

    // Collapse identical items into stacks, whether or not they are stackable
    const stacks = new Map();
    for ( const data of sources ) {
      const key = JSON.stringify({...data, system: {...data.system, quantity: 0}});
      const stack = stacks.get(key);
      if ( stack ) stack.system.quantity += data.system.quantity;
      else stacks.set(key, data);
    }

    // Assign ids by position
    const prefix = `stock${seed.toString(36)}`;
    return Array.from(stacks.values(), (data, i) => {
      data._id = `${prefix}${i.toString(36).padStart(3, "0")}`.padEnd(16, "0");
      return data;
    });
  }

  /* -------------------------------------------- */

  /**
   * Identify the stock generated by a seed and stock rules.
   * @param {number} seed                 The stock seed
   * @param {object[]} rules              The stock rules
   * @returns {string}
   */
  static #getStockKey(seed, rules) {
    return `${seed}:${JSON.stringify(rules, (_key, value) => (value instanceof Set ? [...value] : value))}`;
  }

  /* -------------------------------------------- */

  /**
   * Hash the names and prices of generated stock, detecting when the same seed and rules no longer generate it.
   * @param {object[]} stock              The generated item data
   * @returns {string}
   */
  static #hashStock(stock) {
    const signature = stock.map(item => `${item.name}:${item.system.price}`).join("|");
    let hash = 0x811c9dc5; // FNV-1a
    for ( let i = 0; i < signature.length; i++ ) {
      hash ^= signature.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }

  /* -------------------------------------------- */
  /*  Database Workflows                          */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _preCreate(data, options, user) {
    await super._preCreate(data, options, user);
    if ( this.type === "group" ) return;
    const updates = {};

    // Populate initial resource data
    if ( this.system.schema.has("resources") ) this.updateSource(this._getRecoveryData());

    // Begin Character Creation
    if ( !this.pack && (this.type === "hero") && (this.level === 0) ) {
      foundry.utils.setProperty(updates, "flags.core.sheetClass", `crucible.${crucible.CONFIG.heroCreationSheet.name}`);
    }

    // Automatic Prototype Token configuration
    const size = this.size;
    const prototypeTokenDefaults = {
      "bar1.attribute": "resources.health",
      "bar2.attribute": "resources.morale",
      width: size,
      height: size,
      depth: size
    };
    switch ( data.type ) {
      case "hero":
        Object.assign(prototypeTokenDefaults, {"sight.enabled": true, actorLink: true, disposition: 1});
        break;
      case "adversary":
        Object.assign(prototypeTokenDefaults, {"sight.enabled": false, actorLink: false, disposition: -1});
        break;
    }
    updates.prototypeToken = {};
    for ( const [k, v] of Object.entries(prototypeTokenDefaults) ) {
      if ( !foundry.utils.hasProperty(data.prototypeToken, k) ) updates.prototypeToken[k] = v;
    }
    this.updateSource(updates);
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _preUpdate(data, options, user) {
    await super._preUpdate(data, options, user);
    if ( !["hero", "adversary"].includes(this.type) ) return;

    // Level changes
    const adv0 = this._source.system.advancement;
    const adv1 = data.system?.advancement;
    const levelChangeKeys = this.type === "hero" ? ["level"] : ["level", "rank"];
    const levelChange = !!adv1 && levelChangeKeys.some(k => (k in adv1) && (adv1[k] !== adv0[k]));

    // Ability score changes
    const abl1 = data.system?.abilities;
    const abilityChange = !!abl1 && Object.keys(SYSTEM.ABILITIES).some(k => !foundry.utils.isEmpty(abl1[k]));

    // Detail item changes, which shift ability scores indirectly and therefore resource pool maximums
    const det1 = data.system?.details;
    const detailChange = !!det1 && CrucibleActor.#DETAIL_ITEM_TYPES.some(k => k in det1);

    // Simulate changes on a cloned actor?
    const simulate = (levelChange || abilityChange || detailChange)
      && (options.characterCreation || (options.recursive !== false));
    let clone;
    if ( simulate ) {
      try {
        clone = this.clone({}, {keepId: true, save: false});
        const simulateData = foundry.utils.mergeObject(data, {
          system: {
            resources: {
              health: {value: 1}, // Clear weakened
              morale: {value: 1}  // Clear broken
            }
          },
          items: _del
        }, {inplace: false, applyOperators: true});
        clone.updateSource(simulateData);
      } finally {
        if ( !clone ) return;
      }

      // Replenish resources
      if ( !this.inCombat ) foundry.utils.mergeObject(data, clone._getRecoveryData());

      // Constrain milestones
      if ( levelChange && (this.type === "hero") ) {
        const l = SYSTEM.ACTOR.LEVELS[clone.level];
        if ( adv1.level > adv0.level ) adv1.milestones = l.milestones.start;
        else if ( adv1.level < adv0.level ) adv1.milestones = l.milestones.next - 1;
      }
    }

    // Clamp resource changes to the range allowed by their pool
    const resourceUpdates = data.system?.resources;
    if ( resourceUpdates ) {
      const resources = (clone ?? this).resources;
      for ( const [id, update] of Object.entries(resourceUpdates) ) {
        if ( typeof update?.value !== "number" ) continue;
        const max = resources[id]?.max;
        if ( max !== undefined ) update.value = Math.clamp(update.value, 0, max);
      }
    }
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  _onUpdate(data, options, userId) {
    super._onUpdate(data, options, userId);

    // Locally display scrolling status updates. Suppression only applies when the local client will
    // actually play VFX - clients that have opted out of VFX still need their default scrolling text.
    const suppressForVFX = (options.scrollingText === false) && game.settings.get("crucible", "enableVFX");
    if ( !suppressForVFX ) {
      this.#displayUpdateScrollingStatus(data, {textEvents: options.textEvents, statusText: options.statusText});
    }

    // Apply follow-up database changes only as the initiating user
    if ( game.userId === userId ) {
      this.#updateSize(data, options);
      this.#updatePace(data, options);
      this.#applyResourceStatuses(data);
      this.#syncGrantedItems(data);
    }

    // Respond to incapacitation changes, then refresh cached resources
    if ( this._cachedResources ) {
      this.#onIncapacitationChange();
      this._updateCachedResources();
      this.#updateGroups();
    }

    // Refresh display of the active talent tree
    const tree = game.system.tree;
    if ( tree.actor === this ) {
      const talentChange = foundry.utils.hasProperty(data, "system.advancement.level")
        || foundry.utils.hasProperty(data, "system.advancement.talentNodes") || ("items" in data);
      if ( talentChange ) tree.refresh();
    }
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  _onCreateDescendantDocuments(parent, collection, documents, data, options, userId) {
    super._onCreateDescendantDocuments(parent, collection, documents, data, options, userId);
    this.#onModifyDescendantDocuments(collection, options, userId);
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  _onDeleteDescendantDocuments(parent, collection, documents, ids, options, userId) {
    super._onDeleteDescendantDocuments(parent, collection, documents, ids, options, userId);
    this.#onModifyDescendantDocuments(collection, options, userId);
  }

  /* -------------------------------------------- */

  /**
   * Shared follow-up to creating or deleting embedded documents.
   * @param {EmbeddedDocumentCollection} collection
   * @param {object} options
   * @param {string} userId
   */
  #onModifyDescendantDocuments(collection, options, userId) {

    // Re-render the talent tree
    const tree = game.system.tree;
    if ( tree.actor === this ) tree.refresh();

    // Reconcile actor -> token properties if necessary
    if ( game.userId === userId ) this.#updateSize({}, options);

    // Status effects can change incapacitation without any resource update
    if ( (collection === "effects") && this._cachedResources ) {
      this.#onIncapacitationChange();
      this._updateCachedResources();
    }
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  async onUpdateEffectDurations(effects, event, context) {
    this._sheet?.render();
  }

  /* -------------------------------------------- */

  /**
   * @typedef {"createItems"|"updateItems"|"deleteItems"|"createEffects"|"updateEffects"
   * |"deleteEffects"} BatchOperationKey
   */

  /**
   * @typedef {Record<BatchOperationKey, Array|{changes: Array, options: object}} BatchOperationEmbeddedChanges
   */

  /**
   * Create a batch operation list to be used with modifyBatch
   * @param {object} actorUpdates                           Direct actor updates to include in the batch operation
   * @param {BatchOperationEmbeddedChanges} embeddedChanges Embedded document changes to include in the batch operation
   * @returns {DatabaseWriteOperation[]}
   */
  defineBatchOperations(actorUpdates, embeddedChanges) {
    const allOperations = [
      {action: "create", key: "createItems", documentName: "Item", fieldName: "data"},
      {action: "update", key: "updateItems", documentName: "Item", fieldName: "updates"},
      {action: "delete", key: "deleteItems", documentName: "Item", fieldName: "ids"},
      {action: "create", key: "createEffects", documentName: "ActiveEffect", fieldName: "data"},
      {action: "update", key: "updateEffects", documentName: "ActiveEffect", fieldName: "updates"},
      {action: "delete", key: "deleteEffects", documentName: "ActiveEffect", fieldName: "ids"}
    ];
    const batchOperation = [];
    if ( !foundry.utils.isEmpty(actorUpdates) ) batchOperation.push({
      action: "update",
      documentName: "Actor",
      parent: this.parent,
      updates: [{_id: this.id, ...actorUpdates}]
    });
    for ( const {action, key, documentName, fieldName} of allOperations ) {
      const specificChanges = embeddedChanges[key];
      if ( !specificChanges ) continue;
      const options = ("changes" in specificChanges) ? specificChanges.options : {};
      const changes = ("changes" in specificChanges) ? specificChanges.changes : specificChanges;
      if ( !changes.length ) continue;
      batchOperation.push({
        action,
        documentName,
        parent: this,
        [fieldName]: changes,
        ...options
      });
    }
    return batchOperation;
  }

  /* -------------------------------------------- */

  /**
   * Clean data for an Item that is being added to this Actor.
   * @param {CrucibleItem} item
   * @internal
   */
  _cleanItemData(item) {
    const itemData = game.items.fromCompendium(item, {clearFolder: true, clearOwnership: true, keepId: true});
    delete itemData.ownership;

    // Assign talents without a node to the origin node of a hero
    if ( (this.type === "hero") && (item.type === "talent") && !itemData.system.nodes?.length ) {
      itemData.system.nodes = ["origin"];
    }
    return itemData;
  }

  /* -------------------------------------------- */

  /**
   * Display scrolling text above this Actor's tokens upon update.
   * When `textEvents` is supplied it is used verbatim; otherwise resource scrolls are derived from
   * {@link _cachedResources} and `statusText` entries are appended.
   * @param {Partial<ActorData>} changed                   Data for the Actor which changed
   * @param {object} options
   * @param {ScrollingTextEvent[]} [options.textEvents]    Canonical scrolling text events; overrides cache-diff
   * @param {ScrollingTextEvent[]} [options.statusText]    Additive custom status text appended to cache-diff
   */
  #displayUpdateScrollingStatus(changed, {textEvents, statusText}={}) {
    if ( textEvents ) {
      if ( textEvents.length ) this.displayScrollingText(textEvents);
      return;
    }
    const resources = changed.system?.resources || {};
    if ( !this._cachedResources ) return;
    const texts = [];
    for ( const [resourceName, prior] of Object.entries(this._cachedResources ) ) {
      if ( resources[resourceName]?.value === undefined ) continue;
      const attr = this.system.resources[resourceName];
      const delta = attr.value - prior;
      if ( delta === 0 ) continue;
      texts.push(CrucibleActor.formatScrollingResource(resourceName, delta, attr.max));
    }
    if ( Array.isArray(statusText) ) texts.push(...statusText);
    else if ( statusText ) texts.push(statusText);
    if ( texts.length ) this.displayScrollingText(texts);
  }

  /* -------------------------------------------- */

  /**
   * Format a scrolling text entry for a resource delta.
   * @param {string} resourceName    Resource id (e.g. "health")
   * @param {number} delta           Signed delta to display
   * @param {number} max             Maximum pool size, used to scale font size
   * @param {object} [options]
   * @param {boolean} [options.restoration=false]  Marks zero-delta as ineffective healing (vs ineffective
   *                                                damage) so the color stays "heal" rather than "high".
   * @returns {ScrollingTextEvent}
   */
  static formatScrollingResource(resourceName, delta, max, {restoration=false}={}) {
    const resource = SYSTEM.RESOURCES[resourceName];
    const text = `${delta.signedString()} ${resource.label}`;
    const pct = Math.clamp(Math.abs(delta) / (max || 1), 0, 1);
    const fontSize = delta === 0 ? 18 : (32 + (64 * pct));
    const healSign = resource.type === "active" ? 1 : -1;
    const isHeal = (delta === 0) ? restoration : (Math.sign(delta) === healSign);
    return {text, fontSize, fillColor: CrucibleActor.getResourceColor(resourceName, isHeal)};
  }

  /* -------------------------------------------- */

  /**
   * Resolve the scrolling-text fill color for a resource. Resources expose a single Color or an
   * object keyed by `heal`/`high` variants; this helper picks the variant by intent.
   * @param {string} resourceName    Resource id (e.g. "health").
   * @param {boolean} isRestoration  True for a healing/restorative intent, false for damage.
   * @returns {Color|string}
   */
  static getResourceColor(resourceName, isRestoration) {
    const color = SYSTEM.RESOURCES[resourceName]?.color;
    if ( !color ) return "#ffffff";
    return color instanceof Color ? color : color[isRestoration ? "heal" : "high"];
  }

  /* -------------------------------------------- */

  /**
   * Display scrolling text above all Tokens for this Actor.
   * @param {string[]} texts
   * @param {object} options
   * @param {number} options.delayMS
   * @param {number} options.jitter
   */
  async displayScrollingText(texts, {delayMS=250, jitter=0.5}={}) {
    const tokens = this.getActiveTokens(true);
    if ( !tokens.length ) return;
    if ( !Array.isArray(texts) ) texts = [texts];
    for ( let text of texts ) {
      if ( typeof text === "string" ) text = {text};
      if ( !text.text ) continue;
      for ( const token of tokens ) {
        // noinspection ES6MissingAwait
        canvas.interface.createScrollingText(token.center, text.text, {
          anchor: CONST.TEXT_ANCHOR_POINTS.TOP,
          fontSize: text.fontSize || 32,
          fill: text.fillColor || 0xFFFFFF,
          stroke: 0x000000,
          strokeThickness: 4,
          jitter
        });
      }
      if ( delayMS ) await new Promise(resolve => { window.setTimeout(resolve, delayMS); });
    }
  }

  /* -------------------------------------------- */

  /**
   * Apply status effect changes when attribute pools change
   * @param {object} data     The data which changed
   * @returns {Promise<void>}
   * @private
   */
  async #applyResourceStatuses(data) {
    const r = data?.system?.resources || {};
    if ( ("health" in r) || ("wounds" in r) ) {
      const isDead = this.system._isResourceDead;
      await this.toggleStatusEffect("weakened", {active: this.system.isWeakened && !isDead});
      await this.toggleStatusEffect("dead", {active: isDead});
      await this.toggleStatusEffect("asleep", {active: false});
    }
    if ( ("morale" in r) || ("madness" in r) ) {
      await this.toggleStatusEffect("broken", {active: this.system.isBroken && !this.system.isInsane });
      await this.toggleStatusEffect("insane", {active: this.system.isInsane});
    }
  }

  /* -------------------------------------------- */

  /**
   * Respond to a change in whether this Actor is Incapacitated or Broken relative to its cached state.
   */
  #onIncapacitationChange() {
    const {wasIncapacitated, wasBroken} = this._cachedResources;
    const isIncapacitated = this.isIncapacitated;

    // Refresh flanking contributed by this Actor's tokens
    if ( (isIncapacitated !== wasIncapacitated) || (this.system.isBroken !== wasBroken) ) {
      for ( const token of this.getActiveTokens(true) ) token.refreshFlanking();
    }
  }

  /* -------------------------------------------- */

  /**
   * Update the size of Tokens for this Actor. If the Actor is an unlinked ActorDelta, we only update it's specific
   * Token. Otherwise, we update the Actor's prototype token as well as all placed instances of the Actor's token.
   * Resize through the Scene#moveTokens pipeline so that size updates are handled rigorously.
   * @param {object} data
   * @param {object} options
   */
  async #updateSize(data, options) {
    if ( options._crucibleRelatedUpdate || (this.type === "group") ) return;
    const size = this.size;
    const dimensions = {width: size, height: size, depth: size};

    // Unlinked Token Actor
    if ( this.isToken ) {
      if ( this.token.width === size ) return;
      if ( !this.token.parent?.useMicrogrid ) return;
      const waypoint = {...dimensions, ...this.#resolveResizePosition(this.token, size)};
      await this.token.parent.moveTokens({[this.token.id]: {waypoints: [waypoint]}}, {_crucibleRelatedUpdate: true});
      return;
    }

    // For standard actors, treat Prototype Token alignment as a signal of correctness
    if ( this.prototypeToken.width === size ) return;
    await this.update({prototypeToken: dimensions}, {_crucibleRelatedUpdate: true});

    // Resize all placed Tokens, batched using the Scene#moveTokens API
    const scenes = {};
    for ( const token of this.getDependentTokens({concreteOnly: true}) ) {
      if ( !token.parent?.useMicrogrid ) continue;
      const waypoint = {...dimensions, ...this.#resolveResizePosition(token, size)};
      (scenes[token.parent.id] ||= {})[token.id] = {waypoints: [waypoint]};
    }
    for ( const [sceneId, updates] of Object.entries(scenes) ) {
      const scene = game.scenes.get(sceneId);
      if ( scene ) await scene.moveTokens(updates, {_crucibleRelatedUpdate: true});
    }
  }

  /* -------------------------------------------- */

  /**
   * Resolve the center-preserving, grid-snapped destination for a Token resized to a new square size.
   * @param {CrucibleToken} token   The Token being resized
   * @param {number} size           The new width and height in feet
   * @returns {{x: number, y: number, snapped: boolean}}
   */
  #resolveResizePosition(token, size) {
    const src = token._source;
    const dims = {width: size, height: size, shape: src.shape};
    const center = token.getCenterPoint(src);
    const pivot = token.getCenterPoint({x: 0, y: 0, elevation: 0, ...dims});
    const unsnapped = {x: Math.round(center.x - pivot.x), y: Math.round(center.y - pivot.y), snapped: false};
    const snapped = token.getSnappedPosition({x: unsnapped.x, y: unsnapped.y, width: size, height: size});
    const snappedCenter = token.getCenterPoint({x: snapped.x, y: snapped.y, ...dims});

    // Re-snap to a grid position as long as the repositioning does not collide with a movement-blocking wall
    const shifted = (center.x !== snappedCenter.x) || (center.y !== snappedCenter.y);
    if ( shifted && canvas.ready && (token.parent === canvas.scene)
      && CONFIG.Canvas.polygonBackends.move.testCollision(center, snappedCenter, {type: "move", mode: "any"}) ) {
      return unsnapped;
    }
    return {x: snapped.x, y: snapped.y, snapped: true};
  }

  /* -------------------------------------------- */

  /**
   * If the travel pace of a group actor changed, update its token placements.
   * @param {object} data
   * @param {object} options
   */
  async #updatePace(data, options) {
    if ( !data.system?.movement?.pace || (this.type !== "group") || options._crucibleRelatedUpdate ) return;
    const pace = this.system.movement.pace;
    const sceneUpdates = {};
    for ( const token of this.getDependentTokens() ) {
      sceneUpdates[token.parent.id] ||= [];
      sceneUpdates[token.parent.id].push({_id: token.id, movementAction: pace});
    }
    for ( const [sceneId, updates] of Object.entries(sceneUpdates) ) {
      const scene = game.scenes.get(sceneId);
      if ( scene ) await scene.updateEmbeddedDocuments("Token", updates, {_crucibleRelatedUpdate: true});
    }
  }

  /* -------------------------------------------- */

  /**
   * Synchronize Items granted by details items when the Actor level changes.
   * Talents are granted or removed according to their required level.
   * Granted equipment adjusts its quality tier as level changes.
   * @param {object} data
   */
  async #syncGrantedItems(data) {
    if ( !("level" in (data.system?.advancement ?? {})) ) return;
    const deleteItemIds = new Set();
    const keepItemIds = new Set();
    const createItems = [];
    for ( const itemType of CrucibleActor.#DETAIL_ITEM_TYPES ) {
      const detail = this.system.details[itemType];
      if ( !detail ) continue;
      const {toDelete, toKeep, toCreate} = await this.#prepareGrantedDetailTalents(detail.talents);
      for ( const id of toDelete ) deleteItemIds.add(id);
      for ( const id of toKeep ) keepItemIds.add(id);
      createItems.push(...toCreate.filter(t => !createItems.some(i => i._id === t._id))); // Dedupe across sources
    }

    // Don't delete a talent that another detail still grants at an allowed level
    for ( const id of keepItemIds ) deleteItemIds.delete(id);

    // Adjust the quality of equipment granted with automatic scaling, skipping items with authored mechanical changes
    const updateItems = [];
    for ( const itemType of CrucibleActor.#DETAIL_ITEM_TYPES ) {
      const equipment = this.system.details[itemType]?.equipment ?? [];
      const equipmentIds = CrucibleActor.#getGrantedEquipmentIds(equipment);
      for ( const [i, {autoScale}] of equipment.entries() ) {
        if ( !autoScale ) continue;
        for ( const id of equipmentIds[i] ) {
          const item = this.items.get(id);
          if ( !item || item.getFlag("crucible", "customized")?.mechanics ) continue;
          const quality = SYSTEM.ITEM.QUALITY_SCALING.getQuality(this.system.advancement.level, item.type);
          if ( item.system.quality !== quality ) updateItems.push({_id: item.id, system: {quality}});
        }
      }
    }

    // Execute all operations in a batch
    const batchOperations = this.defineBatchOperations({}, {
      createItems: {changes: createItems, options: {keepId: true}},
      updateItems: {changes: updateItems, options: {_crucibleSync: true}},
      deleteItems: Array.from(deleteItemIds)
    });
    if ( batchOperations.length ) await foundry.documents.modifyBatch(batchOperations);
  }

  /* -------------------------------------------- */

  /**
   * Resolve a granted item, reporting rather than passing over one which cannot be found.
   * Retired grants are dropped by {@link migrateTalentGrants}, so anything unresolved here is a broken reference.
   * @param {CrucibleActor} actor   The actor receiving the grant
   * @param {string} uuid           UUID of the granted item
   * @param {string} type           The kind of grant, named in the warning
   * @returns {Promise<CrucibleItem|null>}
   */
  static async #resolveGrant(actor, uuid, type) {
    const item = await fromUuid(uuid);
    if ( !item ) console.warn(`Unresolved ${type} grant "${uuid}" for Actor "${actor.name}" [${actor.uuid}]`);
    return item;
  }

  /* -------------------------------------------- */

  /**
   * Given a list of Talent UUIDs & their associated levels, return which should be deleted from the actor,
   * which should be kept on the actor, and which should be added to the actor
   * @param {{item: string, level: number|null}[]} talents
   * @returns {Promise<{toDelete: Set<string>, toKeep: Set<string>, toCreate: object[]}>}
   */
  async #prepareGrantedDetailTalents(talents) {
    const toDelete = new Set();
    const toKeep = new Set();
    const toCreate = [];
    const effectiveLevel = Math.max(0, this.system.advancement.level);
    for ( const {item: uuid, level} of talents ) {
      const talent = await CrucibleActor.#resolveGrant(this, uuid, "Talent");
      if ( !talent ) continue;
      const hasTalent = this.items.has(talent.id);
      if ( level > effectiveLevel && hasTalent ) toDelete.add(talent.id);
      else if ( level <= effectiveLevel && !hasTalent ) toCreate.push(this._cleanItemData(talent));
      else if ( level <= effectiveLevel ) toKeep.add(talent.id);
    }
    return {toDelete, toKeep, toCreate};
  }

  /* -------------------------------------------- */

  /**
   * Update cached resources for this Actor.
   * @param {boolean} force Whether to force update of cached resources
   * @internal
   */
  _updateCachedResources(force=true) {
    if ( !force && !foundry.utils.isEmpty(this._cachedResources) ) return;
    this._cachedResources ||= {};
    const resources = this.system.schema.get("resources");
    if ( !resources ) return;
    for ( const k in resources.fields ) {
      const r = this.system.resources[k];
      this._cachedResources[k] = Math.clamp(this._source.system.resources[k].value, 0, r.max);
    }
    this._cachedResources.wasIncapacitated = this.system.isIncapacitated;
    this._cachedResources.wasBroken = this.system.isBroken;
    return this._cachedResources;
  }

  /* -------------------------------------------- */

  /**
   * Update data for groups this Actor belongs to.
   */
  #updateGroups() {
    for ( const group of this._groups ) {
      if ( !group.system.actors.has(this) ) {
        this._groups.delete(group);
        continue;
      }
    }
  }

  /* -------------------------------------------- */
  /*  Rendering Helpers                           */
  /* -------------------------------------------- */

  /**
   * Prepare tags displayed about this Actor.
   * @param {"short"|"full"} scope
   * @returns {Record<string, string>}
   */
  getTags(scope="full") {
    return this.system.getTags?.(scope) || {};
  }

  /* -------------------------------------------- */

  /** @override */
  onEmbed(element) {
    Hooks.callAll("crucible.embedActor", this, element);
  }

  /* -------------------------------------------- */
  /*  Factories                                   */
  /* -------------------------------------------- */

  /**
   * Construct the transient Environment actor which performs actions no creature is responsible for, such as hazards.
   * @param {object} [options]
   * @param {number} [options.level]    The Environment's level, such as a hazard's danger
   * @returns {CrucibleActor}
   */
  static createEnvironment({level}={}) {
    const _id = SYSTEM.TALENT.ENVIRONMENT_TALENT_ID;
    const name = _loc("HAZARD.EnvironmentTalent");
    const talent = {_id, name, type: "talent"};
    const effect = {_id, name, statuses: ["invulnerable"]};

    // A flat Taxonomy and Archetype, so every ability starts and scales equally
    const actorName = _loc("HAZARD.DefaultActor");
    const abilities = () => Object.fromEntries(Object.keys(SYSTEM.ABILITIES).map(k => [k, 2]));
    const system = {details: {taxonomy: {name: actorName, abilities: abilities()},
      archetype: {name: actorName, abilities: abilities()}}};
    if ( level !== undefined ) system.advancement = {level: level || -1};
    return new this({name: actorName, type: "adversary", system, items: [talent], effects: [effect]});
  }
}
