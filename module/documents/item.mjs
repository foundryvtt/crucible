/**
 * @import CrucibleActiveEffect from "./active-effect.mjs"
 * @import CruciblePhysicalItem from "../models/item-physical.mjs"
 */

/**
 * @typedef CrucibleItemSnapshot
 * A serializable snapshot of item stateful data, captured at action-use time. Structured as an item update object.
 * Each item subtype declares its own STATEFUL_FIELDS; properties not relevant to a given subtype will be absent.
 * @property {string} _id                           The Item ID
 * @property {object} system                        The stateful system data
 * @property {boolean} [system.broken]              Was the item broken?
 * @property {boolean} [system.dropped]             Was the item dropped?
 * @property {boolean} [system.equipped]            Was the item equipped?
 * @property {boolean} [system.invested]            Was the item invested?
 * @property {boolean} [system.loaded]              Was the weapon loaded?
 * @property {number} [system.quantity]              Item stack quantity
 * @property {number} [system.slot]                 Weapon equipment slot
 * @property {object} [system.uses]                 Consumable remaining uses
 */

/**
 * @typedef CrucibleItemRandomizeOptions
 * Constraints on a randomized item; each omitted constraint leaves that aspect of the item unconstrained.
 * @property {{min?: number, max?: number}} [price]     Price range in currency
 * @property {string} [baseUuid]                        UUID of a specific base item to enchant
 * @property {string[]} [identifiers]                   Identifiers of eligible base items
 * @property {string|string[]} [itemTypes]              Item type or "type.category" filter(s)
 * @property {string|string[]} [craft]                  Trade Skill(s) which made the base item, "" for none
 * @property {string|string[]} [quality]                Quality tier, or tiers, which the item may have
 * @property {{min?: number, max?: number}} [rarity]    Overall rarity range, exceeded only by unreachable bases
 * @property {boolean} [broken]                         Force the item to be broken or not
 * @property {boolean} [enchanted]                      Force the item to bear affixes or not
 * @property {boolean} [stackable]                      Require a stackable item, priced as a whole stack
 * @property {number} [maxRetries=10]                   Maximum retry attempts
 * @property {function(): number} [random]              A source of random numbers in [0, 1)
 */

/**
 * @typedef {Pick<CrucibleItemRandomizeOptions, "quality"|"broken"|"enchanted"|"random">
 *   & {price: {min: number, max: number}, rarity: {min: number, max: number}}} CrucibleItemRandomizeConstraints
 * Randomization constraints resolved for each draw, with price and rarity ranges bounded at both ends.
 */

/**
 * An Item subclass which handles system specific logic for the Item document type.
 */
export default class CrucibleItem extends foundry.documents.Item {

  /**
   * Cached form values from the last randomizeDialog invocation.
   * @type {object}
   */
  static #lastRandomizeParams = {priceMin: 1000, priceMax: 10000, baseUuid: "", itemTypes: [], quality: ""};

  /* -------------------------------------------- */
  /*  Item Attributes                             */
  /* -------------------------------------------- */

  /**
   * If this item belongs to a configured category, report the category identifier.
   * @returns {string}
   */
  get category() {
    return this.system.config?.category?.id || "";
  }

  /**
   * Item-specific configuration data which is constructed before any additional data preparation steps.
   * @type {object}
   */
  get config() {
    return this.system.config;
  }

  /**
   * An array of actions that this Item provides.
   * @type {CrucibleAction[]}
   */
  get actions() {
    return this.system?.actions || []; // FIXME core v14-dev bug should be fixed in 14.362
  }

  /**
   * Current talent rank for this Item
   * @type {TalentRankData}
   */
  get rank() {
    return this.system.currentRank;
  }

  /**
   * Should this item's effects be suppressed?
   * @type {boolean}
   */
  get activeEffectsSuppressed() {
    return this.system.activeEffectsSuppressed || false;
  }

  /**
   * Can this item be offered in a trade?
   * @type {boolean}
   */
  get isTradeable() {
    return (this.system instanceof crucible.api.models.CruciblePhysicalItem) && !this.system.equipped;
  }

  /* -------------------------------------------- */

  /**
   * Snapshot the stateful properties of this item at the time an Action is performed.
   * Properties outside the STATEFUL_FIELDS list are assumed to be permanent attributes of the item and not stateful.
   * @returns {CrucibleItemSnapshot}
   */
  snapshot() {
    const fields = this.system.constructor.STATEFUL_FIELDS;
    if ( !fields ) return {_id: this.id, system: {}};
    const source = this.system.toObject();
    return fields.reduce((obj, field) => {
      obj.system[field] = source[field];
      return obj;
    }, {_id: this.id, system: {}});
  }

  /* -------------------------------------------- */
  /*  Data Initialization                         */
  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @param {object} [options]
   * @param {boolean} [options.preview=false]     Construct an ephemeral preview, such as a trade ware or random loot
   */
  _configure({preview=false, ...options}={}) {
    super._configure(options);

    /**
     * Is this an ephemeral preview of an item which every user may observe but none may edit?
     * @type {boolean}
     */
    Object.defineProperty(this, "isPreview", {value: preview, writable: false});
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _initializeSource(data, options={}) {
    if ( options.preview ) data = {...data, ownership: {default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER}};
    return super._initializeSource(data, options);
  }

  /* -------------------------------------------- */
  /*  Validation                                  */
  /* -------------------------------------------- */

  /** @override */
  static validateJoint(data) {
    const itemModel = CONFIG.Item.dataModels[data.type];
    if ( itemModel?.AFFIXABLE ) CrucibleItem.#validateAffixes(data, itemModel);
  }

  /* -------------------------------------------- */

  /**
   * Validate the composition of affix effects against their parent item's type and enchantment capacity.
   * @param {Partial<ItemData>} data    Candidate Item data to persist
   * @param {typeof CruciblePhysicalItem} itemModel  The system data model of the item type
   * @throws {Error}                    An error if the composition of affixes is disallowed
   */
  static #validateAffixes(data, itemModel) {
    const AffixModel = CONFIG.ActiveEffect.dataModels.affix;

    // Build affix summaries from raw source effects
    const proposedAffixes = [];
    for ( const effect of (data.effects ?? []) ) {
      if ( effect.type !== "affix" ) continue;
      proposedAffixes.push({
        identifier: effect.system?.identifier,
        affixType: effect.system?.affixType,
        tierValue: effect.system?.tier?.value ?? 1,
        itemTypes: new Set(effect.system?.itemTypes ?? [])
      });
    }
    if ( !proposedAffixes.length ) return;

    // Unique items cannot have affixes
    const properties = new Set(data.system?.properties ?? []);
    if ( properties.has("unique") ) {
      throw new Error("Unique items cannot be enchanted with affixes.");
    }

    // Validate the proposed affix composition
    const TIERS = crucible.CONST.ITEM.QUALITY_TIERS;
    const quality = TIERS[data.system?.quality] ?? TIERS.standard;
    const halfCapacity = quality.capacity / 2;
    const category = data.system?.category ?? itemModel.DEFAULT_CATEGORY;
    const identifiers = new Set();
    let prefixSpent = 0;
    let suffixSpent = 0;
    for ( const affix of proposedAffixes ) {
      if ( identifiers.has(affix.identifier) ) {
        throw new Error(`Duplicate affix identifier "${affix.identifier}".`);
      }
      identifiers.add(affix.identifier);
      if ( !AffixModel.allowsItemType(affix.itemTypes, data.type, category) ) {
        throw new Error(`Affix "${affix.identifier}" cannot be applied to ${data.type} category "${category}".`);
      }
      if ( affix.affixType === "prefix" ) prefixSpent += affix.tierValue;
      else suffixSpent += affix.tierValue;
    }
    if ( prefixSpent > halfCapacity ) {
      throw new Error(`Prefix affixes (cost ${prefixSpent}) exceed the available prefix capacity of ${halfCapacity}.`);
    }
    if ( suffixSpent > halfCapacity ) {
      throw new Error(`Suffix affixes (cost ${suffixSpent}) exceed the available suffix capacity of ${halfCapacity}.`);
    }
  }

