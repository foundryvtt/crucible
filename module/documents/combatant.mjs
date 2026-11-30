import InitiativeCheck from "../dice/initiative-check.mjs";


export default class CrucibleCombatant extends Combatant {

  /**
   * Conveniently retrieve the ability bonus that modifies a combatant's initiative.
   * @type {number}
   */
  get abilityBonus() {
    return this.actor?.getAbilityBonus(["dexterity", "intellect"]) || 0;
  }

  /* -------------------------------------------- */

  /** @override */
  getInitiativeRoll(formula) {
    const boons = {};
    const banes = {};
    const rollData = {actorId: this.actor?.id, ability: this.abilityBonus, skill: 0, enchantment: 0, boons, banes};
    if ( this.actor ) {
      if ( this.actor.isIncapacitated || !this.actor.abilities.dexterity.value ) rollData.incapacitated = true;
      else if ( this.actor.statuses.has("unaware") ) rollData.unaware = true;

      // Boons and Banes
      const action = this.actor.system.resources.action.value;
      if ( this.parent.round && action ) boons.action = {label: "Reserved Action", number: action};
      const {weapons, armor} = this.actor.equipment;
      if ( weapons.slow ) banes.slow = {label: "Slow Weaponry", number: weapons.slow};
      if ( this.actor.statuses.has("broken") ) banes.broken = {label: "Broken", number: 2};
      if ( this.actor.statuses.has("hexed") ) banes.hexed = {label: CONFIG.statusEffects.hexed.name, number: 1};
      if ( armor.system.properties.has("bulky") ) banes.bulky = {label: "Bulky Armor", number: 2};

      // Adversary Ranks
      if ( this.actor.type === "adversary" ) {
        const r = this.actor.system.advancement.rank;
        if ( r === "elite" ) boons.rank = {label: "Elite", number: 2};
        else if ( r === "boss" ) boons.rank = {label: "Boss", number: 4};
      }

      // Actor Hooks
      this.actor.callActorHooks("prepareStandardCheck", rollData);
      this.actor.callActorHooks("prepareInitiativeCheck", rollData);
    }
    return new InitiativeCheck(rollData);
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);
    if ( this.actor ) {
      this.actor.reset();
      this.actor.render(false);
    }
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onDelete(options, userId) {
    super._onDelete(options, userId);
    if ( this.actor ) {
      this.actor.reset();
      this.actor.render(false);
    }
  }
}
