import {formatEffectName, interruptAction, recordPushMovement} from "./helpers.mjs";
import {TEMPLATES} from "../chat.mjs";

const HOOKS = {};

/* -------------------------------------------- */

HOOKS.abjure = {
  async roll(target) {
    // Identify spell-caused conditions on this ally that an enemy inflicted, leaving allied buffs intact
    const cleansable = [];
    for ( const effect of target.effects ) {
      // Only magical effects with a finite DC are candidates; an Infinity DC means the effect cannot be removed
      if ( !effect.system?.properties?.has("magical") || !Number.isFinite(effect.system.dc) ) continue;
      const origin = effect.origin ? fromUuidSync(effect.origin) : null;
      if ( !(origin instanceof Actor) ) continue;
      if ( this.actor.getDispositionTowards(origin) !== CONST.TOKEN_DISPOSITIONS.HOSTILE ) continue;
      cleansable.push(effect);
    }
    if ( !cleansable.length ) return;

    // Roll Arcana against the easiest condition; purge every condition whose DC the roll exceeds
    const minDC = Math.min(...cleansable.map(e => e.system.dc));
    const roll = this.actor.getSkillCheck("arcana", {dc: minDC});
    await roll.evaluate();
    this.recordEvent({type: "skill", target, roll});
    for ( const effect of cleansable ) {
      if ( roll.total > effect.system.dc ) {
        this.recordEvent({target, effects: [{_id: effect.id, _action: "delete"}]});
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.alchemistsFire = {
  preActivate() {
    const tiers = {
      shoddy: {turns: 2, amount: 2},
      standard: {turns: 3, amount: 3},
      fine: {turns: 4, amount: 4},
      superior: {turns: 5, amount: 6},
      masterwork: {turns: 6, amount: 8}
    };
    const burning = SYSTEM.EFFECTS.burning(this.actor, tiers[this.item.system.quality]);
    foundry.utils.mergeObject(this.effects[0], burning);
  }
};

/* -------------------------------------------- */

HOOKS.gambitAllIn = {
  get _gambit() {
    return crucible.api.hooks.talent.gambit0000000000;
  },
  prepare() {
    if ( HOOKS.gambitAllIn._gambit._chargeCount(this.actor) >= 6 ) this.cost.heroism = 0; // Prefer charges
  },
  canUse() {
    const actor = this.actor;
    const charges = HOOKS.gambitAllIn._gambit._chargeCount(actor);
    if ( (charges < 6) && (actor.resources.heroism.value < 1) ) {
      throw new Error(_loc("ACTIONS.AllIn.CannotAfford", {name: actor.name}));
    }
  },
  postActivate() {
    const G = HOOKS.gambitAllIn._gambit;

    // Prime the All-In effect, which the gambit talent consumes on the actor's next roll
    this.recordEvent({type: "effect", target: this.actor, effects: [G._allInEffect(this.actor, this)]});

    // Consume Gambit charges if Heroism wasn't spent
    if ( this.cost.heroism !== 0 ) return;
    const remaining = G._chargeCount(this.actor) - 6;
    const change = remaining > 0
      ? {_id: G._CHARGES_ID, _action: "update", name: formatEffectName(_loc("ACTIONS.Gambit.Name"), remaining),
        flags: {crucible: {gambitCharges: remaining}}}
      : {_id: G._CHARGES_ID, _action: "delete"};
    this.recordEvent({type: "effect", target: this.actor, effects: [change]});
  }
};

/* -------------------------------------------- */

HOOKS.amplifyAffix = {
  async preActivate() {
    // Enumerate equipped affixes that are below their maximum tier
    const choices = {};
    for ( const item of this.actor.items ) {
      if ( !item.system.equipped || !item.system.affixes ) continue;
      for ( const [id, affix] of Object.entries(item.system.affixes) ) {
        const t = affix.system.tier;
        if ( t.value >= Math.min(t.max, 3) ) continue;
        choices[`${item.id}.${id}`] = `${item.name}: ${affix.name} (${t.value} → ${t.value + 1})`;
      }
    }
    if ( foundry.utils.isEmpty(choices) ) throw new Error(_loc("ACTIONS.AmplifyAffix.NoAffixes"));

    // Prompt for the affix to amplify
    const field = new foundry.data.fields.StringField({required: true, blank: false, choices,
      label: _loc("ACTIONS.AmplifyAffix.Label")});
    const target = await foundry.applications.api.DialogV2.prompt({
      window: {title: _loc("ACTIONS.AmplifyAffix.Title"), icon: "fa-solid fa-arrow-up-right-dots"},
      content: field.toFormGroup({}, {name: "target"}).outerHTML,
      ok: {label: this.name, callback: (event, button) => button.form.elements.target.value},
      rejectClose: false
    });
    if ( !target ) throw new Error(_loc("ACTIONS.AmplifyAffix.Required"));
    this.metadata.amplify = target;
  },
  async confirm(reverse) {
    const target = this.metadata.amplify;
    if ( !target ) return;
    const effectId = SYSTEM.EFFECTS.getEffectId("Amplify Affix");

    // A single replaceable marker records which affix is amplified; the Artificer prepare hook reads it
    if ( this.actor.effects.has(effectId) ) await this.actor.deleteEmbeddedDocuments("ActiveEffect", [effectId]);
    if ( reverse ) return;
    const dot = target.indexOf(".");
    const amplify = {itemId: target.slice(0, dot), affixId: target.slice(dot + 1)};
    await this.actor.createEmbeddedDocuments("ActiveEffect", [{
      _id: effectId,
      name: _loc("ACTIONS.AmplifyAffix.Effect"),
      img: this.img,
      flags: {crucible: {amplify}}
    }], {keepId: true});
  }
};

/* -------------------------------------------- */

HOOKS.antitoxin = {
  postActivate() {
    const tiers = {shoddy: 3, standard: 5, fine: 7, superior: 9, masterwork: 11};
    const neutralizeAmount = tiers[this.item.system.quality];
    for ( const [target] of this.targets ) {
      const effects = [];
      for ( const effect of target.effects ) {
        if ( !effect.statuses.has("poisoned") || !effect.system.dot?.length ) continue;
        const poisonAmount = effect.system.dot.reduce((acc, {amount, damageType}) => {
          return acc + ((damageType === "poison") ? amount : 0);
        }, 0);
        if ( poisonAmount <= neutralizeAmount ) effects.push({_id: effect.id, _action: "delete"});
      }
      if ( effects.length ) this.recordEvent({type: "effect", target, effects});
    }
  }
};

/* -------------------------------------------- */

HOOKS.aqueousTransmission = {
  prepare() {
    this.cost.action = 0;
  }
};

/* -------------------------------------------- */

HOOKS.arcingBolt = {
  async roll(target) {
    const actor = this.actor;
    const weapon = this.usage.weapon ?? this.usage.strikes?.[0];
    const struck = this.targets?.get(target)?.token;
    if ( !weapon || !struck || !this.token ) return;
    const landed = this.eventsByTarget.get(target)?.roll
      ?.some(e => e.roll?.data?.result >= crucible.api.dice.AttackRoll.RESULT_TYPES.GLANCE);
    if ( !landed ) return;
    const [next] = crucible.api.canvas.grid.getTokensInRange(struck, 10, {
      wallType: "move",
      disposition: "enemy",
      relativeTo: this.token,
      exclude: t => (t.actor === actor) || (t.actor === target) || t.actor.isIncapacitated
    });
    if ( !next ) return;
    const roll = await actor.weaponAttack(this, weapon, next.token.actor,
      {damageBonus: -2, strike: this.usage.strikes?.indexOf(weapon)});
    this.recordEvent({type: "strike", target: next.token.actor, roll, weapon: weapon.snapshot()});
  }
};

/* -------------------------------------------- */

HOOKS.armorCrusher = {
  async roll(target) {
    const RESULTS = game.system.api.dice.AttackRoll.RESULT_TYPES;
    if ( this.actor.system.resources.focus.value <= 0 ) return;
    const events = this.eventsByActor.get(target);
    if ( !events ) return;
    for ( const event of events.roll ) {
      if ( event.roll?.data?.result !== RESULTS.GLANCE ) continue;
      const dmg = event.roll.data.damage;
      dmg.bonus += this.actor.system.abilities.toughness.value;
      dmg.total = crucible.api.models.CrucibleAction.computeDamage(dmg);
      this.selfEvents.activation.resources.push({resource: "focus", delta: -1}); // The attacker pays, not the target
      return;
    }
  }
};

/* -------------------------------------------- */

HOOKS.assessResolve = {
  configure() {
    const target = this.targets.values().next().value?.actor;
    if ( !target ) return;
    const targetCategory = SYSTEM.ACTOR.CREATURE_CATEGORIES[target.system.details.taxonomy?.category];
    if ( !targetCategory ) return;
    const {skill, knowledge} = targetCategory;
    SYSTEM.ACTION.TAGS[skill]?.initialize.call(this);
    this.usage.dc = SYSTEM.PASSIVE_BASE + target.level;
    if ( this.actor.hasKnowledge(knowledge) ) {
      const knowledgeLabel = crucible.CONFIG.knowledge[knowledge].label;
      this.usage.boons.assessResolve = {label: _loc("ACTOR.KnowledgeSpecific", {knowledge: knowledgeLabel}), number: 2};
    }
  },
  async roll(target) {
    const skill = this.usage.skillId;
    if ( !skill ) return;
    await SYSTEM.ACTION.TAGS[skill]?.roll.call(this, target);
  }
};

/* -------------------------------------------- */

HOOKS.batteringSnareTrigger = {
  prepare() {
    const tiers = {shoddy: 2, standard: 4, fine: 8, superior: 12, masterwork: 20};
    this.usage.bonuses.base = tiers[this.item.system.quality];
  }
};

/* -------------------------------------------- */

// TODO: Consider refactoring this talent to instead be a maintained action
HOOKS.beastShapeRevert = {
  postActivate() {
    const _id = SYSTEM.EFFECTS.getEffectId("beastShape");
    if ( this.actor.effects.has(_id) ) {
      this.recordEvent({type: "effect", target: this.actor, effects: [{_id, _action: "delete"}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.berserkStrike = {
  prepare() {
    const health = this.actor.resources.health;
    const pct = health.value / health.max;
    let damageBonus = 0;
    if ( pct < 0.25 ) damageBonus = 3;
    else if ( pct < 0.5 ) damageBonus = 2;
    else if ( pct < 0.75 ) damageBonus = 1;
    const weapon = this.usage.strikes[0];
    if ( weapon.system.activeCategory.hands === 2 ) damageBonus *= 2;
    if ( damageBonus ) {
      this.usage.bonuses.damageBonus ||= 0;
      this.usage.bonuses.damageBonus += damageBonus;
    }
  }
};

/* -------------------------------------------- */

HOOKS.bindArmament = {
  canUse() {
    const boundArmamentId = this.actor.getFlag("crucible", this.id);
    const mainhandId = this.actor.equipment.weapons.mainhand.id;
    if ( !mainhandId ) throw new Error(_loc("SPELL.WARNINGS.BindArmamentNoMainhand"));
    else if ( mainhandId === boundArmamentId ) throw new Error(_loc("SPELL.WARNINGS.BindArmamentAlreadyBound"));
  },
  preActivate() {
    const mainhandId = this.actor.equipment.weapons.mainhand.id;
    if ( !mainhandId ) return;
    foundry.utils.mergeObject(this.selfUpdateEvent.actorUpdates, {
      [`flags.crucible.${this.id}`]: mainhandId
    });
  }
};

/* -------------------------------------------- */

HOOKS.blastFlask = {
  prepare() {
    this.target.size = {shoddy: 3, standard: 4, fine: 6, superior: 8, masterwork: 10}[this.item.system.quality];
  }
};

/* -------------------------------------------- */

HOOKS.bodyBlock = {
  canUse() {
    const targetAction = ChatMessage.implementation.getLastAction();
    if ( targetAction?.message.flags.crucible.confirmed ) {
      throw new Error(_loc("ACTION.WARNINGS.AlreadyConfirmed"));
    }
    const {RESULT_TYPES, RESULT_TYPE_LABELS} = game.system.api.dice.AttackRoll;
    const validResultTypes = [RESULT_TYPES.GLANCE, RESULT_TYPES.ARMOR];
    const listFormatter = new Intl.ListFormat(game.i18n.lang, {style: "long", type: "disjunction"});
    const validDefenses = listFormatter.format(validResultTypes.map(r => _loc(RESULT_TYPE_LABELS[r])));
    const invalidError = _loc("ACTION.WARNINGS.MustFollowMeleeDefense", {action: this.name, defense: validDefenses});
    if ( !targetAction?.target.isAttack || (targetAction.range.category !== "melee") ) {
      throw new Error(invalidError);
    }
    const myEvents = targetAction.eventsByActor.get(this.actor);
    for ( const event of myEvents?.roll ?? [] ) {
      if ( validResultTypes.includes(event.roll.data.result) ) {
        this.usage.targetAction = targetAction.message.id;
        return true;
      }
    }
    throw new Error(invalidError);
  }
};

/* -------------------------------------------- */

HOOKS.bondCompanion = {
  canUse() {
    const existing = fromUuidSync(this.actor?.getFlag("crucible", "beastmasterCompanion"));
    if ( !existing ) return true;
    throw new Error(_loc("ACTIONS.Beastmaster.AlreadyBonded"));
  },
  async preActivate() {
    const companionIds = ["companionAir0000", "companionLand000", "companionSea0000"];
    const companions = await Promise.all(companionIds.map(id => fromUuid(`Compendium.crucible.summons.Actor.${id}`)));
    const content = `<p>${_loc("ACTIONS.Beastmaster.WhichBond")}</p>
      <dl>
        ${companions.map(c => `<dt>@UUID[${c.uuid}]</dt><dd>${c.system.details.taxonomy.description}</dd>`).join("")}
      </dl>`;
    const response = await foundry.applications.api.DialogV2.wait({
      window: { title: this.name },
      position: { width: 600 },
      buttons: companions.map(c => ({action: c.uuid, label: c.name})),
      content: await CONFIG.ux.TextEditor.enrichHTML(content)
    });
    if ( response ) this.metadata.companionChoice = response;
    else throw new Error(_loc("ACTIONS.Beastmaster.NoneChosen"));
  },
  async confirm(reverse) {
    if ( reverse ) {
      const bonded = fromUuidSync(this.actor.getFlag("crucible", "beastmasterCompanion"));
      return HOOKS.releaseCompanion._release(this.actor, bonded);
    }
    const companion = await fromUuid(this.metadata.companionChoice);
    if ( !companion ) throw new Error("Companion choice could not be found!");
    const worldActor = await game.actors.importFromCompendium(companion.collection, companion.id, {
      name: `${companion.name} (${this.actor.name})`,
      ownership: this.actor.ownership,
      system: {
        advancement: {
          level: Math.ceil(this.actor.system.advancement.level / 2)
        }
      },
      flags: {
        crucible: {
          beastmasterSource: this.actor.uuid
        }
      }
    }, {keepId: false, clearOwnership: false});
    await this.actor.setFlag("crucible", "beastmasterCompanion", worldActor.uuid);
  }
};

/* -------------------------------------------- */

HOOKS.bullrush = {
  // Move-through logic shared with Tumble Through, but defined here for reusability.
  _passThroughCreature(strides) {
    const isAlly = (action, target) => {
      return action.actor.getDispositionTowards(target) === CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    };
    return {
      prepare() {
        this.range.maximum = this.actor.system.movement.stride * strides;
        this.usage.movement.strength = SYSTEM.ACTOR.MOVEMENT_STRENGTHS.POWERFUL;
        this.usage.movement.targeting = "path";
      },
      acquireTargets(targets) {
        for ( const target of targets.slice(1) ) target.error ||= _loc("ACTION.WARNINGS.PassThroughMaxOne");
      },
      configure() {
        const [target] = this.targets.keys();
        if ( target && isAlly(this, target) ) this.target.isAttack = false;
      },
      preActivate() {
        for ( const target of this.targets.keys() ) {
          if ( isAlly(this, target) ) this.targets.delete(target);
        }
      },
      postActivate() {
        const contests = Array.from(this.eventsByTarget.values()).filter(group => group.hasRoll);
        if ( !contests.length || contests.some(group => group.isSuccess) ) return;
        const i = this.events.findIndex(event => (event.type === "movement") && (event.target === this.actor));
        if ( i >= 0 ) this.negate(this.events[i - 1], this.events[i]);
      }
    };
  }
};
Object.assign(HOOKS.bullrush, HOOKS.bullrush._passThroughCreature(1));

/* -------------------------------------------- */

HOOKS.bypassLock = {
  suppressFromSheet: true,
  canUse() {
    const inCombat = game.combat?.started && game.combat.getCombatantsByActor(this.actor).length;
    if ( inCombat && (game.combat.combatant?.actor !== this.actor) ) {
      throw new Error(_loc("ACTION.WARNINGS.NotYourTurn", {action: this}));
    }
    const wall = fromUuidSync(this.metadata.interaction?.uuid);
    if ( wall && !wall.tokenInRange(this.token?.object) ) {
      throw new Error(_loc("ACTION.WARNINGS.InteractRange"));
    }
  },
  initialize() {
    // Add bypass mechanism choice if missing
    if ( !this.usage.additionalChoices.find(c => c.name === "bypassMechanism") ) {
      this.usage.additionalChoices.push({
        name: "bypassMechanism",
        label: "ACTION.DEFAULT_ACTIONS.BypassLock.Mechanism",
        choices: [{
          id: "bash",
          label: _loc("ACTION.DEFAULT_ACTIONS.BypassLock.Bash")
        }, {
          id: "pick",
          label: _loc("ACTION.DEFAULT_ACTIONS.BypassLock.Pick"),
          disabled: !this.actor.equipment.toolbelt.some(t => t.system.identifier === "lockpicks")
        }],
        value: "bash"
      });
    }

    // Set name & image, increase action cost if picking
    const bypassMechanism = this.usage.additionalChoices.find(c => c.name === "bypassMechanism")?.value;
    if ( bypassMechanism === "bash" ) {
      this.name = _loc("ACTION.DEFAULT_ACTIONS.BypassLock.Bash");
      this.img = "icons/skills/melee/shield-damaged-broken-gold.webp";
    } else {
      this.name = _loc("ACTION.DEFAULT_ACTIONS.BypassLock.Pick");
      this.img = "icons/tools/hand/lockpicks-steel-grey.webp";
      this.cost.action += 1;
    }

    // Add appropriate tags & run initialize for appropriate skill tag
    const skillId = (bypassMechanism === "pick") ? "stealth" : "athletics";
    this.tags.add(skillId);
    this.tags.add("harmless");
    SYSTEM.ACTION.TAGS[skillId].initialize.call(this);
  },
  preActivate() {
    // Set DC according to selected bypass mechanism, and store selected bypass mechanism
    const bypassMechanism = this.usage.additionalChoices.find(c => c.name === "bypassMechanism")?.value;
    const wall = fromUuidSync(this.metadata.interaction?.uuid);
    if ( !wall ) return;
    const dc = wall.unlockDCs[bypassMechanism];
    if ( Number.isNumeric(dc) ) this.usage.dc = dc;
    this.metadata.interaction.bypassMechanism = bypassMechanism;
  },
  async confirm(reverse) {
    const {uuid, bypassMechanism} = this.metadata.interaction ?? {};
    const wall = uuid ? await fromUuid(uuid) : null;
    if ( !wall ) return;

    // If failed roll, no changes
    if ( this.selfEvents?.hasRoll && !this.selfEvents.isSuccess ) return;

    // If reversing, re-lock door; if bashing, open door; if picking, unlock door
    let newState;
    if ( reverse ) newState = CONST.WALL_DOOR_STATES.LOCKED;
    else if ( bypassMechanism === "bash" ) newState = CONST.WALL_DOOR_STATES.OPEN;
    else newState = CONST.WALL_DOOR_STATES.CLOSED;
    await wall.update({ds: newState});
  }
};

/* -------------------------------------------- */

/**
 * Shared helper for checking eligibility of an action based on the result of the most recent action
 * @param {CrucibleAction} action
 * @param {object} options
 * @param {number} options.requiredResult
 * @throws {Error}
 */
function _canUsePostDefend(action, {requiredResult}) {
  const lastAction = ChatMessage.implementation.getLastAction();
  const rolls = lastAction?.eventsByTarget.get(action.actor)?.roll ?? [];
  if ( !lastAction?.target.isAttack || (lastAction.range.category !== "melee")
    || !rolls.some(r => r.roll.data.result === requiredResult) ) {
    const resultLabel = _loc(crucible.api.dice.AttackRoll.RESULT_TYPE_LABELS[requiredResult]);
    throw new Error(_loc("ACTION.WARNINGS.MustFollowMeleeDefense", {action: action.name, defense: resultLabel}));
  }
}

/* -------------------------------------------- */

HOOKS.caltropSnareTrigger = {
  preActivate() {
    const tiers = {shoddy: 1, standard: 2, fine: 3, superior: 4, masterwork: 6};
    const n = tiers[this.item.system.quality];
    const caltrops = this.effects[0];
    caltrops.duration = {value: n, units: "rounds", expiry: "turnStart"};
    caltrops.system.dot = [{amount: n, damageType: "piercing", resource: "health"}];
  }
};

/* -------------------------------------------- */

HOOKS.causticPhial = {
  prepare() {
    const tiers = {
      shoddy: {turns: 2, amount: 2},
      standard: {turns: 3, amount: 3},
      fine: {turns: 4, amount: 4},
      superior: {turns: 5, amount: 6},
      masterwork: {turns: 6, amount: 8}
    };
    const corroding = SYSTEM.EFFECTS.corroding(this.actor, tiers[this.item.system.quality]);
    foundry.utils.mergeObject(this.effects[0], corroding);
  }
};

/* -------------------------------------------- */

HOOKS.challenge = {
  postActivate() {
    const [rival] = this.targets.keys();
    const effect = this.selfEvents?.all.find(e => e.type === "effect")?.effects[0];
    if ( !rival || !effect ) return;
    effect._id = crucible.api.hooks.talent.champion00000000._DOMINANCE_ID;
    if ( this.actor.effects.has(effect._id) ) effect._action = "update"; // Reversal restores the rivalry this replaces
    effect.origin = rival.uuid;
    effect.name = crucible.api.hooks.talent.champion00000000._dominanceName(rival, 0);
    effect.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER;
    foundry.utils.setProperty(effect, "flags.crucible.dominance", {round: 0, stage: 0});
  }
};

/* -------------------------------------------- */

HOOKS.chokingAmpoule = {
  preActivate() {
    const damage = {shoddy: 2, standard: 6, fine: 12, superior: 20, masterwork: 30};
    const poisoned = SYSTEM.EFFECTS.poisoned(this.actor, {turns: 3, amount: damage[this.item.system.quality]});
    poisoned.system.dot[0].resource = "morale";
    foundry.utils.mergeObject(this.effects[0], poisoned);
  },
  postActivate() {
    for ( const [_target, events] of this.eventsByTarget ) {
      const critEvent = events.roll.find(e => e.roll.isCriticalSuccess);
      if ( critEvent?.effects.length ) critEvent.effects[0].statuses.push("silenced");
    }
  }
};

/* -------------------------------------------- */

HOOKS.comfortingLie = {
  postActivate() {
    for ( const [, events] of this.eventsByTarget ) {
      for ( const event of events.roll ) {
        const shortfall = -(event.roll?.overflow ?? 0);
        if ( event.roll?.isSuccess || (shortfall <= 0) ) continue;
        this.recordEvent({target: this.actor, resources: [{resource: "morale", delta: -shortfall}],
          statusText: [{text: this.name, fillColor: SYSTEM.RESOURCES.morale.color.high.css}]});
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.camaraderie = {
  prepare() {
    this.usage.defenseType = "madness";
  },
  postActivate() {
    const wisdom = this.actor.system.abilities.wisdom.value;
    for ( const [target, events] of this.eventsByTarget ) {
      if ( !events.isSuccess ) continue;
      const amount = events.isCriticalSuccess ? wisdom : Math.ceil(wisdom / 2);
      this.recordEvent({target, resources: [{resource: "madness", delta: -amount}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.clarifyIntent = {
  postActivate() {
    for ( const [_target, events] of this.eventsByTarget ) {
      const rollEvent = events.roll[0];
      if ( !rollEvent ) continue;
      if ( rollEvent.roll.isSuccess ) {
        rollEvent.roll.data.damage.multiplier = 0;
        rollEvent.roll.data.damage.base = rollEvent.roll.data.damage.total = 1;
        rollEvent.roll.data.damage.resource = "focus";
      }
      const effect = rollEvent.effects[0];
      if ( !effect ) continue;
      effect.system.changes ||= [];
      effect.system.changes.push(
        {key: "system.rollBonuses.boons.clarifyIntent.number", type: "override", value: 1},
        {key: "system.rollBonuses.boons.clarifyIntent.label", type: "override", value: this.name}
      );
    }
  }
};

/* -------------------------------------------- */

HOOKS.coldFocus = {
  postActivate() {
    const h = this.actor.system.resources.health;
    const missing = h.max > 0 ? (1 - (h.value / h.max)) : 0;
    this.selfEvents.activation.resources.push({resource: "focus", delta: Math.min(5, 1 + Math.floor(missing * 4))});
  }
};

/* -------------------------------------------- */

HOOKS.conjureArmament = {
  canUse() {
    const boundArmamentId = this.actor.getFlag("crucible", "bindArmament");
    const weapon = this.actor.items.get(boundArmamentId);
    if ( !weapon || weapon.system.equipped ) return false;
    this.actor.canEquipItem(weapon);
  },
  preActivate() {
    const boundArmamentId = this.actor.getFlag("crucible", "bindArmament");
    const weapon = this.actor.items.get(boundArmamentId);
    if ( !weapon ) return;
    const {slot} = this.actor.canEquipItem(weapon);
    const update = {_id: weapon.id, system: {dropped: false, equipped: true}};
    if ( slot !== undefined ) update.system.slot = slot;
    this.selfUpdateEvent.itemSnapshots.push(weapon.snapshot());
    this.selfUpdateEvent.actorUpdates.items.push(update);
  }
};

/* -------------------------------------------- */

HOOKS.convalesce = {
  postActivate() {
    const delta = -Math.min(1, this.actor.system.resources.wounds.value);
    if ( delta ) this.selfEvents.activation.resources.push({resource: "wounds", delta});
  }
};

/* -------------------------------------------- */

HOOKS.counterEvade = {
  canUse() {
    _canUsePostDefend(this, {requiredResult: crucible.api.dice.AttackRoll.RESULT_TYPES.DODGE});
  }
};

/* -------------------------------------------- */

HOOKS.counterRiposte = {
  canUse() {
    _canUsePostDefend(this, {requiredResult: crucible.api.dice.AttackRoll.RESULT_TYPES.PARRY});
  }
};

/* -------------------------------------------- */

HOOKS.counterStrike = {
  canUse() {
    _canUsePostDefend(this, {requiredResult: crucible.api.dice.AttackRoll.RESULT_TYPES.BLOCK});
  }
};

/* -------------------------------------------- */

HOOKS.counterspell = {
  initialize() {
    Object.assign(this.usage.context, {
      label: _loc("SPELL.COUNTERSPELL.Tags"),
      icon: "fa-solid fa-sparkles",
      tags: {}
    });
    if ( this.composition === 0 ) return;
    const none = _loc("None");
    this.usage.context.tags.rune = _loc("SPELL.COMPONENTS.RuneSpecific", {rune: this.rune?.name ?? none});
    this.usage.context.tags.gesture = _loc("SPELL.COMPONENTS.GestureSpecific", {gesture: this.gesture?.name ?? none});
  },
  canUse() {
    if ( this.tags.has("noncombat") ) return;
    const lastAction = ChatMessage.implementation.getLastAction();
    const wasSpell = lastAction && (lastAction.tags.has("composed") || lastAction.tags.has("iconicSpell"));
    if ( !wasSpell ) throw new Error(_loc("SPELL.COUNTERSPELL.WARNINGS.BadTarget"));
  },
  configure() {
    this.usage.targetAction ??= ChatMessage.implementation.getLastAction();
  },
  async roll(target) {
    if ( this.usage.targetAction.message ) return;

    // Must remove the spell attack added by the `spell` tag's _roll hook in the case of a non-combat counterspell
    this.events.findSplice(e => e.type === "spell");
    const dc = this.usage.dc;
    const rollData = {
      actorId: this.actor.id,
      banes: {...this.actor.system.rollBonuses.banes, ...this.usage.banes},
      boons: {...this.actor.system.rollBonuses.boons, ...this.usage.boons},
      dc,
      ability: this.usage.bonuses.ability,
      skill: this.usage.bonuses.skill,
      enchantment: this.usage.bonuses.enchantment
    };
    this.actor.callActorHooks("prepareStandardCheck", rollData);
    const roll = await new crucible.api.dice.StandardCheck(rollData).evaluate();
    if ( roll ) this.recordEvent({type: "check", target, roll});
  },
  async confirm(reverse) {
    const targetEvents = [...this.eventsByActor].find(([actor]) => actor !== this.actor)?.[1];
    if ( !targetEvents ) return;
    const isSuccess = targetEvents.roll[0]?.roll.isSuccess;
    if ( !isSuccess ) return;
    // TODO: Fetch this ID from action instead of message flag
    await interruptAction(this, this.message?.getFlag("crucible", "targetMessageId"), {reverse});
  }
};

/* -------------------------------------------- */

HOOKS.coveringFire = {
  _isSpell(action) {
    return action.tags.has("composed") || action.tags.has("iconicSpell");
  },
  canUse() {
    if ( this.actor.system.status.coveringFire ) {
      throw new Error(_loc("ACTION.WARNINGS.OncePerRound", {action: this.name}));
    }
  },
  prepare() {
    this.usage.actorStatus.coveringFire = true;
  },
  acquireTargets(targets) {
    const targetAction = ChatMessage.implementation.getLastAction();
    const enemy = targetAction?.actor;
    let triggered = false;
    let isSpell = false;
    if ( enemy && (enemy !== this.actor) ) {
      isSpell = HOOKS.coveringFire._isSpell(targetAction);
      if ( isSpell ) triggered = !targetAction.message.flags.crucible.confirmed;
      else triggered = Array.from(targetAction.eventsByTarget.keys()).some(a => a !== enemy);
    }
    this.usage.spellMessageId = (triggered && isSpell) ? targetAction.message.id : undefined;
    for ( const target of targets ) {
      if ( !triggered ) target.error ??= _loc("ACTION.WARNINGS.CannotUse", {name: this.actor.name, action: this.name});
      else if ( target.actor !== enemy ) target.error ??= _loc("ACTION.WARNINGS.MustTargetTarget", {action: this.name});
    }
  },
  preActivate() {
    if ( this.usage.spellMessageId ) this.metadata.spellMessageId = this.usage.spellMessageId;
  },
  async confirm(reverse) {
    if ( !this.metadata.spellMessageId ) return;
    const targetEvents = [...this.eventsByActor].find(([actor]) => actor !== this.actor)?.[1];
    if ( targetEvents?.isCriticalSuccess ) await interruptAction(this, this.metadata.spellMessageId, {reverse});
  }
};

/* -------------------------------------------- */

HOOKS.crushingLeap = {
  initialize() {
    // Generic attack scaling on the leaper's greater physical ability, dealing Bludgeoning to Health
    this.usage.bonuses.ability = this.actor.getAbilityBonus(["strength", "toughness"], {type: "best"});
    this.usage.damageType = "bludgeoning";
    this.usage.resource = "health";
  },
  prepare() {
    // The crash extends outward from the leaper's footprint: half its base size plus a fixed margin
    this.target.size = Math.ceil(this.actor.size / 2) + 5;
  },
  async preActivate() {
    // Leap to the placed blast center; the recorded movement event is what enacts the relocation at confirm
    const center = this.region?.shapes[0];
    if ( !this.token || !center ) return;
    const gridSize = canvas.grid.size;
    const waypoint = {
      x: center.x - ((this.token.width * gridSize) / 2),
      y: center.y - ((this.token.height * gridSize) / 2),
      action: "jump"
    };
    const plan = await crucible.api.canvas.movement.createMovementPlan(this.token, [waypoint],
      {constrainOptions: {crucible: {movementStrength: SYSTEM.ACTOR.MOVEMENT_STRENGTHS.POWERFUL}}});
    if ( !plan ) return;
    plan.cost = 0;
    const {x, y, elevation} = plan.origin;
    this.recordEvent({type: "movement", target: this.actor, movement: {id: plan.id, origin: {x, y, elevation}}});
  }
};

/* -------------------------------------------- */

HOOKS.deadeyeAim = {
  canUse() {
    if ( !this.actor.equipment.weapons.ranged ) throw new Error(_loc("ACTION.WARNINGS.RequiresRanged"));
  }
};

/* -------------------------------------------- */

HOOKS.deadeyeShot = {
  _effectId: index => SYSTEM.EFFECTS.getEffectId("deadeyeAim", {suffix: String(index)}),
  canUse() {
    const aim = this.actor.effects.get(HOOKS.deadeyeShot._effectId(0));
    if ( !aim || aim.system.suppression?.maintenance || this.actor.status.hasMoved ) return false;
    const {combat, round} = aim.start ?? {}; // Next round required
    if ( combat && (combat.id === game.combat?.id) && (round === game.combat.round) ) return false;
  },
  acquireTargets(targets) {
    const sightsId = HOOKS.deadeyeShot._effectId(1);
    for ( const target of targets ) {
      if ( target.actor?.effects.get(sightsId)?.origin === this.actor.uuid ) continue;
      target.error ??= _loc("ACTION.WARNINGS.InvalidTargetScope", {action: this.name});
    }
  },
  postActivate() {
    this.recordEvent({type: "effect", target: this.actor,
      effects: [{_id: HOOKS.deadeyeShot._effectId(0), _action: "delete"}]});
    for ( const target of this.targets.keys() ) {
      this.recordEvent({type: "effect", target, effects: [{_id: HOOKS.deadeyeShot._effectId(1), _action: "delete"}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.decisiveAction = {
  postActivate() {
    const amount = Math.ceil(this.actor.abilities.intellect.value / 2);
    const activation = this.events.find(e => e.type === "activation");
    if ( activation ) activation.resources.push({resource: "action", delta: amount});
  }
};

/* -------------------------------------------- */

HOOKS.defensiveRoll = {
  prepare() {
    this.range.maximum = this.actor.system.movement.size;
  },
  canUse() {
    _canUsePostDefend(this, {requiredResult: crucible.api.dice.AttackRoll.RESULT_TYPES.DODGE});
  }
};

/* -------------------------------------------- */

HOOKS.delay = {
  canUse() {
    if ( game.combat?.combatant?.actor !== this.actor ) {
      throw new Error(_loc("ACTION.WARNINGS.NotYourTurn", {action: this.name}));
    }
    if ( this.actor.flags.crucible?.delay ) {
      throw new Error(_loc("ACTIONS.Delay.AlreadyDelayed"));
    }
  },
  async preActivate() {
    const maximum = game.combat.combatant.initiative - 1;
    const hint = await CONFIG.ux.TextEditor.enrichHTML(_loc("ACTION.DelayHint", {maximum}));
    const response = await foundry.applications.api.DialogV2.prompt({
      window: { title: "ACTION.DelayTitle" },
      content: `<form class="delay-turn" autocomplete="off">
            <div class="form-group">
                <label>${_loc("ACTION.DelayLabel")}</label>
                <input name="initiative" type="number" min="1" value="${maximum - 1}" max="${maximum}" step="1">
                <p class="hint">${hint}</p>
            </div>
        </form>`,
      ok: {
        label: this.name,
        callback: (event, button, dialog) => button.form.elements.initiative.valueAsNumber
      },
      rejectClose: false
    });
    if ( response ) this.metadata.initiativeDelay = response;
  },
  async confirm() {
    const initiative = this.metadata.initiativeDelay;
    if ( !Number.isInteger(initiative) ) throw new Error("Delay action requires an integer initiativeDelay value");
    return this.actor.delay(initiative);
  }
};

/* -------------------------------------------- */

HOOKS.distract = {
  postActivate() {
    for ( const event of this.events ) {
      if ( !event.roll?.isSuccess ) continue;
      event.roll.data.damage.multiplier = 0;
      event.roll.data.damage.base = event.roll.data.damage.total = 1;
      event.roll.data.damage.resource = "focus";
    }
  }
};

/* -------------------------------------------- */

HOOKS.electrochargeAmpoule = {
  prepare() {
    this.target.size = {shoddy: 3, standard: 4, fine: 6, superior: 8, masterwork: 10}[this.item.system.quality];
  }
};

/* -------------------------------------------- */

HOOKS.evasiveShot = {
  prepare() {
    this.range.maximum = Math.round(this.actor.system.movement.stride / 2);
    this.cost.action = 0;
    this.usage.freeMove = false;
    this.usage.movement.measureOptions = {
      overrideCost: 0
    };
  },
  canUse() {
    const lastAction = this.actor.lastConfirmedAction;
    if ( !lastAction?.target.isAttack || (lastAction.range.category !== "ranged") || !lastAction.tags.has("strike") ) {
      throw new Error(_loc("ACTION.WARNINGS.MustFollowRanged", {action: this.name}));
    }
  },
  postActivate() {
    delete this.selfEvents.actorUpdate.actorUpdates.system.status.hasMoved;
  }
};

/* -------------------------------------------- */

HOOKS.estocade = {
  acquireTargets(targets) {
    for ( const t of targets ) {
      const a = t.actor;
      if ( !a ) continue;
      const opened = ["exposed", "prone", "slowed", "staggered", "paralyzed"].some(s => a.statuses.has(s))
        || !!a.equipment.weapons.dropped?.mainhand;
      if ( !opened ) t.error ??= _loc("ACTIONS.Estocade.RequiresOpening");
    }
  }
};

/* -------------------------------------------- */

HOOKS.escape = {
  suppressFromSheet: true,
  _recordEscape(action, target, effect) {
    action.recordEvent({type: "effect", target, effects: [effect.planStatusRemoval("restrained")]});
    const grapple = HOOKS.grapple; // End a symmetric grapple
    const pairedId = {
      [grapple._GRAPPLED_EFFECT_ID]: grapple._GRAPPLING_EFFECT_ID,
      [grapple._GRAPPLING_EFFECT_ID]: grapple._GRAPPLED_EFFECT_ID
    }[effect.id];
    if ( !pairedId ) return;
    const partner = effect.origin ? fromUuidSync(effect.origin) : null;
    if ( partner?.effects.has(pairedId) ) {
      action.recordEvent({type: "effect", target: partner, effects: [{_id: pairedId, _action: "delete"}]});
    }
  },
  _restraints(actor) {
    const restraints = [];
    for ( const effect of actor.effects ) {
      if ( effect.statuses.has("restrained") && Number.isFinite(effect.system.dc) ) restraints.push(effect);
    }
    return restraints;
  },
  canUse() {
    if ( !HOOKS.escape._restraints(this.actor).length ) return false;
  },
  prepare() {
    const restraints = HOOKS.escape._restraints(this.actor);
    if ( restraints.length ) this.usage.dc = Math.min(...restraints.map(e => e.system.dc));
  },
  roll(target) {
    const check = this.events.find(e => (e.type === "check") && (e.target === target));
    if ( !check?.roll ) return;
    for ( const effect of HOOKS.escape._restraints(target) ) {
      if ( check.roll.total > effect.system.dc ) HOOKS.escape._recordEscape(this, target, effect);
    }
  }
};

/* -------------------------------------------- */

HOOKS.exploitOpening = {
  acquireTargets(targets) {
    const companion = fromUuidSync(this.actor.getFlag("crucible", "beastmasterCompanion"));
    for ( const target of targets ) {
      const engaged = target.token?.object?.engagement.enemies ?? new Set();
      if ( !engaged.some(t => t.actor === companion) ) {
        target.error ??= _loc("ACTIONS.Beastmaster.NotEngagedByCompanion");
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.fall = {
  suppressFromSheet: true,
  canUse() {
    if ( !this.actor.statuses.has("falling") ) return false;
    if ( Number.isFinite(this.usage.fallDistance) && (this.usage.fallDistance <= 0) ) return false;
  },
  prepare() {
    this.usage.damageType = "bludgeoning";
  },
  // Find where the token falls to, prior to the action use dialog
  acquireTargets(targets) {
    const surface = this.token?._findSupportingSurface();
    const distance = surface ? (this.token._source.elevation - surface.elevation) : 0;
    this.usage.fall = {distance, elevation: surface?.elevation, level: surface?.level?.id,
      depth: surface?.fluid?.depth ?? null};
    if ( distance > 0 ) this.name = _loc("ACTION.DEFAULT_ACTIONS.Fall.NameDistance", {distance});
  },
  // Apply the rules of the fall, prior to the action use dialog
  configure() {
    const fall = this.usage.fall;
    if ( !(fall?.distance > 0) ) return;

    // Water reduction
    let severity = fall.distance;
    if ( severity <= 30 ) {
      if ( fall.depth >= 5 ) severity = 0;
    }
    else if ( fall.depth >= 10 ) severity = Math.max(severity - 100, 0);
    const height = this.token.depth * this.token.parent.grid.distance;
    fall.swim = (fall.depth !== null) && (fall.depth > height);
    fall.priorAction = this.token._source.movementAction ?? null;
    this.usage.danger = this.usage.bonuses.ability = severity;

    // Short Falls: harmless for 10ft and below, otherwise Reflex defense
    if ( severity <= 30 ) {
      this.usage.defenseType = "reflex";
      if ( severity <= 10 ) {
        this.tags.delete("hazard");
        this.tags.add("harmless");
      } else {
        this.tags.add("reflex");
      }
    }

    // Long Falls: Fortitude defense and severe damage
    else {
      this.usage.defenseType = "fortitude";
      this.tags.add("fortitude");
      this.tags.add("severe");
    }
  },
  async confirm(reverse) {
    const {swim, priorAction=null} = this.usage.fall ?? {};
    if ( swim && this.token ) await this.token.update({movementAction: reverse ? priorAction : "swim"});
  },
  async postActivate() {
    const {distance, elevation, level} = this.usage.fall;
    if ( !distance ) return;
    const waypoint = {action: "fall", elevation};
    if ( level && (level !== this.token._source.level) ) waypoint.level = level;
    const movement = await crucible.api.canvas.movement.createMovementPlan(this.token, [waypoint], {animate: false});
    if ( !movement ) return;
    Object.defineProperty(this, "movement", { value: movement, configurable: true });
    const {origin} = movement;
    this.recordEvent({type: "movement", target: this.actor,
      movement: {id: movement.id, origin: {x: origin.x, y: origin.y, elevation: origin.elevation}}});
  },
  configureVFX(vfxConfig) {
    return crucible.api.canvas.vfx.landing.configureLandingVFXEffect(this) ?? vfxConfig;
  },
  finalizeVFX(vfxEffect, references) {
    crucible.api.canvas.vfx.landing.finalizeLandingVFXEffect(this, vfxEffect, references);
  }
};

/* -------------------------------------------- */

HOOKS.fallGlide = {
  suppressFromSheet: true,
  canUse() {
    if ( !this.actor.statuses.has("falling") ) return false;
  },
  acquireTargets(targets) {
    if ( !this.movement ) return;
    const origin = this.movement.origin?.elevation ?? 0;
    const end = this.movement.waypoints?.at(-1)?.elevation ?? origin;
    if ( end >= origin ) for ( const t of targets ) t.error = _loc("ACTIONS.Glide.MustDescend");
  }
};

/* -------------------------------------------- */

HOOKS.feintingStrike = {
  async roll(target) {
    const targetEvents = this.eventsByActor.get(target);
    if ( !targetEvents ) return;
    const deceptionEvent = targetEvents.roll.find(e => e.type === "check");
    const feintEvent = targetEvents.roll.find(e => e.type === "strike");
    if ( !(feintEvent && deceptionEvent) ) return;
    const feintIndex = this.events.indexOf(feintEvent);
    const deceptionIndex = this.events.indexOf(deceptionEvent);

    // Remove the deception roll's damage
    const deception = deceptionEvent?.roll;
    if ( deception?.hasDamage ) deception.data.damage.total = 0;

    // Follow-up offhand attack with bonuses if deception succeeded
    const offhand = this.actor.equipment.weapons.offhand;
    const options = {defenseType: "physical", strike: this.usage.strikes.indexOf(offhand)};
    if ( deception?.isSuccess ) {
      options.boons = {feintingStrike: {label: this.name, number: 2}};
      options.damageBonus = 6;
    }
    const roll = await this.actor.weaponAttack(this, offhand, target, options);
    const weapon = offhand.snapshot();
    const strike = this.recordEvent({type: "strike", target, roll, weapon}, {temporary: true});

    // Reorder event stream chronology so that the offhand strike immediately follows the deception event
    const first = Math.min(feintIndex, deceptionIndex);
    const second = Math.max(feintIndex, deceptionIndex);
    this.events[first] = deceptionEvent;
    this.events[second] = strike;
    this._eventsDirty = true;
  },
  configureVFX() {
    const deception = this.events.find(e => (e.type === "check") && !e.negated);
    const mainhand = this.actor.equipment.weapons.mainhand;
    if ( !deception || !mainhand ) return;
    const {DODGE, MISS} = crucible.api.dice.AttackRoll.RESULT_TYPES; // Dodge if deceived, miss if not
    const result = deception.roll.isSuccess ? DODGE : MISS;
    const display = new Map([[deception, {weapon: mainhand, result}]]);
    return crucible.api.canvas.vfx.strikes.configureStrikeVFXEffect(this, null, {display});
  }
};

/* -------------------------------------------- */

HOOKS.ferociousLeap = {
  prepare() {
    Object.assign(this.usage.movement, {
      action: "jump",
      strength: SYSTEM.ACTOR.MOVEMENT_STRENGTHS.POWERFUL,
      targeting: "destination" // Strike only creatures where you land
    });
  }
};

/* -------------------------------------------- */

HOOKS.fieldStudy = {
  async preActivate() {
    const choices = Object.fromEntries(Object.entries(crucible.CONFIG.knowledge)
      .map(([k, v]) => [k, _loc(v.label)]));
    const field = new foundry.data.fields.StringField({
      required: true, blank: false, choices, label: _loc("ACTIONS.FieldStudy.Label")
    });
    const content = field.toFormGroup({}, {name: "knowledge"}).outerHTML;
    const knowledge = await foundry.applications.api.DialogV2.prompt({
      window: {title: "ACTIONS.FieldStudy.Title"},
      content,
      ok: {label: this.name, callback: (event, button) => button.form.elements.knowledge.value},
      rejectClose: false
    });
    if ( !knowledge ) throw new Error(_loc("ACTIONS.FieldStudy.Required"));
    this.metadata.knowledge = knowledge;
  },
  postActivate() {
    const k = this.metadata.knowledge;
    if ( !k ) return;
    const {effect} = this.selfEvents?.getPrimaryEffect() ?? {};
    if ( !effect ) return;

    const id = SYSTEM.EFFECTS.getEffectId("Field Study");

    // Update an existing study in place so it can be reversed via snapshotting
    // Reset start time to now; updates don't receive a new start time automatically
    if ( this.actor.effects.has(id) ) {
      effect._action = "update";
      effect.start = CONFIG.ActiveEffect.documentClass.getEffectStart();
    }

    // Encode the chosen Knowledge as add-changes; a single fixed id means a new study replaces the previous one
    effect._id = id;
    effect.name = formatEffectName(_loc("ACTIONS.FieldStudy.Effect"), _loc(crucible.CONFIG.knowledge[k].label));
    effect.system.changes = [
      {key: "system.details.background.knowledge", type: "add", value: k},
      {key: "system.details.knowledge", type: "add", value: k}
    ];
  }
};

/* -------------------------------------------- */

HOOKS.flankingManeuver = {
  acquireTargets(targets) {
    const master = fromUuidSync(this.actor.getFlag("crucible", "beastmasterSource"));
    for ( const target of targets ) {
      const engaged = target.token?.object?.engagement.enemies ?? new Set();
      if ( !engaged.some(t => t.actor === master) ) {
        target.error ??= _loc("ACTIONS.FlankingManeuver.NotEngaged");
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.flashBrilliance = {
  prepare() {
    // Can be used once per rest outside of combat
    if ( !this.actor.inCombat && !this.actor.flags.crucible?.flashOfBrillianceRested ) {
      this.cost.heroism = 0;
      this.usage.actorFlags.flashOfBrillianceRested = true;
    }
  },
  postActivate() {
    const {effect} = this.selfEvents?.getPrimaryEffect() ?? {};
    if ( !effect ) return;

    // Grant every Knowledge for the effect's duration
    const changes = [];
    for ( const k in crucible.CONFIG.knowledge ) {
      changes.push({key: "system.details.background.knowledge", type: "add", value: k});
      changes.push({key: "system.details.knowledge", type: "add", value: k});
    }
    effect.system.changes = changes;
  }
};

/* -------------------------------------------- */

HOOKS.flyingKick = {
  prepare() {
    this.range.maximum = this.actor.system.movement.stride;
  }
};

/* -------------------------------------------- */

HOOKS.frostFlask = {
  prepare() {
    this.target.size = {shoddy: 3, standard: 4, fine: 6, superior: 8, masterwork: 10}[this.item.system.quality];
  }
};

/* -------------------------------------------- */

HOOKS.fontOfLifeRegion = {
  postActivate() {
    const delta = this.actor.abilities.wisdom.value;
    for ( const [target] of this.targets ) {
      this.recordEvent({
        target,
        statusText: [{text: this.name, fillColor: SYSTEM.RESOURCES.health.color.heal.css}],
        resources: [{resource: "health", delta}]
      });
    }
  }
};

/* -------------------------------------------- */

// TODO: Mote and Wanderer flame elemental tiers do not yet exist; remap Standard quality to Sprite and Masterwork
//  quality to Visitor until those creatures are authored.
HOOKS.gemOfConjuredFlame = {
  canUse() {
    if ( this.item.system.quality === "shoddy" ) {
      throw new Error(_loc("ACTION.WARNINGS.GemConjuredFlameShoddy"));
    }
  },
  prepare() {
    const sprite = "Compendium.crucible.summons.Actor.RuNh1bFGiHKdHeKI";
    const visitor = "Compendium.crucible.summons.Actor.AlwoqQKoL1BnnZjd";
    const actorUuid = {
      standard: sprite,
      fine: sprite,
      superior: visitor,
      masterwork: visitor
    }[this.item.system.quality];
    if ( !actorUuid ) return;
    this.usage.summons = [{actorUuid, effectId: SYSTEM.EFFECTS.getEffectId(this.id)}];
  },
  postActivate() {
    const summonEvent = this.events.find(e => e.type === "summon");
    if ( !summonEvent ) return;
    summonEvent.effects.push({
      _id: summonEvent.summon.effectId,
      img: this.img,
      name: this.name,
      duration: {rounds: 6},
      system: {}
    });
  }
};

/* -------------------------------------------- */

HOOKS.getBehindMe = {
  async postActivate() {
    const selfToken = this.token?.object;
    const [target] = this.targets.keys();
    const allyToken = this.targets.get(target)?.token?.object;
    if ( !selfToken || !allyToken ) return;

    // Drag the target behind your own token - using your angle of facing. The distance clears both footprints (your
    // half-extent plus the ally's half-extent) so they end edge-adjacent rather than overlapping.
    const behind = Math.toRadians(this.token.rotation - 90);
    const selfReach = Math.max(this.token.width, this.token.height) / 2;
    const allyReach = Math.max(allyToken.document.width, allyToken.document.height) / 2;
    const dist = (selfReach + allyReach) * canvas.grid.size;
    const c = selfToken.center;
    const ray = new foundry.canvas.geometry.Ray(allyToken.center,
      {x: c.x + (Math.cos(behind) * dist), y: c.y + (Math.sin(behind) * dist)});
    const plan = await crucible.api.canvas.movement.planForcedMovement(allyToken.document, ray,
      {excludeTokens: [this.token.id]});
    if ( plan ) {
      const {x, y, elevation} = plan.origin;
      this.recordEvent({type: "movement", target, movement: {id: plan.id, origin: {x, y, elevation}}});
    }
  }
};

/* -------------------------------------------- */

HOOKS.geyserStone = {
  prepare() {
    const tiers = {shoddy: 2, standard: 3, fine: 4, superior: 6, masterwork: 8};
    this.usage.bonuses.base = tiers[this.item.system.quality];
  },
  async postActivate() {
    const shape = this.region?.shapes?.[0];
    const origin = shape ? {x: shape.x, y: shape.y} : this.token?.object?.center;
    if ( !origin ) return;
    for ( const [target, events] of this.eventsByTarget ) {
      if ( events.isSuccess ) await recordPushMovement(this, target, origin, 15);
    }
  }
};

/* -------------------------------------------- */

HOOKS.grapple = {
  _GRAPPLED_EFFECT_ID: "grappled00000000",
  _GRAPPLING_EFFECT_ID: "grappling0000000",
  _canGrapple(actor, target) {
    return (actor.size + actor.system.movement.grappleBonus) >= (target.size + target.system.movement.grappleBonus);
  },
  prepare() {
    for ( const effect of this.effects ) {
      if ( effect.scope === SYSTEM.ACTION.TARGET_SCOPES.SELF ) {
        effect._id = HOOKS.grapple._GRAPPLING_EFFECT_ID;
        effect.system.maintenance = {hands: 1}; // Maintaining the grapple occupies one of the aggressor's hands
        effect.system.properties = Array.from(new Set(effect.system.properties).add("maintained"));
      }
      else effect._id = HOOKS.grapple._GRAPPLED_EFFECT_ID;
    }
  },
  acquireTargets(targets) {
    const grappling = this.actor.effects.get(HOOKS.grapple._GRAPPLING_EFFECT_ID);
    for ( const target of targets ) {
      const grappled = target.actor.effects.get(HOOKS.grapple._GRAPPLED_EFFECT_ID);
      const grappledByMe = grappled?.origin === this.actor.uuid;
      if ( grappled && !grappledByMe ) {
        target.error ??= _loc("ACTIONS.Grapple.AlreadyGrappled", {name: target.actor.name});
        continue;
      }
      if ( grappling && !grappledByMe ) {
        target.error ??= _loc("ACTIONS.Grapple.AlreadyGrappling");
        continue;
      }
      if ( !HOOKS.grapple._canGrapple(this.actor, target.actor) ) {
        target.error ??= _loc("ACTION.WARNINGS.TargetTooLarge", {target: target.actor.name, action: this.name});
      }
    }
  },
  postActivate() {
    const captive = this.targets.keys().next().value;
    if ( !captive ) return;
    for ( const event of this.events ) {
      const grappling = event.effects.find(e => e._id === HOOKS.grapple._GRAPPLING_EFFECT_ID);
      if ( grappling ) {
        grappling.origin = captive.uuid;
        grappling.system.effects = [`${captive.uuid}.ActiveEffect.${HOOKS.grapple._GRAPPLED_EFFECT_ID}`];
        return;
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.healingElixir = {
  postActivate() {
    const quality = this.usage.consumable.config.quality;
    let amount = 6;
    for ( let i = 1; i <= (quality.bonus + 1); i++ ) amount *= 2;
    for ( const [target] of this.targets ) {
      this.recordEvent({target, resources: [{resource: "health", delta: amount}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.healingTonic = {
  postActivate() {
    const quality = this.usage.consumable.config.quality;
    let amount = 2;
    for ( let i = 1; i <= (quality.bonus + 1); i++ ) amount *= 2;
    for ( const [_target, events] of this.eventsByTarget ) {
      const {event, effect} = events.getPrimaryEffect();
      if ( !effect ) continue;
      effect._id = SYSTEM.EFFECTS.getEffectId(this.id);
      effect.system.dot = [{amount, resource: "health", restoration: true}];
      event.resources.push({resource: "health", delta: amount});
    }
  }
};

/* -------------------------------------------- */

HOOKS.healersVigil = {
  prepare() {
    this.usage.defenseType = "wounds";
  },
  postActivate() {
    const wisdom = this.actor.system.abilities.wisdom.value;
    for ( const [target, events] of this.eventsByTarget ) {
      if ( !events.isSuccess ) continue;
      const amount = events.isCriticalSuccess ? wisdom : Math.ceil(wisdom / 2);
      this.recordEvent({target, resources: [{resource: "wounds", delta: -amount}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.horrificCritical = {
  canUse() {
    const lastAction = this.actor.lastConfirmedAction;
    if ( !lastAction?.target.isAttack || (lastAction.range.category !== "melee")
      || !lastAction.events.some(e => (e.type === "strike") && e.isCriticalSuccess) ) {
      throw new Error(_loc("ACTION.WARNINGS.LastNotMeleeCrit", {action: this.name}));
    }
  }
};

/* -------------------------------------------- */

HOOKS.imbueAffix = {
  async preActivate() {
    const fields = foundry.data.fields;
    const itemField = new fields.DocumentUUIDField({type: "Item", required: true, blank: false,
      label: _loc("ACTIONS.ImbueAffix.ItemLabel")});
    const affixField = new fields.DocumentUUIDField({type: "ActiveEffect", required: true, blank: false,
      label: _loc("ACTIONS.ImbueAffix.AffixLabel")});
    const content = document.createElement("div");
    content.append(
      itemField.toFormGroup({}, {name: "itemUuid"}),
      affixField.toFormGroup({}, {name: "affixUuid"})
    );
    const data = await foundry.applications.api.DialogV2.prompt({
      window: {title: _loc("ACTIONS.ImbueAffix.Title"), icon: "fa-solid fa-wand-magic-sparkles"},
      content,
      ok: {label: this.name,
        callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object},
      rejectClose: false
    });
    if ( !data?.itemUuid || !data?.affixUuid ) throw new Error(_loc("ACTIONS.ImbueAffix.Required"));

    // Validate the dropped item is an affixable physical item that this actor owns
    const item = await fromUuid(data.itemUuid);
    if ( (item?.actor !== this.actor) || !SYSTEM.ITEM.AFFIXABLE_ITEM_TYPES.has(item.type) ) {
      throw new Error(_loc("ACTIONS.ImbueAffix.InvalidItem"));
    }

    // Validate the dropped affix can be applied at Tier 1 to this item type
    const affix = await fromUuid(data.affixUuid);
    if ( affix?.type !== "affix" ) throw new Error(_loc("ACTIONS.ImbueAffix.InvalidAffix"));
    if ( affix.system.tier.min > 1 ) throw new Error(_loc("ACTIONS.ImbueAffix.TierTooHigh"));
    if ( !affix.system.allowsItem(item) ) {
      throw new Error(_loc("ACTIONS.ImbueAffix.Incompatible"));
    }

    // The item must have an open affix slot in the chosen affix's prefix/suffix category
    if ( !(item.system.affixCapacity?.[affix.system.affixType]?.available >= 1) ) {
      throw new Error(_loc("ACTIONS.ImbueAffix.NoCapacity"));
    }
    this.metadata.imbue = {itemUuid: item.uuid, affixUuid: affix.uuid};
  },
  async confirm(reverse) {
    const imbue = this.metadata.imbue;
    if ( !imbue ) return;

    // A single imbue persists at a time; clear any prior imbued affix across the actor's items
    for ( const item of this.actor.items ) {
      const prior = item.effects.find(e => e.getFlag("crucible", "imbued"));
      if ( prior ) await item.deleteEmbeddedDocuments("ActiveEffect", [prior.id]);
    }
    if ( reverse ) return;

    // Inscribe the chosen affix onto the target item at Tier 1
    const item = await fromUuid(imbue.itemUuid);
    const affix = await fromUuid(imbue.affixUuid);
    if ( !item || !affix ) return;
    const ae = affix.toObject();
    delete ae._id;
    ae.system.tier.value = 1;
    foundry.utils.setProperty(ae, "flags.crucible.imbued", true);
    await item.createEmbeddedDocuments("ActiveEffect", [ae]);
  }
};

/* -------------------------------------------- */

HOOKS.inspireHeroism = {
  preActivate() {
    const effect = this.effects[0];
    effect.system.changes ||= [];
    effect.system.changes.push(
      {key: "system.rollBonuses.boons.inspireHeroism.number", type: "override", value: 1},
      {key: "system.rollBonuses.boons.inspireHeroism.label", type: "override", value: this.name}
    );
  }
};

/* -------------------------------------------- */

HOOKS.interact = {
  prepare() {
    if ( this.cost.action && this.actor.system.hasFreeMove ) {
      this.cost.action -= 1;
      this.usage.actorStatus.hasMoved = true;
    }
  },
  async confirm(reverse) {
    const {uuid, changes, prior} = this.metadata.interaction ?? {};
    const doc = uuid ? await fromUuid(uuid) : null;
    if ( !doc ) return;

    // If a roll was involved and failed, make no changes
    if ( this.selfEvents?.hasRoll && !this.selfEvents.isSuccess ) return;

    // Apply the change only while the document remains in the state this interaction expects to transition from
    const [from, to] = reverse ? [changes, prior] : [prior, changes];
    if ( Object.entries(from).every(([k, v]) => foundry.utils.getProperty(doc, k) === v) ) await doc.update(to);
  }
};

/* -------------------------------------------- */

HOOKS.intuitWeakness = {
  configure() {
    const target = this.targets.values().next().value?.actor;
    if ( !target ) return;
    const targetCategory = SYSTEM.ACTOR.CREATURE_CATEGORIES[target.system.details.taxonomy?.category];
    if ( !targetCategory ) return;
    const {skill, knowledge} = targetCategory;
    SYSTEM.ACTION.TAGS[skill]?.initialize.call(this);
    this.usage.dc = SYSTEM.PASSIVE_BASE + target.level;
    if ( this.actor.hasKnowledge(knowledge) ) {
      const knowledgeLabel = crucible.CONFIG.knowledge[knowledge].label;
      this.usage.boons.intuitWeakness = {label: _loc("ACTOR.KnowledgeSpecific", {knowledge: knowledgeLabel}), number: 2};
    }
  },
  async roll(target) {
    const skill = this.usage.skillId;
    if ( !skill ) return;
    await SYSTEM.ACTION.TAGS[skill]?.roll.call(this, target);
  }
};

/* -------------------------------------------- */

HOOKS.knockoutBlow = {
  prepare() {
    this.usage.boons.knockoutBlow = {label: this.name, number: SYSTEM.DICE.MAX_BOONS};
  },
  acquireTargets(targets) {
    for ( const target of targets ) {
      if ( target.actor?.statuses.has("unaware") ) continue;
      target.error ??= _loc("ACTION.WARNINGS.InvalidTargetScope", {action: this.name});
    }
  },
  roll(target) {
    const {value, max} = target.system.resources.health;
    for ( const event of this.events ) {
      if ( (event.target !== target) || !event.roll ) continue;
      const total = event.roll.data.damage?.total ?? 0;
      event.roll.data.knockout = event.roll.hasDamage && ((value - total) <= (max / 2));
    }
  },
  postActivate() {
    const effectId = SYSTEM.EFFECTS.getEffectId(this.id);
    const knockedOut = new Set(this.events.filter(e => e.roll?.data.knockout).map(e => e.target));
    for ( const event of this.events ) {
      if ( knockedOut.has(event.target) ) continue;
      event.effects.findSplice(e => e._id === effectId);
    }
  }
};

/* -------------------------------------------- */

HOOKS.laughingMatter = {
  postActivate() {
    for ( const [_target, events] of this.eventsByTarget ) {
      const {effect} = events.getPrimaryEffect();
      if ( !effect ) continue;
      effect.system.changes ||= [];
      effect.system.changes.push(
        {key: "system.rollBonuses.banes.laughingMatter.number", type: "override", value: 1},
        {key: "system.rollBonuses.banes.laughingMatter.label", type: "override", value: this.name}
      );
    }
  }
};

/* -------------------------------------------- */

HOOKS.lastStand = {
  prepare() {
    this.usage.hasDice = false;
  },
  postActivate() {
    const selfEvents = this.selfEvents;
    const health = this.actor.abilities.toughness.value * 2;
    const activation = selfEvents?.activation;
    if ( activation ) activation.resources.push({resource: "health", delta: health});
    const {effect} = selfEvents?.getPrimaryEffect() ?? {};
    if ( !effect ) return;
    effect.system.changes ||= [];
    effect.system.changes.push({key: "system.defenses.wounds.bonus", type: "subtract", value: 2});
  }
};

/* -------------------------------------------- */

HOOKS.lifebloom = {
  prepare() {
    this.usage.hasDice = false;
  }
};

HOOKS.lifebloomRegion = {
  postActivate() {
    const delta = this.actor.system.abilities.wisdom.value;
    for ( const [target] of this.targets ) {
      this.recordEvent({
        target,
        statusText: [{text: this.name, fillColor: SYSTEM.ABILITIES.wisdom.color.css}],
        resources: [{resource: "health", delta}, {resource: "morale", delta}]
      });
    }
  }
};

/* -------------------------------------------- */

HOOKS.executionersStrike = {
  prepare() {
    const weapon = this.actor.equipment.weapons.mainhand;
    const bleeding = SYSTEM.EFFECTS.bleeding(this.actor, {
      ability: "strength",
      damageType: weapon.system.damageType
    });
    this.effects[0] = foundry.utils.mergeObject(bleeding, this.effects[0]);
  },
  preActivate() {
    const target = this.targets.keys().next().value;
    const {health} = target.resources;
    if ( health.value < (health.max / 2) ) return;
    this.effects = [];
    this.tags.delete("deadly");
    this.usage.bonuses.multiplier -= 1;
  }
};

/* -------------------------------------------- */

HOOKS.extollDeeds = {
  postActivate() {
    const morale = Math.ceil(this.actor.system.abilities.presence.value / 2);
    for ( const [target] of this.targets ) {
      this.recordEvent({target, resources: [{resource: "morale", delta: morale}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.gallowsHumor = {
  postActivate() {
    const morale = Math.ceil(this.actor.system.abilities.presence.value / 2);
    for ( const [target] of this.targets ) {
      this.recordEvent({target, resources: [{resource: "morale", delta: morale}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.headbutt = {
  initialize() {
    const cls = getDocumentClass("Item");
    const weaponData = foundry.utils.deepClone(SYSTEM.WEAPON.UNARMED_DATA);
    weaponData.name = this.name;
    const weapon = new cls(weaponData, {parent: this.actor});
    weapon.system.prepareEquippedData();
    this.usage.weapon = weapon;
  },
  prepare() {
    foundry.utils.mergeObject(this.usage.context, {
      type: "weapons",
      label: "Weapon Tags",
      icon: "fa-solid fa-swords",
      hasDice: true
    });
  },
  preActivate() {
    for ( const [target] of this.targets ) {
      const ac = this.actor.combatant;
      const tc = target.combatant;
      if ( ac?.initiative > tc?.initiative ) {
        this.usage.boons[this.id] = {label: this.name, number: 1};
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.hamstring = {
  canUse() {
    const mh = this.actor.equipment.weapons.mainhand;
    const oh = this.actor.equipment.weapons.offhand;
    if ( ![mh.system.damageType, oh?.system.damageType].includes("slashing") ) {
      throw new Error(_loc("ACTION.WARNINGS.RequiresSlashingMelee", {action: this.name}));
    }
  },
  preActivate() {
    if ( this.usage.weapon.system.damageType !== "slashing" ) {
      throw new Error(_loc("ACTION.WARNINGS.RequiresSlashingMelee", {action: this.name}));
    }
  }
};

/* -------------------------------------------- */

/**
 * The ActiveEffect ids which represent concealment, resolved lazily because SYSTEM initializes after this module.
 * @returns {string[]}
 */
function _concealmentEffectIds() {
  return ["hide", "sneak"].map(id => SYSTEM.EFFECTS.getEffectId(id));
}

/* -------------------------------------------- */

/**
 * Stamp the Stealth result onto the concealment effect so a later Search can be resolved against it.
 * @param {CrucibleAction} action
 */
function _recordConcealmentDC(action) {
  const totals = [];
  for ( const event of action.events ) {
    if ( (event.type === "check") && Number.isFinite(event.roll?.total) ) totals.push(event.roll.total);
  }
  const dc = totals.length ? Math.min(...totals) : action.actor.skills.stealth.passive;
  for ( const event of action.events ) {
    for ( const effect of event.effects ?? [] ) {
      effect.system ??= {};
      effect.system.dc = dc;
      effect.system.properties = Array.from(new Set(effect.system.properties).add("removable"));
      effect.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS;
    }
  }
}

/* -------------------------------------------- */

HOOKS.hide = {
  canUse() {
    const token = this.actor.getActiveTokens()[0];
    if ( token?.engagement?.enemies.size ) throw new Error(_loc("ACTION.WARNINGS.CannotHideEngaged"));
  },
  postActivate() {
    _recordConcealmentDC(this);
  },
  prepare() {
    const token = this.actor.getActiveTokens(true)[0]?.document;
    if ( !token ) return;

    const observers = crucible.api.canvas.grid.getTokensInRange(token, this.range.maximum ?? 30, {disposition: "enemy"});
    const actors = observers.map(t => t.token.actor).filter(a => a);

    // With nobody positioned to notice you there is nothing to beat, so concealment is automatic
    if ( !actors.length ) {
      this.usage.forcedTargets = [];
      this.usage.hasDice = false;
      return;
    }

    // Otherwise one check is made against the most perceptive observer, and every further observer imposes a Bane
    actors.sort((a, b) => b.skills.awareness.passive - a.skills.awareness.passive);
    this.usage.forcedTargets = [actors[0]];
    if ( actors.length > 1 ) {
      this.usage.banes.observers = {label: _loc("ACTION.WARNINGS.HideObservers"), number: actors.length - 1};
    }
  }
};

/* -------------------------------------------- */

HOOKS.hobbleStakesTrigger = {
  _MINIMUM_SIZE: 6,
  acquireTargets(targets) {
    for ( const t of targets ) {
      if ( !t.actor || (t.actor.size >= HOOKS.hobbleStakesTrigger._MINIMUM_SIZE) ) continue;
      t.error ??= _loc("ACTION.WARNINGS.TargetTooSmall", {target: t.actor.name, action: this.name});
    }
  },
  preActivate() {
    const tiers = {shoddy: 1, standard: 2, fine: 3, superior: 4, masterwork: 6};
    const n = tiers[this.item.system.quality];
    const stakes = this.effects[0];
    stakes.duration = {value: n, units: "rounds", expiry: "turnStart"};
    stakes.system.dot = [{amount: n, damageType: "piercing", resource: "health"}];
  }
};

/* -------------------------------------------- */

HOOKS.intercept = {
  prepare() {
    if ( this.actor ) {
      this.range.maximum = this.actor.system.movement.stride;
    }
  }
};

/* -------------------------------------------- */

HOOKS.interpose = {
  canUse() {
    const targetAction = ChatMessage.implementation.getLastAction();
    if ( !targetAction?.tags.has("strike") ) {
      throw new Error(_loc("ACTION.WARNINGS.MustReactStrike", {action: this.name}));
    }
    const targetActors = [...targetAction.eventsByTarget.keys()];
    if ( targetActors.length !== 1 ) {
      throw new Error(_loc("ACTION.WARNINGS.MustReactSingleTarget", {action: this.name}));
    }
    const targetEvents = targetAction.eventsByTarget.get(targetActors[0]);
    const {RESULT_TYPES} = game.system.api.dice.AttackRoll;
    const wasHit = targetEvents.roll?.some(e => e.roll?.data?.result >= RESULT_TYPES.GLANCE);
    if ( !wasHit ) {
      throw new Error(_loc("ACTION.WARNINGS.MustReactHit", {action: this.name}));
    }
    this.usage.priorAction = targetAction;
  },
  acquireTargets(targets) {
    const targetAction = this.usage.priorAction;
    const [target] = [...targetAction.eventsByTarget.keys()];
    if ( targets.length && (targets[0]?.actor !== target) ) {
      targets[0].error = _loc("ACTION.WARNINGS.MustTargetTarget", {action: this.name});
    }
  },
  preActivate() {
    this.metadata.targetMessageId = this.usage.priorAction.message.id;
  },
  async confirm(reverse) {
    if ( reverse ) return HOOKS.interpose._reverse.call(this);
    const targetMessage = game.messages.get(this.metadata.targetMessageId);
    if ( targetMessage ) await HOOKS.interpose._rewrite.call(this, targetMessage);
  },
  /**
   * Rewrite the original action to target the interposing actor instead of the original ally.
   * Reverses and negates the original action, re-evaluates each strike against the interposer's defenses,
   * and posts a new confirmed chat message with the rewritten results.
   * @param {ChatMessage} targetMessage    The chat message of the original action being interposed
   * @this {CrucibleAction}
   * @internal
   */
  async _rewrite(targetMessage) {
    const CrucibleAction = this.constructor;

    // Reverse the original action, unapplying it if it was confirmed, then mark it negated (superseded by the rewrite)
    const wasConfirmed = !!targetMessage.getFlag("crucible", "confirmed");
    if ( wasConfirmed ) await CrucibleAction.confirmMessage(targetMessage, {reverse: true});
    else await targetMessage.setFlag("crucible", "reversed", true);
    const originalAction = CrucibleAction.fromChatMessage(targetMessage);
    originalAction.negate();
    await originalAction.updateMessage();

    // Clone the original for the rewrite
    const rewrittenAction = originalAction.clone({}, {message: null, lazy: true});
    const interposer = this.actor;
    rewrittenAction.targets = new Map([[interposer, {
      actor: interposer, token: this.token, name: interposer.name, uuid: interposer.uuid
    }]]);

    // Rewrite the event stream, re-evaluating strikes against the interposer's defenses
    for ( const event of originalAction.events ) {
      if ( (event.type === "strike") && event.roll ) {
        HOOKS.interpose._rewriteStrike(rewrittenAction, event, interposer);
      }
      else if ( (event.type === "activation") || (event.type === "actorUpdate") ) {
        rewrittenAction.recordEvent({type: event.type, resources: event.resources,
          actorUpdates: event.actorUpdates, itemSnapshots: event.itemSnapshots}, {start: true});
      }
      else {
        const target = (event.target === originalAction.actor) ? originalAction.actor : interposer;
        rewrittenAction.recordEvent({type: event.type, target, resources: event.resources, effects: event.effects});
      }
    }

    // Post rewritten action as confirmed
    await rewrittenAction.resolveEventStream();
    const rewrittenMessage = await rewrittenAction.toMessage({confirmed: false});
    await CrucibleAction.confirmMessage(rewrittenMessage);
    await this.message.setFlag("crucible", "rewrittenMessageId", rewrittenMessage.id);
  },
  /**
   * Re-evaluate a strike against the interposing actor's defenses and record it on the rewritten action.
   * Preserves the original roll total but recomputes the defense result and damage.
   * @param {CrucibleAction} action              The rewritten action to record events on
   * @param {CrucibleActionEvent} event          The original strike event
   * @param {CrucibleActor} interposer           The actor interposing to receive the attack
   * @internal
   */
  _rewriteStrike(action, event, interposer) {
    const CrucibleAction = crucible.api.models.CrucibleAction;
    const RESULTS = game.system.api.dice.AttackRoll.RESULT_TYPES;
    const roll = Object.create(event.roll); // Shallow copy
    roll.data = foundry.utils.deepClone(event.roll.data);

    // Re-evaluate defense with the interposer's physical defense, discarding the original defender's adjustments
    roll.data.dc = interposer.system.defenses.physical.total;
    roll.data.defenseModifiers = {};
    roll.data.result = interposer.testDefense("physical", roll);

    // Recompute damage against the interposer, or zero it if the attack does not connect against the interposer
    const dmg = roll.data.damage;
    const connected = roll.data.result >= RESULTS.GLANCE;
    if ( connected ) {
      dmg.overflow = roll.overflow;
      dmg.resistance = interposer.getResistance(dmg.resource, dmg.type, dmg.restoration);
      dmg.total = CrucibleAction.computeDamage(dmg);
    }
    else dmg.total = 0;
    const effects = connected ? event.effects : [];
    interposer.callActorHooks("receiveAttack", action, roll);
    action.recordEvent({type: "strike", target: interposer, roll, weapon: event.weapon, effects});
  },
  /**
   * Reverse a previously confirmed Interpose by reversing its rewritten action. The original action stays reversed.
   * @this {CrucibleAction}
   * @internal
   */
  async _reverse() {
    const CrucibleAction = this.constructor;
    const rewrittenMessageId = this.message?.getFlag("crucible", "rewrittenMessageId");
    const rewrittenMessage = game.messages.get(rewrittenMessageId);
    if ( rewrittenMessage?.getFlag("crucible", "confirmed") ) {
      await CrucibleAction.confirmMessage(rewrittenMessage, {reverse: true});
    }
  }
};

/* -------------------------------------------- */

HOOKS.loyalProtector = {
  acquireTargets(targets) {
    const master = fromUuidSync(this.actor.getFlag("crucible", "beastmasterSource"));
    for ( const target of targets ) {
      if ( target.actor !== master ) {
        target.error ??= _loc("ACTIONS.LoyalProtector.NotMaster");
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.maintain = {
  initialize() {
    this.usage.maintainedEffectId ??= this.actor.maintainedEffects.find(e => e.system.suppression.maintenance)?.id;
    const effect = this.actor.effects.get(this.usage.maintainedEffectId);
    this.cost.focus = effect?.system.maintenance.cost ?? 0;
    this.cost.hands = effect?.system.maintenance.hands ?? 0;
  },
  prepare() {
    const effect = this.actor.effects.get(this.usage.maintainedEffectId);
    const held = effect?.system.maintenance.hands ?? 0; // The effect's own hands remain held while due
    this.usage.availableHands = this.actor.equipment.weapons.freeHands + held;
  },
  canUse() {
    const effect = this.actor.effects.get(this.usage.maintainedEffectId);
    if ( !effect?.system.suppression?.maintenance ) {
      throw new Error(_loc("BASE_EFFECT.WARNINGS.MaintenanceNotDue", {effect: effect?.name ?? this.name}));
    }
    if ( game.combat?.combatant?.actor !== this.actor ) {
      throw new Error(_loc("BASE_EFFECT.WARNINGS.MaintainOwnTurn", {name: this.actor.name}));
    }
  },
  async postActivate() {
    const effect = this.actor.effects.get(this.usage.maintainedEffectId);
    const changes = [{_id: effect.id, _action: "update", system: {suppression: {maintenance: false}}}];

    // Once paid effects reach the Focus limit, Focus-maintained effects still due are ended
    const others = effect.system.maintenance.cost
      ? this.actor.maintainedEffects.filter(e => (e !== effect) && e.system.maintenance.cost) : [];
    const paid = others.filter(e => !e.system.suppression.maintenance).length + 1;
    const ended = (paid >= this.actor.resources.focus.maintained)
      ? others.filter(e => e.system.suppression.maintenance) : [];
    if ( ended.length ) {
      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: {title: this.name},
        content: `<p>${_loc("BASE_EFFECT.MAINTENANCE.EndConfirm", {effect: effect.name,
          effects: game.i18n.getListFormatter().format(ended.map(e => e.name))})}</p>`
      });
      if ( !confirm ) throw new Error(_loc("BASE_EFFECT.WARNINGS.MaintainedCancelled", {action: this.name}));
      for ( const e of ended ) changes.push({_id: e.id, _action: "delete"});
    }
    this.recordEvent({type: "effect", target: this.actor, effects: changes});
  }
};

/* -------------------------------------------- */

HOOKS.medicinalCompound = {
  preActivate() {
    const target = this.targets.values().next().value.actor;
    const defenses = target.system.defenses;
    this.usage.defenseType = defenses.wounds.total >= defenses.madness.total ? "wounds" : "madness";
  },
  postActivate() {
    for ( const [_target, events] of this.eventsByTarget ) {
      const rollEvent = events.roll[0];
      if ( !rollEvent?.roll.isSuccess ) continue;
      const dmg = rollEvent.roll.data.damage.total;
      rollEvent.resources.push({resource: "health", delta: dmg});
      const amount = Math.ceil(dmg / 2);
      if ( rollEvent.effects.length ) rollEvent.effects[0].system.dot = [
        {amount, resource: "health", restoration: true},
        {amount, resource: "morale", restoration: true}
      ];
    }
  }
};

/* -------------------------------------------- */

HOOKS.meditate = {
  postActivate() {
    const delta = -Math.min(1, this.actor.system.resources.madness.value);
    if ( delta ) this.selfEvents.activation.resources.push({resource: "madness", delta});
  }
};

/* -------------------------------------------- */

HOOKS.net = {
  initialize() {
    const cls = getDocumentClass("Item");
    const net = new cls({
      name: this.item?.name ?? this.name,
      type: "weapon",
      img: this.img,
      system: {category: "light1", quality: "standard", enchantment: "mundane", damageType: "bludgeoning"}
    }, {parent: this.actor});
    net.system.prepareEquippedData();
    this.usage.weapon = net;
  }
};

/* -------------------------------------------- */

HOOKS.offhandStrike = {
  canUse() {
    const lastAction = this.actor.lastConfirmedAction;
    if ( lastAction.events.find(e => e.type === "strike")?.weapon.system.slot !== SYSTEM.WEAPON.SLOTS.MAINHAND ) {
      throw new Error(_loc("ACTION.WARNINGS.MustFollowMainhandStrike", {action: this.name}));
    }
  }
};

/* -------------------------------------------- */

HOOKS.oozeMultiply = {
  postActivate() {
    const selfEvents = this.selfEvents;
    const activation = selfEvents?.activation;
    if ( activation ) activation.resources.push({resource: "health", delta: this.actor.abilities.toughness.value});
    const actorUpdateEvent = selfEvents?.actorUpdate;
    if ( actorUpdateEvent ) {
      const newSizeBonus = this.actor.system.movement.sizeBonus + 1;
      foundry.utils.setProperty(actorUpdateEvent.actorUpdates, "system.movement.sizeBonus", newSizeBonus);
    }
  }
};

/* -------------------------------------------- */

HOOKS.oozeSubdivide = {
  prepare() {
    const {advancement, movement, resources} = this.actor.system;
    const ranks = Object.keys(SYSTEM.THREAT_RANKS);
    const systemData = {
      advancement: {
        rank: ranks[Math.max(ranks.indexOf(advancement.rank) - 1, 0)]
      },
      movement: {
        sizeBonus: movement.sizeBonus - 1
      },
      resources: {
        health: {
          value: Math.ceil(resources.health.value / 2)
        }
      }
    };

    // Configure summon
    this.usage.summons = [{
      actorUuid: this.actor.uuid,
      tokenData: {
        width: this.actor.size - 1,
        height: this.actor.size - 1,
        delta: {
          system: systemData
        }
      },
      permanent: true
    }];

    // Actor change
    foundry.utils.mergeObject(this.usage.actorUpdates, {system: systemData});
  },
  canUse() {
    if ( this.actor.size < 3 ) throw new Error(_loc("ACTION.WARNINGS.MinimumSize", {size: 3, action: this.name}));
  },
  postActivate() {
    const summonEvent = this.events.find(e => e.type === "summon");
    const activation = this.selfEvents?.activation;
    if ( !summonEvent || !activation ) return;
    const remaining = resource => {
      const delta = activation.resources.reduce((t, r) => r.resource === resource ? t + r.delta : t, 0);
      return Math.max(this.actor.system.resources[resource].value + delta, 0);
    };
    foundry.utils.mergeObject(summonEvent.summon.tokenData.delta.system.resources, {
      action: {value: remaining("action")},
      focus: {value: remaining("focus")}
    });
  }
};

/* -------------------------------------------- */

HOOKS.overrun = {
  prepare() {
    this.target.size = this.actor.size;
    this.range.maximum = this.actor.system.movement.stride * 2;
    // You bowl through any creature you could Grapple; exempt them from collision so your charge halts at the first
    // creature too massive to overpower. Evaluated lazily on the polygon's near-path candidates, not the whole scene.
    this.usage.movement.excludeTokenTest = t => HOOKS.grapple._canGrapple(this.actor, t.actor);
  },
  postActivate() {
    // Only creatures you could Grapple are bowled over; one too massive to overpower halts you and is unaffected
    for ( const [target, events] of this.eventsByTarget ) {
      if ( (target === this.actor) || HOOKS.grapple._canGrapple(this.actor, target) ) continue;
      for ( const event of events.all ) {
        event.effects.length = 0;
        if ( event.roll?.hasDamage ) event.roll.data.damage.base = event.roll.data.damage.total = 0;
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.paralyticIngest = {
  preActivate() {
    const poison = this.effects[0];
    const turns = {shoddy: 1, standard: 2, fine: 4, superior: 8, masterwork: null};
    const turnCount = turns[this.item.system.quality];
    poison.duration = turnCount !== null
      ? {value: turnCount, units: "rounds", expiry: "turnEnd"}
      : {value: null, units: "seconds", expiry: null};
  },
  postActivate() {
    for ( const [, events] of this.eventsByTarget ) {
      const {effect} = events.getPrimaryEffect();
      if ( effect?.system?.dot ) effect.system.dot.length = 0;
    }
  }
};

/* -------------------------------------------- */

HOOKS.petrifyingCloudRegion = {
  _PETRIFICATION_EFFECT_ID: "petrified0000000",
  _PETRIFICATION_STAGES: {
    1: {
      statuses: ["slowed"],
      duration: {value: 6, units: "rounds", expiry: "turnStart"},
      showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS,
      img: "icons/magic/earth/strike-body-stone-crumble.webp",
      system: {dc: null}
    },
    2: {
      statuses: ["slowed", "staggered"]
    },
    3: {
      statuses: ["slowed", "stunned"]
    },
    4: {
      statuses: ["paralyzed"],
      duration: {value: null, expiry: null, units: "seconds"}
    }
  },
  // Note: Non-localized errors because these will never be surfaced to the user
  acquireTargets(targets) {
    for ( const target of targets ) {
      if ( target.actor?.talentIds.has("petrifyingCloud0") ) target.error = "Immune to petrification";
      else {
        const effect = target.actor?.effects.get(HOOKS.petrifyingCloudRegion._PETRIFICATION_EFFECT_ID);
        if ( effect?.getFlag("crucible", "petrificationStage") === 4 ) target.error = "Already petrified";
      }
    }
  },
  postActivate() {
    for ( const [target, events] of this.eventsByTarget ) {
      if ( !events.isSuccess ) continue;
      const effect = target.effects.get(HOOKS.petrifyingCloudRegion._PETRIFICATION_EFFECT_ID);
      const nextStage = (effect?.getFlag("crucible", "petrificationStage") ?? 0) + 1;
      const update = Object.assign({
        _id: HOOKS.petrifyingCloudRegion._PETRIFICATION_EFFECT_ID,
        _action: effect ? "update" : null,
        name: formatEffectName(_loc("ACTIONS.PetrifyingCloud.Petrification"),
          _loc("ACTIONS.PetrifyingCloud.Stage", {stage: nextStage})),
        description: this.description,
        start: ActiveEffect.implementation.getEffectStart(),
        flags: {crucible: {petrificationStage: nextStage}}
      }, HOOKS.petrifyingCloudRegion._PETRIFICATION_STAGES[nextStage]);
      this.recordEvent({type: "effect", target, effects: [update]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.pickpocket = {
  // The first icon shows whether the item was taken, the second whether the attempt was detected
  _OUTCOMES: {
    perfect: {label: "ACTIONS.Pickpocket.Perfect", cssClass: "boons", icons: ["fa-solid fa-check-double"]},
    noticed: {label: "ACTIONS.Pickpocket.Noticed", cssClass: "boons",
      icons: ["fa-solid fa-check", "fa-solid fa-triangle-exclamation"]},
    feigned: {label: "ACTIONS.Pickpocket.Feigned", cssClass: "banes", icons: ["fa-solid fa-xmark", "fa-solid fa-mask"]},
    suspected: {label: "ACTIONS.Pickpocket.Suspected", cssClass: "banes",
      icons: ["fa-solid fa-xmark", "fa-solid fa-triangle-exclamation"]},
    caught: {label: "ACTIONS.Pickpocket.Caught", cssClass: "banes",
      icons: ["fa-solid fa-xmark", "fa-solid fa-triangle-exclamation"]}
  },
  _getOutcome(rolls) {
    const detection = rolls.find(r => r.data.defenseType === "awareness");
    const snatch = rolls.find(r => r.data.defenseType === "reflex");
    if ( !detection || !snatch ) return null;
    if ( snatch.isSuccess ) return detection.isSuccess ? "perfect" : "noticed";
    if ( !detection.isSuccess ) return "caught";
    const deception = rolls.find(r => r.data.type === "deception");
    return deception?.isSuccess ? "feigned" : "suspected";
  },
  prepare() {
    this.usage.defenseType = "reflex";
  },
  async roll(target) {
    const snatchEvent = this.eventsByActor.get(target)?.roll.find(e => e.type === "check");
    if ( !snatchEvent ) return;

    // Detection: Stealth against passive Awareness, recorded ahead of the snatch
    const detection = await this.actor.skillAttack(this, target, {defenseType: "awareness"});
    this.recordEvent({type: "check", target, roll: detection}, {index: this.events.indexOf(snatchEvent)});

    // Deception: only a fumble which went unnoticed may be passed off as accidental contact
    if ( !detection.isSuccess || snatchEvent.roll.isSuccess ) return;
    const deception = await this.actor.skillAttack(this, target, {type: "deception", defenseType: "deception"});
    this.recordEvent({type: "check", target, roll: deception});
  },
  async prepareMessage(element) {
    const target = this.targets.keys().next().value;
    const rolls = (this.eventsByActor.get(target)?.roll ?? []).map(e => e.roll).filter(Boolean);
    const outcome = HOOKS.pickpocket._OUTCOMES[HOOKS.pickpocket._getOutcome(rolls)];
    if ( !outcome ) return;
    const html = await foundry.applications.handlebars.renderTemplate(TEMPLATES.reportTable, {
      cssClass: "turn-change-summary",
      tableClass: "turn-report-table",
      header: {label: this.name},
      rows: [{label: target.name, value: _loc(outcome.label), cssClass: outcome.cssClass, icons: outcome.icons}]
    });
    const summary = foundry.utils.parseHTML(html);
    if ( summary ) element.appendChild(summary);
  }
};

/* -------------------------------------------- */

HOOKS.poisonBarbSnareTrigger = {
  preActivate() {
    const tiers = {shoddy: 1, standard: 2, fine: 3, superior: 4, masterwork: 6};
    const n = tiers[this.item.system.quality];
    const poisoned = SYSTEM.EFFECTS.poisoned(this.actor, {amount: n, turns: n});
    foundry.utils.mergeObject(this.effects[0], poisoned);
  }
};

/* -------------------------------------------- */

HOOKS.poisonIngest = {
  preActivate() {
    const tiers = {
      shoddy: {amount: 2, turns: 4},
      standard: {amount: 4, turns: 6},
      fine: {amount: 6, turns: 8},
      superior: {amount: 8, turns: 10},
      masterwork: {amount: 10, turns: 12}
    };
    const poisoned = SYSTEM.EFFECTS.poisoned(this.actor, tiers[this.item.system.quality]);
    foundry.utils.mergeObject(this.effects[0], poisoned);
  }
};

/* -------------------------------------------- */

const SMOKE_JAR_LIGHT = Object.freeze({config: {bright: 5, dim: 10, color: "#160029", negative: true, priority: 0,
  animation: {type: "denseSmoke", intensity: 8}}});

HOOKS.smokeJar = {
  async confirm(reverse) {
    if ( reverse ) return;
    const {effect} = this.selfEvents?.getPrimaryEffect() ?? {};
    if ( !effect || !this.region ) return;
    const {x, y} = this.region.shapes[0];
    const {bottom, top} = this.region.elevation;
    const elevation = (bottom + top) / 2;
    const lightData = {x, y, elevation, levels: Array.from(this.region.levels), ...SMOKE_JAR_LIGHT};
    const [light] = await this.region.parent.createEmbeddedDocuments("AmbientLight", [lightData]);
    effect.system.lights ||= [];
    effect.system.lights.push(light.uuid);
  }
};

/* -------------------------------------------- */

HOOKS.volatileAccelerant = {
  canUse() {
    if ( !this.actor.equipment.toolbelt.some(t => t.system.identifier === "toolKitAlchemy") ) {
      throw new Error(_loc("ACTION.WARNINGS.RequiresAlchemistsToolkit"));
    }
  },
  preActivate() {
    // The reagent feeds whichever reaction is already underway, so the burst matches that reaction in both damage
    // type and resource. Resolved before the roll, which cannot be assembled without them
    const {conditions} = SYSTEM.DAMAGE_CATEGORIES.elemental;
    const target = this.targets.keys().next().value;
    const afflictions = target?.effects.filter(e => e.active && conditions.some(c => e.statuses.has(c))) ?? [];
    if ( !afflictions.length ) {
      throw new Error(_loc("ACTION.WARNINGS.RequiresElementalCondition", {target: target?.name}));
    }
    const effect = afflictions.reduce((best, e) => (e.duration.remaining > best.duration.remaining) ? e : best);
    const [dot] = effect.system.dot;
    this.usage.damageType = dot.damageType;
    this.usage.resource = dot.resource;
  },
  postActivate() {
    const {conditions} = SYSTEM.DAMAGE_CATEGORIES.elemental;
    for ( const [target, events] of this.eventsByTarget ) {
      if ( !events.isSuccess ) continue;
      const afflictions = target.effects.filter(e => e.active && conditions.some(c => e.statuses.has(c)));
      if ( !afflictions.length ) continue;

      // Feed the longest-running reaction, which is the one most worth prolonging
      const effect = afflictions.reduce((best, e) => (e.duration.remaining > best.duration.remaining) ? e : best);
      const update = {
        _id: effect.id,
        _action: "update",
        duration: {value: (effect.duration.value ?? 0) + 1}
      };

      // A critical feeds the reaction itself rather than merely its duration
      if ( events.isCriticalSuccess ) {
        update.system = {dot: effect.system.dot.map(d => ({...d, amount: d.amount + 1}))};
      }
      this.recordEvent({type: "effect", target, effects: [update]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.vowOfAnimus = {
  postActivate() {
    const [subject] = this.targets.keys();
    const {effect} = this.selfEvents?.getPrimaryEffect() ?? {};
    if ( !subject || !effect ) return;
    effect._id = crucible.api.hooks.talent.vowofanimus00000._VOW_ID;
    if ( this.actor.effects.has(effect._id) ) effect._action = "update"; // Reversal restores the vow this replaces
    effect.origin = subject.uuid;
    effect.name = formatEffectName(effect.name, subject.name);
    effect.description = `<p>${_loc("ACTIONS.VowOfAnimus.VowDescription")}</p>`;
  }
};

/* -------------------------------------------- */

HOOKS.pouncingStrike = {
  canUse() {
    if ( this.actor.lastConfirmedAction?.id !== "move" ) {
      throw new Error(_loc("ACTION.WARNINGS.MustFollowMove", {action: this.name}));
    }
  },
  configure() {
    const {origin, waypoints} = this.actor.lastConfirmedAction?.movement ?? {};
    const descent = (origin?.elevation ?? 0) - (waypoints?.at(-1)?.elevation ?? 0);
    const boons = Math.floor(descent / 10);
    if ( boons > 0 ) this.usage.boons[this.id] = {label: this.name, number: boons};
  }
};

/* -------------------------------------------- */

HOOKS.protectiveMirage = {
  postActivate() {
    const {effect} = this.selfEvents.getPrimaryEffect();
    if ( !effect ) return;
    effect.name = "Mirage (3)";
    foundry.utils.setProperty(effect, "flags.crucible.duplicates", 3);
  }
};

/* -------------------------------------------- */

HOOKS.rapidCountermeasure = {
  canUse() {
    if ( !this.actor.equipment.toolbelt.some(t => t.system.identifier === "toolKitAlchemy") ) {
      throw new Error(_loc("ACTION.WARNINGS.RequiresAlchemistsToolkit"));
    }
  },
  postActivate() {
    const {conditions} = SYSTEM.DAMAGE_CATEGORIES.elemental;
    for ( const [target] of this.targets ) {
      const afflictions = target.effects.filter(e => e.active && conditions.some(c => e.statuses.has(c)));
      if ( !afflictions.length ) {
        throw new Error(_loc("ACTION.WARNINGS.RequiresElementalCondition", {target: target.name}));
      }

      // Answer the most urgent reaction, which is the one with the most turns left to run
      const effect = afflictions.reduce((best, e) => (e.duration.remaining > best.duration.remaining) ? e : best);
      this.recordEvent({type: "effect", target, effects: [{_id: effect.id, _action: "delete"}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.rallyingCry = {
  postActivate() {
    const amount = this.actor.abilities.presence.value;
    for ( const [target, events] of this.eventsByTarget ) {
      if ( !events.roll?.some(e => e.roll?.isCriticalSuccess) ) continue;
      this.recordEvent({target, resources: [{resource: "morale", delta: amount}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.rallyingElixir = {
  postActivate() {
    const quality = this.usage.consumable.config.quality;
    let amount = 6;
    for ( let i = 1; i <= (quality.bonus + 1); i++ ) amount *= 2;
    for ( const [target] of this.targets ) {
      this.recordEvent({target, resources: [{resource: "morale", delta: amount}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.rallyingTonic = {
  postActivate() {
    const quality = this.usage.consumable.config.quality;
    let amount = 2;
    for ( let i = 1; i <= (quality.bonus + 1); i++ ) amount *= 2;
    for ( const [_target, events] of this.eventsByTarget ) {
      const {event, effect} = events.getPrimaryEffect();
      if ( !effect ) continue;
      effect._id = SYSTEM.EFFECTS.getEffectId(this.id);
      effect.system.dot = [{amount, resource: "morale", restoration: true}];
      event.resources.push({resource: "morale", delta: amount});
    }
  }
};

/* -------------------------------------------- */

HOOKS.reactiveStrike = {
  canUse() {
    const actor = this.actor;
    if ( actor.statuses.has("unaware") ) throw new Error(HOOKS.reactiveStrike._rejection.call(this, "unaware"));
    if ( actor.statuses.has("overrun") && !HOOKS.reactiveStrike._championBypass(actor) ) {
      throw new Error(HOOKS.reactiveStrike._rejection.call(this, "overrun"));
    }
  },
  acquireTargets(targets) {
    if ( HOOKS.reactiveStrike._championBypass(this.actor) ) return;
    const token = this.token?.object;
    if ( !token ) return;
    const {flanked} = crucible.api.canvas.CrucibleTokenObject.computeFlanking(token.engagement, {observer: token});
    if ( !flanked ) return;
    const error = HOOKS.reactiveStrike._rejection.call(this, "flanked");
    for ( const target of targets ) target.error ??= error;
  },
  // FIXME figure out a way for champion to affect this without needing to be hardcoded into reactiveStrike
  _championBypass(actor) {
    if ( !actor.talentIds.has("champion00000000") ) return false;
    const rival = [...game.user.targets][0]?.actor;
    const dominanceId = crucible.api.hooks.talent.champion00000000._DOMINANCE_ID;
    return actor.effects.get(dominanceId)?.origin === rival?.uuid;
  },
  _rejection(condition) {
    const status = _loc(SYSTEM.RULES.condition[condition]?.name ?? condition);
    return _loc("ACTION.WARNINGS.BadStatus", {action: this.name, status});
  },
  // FIXME figure out a way for champion to affect this without needing to be hardcoded into reactiveStrike
  prepare() {
    const actor = this.actor;
    if ( !actor.talentIds.has("champion00000000") ) return;
    const target = [...game.user.targets][0]?.actor;
    const dominanceId = crucible.api.hooks.talent.champion00000000._DOMINANCE_ID;
    const isRival = actor.effects.get(dominanceId)?.origin === target?.uuid;
    if ( isRival && (actor.resources.focus.value >= 1) ) {
      this.cost.action = 0;
      this.cost.focus = 1;
    }
  }
};

/* -------------------------------------------- */

HOOKS.readScroll = {
  prepare() {
    this.name = _loc("ITEM.ACTIONS.Read", {item: this.item.name});
  },
  canUse() {
    const {runes, gestures, inflections} = this.item.system.scroll;
    if ( !runes.size && !gestures.size && !inflections.size ) {
      throw new Error(_loc("CONSUMABLE.SCROLL.NoComponents"));
    }
  },
  postActivate() {
    const selfEvents = this.selfEvents;
    const {effect} = selfEvents?.getPrimaryEffect() ?? {};
    if ( !effect ) return;
    const {runes, gestures, inflections} = this.item.system.scroll;
    const changes = [];
    for ( const rune of runes ) {
      changes.push({key: "system.grimoire.runeIds", type: "add", value: rune});
      changes.push({key: `system.training.${SYSTEM.SPELL.RUNES[rune].training}.initial`, type: "upgrade",
        value: SYSTEM.PROFICIENCY.RANKS.trained.required});
    }
    for ( const gesture of gestures ) {
      changes.push({key: "system.grimoire.gestureIds", type: "add", value: gesture});
    }
    for ( const inflection of inflections ) {
      changes.push({key: "system.grimoire.inflectionIds", type: "add", value: inflection});
    }
    Object.assign(effect, {
      origin: this.item.uuid,
      duration: {value: 600, units: "seconds", expiry: null},
      system: {changes}
    });
  }
};

/* -------------------------------------------- */

HOOKS.revealForm = {
  async confirm(reverse) {
    if ( !this.token ) return;
    const fieldsToChange = ["name", "disposition", "texture", "ring"];
    const update = {};
    if ( reverse ) {
      const stored = this.token.getFlag("crucible", "falseForm");
      for ( const f of fieldsToChange ) if ( stored[f] ) update[f] = stored[f];
    } else {
      for ( const f of fieldsToChange ) {
        update[f] = this.actor.prototypeToken[f];
        foundry.utils.setProperty(update, `flags.crucible.falseForm.${f}`, this.token[f]);
      }
    }
    await this.token.update(update, {animation: {transition: "morph"}});
  }
};

/* -------------------------------------------- */

HOOKS.investiture = {
  canUse() {
    return this.actor.items.some(i => i.system.requiresInvestment && i.system.equipped);
  },
  preActivate() {
    const updateEvent = this.selfUpdateEvent;
    for ( const item of this.actor.items ) {
      if ( !item.system.requiresInvestment ) continue;
      const invested = item.system.equipped;
      if ( item.system.invested === invested ) continue;
      updateEvent.itemSnapshots.push(item.snapshot());
      updateEvent.actorUpdates.items.push({_id: item.id, system: {invested}});
    }
  },
  async prepareMessage(element) {
    const updates = this.selfUpdateEvent?.actorUpdates?.items ?? [];
    const invested = [];
    const divested = [];
    for ( const update of updates ) {
      if ( !("invested" in (update.system ?? {})) ) continue;
      const item = this.actor.items.get(update._id);
      if ( !item ) continue;
      if ( update.system.invested ) {
        invested.push({label: item.name, value: _loc("ACTION.SUMMARY.ItemInvested"), cssClass: "boons",
          icons: ["fa-solid fa-caret-up"]});
      }
      else divested.push({label: item.name, value: _loc("ACTION.SUMMARY.ItemDivested"), cssClass: "banes",
        icons: ["fa-solid fa-caret-down"]});
    }
    const rows = invested.concat(divested);
    if ( !rows.length ) return;
    const html = await foundry.applications.handlebars.renderTemplate(TEMPLATES.reportTable, {
      cssClass: "turn-change-summary",
      tableClass: "turn-report-table",
      header: {label: _loc("ACTION.SUMMARY.Investiture")},
      rows
    });
    const summary = foundry.utils.parseHTML(html);
    if ( summary ) element.appendChild(summary);
  }
};

/* -------------------------------------------- */

HOOKS.reconstruct = {
  prepare() {
    // No entity in the world carries the difficulty of reading a scene, so the bar is flat and situation is
    // expressed through Boons and Banes instead
    this.usage.dc = 14;
  }
};

/* -------------------------------------------- */

HOOKS.recover = {
  canUse() {
    if ( this.actor.system.isDead || this.actor.system.isInsane ) {
      throw new Error(_loc("ACTION.WARNINGS.RestRecoverIncapacitated"));
    }
  },
  postActivate() {
    _restRecoverPostActivate(this, {reduceWoundMadness: false});
  }
};

/* -------------------------------------------- */

HOOKS.refocus = {
  postActivate() {
    const talisman = this.usage.weapon;
    const rollEvent = this.selfEvents?.roll[0];
    const r = rollEvent?.roll;
    let focus = 0;
    if ( r?.isSuccess ) focus += talisman.system.activeCategory.hands;
    if ( r?.isCriticalSuccess ) focus += 1;
    if ( focus ) this.recordEvent({resources: [{resource: "focus", delta: focus}]});
  }
};

/* -------------------------------------------- */

HOOKS.releaseCompanion = {
  async _release(master, companion) {
    await master.unsetFlag("crucible", "beastmasterCompanion");
    await companion?.update({
      flags: {crucible: {beastmasterSource: _del}},
      ownership: _replace({default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE})
    });
  },
  canUse() {
    const existing = this.actor?.getFlag("crucible", "beastmasterCompanion");
    if ( existing ) return true;
    throw new Error(_loc("ACTIONS.Beastmaster.NoCompanion"));
  },
  preActivate() {
    // Store so that we can reverse this easily
    this.metadata.oldCompanion = this.actor.getFlag("crucible", "beastmasterCompanion");
    this.metadata.oldOwnership = foundry.utils.deepClone(fromUuidSync(this.metadata.oldCompanion)?.ownership);
  },
  async confirm(reverse) {
    const companion = fromUuidSync(this.metadata.oldCompanion);
    if ( reverse ) {
      await this.actor.setFlag("crucible", "beastmasterCompanion", this.metadata.oldCompanion);
      await companion?.update({
        "flags.crucible.beastmasterSource": this.actor.uuid,
        ownership: _replace(this.metadata.oldOwnership)
      });
      return;
    }

    // The released companion remains as an Actor which the GM alone controls
    await HOOKS.releaseCompanion._release(this.actor, companion);
  }
};

/* -------------------------------------------- */

HOOKS.reload = {
  prepare() {
    const a = this.actor;
    const {reloaded} = a.system.status;
    if ( a.talentIds.has("pistoleer0000000") && !reloaded ) this.cost.action = 0; // TODO generalize
    this.usage.actorStatus.reloaded = true;
  }
};

/* -------------------------------------------- */

HOOKS.repercussiveBlock = {
  canUse() {
    const targetAction = ChatMessage.implementation.getLastAction();
    if ( targetAction?.message.flags.crucible.confirmed ) {
      throw new Error(_loc("ACTION.WARNINGS.AlreadyConfirmed"));
    }
    _canUsePostDefend(this, {requiredResult: crucible.api.dice.AttackRoll.RESULT_TYPES.BLOCK});
    this.usage.targetAction = targetAction.message.id;
  }
};

/* -------------------------------------------- */

HOOKS.rest = {
  canUse() {
    if ( this.actor.system.isDead || this.actor.system.isInsane ) {
      throw new Error(_loc("ACTION.WARNINGS.RestRecoverIncapacitated"));
    }
  },
  postActivate() {
    _restRecoverPostActivate(this, {reduceWoundMadness: true});
  }
};

/**
 * Shared event recorder used by the rest and recover action postActivate hooks.
 * @param {CrucibleAction} action
 * @param {object} options
 * @param {boolean} options.reduceWoundMadness      Reduce hero wounds and madness
 */
function _restRecoverPostActivate(action, {reduceWoundMadness}) {
  const actor = action.actor;

  // Resource recovery deltas
  const activationEvent = action.selfEvents.activation;
  for ( const [id, resource] of Object.entries(actor.system.resources) ) {
    const cfg = SYSTEM.RESOURCES[id];
    if ( !cfg || (cfg.type === "reserve") ) continue;
    if ( id === "heroism" ) {
      if ( resource.value > 0 ) activationEvent.resources.push({resource: "heroism", delta: -resource.value});
      continue;
    }
    const delta = resource.max - resource.value;
    if ( delta > 0 ) activationEvent.resources.push({resource: id, delta});
  }

  // Wounds and madness reduction (rest only); clamped to current value so reversal restores exactly
  if ( reduceWoundMadness && actor.system.usesReserveResources ) {
    const {wounds, madness} = actor.system.resources;
    const reduction = actor.system.restRecovery;
    const woundsDelta = -Math.min(reduction.wounds, wounds.value);
    const madnessDelta = -Math.min(reduction.madness, madness.value);
    if ( woundsDelta < 0 ) activationEvent.resources.push({resource: "wounds", delta: woundsDelta});
    if ( madnessDelta < 0 ) activationEvent.resources.push({resource: "madness", delta: madnessDelta});
  }

  // Divest unequipped invested items via the self actorUpdate event with snapshots for reversal
  const updateEvent = action.selfUpdateEvent;
  for ( const item of actor.items ) {
    if ( !item.system.requiresInvestment ) continue;
    if ( !item.system.invested || item.system.equipped ) continue;
    updateEvent.actorUpdates.items.push({_id: item.id, system: {invested: false}});
    updateEvent.itemSnapshots.push(item.snapshot());
  }
}

/* -------------------------------------------- */

HOOKS.restrainingChomp = {
  postActivate() {
    for ( const [target, events] of this.eventsByTarget ) {
      if ( target.size > this.actor.size ) {
        for ( const event of events.all ) event.effects.length = 0;
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.swoopingStrike = HOOKS.pouncingStrike;

/* -------------------------------------------- */

HOOKS.swallow = {
  _SWALLOWED_EFFECT_ID: "swallowed0000000",
  _isHelpless(actor) {
    return actor.isIncapacitated || ["restrained", "stunned"].some(s => actor.statuses.has(s));
  },
  _swallowedMarkers(actor) {
    return actor.effects.filter(e => e.getFlag("crucible", "swallowing"));
  },
  prepare() {
    const swallowed = this.effects.find(e => e.scope === SYSTEM.ACTION.TARGET_SCOPES.ENEMIES);
    if ( swallowed ) swallowed._id = HOOKS.swallow._SWALLOWED_EFFECT_ID;
  },
  acquireTargets(targets) {
    const isLarge = size => size > (this.actor.size / 4);
    const holdsLarge = HOOKS.swallow._swallowedMarkers(this.actor).some(m => {
      const held = m.origin ? fromUuidSync(m.origin) : null;
      return isLarge(held?.actor?.size ?? 0);
    });
    for ( const target of targets ) {
      const prey = target.actor;
      if ( !prey ) continue;

      // The predator must be at least two feet of Size larger than its prey
      if ( this.actor.size < (prey.size + 2) ) {
        target.error ??= _loc("ACTION.WARNINGS.TargetTooLarge", {target: prey.name, action: this.name});
        continue;
      }

      // Only one large prey may be held at a time; smaller prey never occupy the slot
      if ( holdsLarge && isLarge(prey.size) ) {
        target.error ??= _loc("ACTIONS.Swallow.AlreadySwallowing");
      }
    }
  },
  configure() {
    const prey = this.targets.keys().next().value;
    if ( prey && HOOKS.swallow._isHelpless(prey) ) {
      this.tags.delete("difficult");
      delete this.usage.banes.difficult;
    }
  },
  postActivate() {
    const prey = this.targets.keys().next().value;
    if ( !prey ) return;
    const marker = this.selfEvents?.all.find(e => e.type === "effect")?.effects[0];
    if ( !marker ) return;
    const token = this.targets.get(prey)?.token;
    marker._id = SYSTEM.EFFECTS.getEffectId("swallow", {suffix: token?.id ?? prey.id});
    marker.origin = token?.uuid ?? prey.uuid;
    marker.system.effects = [`${prey.uuid}.ActiveEffect.${HOOKS.swallow._SWALLOWED_EFFECT_ID}`];
    marker.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER;
    foundry.utils.setProperty(marker, "flags.crucible.swallowing", true);
  },
  async confirm(reverse) {
    const target = this.targets.values().next().value;
    if ( !target?.token || !this.eventsByTarget.get(target.actor)?.isSuccess ) return;
    await target.token.update({hidden: !reverse});
  }
};

/* -------------------------------------------- */

HOOKS.digestiveSacs = {
  _MAX_ENGULFED: 3,
  _heldCount(actor) {
    return actor.effects.reduce((n, e) => {
      return n + ((e.getFlag("crucible", "originAction") === "digestiveSacs") ? e.system.effects.size : 0);
    }, 0);
  },
  canUse() {
    if ( HOOKS.digestiveSacs._heldCount(this.actor) >= HOOKS.digestiveSacs._MAX_ENGULFED ) return false;
  },
  acquireTargets(targets) {
    for ( const target of targets ) {
      const prey = target.actor;
      if ( prey && (this.actor.size < (prey.size + 2)) ) {
        target.error ??= _loc("ACTION.WARNINGS.TargetTooLarge", {target: prey.name, action: this.name});
      }
    }
  },
  postActivate() {
    const prey = this.targets.keys().next().value;
    const preyEffect = prey ? this.eventsByActor.get(prey)?.all.flatMap(e => e.effects)[0] : null;
    const {effect: holding} = this.selfEvents?.getPrimaryEffect() ?? {};
    if ( !preyEffect || !holding ) return;
    const existing = this.actor.effects.get(holding._id);
    if ( existing ) holding._action = "update"; // Reversal restores the prey held before
    holding.system.effects = [...(existing?.system.effects ?? []), `${prey.uuid}.ActiveEffect.${preyEffect._id}`];
  }
};

/* -------------------------------------------- */

HOOKS.regurgitate = {
  _holdingEffects(action) {
    const holdingActions = new Set((action.item?.actions ?? []).map(a => a.id));
    holdingActions.delete(action.id);
    return action.actor.effects.filter(e => holdingActions.has(e.getFlag("crucible", "originAction")));
  },
  _heldEffects(action, prey) {
    const held = [];
    for ( const holding of HOOKS.regurgitate._holdingEffects(action) ) {
      for ( const uuid of holding.system.effects ) {
        const effect = fromUuidSync(uuid);
        if ( effect && (effect.parent === prey) ) held.push({holding, effect});
      }
    }
    return held;
  },
  canUse() {
    if ( !HOOKS.regurgitate._holdingEffects(this).some(e => e.system.effects.size) ) return false;
  },
  acquireTargets(targets) {
    for ( const target of targets ) {
      if ( HOOKS.regurgitate._heldEffects(this, target.actor).length ) continue;
      target.error ??= _loc("ACTIONS.Regurgitate.NotHeld", {target: target.actor?.name ?? target.name});
    }
  },
  postActivate() {
    const held = [];
    this.metadata.released = [];
    for ( const [prey, {token}] of this.targets ) {
      const preyHeld = HOOKS.regurgitate._heldEffects(this, prey);
      if ( !preyHeld.length ) continue;
      held.push(...preyHeld);
      if ( token?.hidden ) this.metadata.released.push(token.uuid);
      this.recordEvent({type: "effect", target: prey, effects: preyHeld.map(({effect}) => {
        return {_id: effect.id, _action: "delete"};
      })});
    }
    if ( !held.length ) return;

    // Each holding effect lets go of its released prey, ending once it holds no other creature
    const released = new Set(held.map(({effect}) => effect.uuid));
    const changes = [];
    for ( const holding of new Set(held.map(h => h.holding)) ) {
      const remaining = Array.from(holding.system.effects).filter(u => !released.has(u) && fromUuidSync(u));
      if ( remaining.length ) changes.push({_id: holding.id, _action: "update", system: {effects: remaining}});
      else changes.push({_id: holding.id, _action: "delete"});
    }
    this.recordEvent({type: "effect", target: this.actor, effects: changes});
  },
  async confirm(reverse) {
    for ( const tokenUuid of (this.metadata.released ?? []) ) {
      const token = fromUuidSync(tokenUuid);
      if ( token ) await token.update({hidden: reverse});
    }
  }
};

/* -------------------------------------------- */

HOOKS.revive = {
  acquireTargets(targets) {
    for ( const target of targets ) {
      if ( target.actor.system.isDead ) continue;
      target.error ??= _loc("ACTION.WARNINGS.RequiresStatus", {action: this.name, status: _loc("ACTIVE_EFFECT.STATUSES.Dead")});
    }
  },
  postActivate() {
    for ( const [target, events] of this.eventsByTarget ) {
      const rollEvent = events.roll[0];
      if ( !rollEvent?.roll.isSuccess ) continue;
      SYSTEM.ACTION.TAGS.harmless.postActivate.call(this);
      this.recordEvent({target, resources: [{resource: "wounds", delta: -this.actor.system.abilities.wisdom.value}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.ricochet = {
  async roll(target) {
    const actor = this.actor;
    const intellect = actor.system.abilities.intellect.value;
    const weapon = this.usage.weapon ?? this.usage.strikes?.[0];
    let current = this.targets?.get(target)?.token;
    if ( !weapon || !current || !this.token ) return;

    // Enemies struck are capped at half intellect, counting the initial target. Each hop reaches Intellect feet
    let remaining = Math.ceil(intellect / 2) - 1;
    const visited = new Set([target]);
    let hop = 1; // Accumulating damage falloff: the second target takes -1, the third -2, and so on

    // Continue carom while hops remain
    while ( remaining > 0 ) {
      const [next] = crucible.api.canvas.grid.getTokensInRange(current, intellect, {
        wallType: "move",
        disposition: "enemy",
        relativeTo: this.token,
        exclude: t => (t.actor === actor) || visited.has(t.actor) || t.actor.isIncapacitated
      });
      if ( !next ) break;
      const roll = await actor.weaponAttack(this, weapon, next.token.actor,
        {damageBonus: -hop, strike: this.usage.strikes?.indexOf(weapon)});
      this.recordEvent({type: "strike", target: next.token.actor, roll, weapon: weapon.snapshot()});
      visited.add(next.token.actor);
      current = next.token;
      hop++;
      remaining--;
    }
  }
};

/* -------------------------------------------- */

HOOKS.riseAgain = {
  canUse() {
    if ( this.actor.system.isDead ) return;
    throw new Error(_loc("ACTION.WARNINGS.RequiresStatus", {action: this.name, status: _loc("ACTIVE_EFFECT.STATUSES.Dead")}));
  },
  postActivate() {
    const {resources} = this.actor.system;
    const activation = this.selfEvents.activation;
    for ( const id of ["health", "morale"] ) {
      const delta = Math.ceil(resources[id].max / 2) - resources[id].value;
      if ( delta > 0 ) activation.resources.push({resource: id, delta});
    }
    for ( const id of ["action", "focus", "heroism"] ) {
      if ( resources[id].value > 0 ) activation.resources.push({resource: id, delta: -resources[id].value});
    }
  }
};

/* -------------------------------------------- */

HOOKS.ruthlessMomentum = {
  prepare() {
    if ( this.actor ) this.range.maximum = this.actor.system.movement.stride;
  },
  canUse() {
    const lastAction = ChatMessage.implementation.getLastAction({confirmed: true, actor: this.actor});
    if ( (lastAction?.actor !== this.actor) || !lastAction.target.isAttack || (lastAction.range.category !== "melee")
      || !Array.from(lastAction.eventsByTarget.keys()).some(t => t.isIncapacitated) ) {
      throw new Error(_loc("ACTION.WARNINGS.MustFollowMeleeKill", {action: this.name}));
    }
  }
};

/* -------------------------------------------- */

/**
 * Spellcraft handlers for one phase, drawn from the rune and inflection recorded on an Aura's Region Action.
 * @param {CrucibleAction} action   The Region Action being performed
 * @param {string} phase            A hook name in SYSTEM.ACTION_HOOKS
 * @returns {Function[]}
 */
function _spellAuraRegionHandlers(action, phase) {
  return [action.rune?.id, action.inflection?.id].reduce((handlers, id) => {
    const fn = crucible.api.hooks.spellcraft[id]?.[phase];
    if ( fn ) handlers.push(fn);
    return handlers;
  }, []);
}

/**
 * Async effect-time Spellcraft phases an Aura Region's Action inherits from its rune and inflection.
 * Cast-time phases are excluded because "react" would gate every tick behind reaction timing.
 * @type {string[]}
 */
const SPELL_AURA_REGION_PHASES = ["roll", "postActivate", "confirm", "postConfirm"];

/**
 * The recurring Action performed by the Region which the Aura gesture places. It is not a composed spell, so it
 * approximates one by replaying the Spellcraft hooks of the rune and inflection recorded by
 * {@link crucible.api.hooks.spellcraft.aura}.
 */
HOOKS.spellAuraRegion = {
  prepare() {

    // Never tagged "composed", so _configureUsage leaves this Action without dice unless it claims them here
    this.usage.hasDice = true;
    for ( const h of _spellAuraRegionHandlers(this, "prepare") ) h.call(this);
  },
  ...Object.fromEntries(SPELL_AURA_REGION_PHASES.map(phase => [phase, async function(...args) {
    for ( const h of _spellAuraRegionHandlers(this, phase) ) await h.call(this, ...args);
  }]))
};

/* -------------------------------------------- */

HOOKS.search = {
  _concealed(action) {
    const token = action.actor.getActiveTokens(true)[0]?.document;
    if ( !token ) return [];
    const ids = _concealmentEffectIds();
    const range = action.range.maximum ?? 30;
    const found = [];
    for ( const {token: t} of crucible.api.canvas.grid.getTokensInRange(token, range) ) {
      if ( !t.actor ) continue;
      for ( const id of ids ) {
        const effect = t.actor.effects.get(id);
        if ( effect && Number.isFinite(effect.system.dc) ) found.push({actor: t.actor, effect});
      }
    }
    return found;
  },
  prepare() {
    if ( !this.actor.inCombat ) this.cost.action = 0;
    const concealed = HOOKS.search._concealed(this);
    this.usage.dc = concealed.length ? Math.min(...concealed.map(c => c.effect.system.dc)) : 14;
  },
  roll(target) {
    const check = this.events.find(e => (e.type === "check") && (e.target === target));
    if ( !check?.roll ) return;
    for ( const {actor, effect} of HOOKS.search._concealed(this) ) {
      if ( check.roll.total <= effect.system.dc ) continue;
      this.recordEvent({type: "effect", target: actor, effects: [{_id: effect.id, _action: "delete"}]});
    }
  }
};

/* -------------------------------------------- */

HOOKS.secondWind = {
  prepare() {
    this.usage.hasDice = false;
  },
  postActivate() {
    const health = this.actor.system.abilities.toughness.value;
    this.recordEvent({resources: [{resource: "health", delta: health}]});
  }
};

/* -------------------------------------------- */

HOOKS.selfRepair = {
  postActivate() {
    const activation = this.events.find(e => e.type === "activation");
    if ( activation ) activation.resources.push({resource: "health", delta: this.actor.abilities.toughness.value});
  }
};

/* -------------------------------------------- */

HOOKS.slipperyEscape = {
  canUse() {
    if ( !this.actor.statuses.has("restrained") ) return false;
  },
  postActivate() {
    for ( const effect of this.actor.effects ) {
      if ( effect.active && effect.statuses.has("restrained") ) HOOKS.escape._recordEscape(this, this.actor, effect);
    }
  }
};

/* -------------------------------------------- */

HOOKS.sneak = {
  postActivate() {
    _recordConcealmentDC(this);

    // The effect is authored at one round; a Critical Success carries it through a second
    let critical = false;
    for ( const [, events] of this.eventsByTarget ) {
      if ( events.isCriticalSuccess ) critical = true;
    }
    if ( !critical ) return;
    for ( const event of this.events ) {
      for ( const effect of event.effects ?? [] ) {
        if ( effect.duration?.units === "rounds" ) effect.duration.value = 2;
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.steadfastResolve = {
  postActivate() {
    const morale = this.actor.abilities.wisdom.value;
    this.recordEvent({resources: [{resource: "morale", delta: morale}]});
  }
};

/* -------------------------------------------- */

HOOKS.steamVent = {
  async postActivate() {
    const origin = this.token?.object?.center;
    if ( !origin ) return;
    for ( const [target, events] of this.eventsByTarget ) {
      if ( events.isSuccess ) await recordPushMovement(this, target, origin, 10);
    }
  }
};

/* -------------------------------------------- */

HOOKS.submergingWithdrawal = {
  canUse() {
    // Control conditions that pin the creature above ground and prevent it from retracting beneath the surface
    const blocked = ["staggered", "stunned", "slowed", "paralyzed"].find(s => this.actor.statuses.has(s));
    if ( blocked ) {
      const status = CONFIG.statusEffects.find(s => s.id === blocked);
      throw new Error(_loc("ACTION.WARNINGS.BadStatus", {action: this.name, status: _loc(status?.name ?? blocked)}));
    }
  }
};

/* -------------------------------------------- */

HOOKS.shieldCharge = {
  prepare() {
    // Forceful movement: passes through ordinary tokens but is halted by an unstoppable blocker (e.g. a Bastion)
    this.usage.movement.strength = SYSTEM.ACTOR.MOVEMENT_STRENGTHS.POWERFUL;
  }
};

/* -------------------------------------------- */

HOOKS.affixActivating = {
  postActivate() {
    const activation = this.events.find(e => e.type === "activation");
    if ( activation ) activation.resources.push({resource: "action", delta: this.affix.system.tier.value});
  }
};

/* -------------------------------------------- */

HOOKS.affixFocusing = {
  postActivate() {
    const amount = 2 + (2 * this.affix.system.tier.value);
    const activation = this.events.find(e => e.type === "activation");
    if ( activation ) activation.resources.push({resource: "focus", delta: amount});
  }
};

/* -------------------------------------------- */

HOOKS.lightLantern = {
  preActivate() {
    // Validate that the actor has Lantern Oil to consume
    const oil = this.actor.items.find(i => (i.system.identifier === "lanternOil") && (i.system.quantity > 0));
    if ( !oil ) throw new Error(_loc("ACTION.WARNINGS.NoLanternOil"));

    // Scale ignition duration with the quality of the consumed oil
    const hours = {shoddy: 1, standard: 4, fine: 12, superior: 24, masterwork: 48}[oil.system.quality] ?? 4;
    if ( this.effects[0] ) {
      Object.assign(this.effects[0], {
        _id: "lanternBurning00",
        showIcon: 0 // Never
      });
      this.effects[0].duration.value = hours;
    }

    // Queue oil consumption with a snapshot for reversal
    const updateEvent = this.selfUpdateEvent;
    updateEvent.itemSnapshots.push(oil.snapshot());
    updateEvent.actorUpdates.items.push({_id: oil.id, system: {quantity: oil.system.quantity - 1}});
  }
};

/* -------------------------------------------- */

HOOKS.equipItem = {
  preActivate() {
    // Recovering a dropped item ends the effects which existed because it was deployed
    for ( const update of this.selfUpdateEvent.actorUpdates.items ?? [] ) {
      const item = this.actor.items.get(update._id);
      if ( !item?.system.dropped || (update.system?.dropped !== false) ) continue;
      const effects = Array.from(item.system.deployedEffects(), e => ({_id: e.id, _action: "delete"}));
      if ( effects.length ) this.recordEvent({type: "effect", target: this.actor, effects});
    }
  }
};

/* -------------------------------------------- */

HOOKS.lightTorch = {
  _WEAPON_UUID: "Compendium.crucible.equipment.Item.burningTorch0000",
  initialize() {
    this.usage.consumeUses = 0; // The torch is transformed into a Burning Torch rather than depleted
  },
  async preActivate() {
    const source = await fromUuid(HOOKS.lightTorch._WEAPON_UUID);
    this.actor.canEquipItem(new CONFIG.Item.documentClass(source.toObject(), {parent: this.actor})); // Needs open slot
    this.metadata.unlitTorch = this.item.toObject();
  },
  async confirm(reverse) {
    const torch = this.item;
    const unlit = this.metadata.unlitTorch;
    if ( !torch || !unlit ) return;
    if ( reverse ) {
      await torch.update({type: unlit.type, name: unlit.name, img: unlit.img, system: _replace(unlit.system),
        "_stats.compendiumSource": unlit._stats.compendiumSource});
      return;
    }

    // Light the torch in place, equipping it in a free hand
    const source = await fromUuid(HOOKS.lightTorch._WEAPON_UUID);
    const lit = source.toObject();
    const {slot} = this.actor.canEquipItem(new CONFIG.Item.documentClass(lit, {parent: this.actor}));
    await torch.update({type: lit.type, name: lit.name, img: lit.img,
      system: _replace({...lit.system, equipped: true, slot}), "_stats.compendiumSource": source.uuid});
  }
};

/* -------------------------------------------- */

HOOKS.throwWeapon = {
  configureVFX() {
    return false; // A thrown weapon is a physical object, not an elemental projectile
  }
};

/* -------------------------------------------- */

HOOKS.throwTorch = {
  configureVFX(vfxConfig) {
    return crucible.api.canvas.vfx.equipment.configureThrowTorchVFXEffect(this) ?? vfxConfig;
  }
};

/* -------------------------------------------- */

HOOKS.tailSweep = {
  _TAIL_IDENTIFIERS: new Set(["tail", "giantTail"]),
  canUse() {
    return HOOKS.tailSweep._TAIL_IDENTIFIERS.has(this.usage.weapon?.system.identifier);
  },
  initialize() {
    this.usage.weapon = this.actor.equipment.weapons.natural.find(w => {
      return HOOKS.tailSweep._TAIL_IDENTIFIERS.has(w.system.identifier);
    });
  }
};

/* -------------------------------------------- */

HOOKS.ensnare = {
  async postActivate() {
    for ( const [target, events] of this.eventsByTarget ) {
      if ( target === this.actor ) continue;

      // Obey the same eligibility rules as grapple
      if ( !HOOKS.grapple._canGrapple(this.actor, target) ) {
        for ( const event of events.all ) event.effects.length = 0;
        continue;
      }

      // On a hit, reel the ensnared prey back toward the constrictor, stopping adjacent
      const origin = this.token?.object?.center;
      if ( events.isSuccess && origin ) await recordPushMovement(this, target, origin, -1000);
    }
  }
};

/* -------------------------------------------- */

HOOKS.thrash = {
  acquireTargets(targets) {
    for ( const target of targets ) {
      if ( !target.actor.statuses.has("restrained") ) target.error ??= `You can only perform ${this.name} against a target that you have Restrained.`;
    }
  }
};

/* -------------------------------------------- */

HOOKS.threadTheNeedle = {
  configure() {
    this.usage.allowFlanking = true; // Ranged attacks are normally excluded from flanking
  }
};

/* -------------------------------------------- */

HOOKS.steelJawTrigger = {
  prepare() {
    const tiers = {shoddy: 1, standard: 2, fine: 4, superior: 8, masterwork: 16};
    this.usage.bonuses.base = tiers[this.item.system.quality];
  }
};

/* -------------------------------------------- */

HOOKS.throw = {
  _getCaptive() {
    const grappling = this.actor.effects.get(HOOKS.grapple._GRAPPLING_EFFECT_ID);
    const captive = grappling?.origin ? fromUuidSync(grappling.origin) : null;
    return captive?.getActiveTokens(true, true)[0] ?? null;
  },
  prepare() {
    const captive = HOOKS.throw._getCaptive.call(this);
    if ( captive ) this.target.size = Math.ceil(captive.actor.size / 2);
    this.range.maximum = (this.actor.abilities.strength.value * 2) + Math.ceil(this.actor.size / 2);
  },
  canUse() {
    if ( !HOOKS.throw._getCaptive.call(this) ) throw new Error(_loc("ACTIONS.Throw.NotGrappling"));
  },
  acquireTargets(targets) {
    targets.length = 0; // Target the grapple captive, not who was inside the blast
    const captive = HOOKS.throw._getCaptive.call(this);
    if ( captive ) targets.push({token: captive, actor: captive.actor, uuid: captive.actor.uuid,
      name: captive.name});
  },
  async postActivate() {
    const grapple = HOOKS.grapple;
    const captive = this.targets.keys().next().value;
    if ( captive ) {
      this.recordEvent({type: "effect", target: captive,
        effects: [{_id: grapple._GRAPPLED_EFFECT_ID, _action: "delete"}]});
      this.recordEvent({type: "effect", target: this.actor,
        effects: [{_id: grapple._GRAPPLING_EFFECT_ID, _action: "delete"}]});
    }

    // Hurl the target to the placed blast center, only on a successful throw
    const center = this.region?.shapes[0];
    if ( !center ) return;
    const {movement} = crucible.api.canvas;
    const excludeTokens = this.token ? [this.token.id] : undefined;
    for ( const [target, events] of this.eventsByTarget ) {
      if ( (target === this.actor) || !events.isSuccess ) continue;
      const targetToken = this.targets.get(target)?.token?.object;
      if ( !targetToken ) continue;
      const ray = new foundry.canvas.geometry.Ray(targetToken.center, center);
      const plan = await movement.planForcedMovement(targetToken.document, ray,
        {excludeTokens, animationSpeedMultiplier: 2});
      if ( plan ) {
        if ( !plan.collided ) {
          for ( const event of events.all ) {
            if ( event.roll?.hasDamage ) event.roll.data.damage.base = event.roll.data.damage.total = 0;
          }
        }
        const {x, y, elevation} = plan.origin;
        this.recordEvent({type: "movement", target, movement: {id: plan.id, origin: {x, y, elevation}}});
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.tramplingCharge = {
  prepare() {
    this.target.size = this.actor.size;
    this.range.maximum = this.actor.system.movement.stride * 2;
    // Forceful movement: passes through ordinary tokens but is halted by an unstoppable blocker (e.g. a Bastion)
    this.usage.movement.strength = SYSTEM.ACTOR.MOVEMENT_STRENGTHS.POWERFUL;
  },
  postActivate() {
    const halfSize = Math.ceil(this.actor.size / 2);
    for ( const [target, events] of this.eventsByTarget ) {
      if ( target.size > halfSize ) {
        for ( const event of events.all ) event.effects.length = 0;
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.tumble = HOOKS.bullrush._passThroughCreature(2);

/* -------------------------------------------- */

HOOKS.tuskCharge = {
  prepare() {
    this.range.maximum = this.actor.system.movement.stride;
  }
};

/* -------------------------------------------- */

HOOKS.unshakeablePoise = {
  postActivate() {
    const activation = this.events.find(e => e.type === "activation");
    if ( activation ) activation.resources.push({resource: "focus", delta: this.actor.abilities.wisdom.value});
  }
};

/* -------------------------------------------- */

HOOKS.uppercut = {
  acquireTargets(targets) {
    const lastAction = this.actor.lastConfirmedAction;
    for ( const target of targets ) {
      if ( !lastAction?.targets?.has(target.actor) ) target.error ??= `${this.name} must attack the same target as the Strike which it follows.`;
    }
  }
};

/* -------------------------------------------- */

HOOKS.vampiricBite = {
  initialize() {
    const cls = getDocumentClass("Item");
    const biteData = foundry.utils.deepClone(SYSTEM.WEAPON.VAMPIRE_BITE);
    biteData.name = _loc(biteData.name);
    const bite = new cls(biteData, {parent: this.actor});
    bite.system.prepareEquippedData();
    this.usage.weapon = bite;
  },
  prepare() {
    foundry.utils.mergeObject(this.usage.context, {
      type: "weapons",
      label: "Weapon Tags",
      icon: "fa-solid fa-swords",
      hasDice: true
    });
  },
  postActivate() {
    const health = this.actor.system.abilities.toughness.value;
    for ( const [_target, events] of this.eventsByTarget ) {
      if ( events.isSuccess ) {
        this.recordEvent({resources: [{resource: "health", delta: health}]});
      }
    }
  }
};

/* -------------------------------------------- */

HOOKS.vaultingSweep = {
  prepare() {
    const stride = this.actor.system.movement.stride;
    Object.assign(this.range, {minimum: Math.ceil(stride / 2), maximum: stride});
    Object.assign(this.usage.movement, {
      action: "jump",
      strength: SYSTEM.ACTOR.MOVEMENT_STRENGTHS.POWERFUL,
      targeting: "destination" // Strike only creatures where you land
    });
  }
};

/* -------------------------------------------- */

HOOKS.wildStrike = {
  acquireTargets(targets) {
    const lastAction = this.actor.lastConfirmedAction;
    for ( const target of targets ) {
      if ( !lastAction?.targets?.has(target.actor) ) target.error ??= `${this.name} must attack the same target as the Strike which it follows.`;
    }
    // TODO somehow require this to use a different weapon than the prior confirmed strike
  }
};

/* -------------------------------------------- */
/*  Primalist Elemental Stances                 */
/* -------------------------------------------- */

// Thin shims keyed to each Stance's canonical Rune; validation and effect-stream logic live on the talent hook
// (crucible.api.hooks.talent.primalist0000000)
HOOKS.stormStance = {
  canUse() { return crucible.api.hooks.talent.primalist0000000._canUseStance(this, "storm"); },
  preActivate() { crucible.api.hooks.talent.primalist0000000._activateStance(this, "storm"); }
};

HOOKS.cinderStance = {
  canUse() { return crucible.api.hooks.talent.primalist0000000._canUseStance(this, "flame"); },
  preActivate() { crucible.api.hooks.talent.primalist0000000._activateStance(this, "flame"); }
};

HOOKS.waterStance = {
  canUse() { return crucible.api.hooks.talent.primalist0000000._canUseStance(this, "frost"); },
  preActivate() { crucible.api.hooks.talent.primalist0000000._activateStance(this, "frost"); }
};

HOOKS.stoneStance = {
  canUse() { return crucible.api.hooks.talent.primalist0000000._canUseStance(this, "earth"); },
  preActivate() { crucible.api.hooks.talent.primalist0000000._activateStance(this, "earth"); }
};

/* -------------------------------------------- */

HOOKS.ancestralGrove = {
  prepare() {
    this.persistRegion = true;
  },
  async confirm(reverse) {
    if ( reverse || !this.region ) return;
    const {effect: groveEffect} = this.selfEvents?.getPrimaryEffect() ?? {};
    const tokenUuid = groveEffect?.system.summons?.[0];
    const token = tokenUuid ? fromUuidSync(tokenUuid) : null;
    if ( !token ) return;

    // Sync region position with token placement
    const {x, y, width, height, shape, level, elevation, depth} = token._source;
    const {distance, distancePixels} = token.parent.dimensions;
    const range = 20; // Grove reach: 20 ft beyond the Guardian's footprint (tunable)
    await this.region.update({
      name: "Grove of the Ancestors",
      restriction: {enabled: false, type: "move"},
      shapes: [{type: "emanation", base: {type: "token", x, y, width, height, shape}, radius: range * distancePixels}],
      elevation: {bottom: elevation - range, top: elevation + (depth * distance) + range},
      attachment: {token: token.id},
      levels: [level]
    });

    // Register the region placement on the active effect
    groveEffect.system.regions = [...(groveEffect.system.regions ?? []), this.region.uuid];
  }
};

/* -------------------------------------------- */

export default HOOKS;
