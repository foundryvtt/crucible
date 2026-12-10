import CrucibleBaseActorSheet from "./base-actor-sheet.mjs";
import {awardCurrency} from "../../enrichers.mjs";

/**
 * A CrucibleBaseActorSheet subclass used to configure Actors of the "adversary" type.
 */
export default class AdversarySheet extends CrucibleBaseActorSheet {

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    actor: {
      type: "adversary"
    },
    actions: {
      configureTrader: AdversarySheet.#onConfigureTrader,
      editArchetype: AdversarySheet.#onEditArchetype,
      editTaxonomy: AdversarySheet.#onEditTaxonomy,
      levelDecrease: AdversarySheet.#onLevelDecrease,
      levelIncrease: AdversarySheet.#onLevelIncrease,
      restockTrader: AdversarySheet.#onRestockTrader,
      splitCurrency: AdversarySheet.#onSplitCurrency,
      toggleImportant: AdversarySheet.#onToggleImportant
    }
  };

  static {
    this._initializeActorSheetClass();
  }

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const {actor: a, source: s, incomplete: i} = context;
    const {rank, level} = a.system.advancement;

    // Expand Context
    Object.assign(context, {
      archetypeName: a.system.details.archetype?.name || _loc("ARCHETYPE.SHEET.Choose"),
      taxonomyName: a.system.details.taxonomy?.name || _loc("TAXONOMY.SHEET.Choose"),
      canPurchaseTalents: false,
      splitCurrency: game.user.isGM ? {disabled: a.system.currency <= 0} : null,
      threats: SYSTEM.THREAT_RANKS,
      threat: SYSTEM.THREAT_RANKS[rank],
      levelDisplay: this.#getLevelDisplay(level),
      canLevelUp: level < 24,
      canLevelDown: level !== 0, // Level zero sits beneath the fractional band, not between it and level one
      importantTooltip: _loc(a.system.advancement.important ? "ADVANCEMENT.MarkNotImportant" : "ADVANCEMENT.MarkImportant"),
      trader: game.user.isGM ? this.#prepareTrader() : null
    });

    // Incomplete Tasks
    Object.assign(i, {
      taxonomy: !s.system.details.taxonomy?.name,
      archetype: !s.system.details.archetype?.name
    });
    return context;
  }

  /* -------------------------------------------- */

  /**
   * Get the display string for the Adversary level.
   * @param {number} level    The true numerical level
   * @returns {string}        The displayed string level
   */
  #getLevelDisplay(level) {
    if ( level > 0 ) return String(level);
    if ( level === 0 ) return "0";
    return `1/${1 - level}`;
  }

  /* -------------------------------------------- */

  /**
   * Prepare a summary of this Adversary's configuration as a merchant, with its disposition between its rates.
   * @returns {object}
   */
  #prepareTrader() {
    const {enabled, disposition, personality} = this.actor.system.trade;
    const {rates, disposition: {min, max}, preferences} = SYSTEM.TRADE;
    const skills = Object.keys(personality);
    return {
      enabled,
      preset: crucible.api.models.CrucibleTradeMessage.getTradePreset(this.actor.system.trade.stock.preset)?.label,
      preferences: Object.values(preferences).reverse().map(preference => {
        const skill = SYSTEM.SKILLS[skills.find(id => personality[id] === preference.id)];
        return {label: skill.label, img: skill.icon, preference: preference.label, icon: preference.icon,
          cssClass: preference.id};
      }),
      label: _loc("TRADE.DISPOSITION.Label", {disposition: disposition.signedString()}),
      pct: Math.round(((disposition - min) / (max - min)) * 100),
      buy: _loc("TRADE.RATES.Buy", {pct: Math.round((rates.buy * 100) + disposition)}),
      sell: _loc("TRADE.RATES.Sell", {pct: Math.round((rates.sell * 100) - disposition)})
    };
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  /**
   * Handle click action to choose or edit the Archetype of this Adversary.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onEditArchetype(event) {
    await this.actor._viewDetailItem("archetype", {editable: false});
  }

  /* -------------------------------------------- */

  /**
   * Handle click action to choose or edit the Taxonomy of this Adversary.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onEditTaxonomy(event) {
    await this.actor._viewDetailItem("taxonomy", {editable: false});
  }

  /* -------------------------------------------- */

  /**
   * Handle click action to decrease the level of the Adversary.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onLevelDecrease(event) {
    const l = this.actor.system.advancement.level;
    let next;
    if ( l === 1 ) next = -1;
    else if ( l === -5 ) next = 0; // The schema floors the fractional band at 1/6, below which only level zero lies
    else next = Math.max(l - 1, -5);
    return this.actor.update({"system.advancement.level": next});
  }

  /* -------------------------------------------- */

  /**
   * Handle click action to increase the level of the Adversary.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onLevelIncrease(event) {
    const l = this.actor.system.advancement.level;
    let next;
    if ( l === 0 ) next = -5;
    else if ( l === -1 ) next = 1;
    else next = Math.min(l + 1, 24);
    return this.actor.update({"system.advancement.level": next});
  }

  /* -------------------------------------------- */

  /**
   * Configure this Adversary as a merchant: its willingness to trade, disposition, and preferred approaches.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onConfigureTrader(event) {
    const {fields} = this.actor.system.schema.fields.trade;
    const source = this.actor._source.system.trade;
    const content = document.createElement("div");
    const {CrucibleTradeMessage} = crucible.api.models;
    const archetypePreset = this.actor.system.details.archetype?.tradePreset;
    const archetypeLabel = archetypePreset
      && (CrucibleTradeMessage.getTradePreset(archetypePreset)?.label ?? archetypePreset);
    content.append(
      fields.enabled.toFormGroup({}, {name: "enabled", value: source.enabled}),
      fields.stock.fields.preset.toFormGroup({}, {
        name: "stock.preset",
        value: source.stock.preset,
        options: CrucibleTradeMessage.getTradePresetOptions(source.stock.preset),
        blank: archetypeLabel ? _loc("TRADE.PRESETS.Archetype", {preset: archetypeLabel}) : _loc("TRADE.PRESETS.NoPreset")
      }),
      fields.disposition.toFormGroup({}, {name: "disposition", value: source.disposition})
    );
    const personality = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = _loc("TRADE.PERSONALITY.Label");
    personality.append(legend);
    for ( const [skill, field] of Object.entries(fields.personality.fields) ) {
      personality.append(field.toFormGroup({label: _loc(SYSTEM.SKILLS[skill].label)},
        {name: `personality.${skill}`, value: source.personality[skill], localize: true}));
    }
    content.append(personality);
    const data = await foundry.applications.api.DialogV2.prompt({
      window: {title: _loc("TRADE.ACTIONS.ConfigureTrader"), icon: "fa-solid fa-scale-balanced"},
      position: {width: 400},
      content,
      ok: {callback: (_event, button) => new foundry.applications.ux.FormDataExtended(button.form).object},
      rejectClose: false
    });
    if ( !data ) return;
    data["stock.preset"] ||= null; // The blank option defers to the Archetype's preset
    try {
      await this.actor.update({system: {trade: foundry.utils.expandObject(data)}});
    } catch(err) {
      ui.notifications.error(err.message);
    }
  }

  /* -------------------------------------------- */

  /**
   * Restock this Adversary's generated merchant stock and coin now, regardless of when its stock expires.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onRestockTrader(event) {
    await this.actor.generateStock({restock: true});
    ui.notifications.info(_loc("TRADE.Restocked", {actor: this.actor.name}));
  }

  /* -------------------------------------------- */

  /**
   * Split this Adversary's currency among chosen party members as loot, leaving it with none.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onSplitCurrency(event) {
    const CrucibleActor = crucible.api.documents.CrucibleActor;
    const currency = CrucibleActor.allocateCurrency(this.actor.system.currency);
    for ( const [k, v] of Object.entries(currency) ) {
      if ( !v ) delete currency[k];
    }
    const recipients = await awardCurrency(currency);
    if ( recipients.size ) await this.actor.update({"system.currency": 0});
  }

  /* -------------------------------------------- */

  /**
   * Toggle whether this Adversary is designated as Important.
   * @this {AdversarySheet}
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  static async #onToggleImportant(event) {
    const important = !this.actor.system.advancement.important;
    return this.actor.update({"system.advancement.important": important});
  }

  /* -------------------------------------------- */
  /*  Drag and Drop                               */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onDropItem(event, item) {
    if ( !this.actor.isOwner ) return;
    switch (item.type) {
      case "ancestry":
        return this.actor.system.applyTaxonomy(item.system.toTaxonomy());
      case "archetype":
        return this.actor.system.applyArchetype(item);
      case "taxonomy":
        return this.actor.system.applyTaxonomy(item);
    }
    return super._onDropItem(event, item);
  }
}
