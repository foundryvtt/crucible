import CrucibleBaseActorSheet from "./base-actor-sheet.mjs";

/**
 * A CrucibleBaseActorSheet subclass used to configure Actors of the "hero" type.
 */
export default class HeroSheet extends CrucibleBaseActorSheet {

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    actor: {
      type: "hero"
    },
    actions: {
      editAncestry: HeroSheet.#onEditAncestry,
      editBackground: HeroSheet.#onEditBackground,
      levelUp: HeroSheet.#onLevelUp,
      proficiencyDecrease: HeroSheet.#onChangeProficiency,
      proficiencyIncrease: HeroSheet.#onChangeProficiency,
      resolveProgress: HeroSheet.#onResolveProgress
    }
  };

  static {
    this._initializeActorSheetClass();

    // FIXME Remove once Ember is updated to 0.6.0 requiring Crucible 0.10.1+ to account for TABS change
    Object.assign(this.TABS.sheet, {
      findIndex(...args) {
        return HeroSheet.TABS.sheet.tabs.findIndex(...args);
      },
      splice(...args) {
        return HeroSheet.TABS.sheet.tabs.splice(...args);
      }
    });
  }

  /**
   * The first unresolved progression requirement, whose tab the header warning navigates to.
   * @type {{label: string, tab: string}|null}
   */
  #nextProgressStep = null;

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const {actor: a, source: s, incomplete: i} = context;
    const {isL0} = a;
    const points = context.points = a.system.points;
    Object.assign(i, {isL0});

    // Expand Context
    Object.assign(context, {
      ancestryName: s.system.details.ancestry?.name || _loc("ANCESTRY.SHEET.Choose"),
      backgroundName: s.system.details.background?.name || _loc("BACKGROUND.SHEET.Choose"),
      capacity: a.system.capacity,
      talentTreeButtonText: _loc(`ACTOR.ACTIONS.TalentTree${game.system.tree.actor === a ? "Close" : "Open"}`)
    });

    // Advancement
    const adv = a.system.advancement;
    i.level = isL0 ? !i.progress : (adv.pct === 100);
    context.advancementTooltip = _loc("ADVANCEMENT.MilestoneTooltip", adv);

    // Progression Issues, ordered so the first is the next step the player should take
    const issues = [];
    if ( !s.system.details.ancestry?.name ) issues.push({label: "ACTOR.WARNINGS.NoAncestry", tab: "attributes"});
    if ( !s.system.details.background?.name ) issues.push({label: "ACTOR.WARNINGS.NoBackground", tab: "attributes"});
    if ( !isL0 ) {
      if ( points.ability.available < 0 ) issues.push({label: "ACTOR.WARNINGS.OverspentAbility", tab: "attributes"});
      else if ( points.ability.requireInput ) issues.push({label: "ACTOR.WARNINGS.UnderspentAbility", tab: "attributes"});
      if ( points.talent.available < 0 ) issues.push({label: "ACTOR.WARNINGS.OverspentTalent", tab: "talents"});
      else if ( points.talent.available ) issues.push({label: "ACTOR.WARNINGS.UnderspentTalent", tab: "talents"});
      if ( points.proficiency.available < 0 ) {
        issues.push({label: "ACTOR.WARNINGS.OverspentProficiency", tab: "proficiency"});
      }
      else if ( points.proficiency.available ) {
        issues.push({label: "ACTOR.WARNINGS.UnderspentProficiency", tab: "proficiency"});
      }
    }
    i.progress = !!issues.length;
    this.#nextProgressStep = issues[0] ?? null;
    if ( i.progress ) {
      const items = issues.reduce((s, {label}) => `${s}<li>${_loc(label)}</li>`, "");
      i.progressTooltip = `<h4>${_loc("ACTOR.ProgressionRequirements")}</h4><ol>${items}</ol>`;
    }

    // Allow extension of sheet context
    Hooks.callAll("crucible.prepareHeroSheetContext", this, context, options);
    return context;
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  /** @override */
  async _onClickAction(event, target) {
    event.preventDefault();
    event.stopPropagation();
    switch ( target.dataset.action ) {
      case "abilityDecrease":
        return this.actor.purchaseAbility(target.closest(".ability").dataset.ability, -1);
      case "abilityIncrease":
        return this.actor.purchaseAbility(target.closest(".ability").dataset.ability, 1);
      case "talentTree":
        return this.actor.toggleTalentTree();
      case "talentReset":
        return this.actor.resetTalents();
      case "proficiencyReset":
        return this.actor.resetTraining();
    }
  }

  /* -------------------------------------------- */

  /**
   * Handle click action to level up.
   * @this {HeroSheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onLevelUp(event) {
    game.tooltip.deactivate();
    await this.actor.levelUp(1);
  }

  /* -------------------------------------------- */

  /**
   * Handle click actions to allocate or reclaim a training point.
   * @this {HeroSheet}
   * @param {PointerEvent} event
   * @param {HTMLButtonElement} target
   * @returns {Promise<void>}
   */
  static async #onChangeProficiency(event, target) {
    const {training} = target.closest(".line-item.training").dataset;
    const delta = target.dataset.action === "proficiencyIncrease" ? 1 : -1;
    await this.actor.purchaseTraining(training, delta);
  }

  /* -------------------------------------------- */

  /**
   * Handle click action to choose or edit your Ancestry.
   * @this {HeroSheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onEditAncestry(event) {
    await this.actor._viewDetailItem("ancestry", {editable: false});
  }

  /* -------------------------------------------- */

  /**
   * Handle click action to choose or edit your Background.
   * @this {HeroSheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onEditBackground(event) {
    await this.actor._viewDetailItem("background", {editable: false});
  }

  /* -------------------------------------------- */

  /**
   * Handle click action to activate the tab where the next unmet progression requirement is resolved.
   * @this {HeroSheet}
   * @param {PointerEvent} event
   */
  static #onResolveProgress(event) {
    if ( !this.#nextProgressStep ) return;
    game.tooltip.deactivate();
    this.changeTab(this.#nextProgressStep.tab, "sheet");
  }

  /* -------------------------------------------- */
  /*  Drag and Drop                               */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onDropItem(event, item) {
    if ( !this.actor.isOwner ) return;
    switch (item.type) {
      case "ancestry":
        await this.actor.system.applyAncestry(item);
        return;
      case "background":
        await this.actor.system.applyBackground(item);
        return;
      case "spell":
        try {
          this.actor.canLearnIconicSpell(item);
        } catch(err) {
          ui.notifications.warn(err.message);
          return;
        }
        break;
      case "talent":
        const canGrant = game.user.isGM && (!item.system.nodes.size || item.system.isOrigin);
        if ( !canGrant && !crucible.developmentMode ) {
          ui.notifications.error(_loc("ACTOR.WARNINGS.NoDragTalent"));
          return;
        }
        if ( this.actor.items.has(item.id) ) {
          ui.notifications.warn(_loc("TALENT.WARNINGS.AlreadyOwned", {name: item.name}));
          return;
        }
        break;
    }
    return super._onDropItem(event, item);
  }
}