  /* -------------------------------------------- */
  /*  Drop Data                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  static async fromDropData(data) {
    if ( data.loot ) {
      const {baseUuid, affixes, ...options} = data.loot;
      return CrucibleItem.#fromLootDropData(baseUuid, affixes, options);
    }
    return super.fromDropData(data);
  }

  /* -------------------------------------------- */

  /**
   * Compose a loot item from a base item UUID and a set of affix configurations.
   * @param {string} baseUuid                       The UUID of the base item
   * @param {{id: string, tier: number}[]} affixes  Affix identifiers and tiers to apply
   * @param {object} [options]                      Additional options
   * @param {string} [options.quality]              Explicit quality tier, or auto-selected if omitted
   * @param {string} [options.name]                 Display name override, or auto-composed from affixes
   * @param {boolean} [options.broken]              Whether the item should be broken, if relevant
   * @param {string} [options.description]          Plain text public description, which also clears the private one
   * @param {string} [options.img]                  Item image override
   * @param {number} [options.quantity]             Stack quantity override, honored only for a stackable item
   * @returns {Promise<CrucibleItem>}               The generated item with enchantments applied
   * @throws {Error}                                An error if the requested affixes are incompatible with the item
   */
  static async #fromLootDropData(baseUuid, affixes, {quality, name, broken, description, img, quantity}={}) {

    // Resolve the base item
    const baseItem = await fromUuid(baseUuid);
    if ( !baseItem ) throw new Error(`Base item "${baseUuid}" not found.`);
    // Resolve affix documents from configured compendium packs
    const affixEffects = [];
    if ( affixes.length ) {
      const affixPacks = Array.from(crucible.CONFIG.packs.affix).map(id => game.packs.get(id)).filter(Boolean);
      const identifiers = new Set(affixes.map(a => a.id));
      const toLoad = new Map();
      for ( const pack of affixPacks ) {
        if ( !pack.indexed ) await pack.getIndex();
        if ( !toLoad.has(pack) ) toLoad.set(pack, []);
        for ( const idx of pack.index.values() ) {
          if ( !identifiers.size ) break;
          if ( identifiers.has(idx.system?.identifier) ) {
            toLoad.get(pack).push(idx._id);
            identifiers.delete(idx.system.identifier);
          }
        }
      }
      if ( identifiers.size ) {
        throw new Error(`Requested Affixes not found in compendium: ${Array.from(identifiers).join(", ")}`);
      }
      const affixData = {};
      await Promise.all(toLoad.entries().map(async ([pack, ids]) => {
        const docs = await pack.getDocuments({_id__in: ids});
        for ( const doc of docs ) affixData[doc.system.identifier] = doc.toObject();
      }));
      for ( const {id, tier} of affixes ) {
        const ae = affixData[id];
        ae.system.tier.value = Math.clamp(tier, ae.system.tier.min, ae.system.tier.max);
        affixEffects.push(ae);
      }
    }

    // Determine quality tier
    let selectedQuality = quality;
    if ( !selectedQuality && affixEffects.length ) {
      let prefixCost = 0;
      let suffixCost = 0;
      for ( const ae of affixEffects ) {
        if ( ae.system.affixType === "prefix" ) prefixCost += ae.system.tier.value;
        else suffixCost += ae.system.tier.value;
      }
      const QT = crucible.CONST.ITEM.QUALITY_TIERS;
      for ( const tier of Object.values(QT) ) {
        const half = tier.capacity / 2;
        if ( (prefixCost <= half) && (suffixCost <= half) ) {
          selectedQuality = tier.id;
          break;
        }
      }
      if ( !selectedQuality ) selectedQuality = "masterwork";
    }

    // Clone the base item with loot modifications
    const itemData = baseItem.toObject();
    if ( selectedQuality ) itemData.system.quality = selectedQuality;
    if ( broken ) itemData.system.broken = true;
    if ( img ) itemData.img = img;
    if ( quantity && baseItem.system.properties?.has("stackable") ) itemData.system.quantity = quantity;
    if ( description ) {
      itemData.system.description.public = `<p>${foundry.utils.escapeHTML(description)}</p>`;
      itemData.system.description.private = ""; // The base item's secret notes describe the base item, not this one
    }
    itemData.effects = [...(itemData.effects || []), ...affixEffects];

    // Compose the item name, including a possible prefix to denote its quality
    const {quality: baseQuality, properties} = baseItem.system;
    const unmarked = properties.has("natural") || (itemData.system.quality === baseQuality);
    itemData.name = name || crucible.api.models.CruciblePhysicalItem.composeItemName(baseItem.name, affixEffects,
      unmarked ? "" : itemData.system.quality, {broken}) || baseItem.name;

    // Flag compendium source
    itemData._stats ??= {};
    itemData._stats.compendiumSource = baseUuid;
    delete itemData._id;

