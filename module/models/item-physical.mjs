import {SYSTEM} from "../const/system.mjs";
import * as crucibleFields from "./fields.mjs";

/**
 * @import {CrucibleItemCategory, ItemProperty} from "../const/items.mjs";
 */

/**
 * A data structure which is shared by all physical items.
 */
export default class CruciblePhysicalItem extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      identifier: new crucibleFields.ItemIdentifierField(),
      category: new fields.StringField({required: true, choices: this.ITEM_CATEGORIES, initial: this.DEFAULT_CATEGORY}),
      craft: new fields.StringField({required: true, blank: true, choices: () => {
        return Object.fromEntries(Object.entries(SYSTEM.SKILLS).filter(([, skill]) => skill.group === "trade"));
      }}),
      quantity: new fields.NumberField({required: true, nullable: false, integer: true, initial: 1, min: 0}),
      weight: new fields.NumberField({required: true, nullable: false, integer: true, initial: 0, min: 0}),
      price: new fields.NumberField({required: true, nullable: false, integer: true, initial: 0, min: 0}),
      quality: new fields.StringField({required: true, choices: SYSTEM.ITEM.QUALITY_TIERS, initial: "standard"}),
      broken: new fields.BooleanField({initial: false}),
      enchantment: new fields.StringField({required: true, choices: SYSTEM.ITEM.ENCHANTMENT_TIERS, initial: "mundane"}), // TODO: derive from affixes instead of storing directly
      equipped: new fields.BooleanField(),
      invested: new fields.BooleanField(),
      properties: new fields.SetField(new fields.StringField({required: true, choices: this.ITEM_PROPERTIES})),
      description: new fields.SchemaField({
        public: new fields.HTMLField(),
        private: new fields.HTMLField()
      }),
      actions: new fields.ArrayField(new crucibleFields.CrucibleActionField())
    };
  }

  /**
   * Allowed categories for this item type.
   * @type {Record<string, CrucibleItemCategory>}
   */
  static ITEM_CATEGORIES = {};

  /**
   * The default category for new items of this type
   * @type {string}
   */
  static DEFAULT_CATEGORY = "";

  /**
   * Define the set of property tags which can be applied to this item type.
   * @type {Record<string, ItemProperty>}
   */
  static ITEM_PROPERTIES = {};

  /**
   * The Handlebars template used to render this item as a line item for tooltips or as a partial.
   * @type {string}
   */
  static TOOLTIP_TEMPLATE = "systems/crucible/templates/tooltips/tooltip-physical.hbs";

  /**
   * The template used to render this physical item inline.
   * @type {string}
   */
  static INLINE_TEMPLATE_PATH = "systems/crucible/templates/sheets/item/equipment-inline.hbs";

  /**
   * Is this item type equipable?
   * @type {boolean}
   */
  static EQUIPABLE = true;

  /**
   * Does this item type support embedded affixes?
   * @type {boolean}
   */
  static AFFIXABLE = false;

  /**
   * Which fields should be considered "stateful".
   * This informs tag presentation as well as item snapshot or restoration.
   * @type {string[]}
   */
  static STATEFUL_FIELDS = ["equipped", "dropped", "invested", "broken", "quantity"];

  /** @override */
  static LOCALIZATION_PREFIXES = ["ITEM"];

  /* -------------------------------------------- */

  /**
   * Item configuration data.
   * @type {{category: CrucibleItemCategory, quality: ItemQualityTier, enchantment: ItemEnchantmentTier}}
   */
  config;

  /**
   * Item rarity score, the sum of its physical rarity from quality and properties and its total affix tier.
   * @type {number}
   */
  rarity;

  /**
   * The total affix tier of the item, or the equivalent tier of a fixed enchantment, which sets its enchantment value.
   * @type {number}
   */
  affixTiers;

  /**
   * The affix capacity for this item, split between prefix and suffix budgets.
   * Each half of the item's quality capacity is allocated to one affix type.
   * Only present on item types where AFFIXABLE is true.
   * @type {{prefix: {total: number, spent: number, available: number}, suffix: {total: number, spent: number, available: number}}|undefined}
   */
  affixCapacity;

  /**
   * A mapping of affix ActiveEffects on this item, keyed by their unique identifier.
   * Populated during prepareBaseData for affixable item types.
   * @type {Record<string, CrucibleActiveEffect>}
   */
  affixes = {};

  /** @inheritDoc */
  static migrateData(source) {
    source = super.migrateData(source);

    // Strip item properties that are no longer valid choices, or have been flagged as deprecated
    if ( Array.isArray(source.properties) ) {
      source.properties = source.properties.filter(p => {
        const cfg = this.ITEM_PROPERTIES[p];
        return cfg && !cfg.deprecated;
      });
    }
    return source;
  }

  /* -------------------------------------------- */

  /**
   * Does this item bear an affix which carries the "cursed" property?
   * @type {boolean}
   */
  get isCursed() {
    return this.parent.effects.some(e => (e.type === "affix") && e.system.properties.has("cursed"));
  }

  /**
   * Does this item require investment?
   * @type {boolean}
   */
  get requiresInvestment() {
    return this.properties.has("investment");
  }

  /**
   * Should this item's effects be suppressed?
   * @type {boolean}
   */
  get activeEffectsSuppressed() {
    if ( !this.constructor.EQUIPABLE ) return false;
    return !this.equipped || (this.requiresInvestment && !this.invested);
  }

  /* -------------------------------------------- */
  /*  Data Preparation                            */
  /* -------------------------------------------- */

  /**
   * Prepare base data used by all physical items.
   */
  prepareBaseData() {

    // Item Category
    const categories = this.constructor.ITEM_CATEGORIES;
    const category = categories[this.category] || categories[this.constructor.DEFAULT_CATEGORY];

    // Item Quality
    const qualities = SYSTEM.ITEM.QUALITY_TIERS;
    const quality = qualities[this.quality] || qualities.standard;

    // Enchantment Level
    const enchantments = SYSTEM.ITEM.ENCHANTMENT_TIERS;
    const enchantment = enchantments[this.enchantment] || enchantments.mundane;

    // Item Configuration
    this.config = {category, quality, enchantment};
    this.rarity = quality.rarity;

    // Item Properties
    for ( const p of this.properties ) {
      const prop = this.constructor.ITEM_PROPERTIES[p];
      if ( prop.rarity ) this.rarity += prop.rarity;
    }
  }

  /* -------------------------------------------- */

  /**
   * Prepare derived data used by all physical items.
   * Affix computation occurs here because it requires embedded documents to be initialized.
   */
  prepareDerivedData() {

    // Compute affix capacity and current affix consumption
    if ( this.constructor.AFFIXABLE && !this.properties.has("unique") ) {
      const affixes = this.affixes = {};
      let prefixSpent = 0;
      let suffixSpent = 0;
      for ( const effect of this.parent.effects ) {
        if ( effect.type === "affix" ) {
          affixes[effect.system.identifier] = effect;
          if ( effect.system.affixType === "prefix" ) prefixSpent += effect.system.tier.value;
          else suffixSpent += effect.system.tier.value;
        }
      }
      const halfCapacity = this.config.quality.capacity / 2;
      this.affixCapacity = {
        prefix: {total: halfCapacity, spent: prefixSpent, available: halfCapacity - prefixSpent},
        suffix: {total: halfCapacity, spent: suffixSpent, available: halfCapacity - suffixSpent}
      };
      const totalTier = prefixSpent + suffixSpent;
      if ( totalTier > 0 ) {
        this.config.enchantment = CruciblePhysicalItem.#deriveEnchantmentTier(totalTier);
        this.config.enchantmentDerived = true;
      }
      this.affixTiers = totalTier;
      this.#prepareAffixActions();
    }
    else this.affixTiers = this.config.enchantment.affixTiers;
    this.rarity += this.affixTiers;

    // Compute scaled price
    this.price = this._preparePrice();
  }

  /* -------------------------------------------- */

  /**
   * Absorb actions provided by affixes, appending them to the item's own actions array.
   * Affix actions with IDs that collide with item-level actions are skipped with a warning.
   */
  #prepareAffixActions() {
    const itemActionIds = new Set(this.actions.map(a => a.id));
    for ( const affix of Object.values(this.affixes) ) {
      if ( !affix.system.actions?.length ) continue;
      for ( const action of affix.system.actions ) {
        if ( itemActionIds.has(action.id) ) {
          console.warn(`${this.parent.name}: Affix "${affix.name}" action "${action.id}" `
            + `ignored because it overlaps with an item-level action.`);
          continue;
        }
        itemActionIds.add(action.id);
        this.actions.push(action);
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Compute the price that would be charged for the item based on its base price, rarity, and affix tiers.
   * @returns {number}
   * @protected
   */
  _preparePrice() {
    return CruciblePhysicalItem.computePrice(this.price, this.rarity - this.affixTiers, this.affixTiers);
  }

  /* -------------------------------------------- */
  /*  Helper Methods                              */
  /* -------------------------------------------- */

  /**
   * Derive an enchantment tier from a total affix tier value.
   * @param {number} affixTiers     The sum of all affix tier values on the item
   * @returns {ItemEnchantmentTier}
   */
  static #deriveEnchantmentTier(affixTiers) {
    const ET = SYSTEM.ITEM.ENCHANTMENT_TIERS;
    if ( affixTiers >= 5 ) return ET.legendary;
    if ( affixTiers >= 3 ) return ET.major;
    if ( affixTiers >= 1 ) return ET.minor;
    return ET.mundane;
  }

  /* -------------------------------------------- */

  /**
   * Compute the scaled price for an item as the sum of its physical value and its enchantment value.
   * @param {number} basePrice        The base price of the item at standard quality
   * @param {number} physicalRarity   The rarity of the physical item from quality and properties alone
   * @param {number} [affixTiers=0]   The total affix tier of the item's enchantment
   * @returns {number}
   */
  static computePrice(basePrice, physicalRarity, affixTiers=0) {
    const physical = physicalRarity < 0
      ? Math.floor(basePrice / (1 - physicalRarity))
      : basePrice * Math.pow(physicalRarity + 1, 3);
    const values = SYSTEM.ITEM.ENCHANTMENT_VALUES;
    return physical + values[Math.clamp(affixTiers, 0, values.length - 1)];
  }

  /* -------------------------------------------- */

  /**
   * Construct a deterministic name for an Item using a base item and an array of affixes.
   * The "standard" quality tier is the unmarked state and never contributes a prefix.
   * @param {string} baseName           The name of the base item being composed
   * @param {CrucibleItem[]} affixes    Affixes which belong to the item
   * @param {string} quality            A quality tier id, applied when the item has no prefix affixes.
   *                                    Pass a blank string for items which never display quality, such as
   *                                    natural weapons and armor.
   * @param {object} [options]
   * @param {boolean} [options.broken=false]  Is the item broken?
   * @returns {string}                  The composed item name
   */
  static composeItemName(baseName, affixes, quality, {broken=false}={}) {
    const name = CruciblePhysicalItem.#composeUnbrokenName(baseName, affixes, quality);
    return broken ? _loc("ITEM.COMPOSED_NAME.Broken", {name}) : name;
  }

  /* -------------------------------------------- */

  /**
   * Compose the name of an item from its base name, affixes, and quality, without regard to its broken state.
   * @param {string} baseName           The name of the base item being composed
   * @param {CrucibleItem[]} affixes    Affixes which belong to the item
   * @param {string} quality            A quality tier id, or a blank string
   * @returns {string}
   */
  static #composeUnbrokenName(baseName, affixes, quality) {

    // No affixes, quality only
    const qualityTier = quality === "standard" ? null : SYSTEM.ITEM.QUALITY_TIERS[quality];
    const qualityPrefix = qualityTier ? _loc(qualityTier.label) : "";
    if ( !affixes.length ) {
      if ( !qualityPrefix ) return baseName;
      return _loc("ITEM.COMPOSED_NAME.Prefix", {prefixes: qualityPrefix, name: baseName});
    }

    // Organize affixes
    const listFormatter = new Intl.ListFormat(game.i18n.lang, {style: "narrow", type: "unit"});
    const prefixes = [];
    const suffixes = [];
    for ( const affix of foundry.utils.iterateValues(affixes) ) {
      const adj = affix.system.adjective || affix.name;
      if ( affix.system.affixType === "prefix" ) prefixes.push(adj);
      else suffixes.push(adj);
    }

    // Compose affixed name
    let name = baseName;
    const prefixString = prefixes.length ? listFormatter.format(prefixes) : qualityPrefix;
    const suffixString = suffixes.length ? listFormatter.format(suffixes) : "";
    if ( prefixString ) name = _loc("ITEM.COMPOSED_NAME.Prefix", {prefixes: prefixString, name});
    if ( suffixString ) name = _loc("ITEM.COMPOSED_NAME.Suffix", {suffixes: suffixString, name});
    return name;
  }

  /* -------------------------------------------- */

  /**
   * Divide the data of an item acquired in some quantity into units, one stack if stackable or else one item each.
   * @param {object} itemData     Item source data, which becomes the first unit
   * @param {number} quantity     The quantity acquired
   * @returns {object[]}          Item data for each unit
   */
  static unstackItemData(itemData, quantity) {
    if ( itemData.system.properties?.includes("stackable") ) {
      itemData.system.quantity = quantity;
      return [itemData];
    }
    itemData.system.quantity = 1;
    return Array.from({length: quantity}, (_, i) => (i ? foundry.utils.deepClone(itemData) : itemData));
  }

  /* -------------------------------------------- */

  /**
   * Iterate the owning Actor's effects which exist because this item was deployed and end when it is recovered.
   * @yields {CrucibleActiveEffect}
   */
  *deployedEffects() {
    const item = this.parent;
    for ( const effect of item.actor?.effects ?? [] ) {
      if ( (effect.origin === item.uuid) && effect.system.properties?.has("deployed") ) yield effect;
    }
  }

  /* -------------------------------------------- */

  /**
   * Return an object of string formatted tag data which describes this item type.
   * @param {string} [scope="full"]       The scope of tags being retrieved, "full" or "short"
   * @returns {Record<string, string>}    The tags which describe this item
   */
  getTags(scope="full") {
    const {QUALITY_TIERS: QT} = SYSTEM.ITEM;
    const type = this.parent.type;
    const rules = SYSTEM.RULES[type] ?? {};
    const tags = {};
    const categoryLabel = this.config.category.label;
    tags.category = (this.category in rules)
      ? {label: categoryLabel, dataset: {"rule-id": `${type}.${this.category}`}} : categoryLabel;
    if ( this.quality && (this.quality !== "standard") ) tags.quality = QT[this.quality].label;
    if ( this.config.enchantment.id !== "mundane" ) tags.enchantment = this.config.enchantment.label;
    if ( this.isCursed ) tags.cursed = {label: SYSTEM.ITEM.AFFIX_PROPERTIES.cursed.label, unmet: true};
    if ( this.broken ) tags.broken = this.schema.fields.broken.label;
    if ( this.equipped ) tags.equipped = this.schema.fields.equipped.label;
    else if ( this.parent.parent && !this.dropped ) tags.equipped = _loc("ITEM.PROPERTIES.Unequipped");
    if ( this.dropped ) tags.dropped = this.schema.fields.dropped.label;
    if ( this.requiresInvestment ) tags.invested = this.invested ? this.schema.fields.invested.label
      : _loc("ITEM.PROPERTIES.NotInvested");

    // Properties, whose tooltips are extracted from the rules journal when documented there
    for ( const prop of this.properties ) {
      if ( ["investment", "stackable"].includes(prop) ) continue;
      const cfg = this.constructor.ITEM_PROPERTIES[prop];
      tags[prop] = (prop in rules) ? {label: cfg.label, dataset: {"rule-id": `${type}.${prop}`}} : cfg;
    }
    return tags;
  }

  /* -------------------------------------------- */

  /**
   * Render this physical item as HTML for a tooltip card.
   * @returns {Promise<string>}
   */
  async renderCard() {
    await foundry.applications.handlebars.loadTemplates([this.constructor.TOOLTIP_TEMPLATE]);
    const preparedTags = {
      stateful: {},
      permanent: this.getTags("full")
    };
    for ( const tag of this.constructor.STATEFUL_FIELDS ) {
      if ( preparedTags.permanent[tag] ) {
        preparedTags.stateful[tag] = preparedTags.permanent[tag];
        delete preparedTags.permanent[tag];
      }
    }
    const item = this.parent;
    return foundry.applications.handlebars.renderTemplate(this.constructor.TOOLTIP_TEMPLATE, {
      item,
      descriptionHTML: await CONFIG.ux.TextEditor.enrichHTML(this.description.public, {relativeTo: item}),
      tags: preparedTags,
      actions: await item.prepareActionsContext()
    });
  }

  /* -------------------------------------------- */

  /**
   * Render this physical item as HTML for inline display.
   * @param {object} [options]
   * @param {boolean} [options.showRemove]     Whether to show a "Remove Equipment" button
   * @param {boolean} [options.showEquipped]   Whether to show an "Equipped" toggle button
   * @param {boolean} [options.showScaled]     Whether to show a "Scale Automatically" toggle button
   * @param {number} [options.equipmentIndex]  Index in a granted equipment list, rendering a quantity input
   * @param {number} [options.quantity]        A granted quantity which overrides the item's own quantity
   * @param {boolean} [options.equipped]       A granted equipped state which overrides the item's own state
   * @param {boolean} [options.scaled]         A granted automatic scaling state to display
   * @param {string} [options.uuid]            Override the emitted data-uuid, e.g. for an invalid placeholder
   * @returns {Promise<string>}
   */
  async renderInline({showRemove=false, showEquipped=false, showScaled=false, equipmentIndex, quantity, equipped,
    scaled=false, uuid}={}) {
    quantity ??= this.quantity;
    equipped ??= this.equipped;
    return foundry.applications.handlebars.renderTemplate(this.constructor.INLINE_TEMPLATE_PATH, {
      uuid: uuid ?? this.parent.uuid,
      name: this.parent.name,
      img: this.parent.img,
      cssClass: [this.parent.type, equipped ? "equipped" : ""].filterJoin(" "),
      description: await CONFIG.ux.TextEditor.enrichHTML(this.description.public, {relativeTo: this.parent}),
      tags: this.getTags(),
      showControls: showRemove || showEquipped || showScaled,
      showRemove,
      showEquipped,
      showScaled,
      showQuantity: equipmentIndex !== undefined,
      equipmentIndex,
      quantity,
      equipped,
      scaled
    });
  }

  /* -------------------------------------------- */

  /** @override */
  async toEmbed(config, _options) {
    const container = document.createElement("section");

    // Description only
    if ( config.values.includes("description") ) {
      container.innerHTML = await CONFIG.ux.TextEditor.enrichHTML(this.description.public);
      return container;
    }

    // Embedded Item card
    container.classList = "crucible item-embed";
    container.innerHTML = await this.renderCard();
    if ( config.values.includes("centered") ) container.firstElementChild.classList.add("centered");
    return container;
  }
}