    // Construct and validate the composed item
    try {
      return new this(itemData, {preview: true});
    } catch(err) {
      const reason = err.cause?.message || err.message;
      ui.notifications.error(game.i18n.format("ITEM.WARNINGS.LootDropError", {name: itemData.name, reason}));
      throw err;
    }
  }

  /* -------------------------------------------- */
  /*  Database Workflows                          */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _preCreate(data, options, user) {
    await super._preCreate(data, options, user);

    // Create Identifier
    if ( this.system.schema?.has("identifier") && !data.system?.identifier ) {
      this.system.updateSource({identifier: crucible.api.methods.generateId(this.name ?? this._id)});
    }

    // Handle Owned Item Creation
    if ( this.isOwned ) {
      switch (data.type) {
        case "ancestry":
          if ( this.parent.type === "hero" ) await this.parent.system.applyAncestry(this);
          return false;   // Prevent creation
        case "archetype":
          if ( this.parent.type === "adversary" ) await this.parent.system.applyArchetype(this);
          return false;   // Prevent creation
        case "background":
          if ( this.parent.type === "hero" ) await this.parent.system.applyBackground(this);
          return false;   // Prevent creation
        case "spell":
          try {
            this.parent.canLearnIconicSpell(this);
          } catch(err) {
            return false;
          }
          options.keepId = true;
          break;
        case "talent":
          options.keepId = true;
          options.keepEmbeddedIds = true;
          break;          // Allow creation
        case "taxonomy":
          if ( this.parent.type === "adversary" ) await this.parent.system.applyTaxonomy(this);
          return false;   // Prevent creation
      }
    }
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  async _preUpdate(data, options, user) {
    const allowed = await super._preUpdate(data, options, user);
    if ( allowed === false ) return false;

    // If physical item without stackable, clamp quantity to [0, 1]
    if ( !(this.system instanceof crucible.api.models.CruciblePhysicalItem) ) return;

    // Authored changes to an owned item preserve its presentation or detach it from the detail which granted it
    if ( this.actor && !options._crucibleSync ) this.#recordCustomization(data);

    // A cursed item cannot be willingly divested; only a Gamemaster may break the attachment
    if ( (data.system?.invested === false) && this.system.invested && !user.isGM && this.system.isCursed ) {
      ui.notifications.warn(_loc("ITEM.WARNINGS.CursedDivestment", {name: this.name}));
      return false;
    }

    // An equipped item is always a single unit; stacks may only exist while unequipped
    const willBeEquipped = data.system?.equipped ?? this.system.equipped;
    if ( willBeEquipped && ((data.system?.quantity ?? this.system.quantity) !== 1) ) {
      foundry.utils.setProperty(data, "system.quantity", 1);
    }

    // Increment quantity if the item is stackable
    const isStackable = (data.system?.properties && data.system.properties.includes("stackable"))
      ?? this.system.properties.has("stackable");
    if ( isStackable ) return;
    const currQuantity = data.system?.quantity ?? this.system.quantity;
    foundry.utils.setProperty(data, "system.quantity", Math.clamp(currQuantity, 0, 1));

    // Prevent marking an item as unique if it has affixes
    if ( data.system?.properties && this.system.constructor.AFFIXABLE ) {
      const newProperties = new Set(data.system.properties);
      const hasAffixes = this.effects.some(e => e.type === "affix");
      if ( newProperties.has("unique") && !this.system.properties.has("unique") && hasAffixes ) {
        ui.notifications.warn(_loc("ITEM.WARNINGS.UniqueWithAffixes", {name: this.name}));
        return false;
      }
    }

    // Prevent quality reduction if affixes require the current capacity
    if ( data.system?.quality && this.system.constructor.AFFIXABLE ) {
      const newQuality = crucible.CONST.ITEM.QUALITY_TIERS[data.system.quality];
      const capacity = this.system.affixCapacity;
      if ( newQuality && capacity ) {
        const newHalf = newQuality.capacity / 2;
        if ( (capacity.prefix.spent > newHalf) || (capacity.suffix.spent > newHalf) ) {
          ui.notifications.warn(_loc("ITEM.WARNINGS.QualityReductionBlocked", {name: this.name}));
          delete data.system.quality;
        }
      }
    }

    // Procedurally rename for a quality tier or broken state change, unless the update also explicitly renames the item
    const {quality=this.system.quality, broken=this.system.broken} = data.system ?? {};
    if ( (quality !== this.system.quality) || (broken !== this.system.broken) ) {
      const isRenamed = ("name" in data) && (data.name !== this.name);
      if ( !isRenamed && (await this.hasProceduralName()) ) {
        data.name = await this.getProceduralName({quality, broken});
      }
    }
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  _onUpdate(data, options, userId) {
    this._displayScrollingStatus(data);
    return super._onUpdate(data, options, userId);
  }

  /* -------------------------------------------- */

  /**
   * Carry this Item's gameplay state and any customized presentation into data synchronized from upstream sources.
   * @param {object} data     Upstream synchronization data, to be applied inplace
   * @internal
   */
  _retainCustomizations(data) {
    const source = this.toObject();
    data.system ??= {};
    for ( const field of (this.system.constructor.STATEFUL_FIELDS ?? []) ) {
      if ( source.system[field] !== undefined ) data.system[field] = source.system[field];
    }
    data.flags = foundry.utils.mergeObject(source.flags, data.flags ?? {}); // Preserve pre-existing item flags
    if ( !this.getFlag("crucible", "customized")?.presentation ) return;
    Object.assign(data, {name: source.name, img: source.img});
    data.system.description = source.system.description;
    foundry.utils.setProperty(data, "flags.crucible.customized.presentation", true);
    console.info(`Crucible | Synchronized ${this.name} [${this.uuid}] but kept its customized name, image, and`
      + " description, which may now be stale");
  }

  /* -------------------------------------------- */

  /**
   * Flag the authored presentation and mechanics changes in a pending update to this owned Item.
   * @param {object} data     The pending update data, mutated in place
   */
  #recordCustomization(data) {
    const stateful = this.system.constructor.STATEFUL_FIELDS;
    let presentation = false;
    let mechanical = false;
    for ( const [key, value] of Object.entries(foundry.utils.flattenObject(data)) ) {
      if ( foundry.utils.equals(foundry.utils.getProperty(this._source, key), value) ) continue;
      const [root, field] = key.split(".");
      if ( ["name", "img"].includes(root) || ((root === "system") && (field === "description")) ) presentation = true;
      else if ( (root === "system") && field && !stateful.includes(field) ) mechanical = true;
    }
    if ( presentation ) foundry.utils.setProperty(data, "flags.crucible.customized.presentation", true);
    if ( mechanical && this.actor.isSyncedGrant(this) ) {
      foundry.utils.setProperty(data, "flags.crucible.customized.mechanics", true);
    }
  }

  /* -------------------------------------------- */
  /*  Helper Methods                              */
  /* -------------------------------------------- */

  /**
   * Provide an array of detail tags which are shown in each item description
   * @param {string} [scope="full"]       The scope of tags being retrieved, "full" or "short"
   * @returns {Record<string, string>}    The tags which describe this Item
   */
  getTags(scope="full") {
    return this.system.getTags?.(scope) || {};
  }

  /* -------------------------------------------- */

  /**
   * Render the Item as HTML for tooltip card display, if supported by its item type subclass.
   * @returns {Promise<string>}
   */
  async renderCard() {
    if ( this.system.renderCard instanceof Function ) return this.system.renderCard();
    return "";
  }

  /* -------------------------------------------- */

  /**
   * Render the Item as HTML for inline display, if supported by its item type subclass.
   * @param {object} [options]  Additional rendering options
   * @returns {Promise<string>}
   */
  async renderInline(options={}) {
    if ( this.system.renderInline instanceof Function ) return this.system.renderInline(options);
    return "";
  }

  /* -------------------------------------------- */

  /**
   * Prepare an array of action data for display in a tooltip card or item sheet.
   * @returns {Promise<object[]>}
   */
  async prepareActionsContext() {
    const editorCls = CONFIG.ux.TextEditor;
    return Promise.all((this.actions ?? []).map(async action => ({
      id: action.id,
      name: action.name,
      img: action.img,
      condition: action.condition,
      description: await editorCls.enrichHTML(action.description, {relativeTo: action, secrets: this.isOwner}),
      tags: action.getTags(),
      effects: action.effects
    })));
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  toAnchor(options={}) {
    const tooltipTypes = ["talent", "spell"];
    if ( tooltipTypes.includes(this.type) ) {
      options.dataset ||= {};
      options.dataset.crucibleTooltip = this.type;
    }
    return super.toAnchor(options);
  }

  /* -------------------------------------------- */

  /**
   * Build a @Loot enricher string representing this item's base, affixes, quality, and name.
   * @returns {Promise<string>} The enricher string
   */
  async toLootEnricher() {
    const baseUuid = this._stats?.compendiumSource;
    const baseItem = await fromUuid(baseUuid);
    if ( !baseItem ) throw new Error("Item has no compendium source for enricher reconstruction.");
    const existingAffixes = baseItem.effects.filter(e => e.type === "affix").map(e => e.system.identifier);
    const tokens = [];
    for ( const effect of (this.effects ?? []) ) {
      if ( (effect.type !== "affix") || existingAffixes.includes(effect.system.identifier) ) continue;
      const id = effect.system.identifier;
      const tier = effect.system.tier.value;
      tokens.push(tier === 1 ? id : `${id}=${tier}`);
    }
    tokens.push(`quality=${this.system.quality}`);
    if ( this.system.broken ) tokens.push("broken=true");
    return `@Loot[${baseUuid} ${tokens.join(" ")}]{${this.name}}`;
  }

  /* -------------------------------------------- */

  /**
   * Display changes to the Item as scrolling combat text.
   * @param {object} changed
   * @private
   */
  _displayScrollingStatus(changed) {
    if ( !this.isOwned ) return;
    if ( !["armor", "weapon"].includes(this.type) ) return;
    const tokens = this.actor.getActiveTokens(true);

    // Equipment changes
    if ( changed.system?.equipped !== undefined ) {
      const text = `${changed.system.equipped ? "+" : "-"}(${this.name})`;
      for ( const token of tokens ) {
        canvas.interface.createScrollingText(token.center, text, {
          anchor: CONST.TEXT_ANCHOR_POINTS.CENTER,
          direction: CONST.TEXT_ANCHOR_POINTS[changed.system.equipped ? "TOP" : "BOTTOM"],
          fontSize: 36,
          stroke: 0x000000,
          strokeThickness: 4
        });
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Format a currency value as a human-readable string with denomination abbreviations.
   * @param {number} value    The total currency value in base units
   * @returns {string}
   */
  static formatCurrency(value) {
    const allocated = crucible.api.documents.CrucibleActor.allocateCurrency(value);
    const parts = [];
    for ( const [key, amount] of Object.entries(allocated) ) {
      if ( !amount ) continue;
      parts.push(`${amount}${game.i18n.localize(crucible.CONFIG.currency[key].abbreviation)}`);
    }
    return parts.join(" ") || "0";
  }

  /* -------------------------------------------- */
  /*  Stack Management                            */
  /* -------------------------------------------- */

  /**
   * Combine a quantity of this Item into a target stack. On success the target absorbs the chosen quantity, and this
   * Item is modified only when it is a sibling of the target (shares its parent Actor): its stack is decremented, or
   * deleted if the full quantity is taken. If no target is provided, the search scope Actor is searched for an eligible
   * identical stack. All prerequisite checks live here, so this is safe to call with arbitrary input.
   * @param {CrucibleItem} [target]            The Item to combine into, otherwise search for one
   * @param {object} [options]
   * @param {CrucibleActor} [options.actor]    The Actor whose Items are searched for a target; defaults to this.parent.
   * @param {number} [options.quantity]        How many units of this Item to combine. Defaults to all available
   * @returns {Promise<CrucibleItem|null>}     The target stack if successful, or null if no eligible target was found
   * @throws {Error}                           An Error if combining with an explicit, incompatible target or quantity
   */
  async combineStack(target, {actor, quantity}={}) {
    actor ??= this.parent;
    if ( !(actor instanceof foundry.documents.Actor)
      || !(this.system instanceof crucible.api.models.CruciblePhysicalItem)
      || !this.system.properties.has("stackable") ) return null;

    // Search the scope Actor for an eligible identical stack when no explicit target is provided
    target ??= actor.itemTypes[this.type].find(other => this.isStackable({target: other}));
    if ( !target ) return null;

    if ( (target === this) || (target.parent !== actor) ) {
      throw new Error(_loc("ITEM.WARNINGS.CombineInvalidTarget", {item: this.name}));
    }
    if ( this.system.equipped || target.system.equipped ) {
      throw new Error(_loc("ITEM.WARNINGS.CombineEquipped", {item: this.name}));
    }
    if ( !this.isStackable({target}) ) {
      throw new Error(_loc("ITEM.WARNINGS.CombineDifferent", {item: this.name, target: target.name}));
    }

    // Determine how many units to combine, defaulting to this Item's entire stack
    quantity ??= this.system.quantity;
    if ( (quantity < 1) || (quantity > this.system.quantity) ) {
      throw new Error(_loc("ITEM.WARNINGS.CombineQuantity", {item: this.name, quantity, available: this.system.quantity}));
    }

    // Absorb the chosen quantity into the target. Modify this Item only when it is a sibling of the target.
    const embedded = {updateItems: [{_id: target.id, "system.quantity": target.system.quantity + quantity}]};
    if ( this.parent === target.parent ) {
      const remaining = this.system.quantity - quantity;
      if ( remaining > 0 ) embedded.updateItems.push({_id: this.id, "system.quantity": remaining});
      else embedded.deleteItems = [this.id];
    }
    await foundry.documents.modifyBatch(actor.defineBatchOperations({}, embedded));
    return target;
  }

  /* -------------------------------------------- */

  /**
   * Test the stackability of this Item, optionally against a specific target Item.
   * A stackable Item must be physical, unequipped, unenchanted, flagged stackable, and hold the required quantity.
   * When a `target` is provided it must additionally be a distinct, identical, equally-stackable Item.
   * @param {object} [options]
   * @param {CrucibleItem} [options.target]        A target Item to combine with; omit to test this Item alone
   * @param {boolean} [options.allowSelf]          Whether `target` may be this same Item. Defaults to true when no
   *                                               `target` is provided, and false when an explicit `target` is given.
   * @param {number} [options.requiredQuantity=0]  This Item's quantity must exceed this value to be stackable
   * @returns {boolean}                            Whether this Item is stackable under the requested conditions
   */
  isStackable({target, allowSelf, requiredQuantity=0}={}) {
    allowSelf ??= !target;

    // This Item must itself be a physical, unequipped, unenchanted, stackable Item holding the required quantity
    if ( !(this.system instanceof crucible.api.models.CruciblePhysicalItem) ) return false;
    if ( this.system.equipped ) return false;
    if ( !this.system.properties.has("stackable") ) return false;
    if ( this.effects.size ) return false;
    if ( this.system.quantity <= requiredQuantity ) return false;
    if ( !target ) return true;

    // Assert stackability of the target
    if ( target === this ) return allowSelf;
    if ( !target.isStackable() ) return false;
    const cleanData = this.toObject();
    const cleanOther = target.toObject();
    for ( const data of [cleanData, cleanOther] ) {
      delete data._id;
      delete data._stats;
      delete data.system.quantity;
      delete data.sort;
      delete data.ownership;
      delete data.folder;
    }
    return foundry.utils.equals(cleanData, cleanOther);
  }

  /* -------------------------------------------- */

  /**
   * Split a quantity off this stack into a new sibling Item carrying the provided state overrides.
   * The source stack is decremented (or deleted if fully consumed) in the same batch operation.
   * @param {number} [quantity=1]       The number of units to pop off into the new Item
   * @param {object} [overrides={}]     System data overrides applied to the new Item (e.g. {equipped: false})
   * @returns {Promise<CrucibleItem>}   The newly created Item
   */
  async splitStack(quantity=1, overrides={}) {
    const parent = this.parent;
    if ( !(parent instanceof foundry.documents.Actor) ) throw new Error("Only owned Items can be split.");
    const remaining = this.system.quantity - quantity;
    if ( (quantity < 1) || (remaining < 0) ) {
      throw new Error(_loc("ITEM.WARNINGS.SplitQuantity", {item: this.name, quantity, available: this.system.quantity}));
    }
    const newData = this.toObject();
    newData._id = foundry.utils.randomID();
    foundry.utils.mergeObject(newData.system, {quantity, ...overrides});
    const sourceOperation = remaining > 0
      ? {updateItems: [{_id: this.id, "system.quantity": remaining}]}
      : {deleteItems: [this.id]};
    await foundry.documents.modifyBatch(parent.defineBatchOperations({}, {
      createItems: {changes: [newData], options: {keepId: true}},
      ...sourceOperation
    }));
    return parent.items.get(newData._id);
  }

  /* -------------------------------------------- */
  /*  Procedural Naming                           */
  /* -------------------------------------------- */

  /**
   * Get the canonical procedural name of this Item, composed of its base item name, affixes, and quality tier.
   * Counterfactual overrides may be provided for any component of the composed name.
   * @param {object} [options]
   * @param {string} [options.baseName]                 A base item name overriding the resolved base item
   * @param {CrucibleActiveEffect[]} [options.affixes]  Affix effects overriding the item's own affixes
   * @param {string} [options.quality]                  A quality tier id overriding the item's current quality
   * @param {boolean} [options.broken]                  A broken state overriding the item's current state
   * @returns {Promise<string>}    The procedural name, or the current name if one cannot be composed
   */
  async getProceduralName({baseName, affixes, quality=this.system.quality, broken=this.system.broken}={}) {
    if ( !(this.system instanceof crucible.api.models.CruciblePhysicalItem) ) return this.name;
    baseName ??= await this.#getBaseItemName();
    if ( !baseName ) return this.name;
    affixes ??= this.effects.filter(e => e.type === "affix");
    if ( this.system.properties.has("natural") ) quality = ""; // Natural weapons and armor never display quality
    return this.system.constructor.composeItemName(baseName, affixes, quality, {broken});
  }

  /* -------------------------------------------- */

  /**
   * Test whether this Item bears an uncustomized procedural name, with or without an explicit quality tier prefix.
   * @returns {Promise<boolean>}
   */
  async hasProceduralName() {
    if ( !(this.system instanceof crucible.api.models.CruciblePhysicalItem) ) return false;
    if ( this.getFlag("crucible", "customized")?.presentation ) return false;
    const baseName = await this.#getBaseItemName();
    if ( !baseName ) return false;
    const affixes = this.effects.filter(e => e.type === "affix");
    const cls = this.system.constructor;
    const natural = this.system.properties.has("natural");
    for ( const quality of Object.keys(crucible.CONST.ITEM.QUALITY_TIERS) ) {
      for ( const broken of [false, true] ) {
        if ( this.name === cls.composeItemName(baseName, affixes, natural ? "" : quality, {broken}) ) return true;
      }
    }
    return false;
  }

  /* -------------------------------------------- */

  /**
   * Set this Item's name to its canonical procedural name.
   * @returns {Promise<void>}
   */
  async setProceduralName() {
    await this.update({name: await this.getProceduralName()}, {_crucibleSync: true}); // Derived, not authored
  }

  /* -------------------------------------------- */

  /**
   * Resolve the name of the base item from which this Item is derived.
   * Prefers the recorded compendium source, falling back to an equipment pack index search on type and identifier.
   * @returns {Promise<string|null>}
   */
  async #getBaseItemName() {
    const sourceUuid = this._stats?.compendiumSource;
    const source = sourceUuid ? await fromUuid(sourceUuid) : null;
    if ( source ) return source.name;
    if ( !this.system.identifier ) return null;
    for ( const packId of crucible.CONFIG.packs.equipment ) {
      const pack = game.packs.get(packId);
      if ( !pack ) continue;
      if ( !pack.indexed ) await pack.getIndex();
      for ( const entry of pack.index.values() ) {
        if ( (entry.type === this.type) && (entry.system?.identifier === this.system.identifier) ) return entry.name;
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Randomization                               */
  /* -------------------------------------------- */

  /**
   * Generate a randomized loot item within given constraints.
   * @param {CrucibleItemRandomizeOptions} [options]
   * @returns {Promise<CrucibleItem>}
   */
  static async randomize({price, baseUuid, identifiers, itemTypes, craft, quality, rarity, broken, enchanted,
    stackable, maxRetries=10, random=Math.random}={}) {
    const sources = await CrucibleItem.#loadRandomizeSources();
    return CrucibleItem.#randomize(sources, {price, baseUuid, identifiers, itemTypes, craft, quality, rarity, broken,
      enchanted, stackable, maxRetries, random});
  }

  /* -------------------------------------------- */

  /**
   * Present a dialog for generating a randomized loot item and output the result as a ChatMessage.
   * GM-only entry point that wraps {@link CrucibleItem.randomize}.
   * @returns {Promise<ChatMessage|null>}
   */
  static async randomizeDialog() {
    if ( !game.user.isGM ) {
      ui.notifications.warn(game.i18n.localize("ITEM.RANDOMIZE.GMOnly"));
      return null;
    }
    const fields = foundry.data.fields;
    const _loc = game.i18n.localize.bind(game.i18n);
    const QT = crucible.CONST.ITEM.QUALITY_TIERS;

    // Retrieve cached parameters from last invocation
    const p = CrucibleItem.#lastRandomizeParams;

    // Build form fields
    const currencyInput = (field, config) => {
      return crucible.api.applications.elements.HTMLCrucibleCurrencyElement.create(config);
    };
    const priceMinField = new fields.NumberField({label: _loc("ITEM.RANDOMIZE.PriceMin")});
    const priceMaxField = new fields.NumberField({label: _loc("ITEM.RANDOMIZE.PriceMax")});
    const baseUuidField = new fields.DocumentUUIDField({label: _loc("ITEM.RANDOMIZE.BaseItem"),
      required: false, blank: true, type: "Item"});
    const itemTypesField = new fields.SetField(new fields.StringField({
      choices: CONFIG.ActiveEffect.dataModels.affix.getItemTypeChoices()
    }), {label: _loc("ITEM.RANDOMIZE.ItemTypes"), hint: _loc("ITEM.RANDOMIZE.ItemTypesHint")});
    const qualityField = new fields.StringField({label: _loc("ITEM.RANDOMIZE.Quality"), required: false,
      blank: true, choices: {"": _loc("ITEM.RANDOMIZE.QualityAny"),
        ...Object.fromEntries(Object.values(QT).map(q => [q.id, _loc(q.label)]))}});

    // Build form content
    const dialogHTML = document.createElement("div");
    dialogHTML.append(
      priceMinField.toFormGroup({}, {name: "priceMin", input: currencyInput, value: p.priceMin}),
      priceMaxField.toFormGroup({}, {name: "priceMax", input: currencyInput, value: p.priceMax}),
      baseUuidField.toFormGroup({}, {name: "baseUuid", value: p.baseUuid}),
      itemTypesField.toFormGroup({}, {name: "itemTypes", value: p.itemTypes}),
      qualityField.toFormGroup({}, {name: "quality", value: p.quality})
    );

    // Present the dialog
    const data = await foundry.applications.api.DialogV2.prompt({
      window: {title: _loc("ITEM.RANDOMIZE.Title"), icon: "fa-wand-sparkles"},
      position: {width: 520},
      content: dialogHTML,
      ok: {
        label: _loc("ITEM.RANDOMIZE.Generate"),
        icon: "fa-solid fa-wand-sparkles",
        callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object
      },
      rejectClose: false
    });
    if ( !data ) return null;
    const itemTypes = data.itemTypes ?? [];

    // Cache form values for subsequent invocations
    Object.assign(p, {
      priceMin: data.priceMin,
      priceMax: data.priceMax,
      baseUuid: data.baseUuid || "",
      itemTypes,
      quality: data.quality || ""
    });

    // Randomize the item
    let item;
    try {
      item = await CrucibleItem.randomize({
        price: {min: data.priceMin, max: data.priceMax},
        quality: data.quality || undefined,
        itemTypes,
        baseUuid: data.baseUuid || undefined
      });
    } catch(err) {
      ui.notifications.error(err.message);
      return null;
    }

    // Build chat message with @Loot enricher string
    const enricherString = await item.toLootEnricher();
    return ChatMessage.implementation.create({
      content: `<p>${enricherString}</p>`,
      flavor: game.i18n.localize("ITEM.RANDOMIZE.Flavor", {type: game.i18n.localize(`TYPES.Item.${item.type}`)}),
      flags: {crucible: {randomizedItem: {
        priceMin: data.priceMin,
        priceMax: data.priceMax,
        baseUuid: data.baseUuid || null,
        itemTypes,
        quality: data.quality || null
      }}}
    });
  }

  /* -------------------------------------------- */

  /**
   * Generate several randomized loot items from the same options, loading the equipment and affix packs only once.
   * Items which cannot be generated within the constraints are omitted.
   * @param {CrucibleItemRandomizeOptions} config       Constraints shared by every generated item
   * @param {number} quantity                           The number of items to generate
   * @returns {Promise<CrucibleItem[]>}
   */
  static async randomizeMany(config, quantity) {
    const sources = await CrucibleItem.#loadRandomizeSources();
    const items = [];
    for ( let i = 0; i < quantity; i++ ) {
      try {
        items.push(await CrucibleItem.#randomize(sources, config));
      } catch(err) {
        console.warn(`Crucible | ${err.message}`);
      }
    }
    return items;
  }

  /* -------------------------------------------- */

  /**
   * Does a fixed item, which randomization draws as is, satisfy the randomization constraints unaltered?
   * @param {CrucibleItem} item                         The fixed item
   * @param {Omit<CrucibleItemRandomizeConstraints, "random">} constraints  Constraints on the drawn item
   * @returns {boolean}
   */
  static #allowsFixedItem(item, {price, quality, rarity, broken, enchanted}) {
    const allowedQualities = [quality ?? []].flat();
    if ( allowedQualities.length && !allowedQualities.includes(item.system.quality) ) return false;
    if ( (item.system.rarity < rarity.min) || (item.system.rarity > rarity.max) ) return false;
    if ( (typeof broken === "boolean") && (broken !== item.system.broken) ) return false;
    const hasAffixes = item.effects.some(e => e.type === "affix");
    if ( (typeof enchanted === "boolean") && (enchanted !== hasAffixes) ) return false;
    return (item.system.price >= price.min) && (item.system.price <= price.max);
  }

  /* -------------------------------------------- */

  /**
   * Can randomization roll an item's quality and affixes, rather than drawing it as is?
   * Any preset quality, enchantment, or affix makes it a fixed item, such as a Ring of Reinforcement.
   * @param {CrucibleItem} item                         A candidate equipment item
   * @returns {boolean}
   */
  static #canRandomize(item) {
    const {quality, enchantment="mundane"} = item.system;
    if ( (quality !== "standard") || (enchantment !== "mundane") ) return false;
    return !item.effects.some(e => e.type === "affix");
  }

  /* -------------------------------------------- */

  /**
   * Load every equipment item and affix from the configured packs, ordered by id so that seeded generation repeats.
   * @returns {Promise<{equipment: CrucibleItem[], affixes: ActiveEffect[]}>}
   */
  static async #loadRandomizeSources() {
    const load = async packIds => {
      const documents = [];
      for ( const packId of packIds ) {
        const pack = game.packs.get(packId);
        if ( pack ) documents.push(...await pack.getDocuments());
      }
      return documents.sort((a, b) => a.id.localeCompare(b.id));
    };
    return {equipment: await load(crucible.CONFIG.packs.equipment), affixes: await load(crucible.CONFIG.packs.affix)};
  }

  /* -------------------------------------------- */

  /**
   * Generate a randomized loot item from loaded equipment and affixes.
   * @param {{equipment: CrucibleItem[], affixes: ActiveEffect[]}} sources   Loaded equipment and affixes
   * @param {CrucibleItemRandomizeOptions} options      Constraints on the generated item
   * @returns {Promise<CrucibleItem>}
   */
  static async #randomize(sources, options) {
    const {equipment: allEquipment, affixes: allAffixes} = sources;
    const {baseUuid, identifiers=[], itemTypes, craft, quality, broken, enchanted, stackable, maxRetries=10,
      random=Math.random} = options;
    const rarity = {min: options.rarity?.min ?? -Infinity, max: options.rarity?.max ?? Infinity};
    const affixableTypes = crucible.CONST.ITEM.AFFIXABLE_ITEM_TYPES;

    // A stackable draw prices its whole stack, so any unit within the range may be stacked up to it
    const stackPrice = {min: options.price?.min ?? 0, max: options.price?.max ?? Infinity};
    const isStack = (stackable === true) && Number.isFinite(stackPrice.max);
    const price = isStack ? {min: 0, max: stackPrice.max} : stackPrice;

    // Filter base item candidates
    let candidates;
    if ( baseUuid ) {
      const item = await fromUuid(baseUuid);
      if ( !item ) throw new Error(`Base item "${baseUuid}" not found.`);
      candidates = [item];
    } else {
      const AffixModel = CONFIG.ActiveEffect.dataModels.affix;
      const allowedTypes = [itemTypes ?? []].flat();
      const allowedCrafts = [craft ?? []].flat();
      candidates = allEquipment.filter(item => {
        if ( !(item.system instanceof crucible.api.models.CruciblePhysicalItem) ) return false;
        if ( identifiers.length && !identifiers.includes(item.system.identifier) ) return false;
        if ( !(allowedTypes.length || identifiers.length) && !affixableTypes.has(item.type) ) return false;
        if ( !AffixModel.allowsItemType(allowedTypes, item.type, item.system.category) ) return false;
        if ( allowedCrafts.length && !allowedCrafts.includes(item.system.craft) ) return false;
        if ( (typeof stackable === "boolean") && (stackable !== item.system.properties.has("stackable")) ) {
          return false;
        }
        if ( !item.system._source.price ) return false; // Not for sale
        if ( item.system.price > price.max ) return false;
        if ( !CrucibleItem.#canRandomize(item) ) {
          return CrucibleItem.#allowsFixedItem(item, {price, quality, rarity, broken, enchanted});
        }
        return true;
      });
    }
    if ( !candidates.length ) throw new Error("No eligible base items found for the given constraints.");

    // Attempt randomization with retries
    for ( let attempt = 0; attempt < maxRetries; attempt++ ) {
      try {
        const result = CrucibleItem.#randomizeAttempt(candidates, allAffixes, {price, quality, rarity, broken,
          enchanted, random});
        if ( !result ) continue;
        if ( isStack ) {
          const value = stackPrice.min + (random() * (stackPrice.max - stackPrice.min));
          result.updateSource({system: {quantity: Math.max(Math.floor(value / result.system.price), 1)}});
        }
        return result;
      } catch(err) {
        if ( attempt === (maxRetries - 1) ) throw err;
      }
    }
    throw new Error(`Failed to generate a valid randomized item within ${maxRetries} attempts.`);
  }

  /* -------------------------------------------- */

  /**
   * A single attempt at randomizing an item.
   * @param {CrucibleItem[]} candidates                 Eligible base items
   * @param {ActiveEffect[]} allAffixes                 All affix documents from the compendium
   * @param {CrucibleItemRandomizeConstraints} constraints  Constraints on the generated item
   * @returns {CrucibleItem|null}
   */
  static #randomizeAttempt(candidates, allAffixes, {price, quality: allowedQuality, rarity: allowedRarity,
    broken: forcedBroken, enchanted: forcedEnchanted, random}) {

    // Step 1: Select a random base item, drawing a fixed item as is
    const baseItem = candidates[Math.floor(random() * candidates.length)];
    const basePrice = baseItem.system._source.price;
    const itemData = baseItem.toObject();
    itemData._stats ??= {};
    itemData._stats.compendiumSource = baseItem.uuid;
    delete itemData._id;

    // If the base item cannot be randomized, it can be returned directly.
    if ( !CrucibleItem.#canRandomize(baseItem) ) {
      if ( itemData.system.category === "scroll" ) {
        foundry.utils.mergeObject(itemData, CrucibleItem.#randomizeScroll(baseItem, random));
      }
      return new this(itemData, {preview: true});
    }

    // Step 2: Restrict to quality + broken + affixTiers combinations permitted by the constraints
    const QT = crucible.CONST.ITEM.QUALITY_TIERS;
    const allowedQualities = [allowedQuality ?? []].flat();
    const qualityTiers = allowedQualities.length ? allowedQualities.map(q => QT[q]) : Object.values(QT);
    const brokenStates = typeof forcedBroken === "boolean" ? [forcedBroken] : [false, true];
    const affixable = baseItem.system.constructor.AFFIXABLE && !baseItem.system.properties.has("unique");
    const fixedTiers = affixable ? 0 : baseItem.system.config.enchantment.affixTiers;
    let eligible = [];
    for ( const qt of qualityTiers ) {
      if ( !qt ) continue;
      for ( const broken of brokenStates ) {
        for ( let affixTiers = 0; affixTiers <= (affixable ? qt.capacity : 0); affixTiers++ ) {
          if ( (forcedEnchanted === true) && !affixTiers ) continue;
          if ( (forcedEnchanted === false) && affixTiers ) break;
          const physical = qt.rarity - (broken ? 2 : 0);
          const rarity = physical + affixTiers + fixedTiers;
          if ( rarity < allowedRarity.min ) continue;
          const p = baseItem.system.constructor.computePrice(basePrice, physical, affixTiers + fixedTiers);
          if ( (p < price.min) || (p > price.max) ) continue;
          eligible.push({quality: qt, broken, affixTiers, rarity, price: p});
        }
      }
    }

    // A base which cannot reach the rarity range takes its least rarity above it
    if ( !eligible.length ) return null;
    const inRange = eligible.filter(c => c.rarity <= allowedRarity.max);
    if ( inRange.length ) eligible = inRange;
    else {
      const least = Math.min(...eligible.map(c => c.rarity));
      eligible = eligible.filter(c => c.rarity === least);
    }
    const combinations = new Map();
    for ( const c of eligible ) {
      if ( !combinations.has(c.price) ) combinations.set(c.price, []);
      combinations.get(c.price).push(c);
    }

    // Step 3: Choose a price within range uniformly, then a combination that achieves it
    const prices = Array.from(combinations.keys()).sort((a, b) => a - b);
    const viable = combinations.get(prices[Math.floor(random() * prices.length)]);
    const chosen = viable[Math.floor(random() * viable.length)];

    // Step 4: Select random affixes to fill the needed tier budget
    const eligibleAffixes = allAffixes.filter(a => {
      if ( a.type !== "affix" ) return false;
      if ( a.system.identifier in baseItem.system.affixes ) return false;
      return a.system.allowsItem(baseItem);
    });
    const prefixPool = eligibleAffixes.filter(a => a.system.affixType === "prefix");
    const suffixPool = eligibleAffixes.filter(a => a.system.affixType === "suffix");

    const affixEffects = [];
    if ( chosen.affixTiers > 0 ) {
      const half = chosen.quality.capacity / 2;

      // Randomly split budget between prefix and suffix within capacity
      const maxPrefix = Math.min(chosen.affixTiers, half);
      const minPrefix = Math.max(0, chosen.affixTiers - half);
      const prefixBudget = minPrefix + Math.floor(random() * (maxPrefix - minPrefix + 1));
      const suffixBudget = chosen.affixTiers - prefixBudget;

      // Draw affixes for each budget
      const drawAffixes = (pool, budget) => {
        const drawn = [];
        const used = new Set();
        let remaining = budget;
        const shuffled = [...pool].sort(() => random() - 0.5);
        for ( const affix of shuffled ) {
          if ( remaining <= 0 ) break;
          if ( used.has(affix.system.identifier) ) continue;
          const tier = Math.min(remaining, affix.system.tier.max);
          if ( tier < affix.system.tier.min ) continue;
          const data = affix.toObject();
          data.system.tier.value = tier;
          drawn.push(data);
          used.add(affix.system.identifier);
          remaining -= tier;
        }
        return remaining === 0 ? drawn : null;
      };

      const prefixResult = drawAffixes(prefixPool, prefixBudget);
      const suffixResult = drawAffixes(suffixPool, suffixBudget);
      if ( !prefixResult || !suffixResult ) return null;
      affixEffects.push(...prefixResult, ...suffixResult);
    }

    // Step 5: Compose the item
    itemData.system.quality = chosen.quality.id;
    itemData.system.broken = chosen.broken;
    itemData.effects = [...(itemData.effects || []), ...affixEffects];

    // Compose item name
    const composed = baseItem.system.constructor.composeItemName(baseItem.name, affixEffects.map(ae => ({
      name: ae.name, system: ae.system
    })), baseItem.system.properties.has("natural") ? "" : chosen.quality.id, {broken: chosen.broken});
    if ( composed ) itemData.name = composed;
    return new this(itemData, {preview: true});
  }

  /* -------------------------------------------- */

  /**
   * Inscribe a drawn spell scroll with distinct random spellcraft components, as many as its quality allows.
   * Each inscribable component is equally likely.
   * @param {CrucibleItem} scroll                       The drawn spell scroll
   * @param {function(): number} random                 A source of random numbers in [0, 1)
   * @returns {object}                                  Item data which inscribes the scroll
   */
  static #randomizeScroll(scroll, random) {
    const model = scroll.system.constructor;
    const pool = [];
    for ( const [key, field] of Object.entries(model.schema.fields.scroll.fields) ) {
      for ( const id of Object.keys(field.element.choices) ) pool.push([key, id]);
    }
    const components = {runes: [], gestures: [], inflections: []};
    const budget = model.getScrollBudget(scroll.system.quality);
    for ( let i = 0; (i < budget) && pool.length; i++ ) {
      const [key, id] = pool.splice(Math.floor(random() * pool.length), 1)[0];
      components[key].push(id);
    }
    return model.getInscription(components);
  }

  /* -------------------------------------------- */
  /*  Deprecations and Compatibility              */
  /* -------------------------------------------- */

  /** @inheritDoc */
  static migrateData(source) {
    source = super.migrateData(source);
    const flags = source.flags?.crucible;

    /** @deprecated since 0.11.4: flags.crucible.autoScale is replaced by flags.crucible.customized.mechanics */
    if ( flags && ("autoScale" in flags) ) {
      if ( flags.autoScale === false ) foundry.utils.setProperty(flags, "customized.mechanics", true);
      delete flags.autoScale;
    }
    return source;
  }
}
