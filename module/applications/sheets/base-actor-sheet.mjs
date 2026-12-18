const {api, sheets} = foundry.applications;

/**
 * Values shared by every training type rendered onto the Proficiency tab.
 * @typedef CrucibleTrainingContext
 * @property {number} cap           The greatest number of points this Actor may hold in any one training
 * @property {boolean} canAllocate  Does this Actor allocate its own Proficiency Points?
 */

/**
 * A base ActorSheet built on top of ApplicationV2 and the Handlebars rendering backend.
 */
export default class CrucibleBaseActorSheet extends api.HandlebarsApplicationMixin(sheets.ActorSheetV2) {

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    classes: ["crucible", "actor", "standard-form", "themed", "theme-dark"],
    tag: "form",
    position: {
      width: 900,
      height: 760
    },
    actions: {
      actionFavorite: CrucibleBaseActorSheet.#onActionFavorite,
      actionEdit: CrucibleBaseActorSheet.#onActionEdit,
      actionUse: CrucibleBaseActorSheet.#onActionUse,
      itemCreate: CrucibleBaseActorSheet.#onItemCreate,
      itemDrop: CrucibleBaseActorSheet.#onItemDrop,
      itemEdit: CrucibleBaseActorSheet.#onItemEdit,
      itemEquip: CrucibleBaseActorSheet.#onItemEquip,
      itemDelete: CrucibleBaseActorSheet.#onItemDelete,
      effectCreate: CrucibleBaseActorSheet.#onEffectCreate,
      effectEdit: CrucibleBaseActorSheet.#onEffectEdit,
      effectDelete: CrucibleBaseActorSheet.#onEffectDelete,
      effectMaintain: CrucibleBaseActorSheet.#onEffectMaintain,
      effectToggle: CrucibleBaseActorSheet.#onEffectToggle,
      expandSection: CrucibleBaseActorSheet.#onExpandSection,
      proficiencyFilter: CrucibleBaseActorSheet.#onProficiencyFilter,
      skillRoll: CrucibleBaseActorSheet.#onSkillRoll,
      resourcePip: {handler: CrucibleBaseActorSheet.#onResourcePip, buttons: [0, 2]},
      editEngagement: CrucibleBaseActorSheet.#onEditEngagement,
      editSize: CrucibleBaseActorSheet.#onEditSize,
      editStride: CrucibleBaseActorSheet.#onEditStride,
      editDetailsProperty: CrucibleBaseActorSheet.#onEditDetailsProperty,
      startTrade: CrucibleBaseActorSheet.#onStartTrade,
      syncActor: CrucibleBaseActorSheet.#onSyncActor
    },
    form: {
      submitOnChange: true
    },
    window: {
      controls: [
        {
          action: "syncActor",
          icon: "fa-solid fa-rotate",
          label: "ACTOR.ACTIONS.SyncActor",
          ownership: "OWNER"
        },
        {
          action: "startTrade",
          icon: "fa-solid fa-scale-balanced",
          label: "TRADE.ACTIONS.Start",
          visible() {
            return !this.actor.isToken && crucible.api.models.CrucibleTradeMessage.canStartTrade(this.actor);
          }
        }
      ]
    },
    actor: {
      type: undefined // Defined by subclass
    }
  };

  /** @override */
  static PARTS = {
    main: {
      id: "main",
      template: "systems/crucible/templates/sheets/actor/main.hbs",
      root: true
    },
    sidebar: {
      id: "sidebar",
      template: "systems/crucible/templates/sheets/actor/sidebar.hbs"
    },
    tabs: {
      id: "tabs",
      template: "systems/crucible/templates/sheets/actor/tabs.hbs"
    },
    header: {
      id: "header",
      template: undefined  // Defined during _initializeActorSheetClass
    },
    attributes: {
      id: "attributes",
      template: undefined  // Defined during _initializeActorSheetClass
    },
    actions: {
      id: "actions",
      template: "systems/crucible/templates/sheets/actor/actions.hbs"
    },
    inventory: {
      id: "inventory",
      template: "systems/crucible/templates/sheets/actor/inventory.hbs",
      scrollable: [".inventory-sections"]
    },
    proficiency: {
      id: "proficiency",
      template: "systems/crucible/templates/sheets/actor/proficiency.hbs",
      scrollable: [""]
    },
    talents: {
      id: "talents",
      template: "systems/crucible/templates/sheets/actor/talents.hbs"
    },
    spells: {
      id: "spells",
      template: "systems/crucible/templates/sheets/actor/spells.hbs"
    },
    effects: {
      id: "effects",
      template: "systems/crucible/templates/sheets/actor/effects.hbs",
      scrollable: [".effects-sections"]
    },
    biography: {
      id: "biography",
      template: undefined  // Defined during _initializeActorSheetClass
    }
  };

  /** @override */
  static TABS = {
    sheet: {
      tabs: [
        {id: "attributes", icon: "systems/crucible/ui/tabs/attributes.webp"},
        {id: "actions", icon: "systems/crucible/ui/tabs/actions.webp"},
        {id: "inventory", icon: "systems/crucible/ui/tabs/inventory.webp"},
        {id: "talents", icon: "systems/crucible/ui/tabs/talents.webp"},
        {id: "proficiency", icon: "systems/crucible/ui/tabs/skills.webp"},
        {id: "spells", icon: "systems/crucible/ui/tabs/spells.webp"},
        {id: "effects", icon: "systems/crucible/ui/tabs/effects.webp"},
        {id: "biography", icon: "systems/crucible/ui/tabs/biography.webp"}
      ],
      initial: "attributes",
      labelPrefix: "ACTOR.TABS"
    }
  };

  /**
   * List every proficiency, or only those the Actor has invested in. Heroes allocate their own points and want the
   * full menu, while an adversary's training is granted, so the short list of what it is actually good at reads better.
   * @type {boolean}
   */
  #showAllProficiencies = !!this.actor.system.points;

  /**
   * The mapping of Item types to equipment sections they belong to.
   * @type {Record<string, string>}
   */
  static #EQUIPMENT_SECTION_TYPES = {
    weapon: "weapon",
    armor: "armor",
    accessory: "accessory",
    consumable: "toolbelt",
    tool: "toolbelt"
  };

  /**
   * The number of resource pips rendered for each resource.
   * @type {Record<string, number>}
   */
  static #maxResourcePips = {
    action: 6,
    focus: 12,
    heroism: 3
  };

  /* -------------------------------------------- */

  /**
   * A method which can be called by subclasses in a static initialization block to refine configuration options at the
   * class level.
   */
  static _initializeActorSheetClass() {
    const actor = this.DEFAULT_OPTIONS.actor;
    this.PARTS = foundry.utils.deepClone(this.PARTS);
    this.PARTS.header.template = `systems/crucible/templates/sheets/actor/${actor.type}-header.hbs`;
    this.PARTS.attributes.template = `systems/crucible/templates/sheets/actor/${actor.type}-attributes.hbs`;
    this.PARTS.biography.template = `systems/crucible/templates/sheets/actor/${actor.type}-biography.hbs`;
    this.TABS = foundry.utils.deepClone(this.TABS);
    this.DEFAULT_OPTIONS.classes = [actor.type];
  }

  /* -------------------------------------------- */
  /*  Sheet Rendering                             */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const {inventory, talents, iconicSpells} = this.#prepareItems();
    const {sections: actions, favorites: favoriteActions} = this.#prepareActions();
    return {
      abilityScores: this.#prepareAbilities(),
      actions,
      actor: this.document,
      biography: await this.#prepareBiography(),
      canPurchaseTalents: true,
      defenses: this.#prepareDefenses(),
      effects: this.#prepareActiveEffects(),
      favoriteActions,
      featuredEquipment: this.#prepareFeaturedEquipment(),
      fieldDisabled: this.isEditable ? "" : "disabled",
      fields: this.document.system.schema.fields,
      incomplete: {},
      inventory,
      isEditable: this.isEditable,
      knowledge: this._prepareBackgroundDetailSet({
        type: "knowledge",
        tooltip: "ACTOR.LABELS.BackgroundKnowledgeTooltip",
        hints: {hero: "ACTOR.LABELS.KnowledgeHint", adversary: "ACTOR.LABELS.KnowledgeHintAdversary"}
      }),
      languages: this._prepareBackgroundDetailSet({
        type: "languages",
        tooltip: "ACTOR.LABELS.BackgroundLanguageTooltip",
        hints: {hero: "ACTOR.LABELS.LanguagesHint", adversary: "ACTOR.LABELS.LanguagesHintAdversary"}
      }),
      proficiency: this.#prepareProficiencies(),
      resistances: this.#prepareResistances(),
      resources: this.#prepareResources(),
      sizeTooltip: this.#prepareSizeBreakdown(),
      source: this.document.toObject(),
      spells: this.#prepareSpells(iconicSpells),
      tabs: this._prepareTabs("sheet"),
      talents
    };
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _attachFrameListeners() {
    super._attachFrameListeners();
    this.element.addEventListener("focusin", this.#onFocusIn.bind(this));
  }

  /* -------------------------------------------- */

  /**
   * Prepare formatted ability scores for display on the Actor sheet.
   * @returns {object[]}
   */
  #prepareAbilities() {
    const a = this.actor.system.abilities;
    const abilities = Object.values(SYSTEM.ABILITIES).map(cfg => {
      const ability = foundry.utils.deepClone(cfg);
      ability.value = a[ability.id].value;
      ability.canIncrease = this.actor.canPurchaseAbility(ability.id, 1);
      ability.canDecrease = this.actor.canPurchaseAbility(ability.id, -1);
      return ability;
    });
    abilities.sort((a, b) => a.sheetOrder - b.sheetOrder);
    return abilities;
  }

  /* -------------------------------------------- */

  /**
   * Prepare enriched biography HTML for the actor.
   * @returns {Promise<{object}>}
   */
  async #prepareBiography() {
    const isOwner = this.document.isOwner;
    const fields = this.document.system.schema.fields.details.fields.biography.fields;
    const {appearance: appearanceSrc, public: publicSrc, private: privateSrc} = this.document.system.details.biography;
    const context = {relativeTo: this.document, secrets: isOwner};
    const editorCls = CONFIG.ux.TextEditor;
    const biography = {
      appearanceField: fields.appearance,
      appearanceSrc,
      appearanceHTML: await editorCls.enrichHTML(appearanceSrc, context),
      appearanceClass: appearanceSrc ? "appearance" : "appearance empty",
      publicField: fields.public,
      publicSrc,
      publicHTML: await editorCls.enrichHTML(publicSrc, context),
      publicClass: publicSrc ? "public-biography" : "public-biography empty"
    };

    // Only include private biography fields for owners
    if ( isOwner ) Object.assign(biography, {
      privateField: fields.private,
      privateSrc,
      privateHTML: await editorCls.enrichHTML(privateSrc, context),
      privateClass: privateSrc ? "private-biography" : "private-biography empty"
    });
    return biography;
  }

  /* -------------------------------------------- */

  /**
   * Prepare and structure data used to render defenses.
   * @returns {Record<string, object>}
   */
  #prepareDefenses() {
    const data = this.document.system.defenses;

    // Physical defenses
    const safeTotal = Math.max(data.physical.total, 1);
    const defenses = {
      physical: {
        value: data.physical.total,
        label: SYSTEM.DEFENSES.physical.label,
        subtitle: this.actor.equipment.armor.name,
        components: {
          armor: {
            value: data.armor.total,
            label: SYSTEM.DEFENSES.armor.label,
            pct: Math.round(data.armor.total * 100 / safeTotal),
            cssClass: data.armor.total > 0 ? "active" : "inactive",
            separator: "="
          },
          dodge: {
            value: data.dodge.total,
            label: SYSTEM.DEFENSES.dodge.label,
            pct: Math.round(data.dodge.total * 100 / safeTotal),
            cssClass: data.dodge.total > 0 ? "active" : "inactive",
            separator: "+"
          },
          parry: {
            value: data.parry.total,
            label: SYSTEM.DEFENSES.parry.label,
            pct: Math.round(data.parry.total * 100 / safeTotal),
            cssClass: data.parry.total > 0 ? "active" : "inactive",
            separator: "+"
          },
          block: {
            value: data.block.total,
            label: SYSTEM.DEFENSES.block.label,
            pct: Math.round(data.block.total * 100 / safeTotal),
            cssClass: data.block.total > 0 ? "active" : "inactive",
            separator: "+"
          }
        }
      }
    };

    // Non-physical defenses
    for ( const [id, defense] of Object.entries(SYSTEM.DEFENSES) ) {
      if ( defense.type === "physical" ) continue;
      const d = foundry.utils.mergeObject(defense, data[id], {inplace: false});
      d.id = id;
      defenses[id] = d;
    }
    return defenses;
  }

  /* -------------------------------------------- */

  /**
   * Prepare the items of equipment which are showcased at the top of the sidebar.
   * @returns {{name: string, img: string, tags: string[]}[]}
   */
  #prepareFeaturedEquipment() {
    const featuredEquipment = [];
    const {armor, weapons} = this.actor.equipment;
    const {mainhand: mh, offhand: oh, natural} = weapons;

    // Up to three weapons
    if ( mh ) {
      const mhTags = mh.getTags("short");
      featuredEquipment.push({name: mh.name, type: mh.type, uuid: mh.uuid, img: mh.img,
        tags: [mhTags.damage, mhTags.range]});
    }
    if ( oh?.id ) {
      const ohTags = oh.getTags("short");
      featuredEquipment.push({name: oh.name, type: oh.type, uuid: oh.uuid, img: oh.img,
        tags: [ohTags.damage, ohTags.range]});
    }
    for ( const n of natural ) {
      if ( featuredEquipment.length >= 3 ) break;
      const tags = n.getTags("short");
      featuredEquipment.push({name: n.name, type: n.type, uuid: n.uuid, img: n.img,
        tags: [tags.damage, tags.range]});
    }

    // Equipped Armor
    if ( armor.id || (this.actor.system.usesEquipment !== false) ) {
      const armorTags = armor.getTags();
      featuredEquipment.push({
        name: armor.name, type: armor.type, uuid: armor.uuid, img: armor.img, tags: [armorTags.armor, armorTags.dodge]
      });
    }
    return featuredEquipment;
  }

  /* -------------------------------------------- */

  /**
   * Prepare rendering data for items owned by the Actor.
   */
  #prepareItems() {
    const {accessorySlots, toolbeltSlots} = this.actor.equipment;
    const sections = {
      talents: {
        signature: {label: _loc("ACTOR.SECTIONS.SIGNATURE.header"), items: []},
        active: {label: _loc("ACTOR.SECTIONS.ACTIVE.header"), items: []},
        passive: {label: _loc("ACTOR.SECTIONS.PASSIVE.header"), items: []},
        spell: {label: _loc("ACTOR.SECTIONS.SPELL.header"), items: []}
      },
      inventory: {
        weapon: {label: _loc("ACTOR.SECTIONS.WEAPON.header"), items: [],
          empty: _loc("ACTOR.SECTIONS.WEAPON.empty")},
        armor: {label: _loc("ACTOR.SECTIONS.ARMOR.header"), items: [],
          empty: _loc("ACTOR.SECTIONS.ARMOR.empty")},
        accessory: {label: _loc("ACTOR.SECTIONS.ACCESSORY.header"), items: [],
          counter: accessorySlots, empty: _loc("ACTOR.SECTIONS.ACCESSORY.empty", {slots: accessorySlots})},
        toolbelt: {label: _loc("ACTOR.SECTIONS.TOOLBELT.header"), items: [], counter: toolbeltSlots,
          empty: _loc("ACTOR.SECTIONS.TOOLBELT.empty", {slots: toolbeltSlots})},
        backpack: {label: _loc("ACTOR.SECTIONS.BACKPACK.header"), items: [],
          empty: _loc("ACTOR.SECTIONS.BACKPACK.empty")}
      },
      iconicSpells: {label: _loc("ACTOR.SECTIONS.ICONIC.header"), items: [],
        empty: _loc("ACTOR.SECTIONS.ICONIC.empty")}
    };

    // Iterate over items and organize them
    for ( const i of this.document.items ) {
      const d = {id: i.id, name: i.name, img: i.img, tags: i.getTags(), uuid: i.uuid, actions: [], sort: Infinity};
      let section = "";
      const category = SYSTEM.ITEM.PHYSICAL_ITEM_TYPES.has(i.type) ? "physical" : i.type;
      switch ( category ) {
        case "base":
          section = sections.inventory.backpack;
          break;
        case "physical":
          const canEquip = SYSTEM.ITEM.EQUIPABLE_ITEM_TYPES.has(i.type);
          this.#preparePhysicalItem(i, d, canEquip);
          section = sections.inventory[d.section];
          break;
        case "talent":
          if ( this.document.type === "adversary" ) d.cssClass = "draggable";
          d.tier = i.system.node?.tier || 0;
          const action = i.actions.at(0);
          if ( action ) {
            const tags = action.getTags();
            d.tags = Object.assign({}, tags.action, tags.activation);
          }
          if ( i.system.isSignature ) section = sections.talents.signature;           // Signature
          else if ( i.system.spellcraft ) section ||= sections.talents.spell;         // Spellcraft
          else if ( action ) section ||= sections.talents.active;                     // Actives
          else section ||= sections.talents.passive;                                  // Passives
          break;
        case "spell":
          d.isItem = true;
          section = sections.iconicSpells;
          break;
      }
      if ( section ) section.items.push(d);
    }

    // Remove unused sections
    if ( this.actor.system.usesEquipment === false ) {
      if ( !sections.inventory.accessory.items.length ) delete sections.inventory.accessory;
      if ( !sections.inventory.toolbelt.items.length ) delete sections.inventory.toolbelt;
    }

    // Sort inventory
    for ( const heading of Object.values(sections.inventory) ) {
      if ( heading.counter ) heading.label += ` (${heading.items.length}/${heading.counter})`;
      heading.items.sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
    }

    // Sort talents
    for ( const [id, heading] of Object.entries(sections.talents) ) {
      if ( !heading.items.length ) delete sections.talents[id];
      heading.items.sort((a, b) => (a.tier - b.tier) || a.name.localeCompare(b.name));
    }
    return sections;
  }

  /* -------------------------------------------- */

  /**
   * Standard preparation steps for all physical item types.
   * @param {CrucibleItem} item
   * @param {object} config
   * @param {boolean} canEquip
   */
  #preparePhysicalItem(item, config, canEquip) {
    const sortOrder = {weapon: 1, armor: 2, accessory: 3, tool: 4, consumable: 5};
    const quantity = item.system.quantity;
    config.quantity = quantity;
    config.showStack = quantity !== 1;
    config.stackLabel = quantity === 0 ? _loc("ITEM.QuantityNone") : quantity;
    config.sort = sortOrder[item.type] ?? Infinity;
    if ( canEquip ) this.#prepareEquipableItem(item, config);
  }

  /* -------------------------------------------- */

  /**
   * Additional preparation for items that can be equipped.
   * @param {CrucibleItem} item
   * @param {object} config
   */
  #prepareEquipableItem(item, config) {
    config.dropped = item.system.dropped;
    config.equipped = item.system.equipped;
    config.cssClass = item.system.equipped ? "equipped" : "unequipped";
    const typeLabel = _loc(CONFIG.Item.typeLabels[item.type]);
    let equipAction;
    if ( item.system.dropped ) {
      config.cssClass += " dropped";
      equipAction = {action: "itemEquip", icon: "fa-solid fa-hand-back-fist", tooltip: _loc("ITEM.ACTIONS.Recover", {typeLabel})};
    }
    else equipAction = item.system.equipped
      ? {action: "itemEquip", icon: "fa-solid fa-shield-minus", tooltip: _loc("ITEM.ACTIONS.UnEquip", {typeLabel})}
      : {action: "itemEquip", icon: "fa-solid fa-shield-plus", tooltip: _loc("ITEM.ACTIONS.Equip", {typeLabel})};
    config.actions.push(equipAction);
    if ( (item.type === "weapon") && !item.system.dropped ) {
      config.actions.unshift({action: "itemDrop", icon: "fa-solid fa-hand-point-down", tooltip: "ITEM.ACTIONS.Drop"});
    }
    config.section = config.equipped ? CrucibleBaseActorSheet.#EQUIPMENT_SECTION_TYPES[item.type] : "backpack";

    // Flag an equipped weapon which the actor lacks the training to wield effectively
    if ( (item.type === "weapon") && config.equipped ) {
      const tooltip = item.system._getUntrainedTooltip(this.actor);
      if ( tooltip ) config.tags.category = {...config.tags.category, unmet: true, tooltip};
    }
  }

  /* -------------------------------------------- */

  /**
   * Prepare data for the set of actions that are displayed on the Available Actions portion of the sheet.
   * @returns {{sections: Record<string, {label: string, actions: object[]}>, favorites: object[]}}
   */
  #prepareActions() {
    const sections = {
      attack: {label: _loc("ACTOR.SHEET.HEADERS.ActionsAttack"), actions: []},
      spell: {label: _loc("ACTOR.SHEET.HEADERS.ActionsSpell"), actions: []},
      summon: {label: _loc("ACTOR.SHEET.HEADERS.ActionsSummon"), actions: []},
      reaction: {label: _loc("ACTOR.SHEET.HEADERS.ActionsReaction"), actions: []},
      movement: {label: _loc("ACTOR.SHEET.HEADERS.ActionsMovement"), actions: []},
      consumable: {label: _loc("ACTOR.SHEET.HEADERS.ActionsConsumable"), actions: []},
      general: {label: _loc("ACTOR.SHEET.HEADERS.ActionsGeneral"), actions: []},
      rest: {label: _loc("ACTOR.SHEET.HEADERS.ActionsRest"), actions: [],
        sort: (a, b) => a.action.tags.has("rest") - b.action.tags.has("rest")}
    };
    const defaultIds = new Set(SYSTEM.ACTION.DEFAULT_ACTIONS.map(a => a.id));
    const favorites = [];

    // Iterate over all Actions
    for ( const [actionId, action] of Object.entries(this.actor.actions) ) {
      const a = {
        id: actionId,
        action,
        isDefault: defaultIds.has(actionId),
        name: action.name,
        img: action.img,
        tags: action.getTags().activation,
        canEdit: !!action.parent,
        favorite: action.isFavorite ? {icon: "fa-solid fa-star", tooltip: "ACTION.ACTIONS.RemoveFavorite"}
          : {icon: "fa-regular fa-star", tooltip: "ACTION.ACTIONS.AddFavorite"}
      };

      // Favorite actions which can currently be used appear in the sidebar, even when suppressed from the main panel
      if ( (action.isFavorite || action.autoFavorite) && action._displayOnSheet() ) favorites.push(a);

      // Suppressed actions (e.g. Fall, Glide, Escape) surface only via the sidebar, never in the main actions panel
      if ( action.suppressFromSheet ) continue;

      // Classify actions
      let section = ["rest", "recover"].includes(actionId) ? "rest" : "general";
      const tagMapping = {
        rest: "rest",
        reaction: "reaction",
        strike: "attack",
        spell: "spell",
        iconicSpell: "spell",
        movement: "movement",
        summon: "summon",
        consume: "consumable"
      };
      for ( const [tag, sectionId] of Object.entries(tagMapping) ) {
        if ( action.tags.has(tag) ) {
          section = sectionId;
          break;
        }
      }
      sections[section].actions.push(a);
    }

    // Sort each section by its own ordering first, then default actions before others, then by name
    for ( const [k, section] of Object.entries(sections) ) {
      if ( !section.actions.length ) {
        delete sections[k];
        continue;
      }
      section.actions.sort((a, b) => section.sort?.(a, b) || (b.isDefault - a.isDefault)
        || a.name.localeCompare(b.name));
    }
    favorites.sort((a, b) => a.name.localeCompare(b.name));
    return {sections, favorites};
  }

  /* -------------------------------------------- */

  /**
   * Format ActiveEffect data required for rendering the sheet
   * @returns {Record<string, {label: string, effects: object[]}>}
   */
  #prepareActiveEffects() {
    const sections = {
      temporary: {label: _loc("ACTOR.SHEET.HEADERS.EffectsTemporary"), effects: []},
      persistent: {label: _loc("ACTOR.SHEET.HEADERS.EffectsPersistent"), effects: []},
      disabled: {label: _loc("ACTOR.SHEET.HEADERS.EffectsDisabled"), effects: []},
      suppressed: {label: _loc("ACTOR.SHEET.HEADERS.EffectsSuppressed"), effects: []}
    };

    // Categorize and prepare effects
    for ( const effect of this.actor.allApplicableEffects() ) {
      // The document tags supply section categorization and sort key; the system tags supply the displayed pills
      const {context} = effect.getTags();

      // Add effect to section
      const e = {
        id: effect.id,
        icon: effect.img,
        name: effect.name,
        tags: effect.system.getTags?.() ?? {},
        seconds: context.t,
        uuid: effect.uuid,
        disabled: effect.disabled ? {icon: "fa-solid fa-toggle-off", tooltip: "ACTIVE_EFFECT.ACTIONS.Enable"}
          : {icon: "fa-solid fa-toggle-on", tooltip: "ACTIVE_EFFECT.ACTIONS.Disable"},
        maintain: this.#prepareEffectMaintenance(effect)
      };
      sections[context.section].effects.push(e);
    }

    // Sort
    for ( const [k, section] of Object.entries(sections) ) {
      if ( !section.effects.length ) delete sections[k];
      else section.effects.sort((a, b) => (a.seconds - b.seconds) || (a.name.localeCompare(b.name)));
    }
    return sections;
  }

  /* -------------------------------------------- */

  /**
   * Prepare the tooltip of the Maintain control, shown only while an effect's maintenance can be paid.
   * @param {CrucibleActiveEffect} effect
   * @returns {string|null}
   */
  #prepareEffectMaintenance(effect) {
    if ( !this.actor.maintainedEffects.includes(effect) || !effect.system.suppression.maintenance ) return null;
    if ( game.combat?.combatant?.actor !== this.actor ) return null;
    const {cost} = effect.system.getMaintainAction();
    return cost.focus ? _loc("BASE_EFFECT.ACTIONS.MaintainCost", {cost: cost.focus})
      : _loc("BASE_EFFECT.ACTIONS.Maintain");
  }

  /* -------------------------------------------- */

  /**
   * Format categories of the spells tab.
   * @param {{label: string, items: CrucibleItem[]}} iconicSpells
   * @returns {{
   *  runes: {label: string, known: Set<CrucibleSpellcraftRune>},
   *  inflections: {label: string, known: Set<CrucibleSpellcraftInflection>},
   *  gestures: {label: string, known: Set<CrucibleSpellcraftGesture>}
   * }}
   */
  #prepareSpells(iconicSpells) {
    const {runes, gestures, inflections, iconicSlots} = this.actor.grimoire;
    const spells = {
      runes: {
        label: _loc("SPELL.COMPONENTS.RunePl"),
        known: runes.values(),
        emptyLabel: runes.size ? "" : _loc("SPELL.COMPONENTS.RuneNone")
      },
      gestures: {
        label: _loc("SPELL.COMPONENTS.GesturePl"),
        known: gestures.values(),
        emptyLabel: gestures.size ? "" : _loc("SPELL.COMPONENTS.GestureNone")
      },
      inflections: {
        label: _loc("SPELL.COMPONENTS.InflectionPl"),
        known: inflections.values(),
        emptyLabel: inflections.size ? "" : _loc("SPELL.COMPONENTS.InflectionNone")
      },
      iconicSpells: {
        label: _loc(iconicSpells.label, {slots: iconicSlots}),
        known: iconicSpells.items,
        emptyLabel: iconicSlots ? "" : _loc("ACTOR.SECTIONS.ICONIC.none")
      }
    };

    // Iconic Slot counters
    if ( iconicSlots ) {
      spells.iconicSpells.label += ` (${iconicSpells.items.length}/${iconicSlots})`;
      if ( !iconicSpells.items.length ) {
        spells.iconicSpells.emptyLabel = _loc("ACTOR.SECTIONS.ICONIC.empty");
      }
    }
    return spells;
  }

  /* -------------------------------------------- */

  /**
   * Prepare the set of language or knowledge areas known, identifying ones that originate from a background.
   * @param {object} options
   * @param {string} [options.type]                   Which detail set to prepare
   * @param {string} [options.tooltip]                Localization key for the background-granted tooltip
   * @param {Record<string, string>} [options.hints]  Empty-state hint localization keys, by Actor subtype
   * @returns {{known: {label: string, fromBackground: boolean, tooltip: string}[], hint: string}}
   * @protected
   */
  _prepareBackgroundDetailSet({type="languages", tooltip, hints={}}) {
    const known = [];
    const backgroundKnown = this.document.system.details.background?.[type] ?? new Set();
    for ( const id of this.document.system.details[type] ) {
      const label = crucible.CONFIG[type][id]?.label;
      if ( !label ) continue;
      const fromBackground = backgroundKnown.has(id);
      known.push({label, fromBackground, tooltip: fromBackground && tooltip ? _loc(tooltip) : null});
    }
    known.sort((a, b) => {
      if ( a.fromBackground && !b.fromBackground ) return -1;
      if ( b.fromBackground && !a.fromBackground ) return 1;
      return a.label.localeCompare(b.label);
    });
    const hintKey = hints[this.document.type];
    return {known, hint: hintKey ? _loc(hintKey) : ""};
  }

  /* -------------------------------------------- */

  /**
   * Prepare and format resistance data for rendering.
   * @returns {{physical: object[], elemental: object[], spiritual: object[]}}
   */
  #prepareResistances() {
    const resistances = foundry.utils.deepClone(SYSTEM.DAMAGE_CATEGORIES);
    for ( const c of Object.values(resistances) ) c.resistances = [];
    const rs = this.document.system.resistances;
    const barCap = Math.max(this.document.level, 3);
    for ( const [id, d] of Object.entries(SYSTEM.DAMAGE_TYPES) ) {
      const r = Object.assign({}, d, rs[id]);
      if ( r.immune ) r.cssClass = "immunity";
      else if ( r.total === 0 ) r.cssClass = "none";
      else r.cssClass = r.total < 0 ? "vuln" : "res";
      const p = Math.clamp(Math.abs(r.total) / barCap, 0, 1);
      r.barPct = `${p * 50}%`;
      if ( r.immune ) r.total = "∞";
      resistances[d.type].resistances.push(r);
    }
    return resistances;
  }

  /* -------------------------------------------- */

  /**
   * Prepare and format the display of resource attributes on the actor sheet.
   * @returns {Record<string, {id: string, pct: number, color: {bg: string, fill: string}}>}
   */
  #prepareResources() {
    const resources = {};
    const rs = this.document.system.resources;
    const maxPips = CrucibleBaseActorSheet.#maxResourcePips;

    // Pools
    for ( const [id, resource] of Object.entries(rs) ) {
      const r = foundry.utils.mergeObject(SYSTEM.RESOURCES[id], resource, {inplace: false});
      r.id = id;
      r.pct = r.max > 0 ? Math.round(r.value * 100 / r.max) : 0;
      resources[r.id] = r;
    }

    // Assemble inline CSS style for the resource
    const reservePairs = {health: "wounds", morale: "madness"};
    for ( const [activeId, reserveId] of Object.entries(reservePairs) ) {
      let style = `--resource-pct: ${100 - resources[activeId].pct}%;`;
      const reserve = resources[reserveId];
      if ( reserve?.value > 0 ) {
        const color = SYSTEM.RESOURCES[reserveId].color.high.css;
        style += ` --reserve-pct: ${reserve.pct}%; --reserve-color: ${color}; --reserve-display: block;`;
      }
      resources[activeId].cssStyle = style;
    }

    // Action
    resources.action.pips = [];
    const maxAction = Math.min(resources.action.max, maxPips.action);
    for ( let i=1; i<=maxAction; i++ ) {
      const full = resources.action.value >= i;
      const double = (resources.action.value - maxPips.action) >= i;
      const cssClass = [full ? "full" : "", double ? "double" : ""].filterJoin(" ");
      resources.action.pips.push({full, double, cssClass});
    }

    // Focus
    resources.focus.pips = [];
    const maxFocus = Math.min(resources.focus.max, maxPips.focus);
    for ( let i=1; i<=maxFocus; i++ ) {
      const full = resources.focus.value >= i;
      const double = (resources.focus.value - maxPips.focus) >= i;
      const cssClass = [full ? "full" : "", double ? "double" : ""].filterJoin(" ");
      resources.focus.pips.push({full, double, cssClass});
    }

    // Heroism
    resources.heroism.pips = [];
    const maxHeroism = Math.min(resources.heroism.max, maxPips.heroism);
    for ( let i=1; i<=maxHeroism; i++ ) {
      const full = resources.heroism.value >= i;
      const cssClass = full ? "full" : "";
      resources.heroism.pips.push({full, double: false, cssClass});
    }
    return resources;
  }

  /* -------------------------------------------- */

  /**
   * Account for an Actor's size and the height derived from it.
   * @returns {string}  An HTML breakdown for use as tooltip content
   */
  #prepareSizeBreakdown() {
    const {baseSize, sizeBonus, size, height} = this.document.system.movement;
    const row = (label, value, cssClass="") => `<div class="counter ${cssClass}"><label>${label}</label>`
      + `<span class="value">${value}</span></div>`;
    const rows = [
      row(_loc("ACTOR.FIELDS.movement.size.base"), baseSize),
      row(_loc("ACTOR.FIELDS.movement.sizeBonus.label"), sizeBonus.signedString()),
      row(_loc("ACTOR.FIELDS.movement.size.label"), size, "total"),
      row(`${_loc("Height")} (${game.system.grid.units})`, height)
    ];
    return `<div class="size-breakdown flexcol">${rows.join("")}</div>`;
  }

  /* -------------------------------------------- */

  /**
   * Prepare training data for the Proficiency tab, grouped by the kind of training.
   * Actors without a Proficiency Point pool, such as adversaries, receive their training directly from their
   * Taxonomy and Archetype, so the allocation controls are omitted rather than shown disabled.
   * @returns {{sections: object[], ticks: string[], pools: {available: number, spent: number}|null}}
   */
  #prepareProficiencies() {
    const {RANKS, POINTS_MAX, GROUPS, PROFICIENCIES} = SYSTEM.PROFICIENCY;
    const {training, points, details} = this.actor.system;
    const ctx = {
      cap: details.progression.trainingCap,
      canAllocate: !!points
    };
    const showAll = this.#showAllProficiencies;

    // Every bar spans the full point range, marked with the rank thresholds
    const ticks = Object.values(RANKS).filter(r => (r.required > 0) && (r.required < POINTS_MAX))
      .map(r => CrucibleBaseActorSheet.#trainingPct(r.required));

    // One section per group, omitting any section left with nothing to show once collapsed
    const sections = [];
    for ( const group of Object.values(GROUPS) ) {
      const color = group.color.css;
      const types = Object.values(PROFICIENCIES)
        .filter(p => (p.group === group.id) && (showAll || (training[p.id].total > 0)))
        .map(p => this.#prepareProficiency(p, color, ctx));
      if ( types.length ) sections.push({label: _loc(group.label), color, types});
    }

    // Heroes allocate from a pool; everyone else is told what their training amounts to
    const pools = ctx.canAllocate
      ? {available: points.proficiency.available, spent: points.proficiency.spent, canAllocate: true}
      : {granted: Object.values(training).reduce((s, t) => s + t.points, 0)};
    return {sections, ticks, pools, showAll};
  }

  /* -------------------------------------------- */

  /**
   * Prepare the display data for one proficiency.
   * @param {object} config                The proficiency configuration, from {@link SYSTEM.PROFICIENCIES}
   * @param {string} color                 The CSS color of the group this proficiency belongs to
   * @param {CrucibleTrainingContext} ctx  Values shared across every proficiency on the sheet
   * @returns {object}                     Display data for one row of the Proficiency tab
   */
  #prepareProficiency(config, color, ctx) {
    const {RANK_VALUES, POINTS_MAX} = SYSTEM.PROFICIENCY;
    const actor = this.actor;
    const t = actor.system.training[config.id];
    const abilities = config.abilities ?? [];
    const rank = RANK_VALUES[t.rank];
    const atCap = (ctx.cap < POINTS_MAX) && (t.total >= ctx.cap);
    return {
      ...config, color, rank, score: t.score, passive: t.passive, points: t.total,
      rollable: config.id in SYSTEM.SKILLS, // Only skills offer a check to roll from their title
      label: config.short ?? config.label, // Each row sits beneath its group heading, so shorthand reads better
      widthPct: CrucibleBaseActorSheet.#trainingPct(t.total),
      abilityAbbrs: abilities.map(a => SYSTEM.ABILITIES[a].abbreviation),
      hexClass: abilities.toSorted().join("-"),
      tooltips: {
        value: CrucibleBaseActorSheet.#sumExpression([
          // Only the labels within the formula are localized; its notation is arithmetic, not prose
          `[(${abilities.map(a => `${actor.system.abilities[a].value} ${SYSTEM.ABILITIES[a].abbreviation}`)
            .join(" + ")}) / ${abilities.length * 2}]`,
          t.skillBonus, rank.label,
          t.enchantmentBonus, _loc("DICE.Enchantment")
        ]),
        passive: CrucibleBaseActorSheet.#sumExpression([SYSTEM.PASSIVE_BASE, t.score]),
        points: this.#prepareTrainingBreakdown(t, ctx)
      },
      capTick: atCap ? CrucibleBaseActorSheet.#trainingPct(ctx.cap) : null,
      canIncrease: actor.canPurchaseTraining(config.id, 1),
      canDecrease: actor.canPurchaseTraining(config.id, -1)
    };
  }

  /* -------------------------------------------- */

  /**
   * Account for where a training's points came from and what the next rank would cost.
   * Contributing sources appear only when they contribute, so the rows always sum to the total.
   * @param {object} t                     The prepared training data for one proficiency
   * @param {CrucibleTrainingContext} ctx  Values shared across every proficiency on the sheet
   * @returns {string}                     An HTML table for use as tooltip content
   */
  #prepareTrainingBreakdown(t, {cap, canAllocate}) {
    const {RANKS, POINTS_MAX} = SYSTEM.PROFICIENCY;
    const rows = [];
    const row = (key, value, {cssClass="", ...data}={}) => rows.push(
      `<div class="counter ${cssClass}"><label>${_loc(`TRAINING.BREAKDOWN.${key}`, data)}</label>`
      + `<span class="value">${value}</span></div>`);
    if ( t.initial ) row("Granted", t.initial);
    if ( t.talents ) row("Talents", t.talents);
    if ( canAllocate ) row("Increases", t.increases);
    if ( t.bonus ) row("Bonus", t.bonus.signedString());
    const capped = (cap < POINTS_MAX) && (t.total > cap);
    // Display a total row if there are multiple sources to sum
    if ( capped || !canAllocate || t.initial || t.talents || t.bonus ) row("Total", t.total, {cssClass: "total"});
    if ( capped ) row("Cap", cap, {cssClass: "cap"});
    const next = Object.values(RANKS).find(r => r.required > t.points); // Ascending by points required
    if ( next ) row("Next", next.required, {rank: _loc(next.label)});
    return `<div class="training-breakdown flexcol">${rows.join("")}</div>`;
  }

  /* -------------------------------------------- */
  /*  Action Event Handlers                       */
  /* -------------------------------------------- */

  /**
   * Select input text when the element is focused.
   * @param {FocusEvent} event
   */
  #onFocusIn(event) {
    if ( (event.target.tagName === "INPUT") && (event.target.type === "number") ) {
      event.target.type = "text";
      event.target.classList.add("number-input");
      event.target.select();
    }
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onChangeForm(formConfig, event) {

    // Support relative input for number fields
    if ( event.target.name && event.target.classList.contains("number-input") ) {
      if ( ["+", "-"].includes(event.target.value[0]) ) {
        const v0 = foundry.utils.getProperty(this.document, event.target.name);
        const delta = Number(event.target.value);
        event.target.type = "number";
        event.target.valueAsNumber = v0 + delta;
      }
      else if ( event.target.value[0] === "=" ) {
        const value = Number(event.target.value.slice(1));
        event.target.type = "number";
        event.target.valueAsNumber = value;
      }
    }
    super._onChangeForm(formConfig, event);
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _processSubmitData(event, form, submitData, options={}) {
    const result = await super._processSubmitData(event, form, submitData, options);
    // FIXME the extra caution around existence of result can be removed in 14.364+
    // Re-render the currently active tab following a no-diff update
    if ( result && !result.created && !result.updated && this.rendered ) this.render({parts: [this.tabGroups.sheet]});
    return result;
  }

  /* -------------------------------------------- */

  /**
   * Open the configuration sheet for an action owned by the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onActionEdit(_event, target) {
    const actionId = target.closest(".action").dataset.actionId;
    const action = this.actor.actions[actionId];
    if ( !action.parent ) return;
    await action.sheet.render({force: true});
  }

  /* -------------------------------------------- */

  /**
   * Toggle the favorite state of an action for the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onActionFavorite(_event, target) {
    const actionId = target.closest(".action").dataset.actionId;
    const action = this.actor.actions[actionId];
    if ( !action ) return;
    await action.toggleFavorite();
  }

  /* -------------------------------------------- */

  /**
   * Trigger the use of an action owned by the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onActionUse(_event, target) {
    const actionId = target.closest(".action").dataset.actionId;
    await this.actor.useAction(actionId);
  }

  /* -------------------------------------------- */

  /**
   * Open a dialog to create a new physical item owned by the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onItemCreate(_event, _target) {
    const cls = getDocumentClass("Item");
    await cls.createDialog({type: "weapon"}, {parent: this.document, pack: this.document.pack}, {
      types: Array.from(SYSTEM.ITEM.PHYSICAL_ITEM_TYPES)
    });
  }

  /* -------------------------------------------- */

  /**
   * Open a confirmation dialog to delete an item owned by the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onItemDelete(event, target) {
    const item = this.#getEventItem(event, target);
    await item.deleteDialog();
  }

  /* -------------------------------------------- */

  /**
   * Mark an equipped weapon as dropped and unequipped.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onItemDrop(event, target) {
    const item = this.#getEventItem(event, target);
    await this.actor.equipItem(item.id, {equipped: false, dropped: true});
  }

  /* -------------------------------------------- */

  /**
   * Open the item sheet for an item owned by the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onItemEdit(event, target) {
    const item = this.#getEventItem(event, target);
    await item.sheet.render({force: true});
  }

  /* -------------------------------------------- */

  /**
   * Toggle the equipped state of a physical item owned by the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onItemEquip(event, target) {
    const item = this.#getEventItem(event, target);
    try {
      await this.actor.equipItem(item, {equipped: !item.system.equipped});
    } catch(err) {
      ui.notifications.warn(err.message);
    }
  }

  /* -------------------------------------------- */

  /**
   * Get the Item document associated with an action event.
   * @param {PointerEvent} _event
   * @param {HTMLElement} target
   * @returns {CrucibleItem}
   */
  #getEventItem(_event, target) {
    const itemId = target.closest(".line-item")?.dataset.itemId;
    return this.actor.items.get(itemId, {strict: true});
  }

  /* -------------------------------------------- */

  /**
   * Create a new ActiveEffect on the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEffectCreate() {
    const cls = getDocumentClass("ActiveEffect");
    await cls.create({
      name: _loc("ACTIVE_EFFECT.ACTIONS.New"),
      img: CONFIG.controlIcons.effects,
      type: "base"
    }, {parent: this.actor, renderSheet: true});
  }

  /* -------------------------------------------- */

  /**
   * Open a confirmation dialog to delete an ActiveEffect from the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEffectDelete(event, target) {
    const effect = this.#getEventEffect(event, target);
    await effect.deleteDialog();
  }

  /* -------------------------------------------- */

  /**
   * Open the sheet for an ActiveEffect on the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEffectEdit(event, target) {
    const effect = this.#getEventEffect(event, target);
    await effect.sheet.render({force: true});
  }

  /* -------------------------------------------- */

  /**
   * Pay the maintenance cost of a maintained ActiveEffect on the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEffectMaintain(event, target) {
    const effect = this.#getEventEffect(event, target);
    await effect.system.getMaintainAction()?.use();
  }

  /* -------------------------------------------- */

  /**
   * Toggle the disabled state of an ActiveEffect on the actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEffectToggle(event, target) {
    const effect = this.#getEventEffect(event, target);
    await effect.update({disabled: !effect.disabled});
  }

  /* -------------------------------------------- */

  /**
   * Get the ActiveEffect document associated with an action event.
   * @param {PointerEvent} _event
   * @param {HTMLElement} target
   * @returns {ActiveEffect}
   */
  #getEventEffect(_event, target) {
    const effectUuid = target.closest(".effect")?.dataset.uuid;
    return fromUuidSync(effectUuid);
  }

  /* -------------------------------------------- */

  /**
   * Toggle between listing every proficiency and listing only those the Actor has invested in.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onProficiencyFilter() {
    this.#showAllProficiencies = !this.#showAllProficiencies;
    await this.render({parts: ["proficiency"]});
  }

  /* -------------------------------------------- */

  /**
   * Expand or collapse a sheet section, collapsing sibling sections when expanding.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onExpandSection(_event, target) {
    const section = target.closest(".sheet-section");
    const wasExpanded = section.classList.contains("expanded");
    if ( wasExpanded ) {
      for ( const s of section.parentElement.children ) s.classList.remove("expanded", "collapsed");
      return;
    }
    for ( const s of section.parentElement.children ) {
      s.classList.toggle("expanded", s === section);
      s.classList.toggle("collapsed", s !== section);
    }
  }

  /* -------------------------------------------- */

  /**
   * Initiate a skill roll dialog for the clicked skill.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onSkillRoll(_event, target) {
    return this.actor.rollSkill(target.closest(".skill").dataset.skill, {dialog: true, chatMessage: true});
  }

  /* -------------------------------------------- */

  /**
   * Handle clicking a resource pip to adjust the resource value up or down.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static #onResourcePip(event, target) {
    const {resource, index} = target.dataset;
    const maxPips = CrucibleBaseActorSheet.#maxResourcePips[resource];
    const offsetValue = Number(index) + 1 + ((event.button === 2) ? maxPips : 0);
    const resourceValue = this.actor.resources[resource].value;
    let resourceDelta;
    if ( resourceValue === offsetValue ) resourceDelta = -1;
    else resourceDelta = offsetValue - resourceValue;
    this.actor.alterResources({[resource]: resourceDelta});
  }

  /* -------------------------------------------- */

  /**
   * Handle click actions to edit engagement bonus.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEditEngagement() {
    return this.#editMovementBonusDialog({
      baseAttribute: "baseEngagement",
      bonusAttribute: "engagementBonus",
      minValue: 0,
      editLabel: "ACTOR.ACTIONS.EditEngagement",
      baseLabel: "ACTOR.FIELDS.movement.engagement.base",
      baseHint: "ACTOR.FIELDS.movement.engagement.hint"
    });
  }

  /* -------------------------------------------- */

  /**
   * Handle click actions to edit size bonus.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEditSize() {
    return this.#editMovementBonusDialog({
      baseAttribute: "baseSize",
      bonusAttribute: "sizeBonus",
      minValue: 1,
      editLabel: "ACTOR.ACTIONS.EditSize",
      baseLabel: "ACTOR.FIELDS.movement.size.base",
      baseHint: "ACTOR.FIELDS.movement.size.tooltip"
    });
  }

  /* -------------------------------------------- */

  /**
   * Handle click actions to edit stride bonus.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEditStride() {
    return this.#editMovementBonusDialog({
      baseAttribute: "baseStride",
      bonusAttribute: "strideBonus",
      minValue: 0,
      editLabel: "ACTOR.ACTIONS.EditMovement",
      baseLabel: "ACTOR.FIELDS.movement.stride.base",
      baseHint: "ACTOR.FIELDS.movement.stride.hint"
    });
  }

  /* -------------------------------------------- */

  /**
   * Handle click actions to edit Knowledge Areas or Languages
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onEditDetailsProperty(_event, target) {
    const property = target.dataset.property;
    const propertyField = this.document.system.schema.getField(`details.${property}`);
    const propertyPath = `system.details.${property}`;

    // Determine which knowledge/languages are added during data prep, as they shouldn't be modifiable
    const propertyValue = foundry.utils.getProperty(this.document, propertyPath);
    const propertySource = new Set(foundry.utils.getProperty(this.document._source, propertyPath));
    const toDisable = propertyValue.difference(propertySource);
    const propertyOptions = Object.entries(crucible.CONFIG[property]).map(([value, {label, category}]) => {
      const toAdd = {value, label, disabled: toDisable.has(value)};
      if ( category && (property === "languages") ) toAdd.group = crucible.CONFIG.languageCategories[category]?.label;
      return toAdd;
    });
    const propertyInput = propertyField.toInput({options: propertyOptions, type: "checkboxes", value: propertyValue});
    const title = `${_loc(`ACTOR.LABELS.${property.titleCase()}`)}: ${this.document.name}`;
    const formData = await api.DialogV2.input({
      window: {title},
      classes: ["edit-details-property", property],
      content: propertyInput.outerHTML
    });
    if ( !formData ) return;
    formData[propertyPath] = formData[propertyPath].filter(value => !toDisable.has(value));
    await this.actor.update(formData);
  }

  /* -------------------------------------------- */

  /**
   * Start a trade with this Actor.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onStartTrade() {
    try {
      await crucible.api.models.CrucibleTradeMessage.start({target: this.actor});
    } catch(err) {
      ui.notifications.warn(err.message);
    }
  }

  /* -------------------------------------------- */

  /**
   * Re-sync this Actor's Talents and detail items against their current compendium sources.
   * @this {CrucibleBaseActorSheet}
   * @type {ApplicationClickAction}
   */
  static async #onSyncActor() {
    const confirm = await api.DialogV2.confirm({
      window: {title: _loc("ACTOR.ACTIONS.SyncActorTitle", {actor: this.actor.name})},
      content: _loc("ACTOR.ACTIONS.SyncActorContent")
    });
    if ( !confirm ) return;
    const {toCreate, toUpdate, toDelete} = await this.actor.syncTalents();
    const {applied, unresolved} = await this.actor.syncDetailItems();
    ui.notifications.info(_loc("ACTOR.ACTIONS.SyncActorResult", {
      actor: this.actor.name, synced: toCreate.length + toUpdate.length, deleted: toDelete.length,
      details: applied.length
    }));
    if ( unresolved.length ) ui.notifications.warn(_loc("ACTOR.ACTIONS.SyncActorUnresolved", {
      actor: this.actor.name, details: unresolved.join(", ")
    }));
  }

  /* -------------------------------------------- */

  /**
   * A common helper method that handles editing a movement bonus via an input dialog.
   * @param {object} options
   * @param {string} [options.baseAttribute]
   * @param {string} [options.bonusAttribute]
   * @param {number} [options.minValue]
   * @param {string} [options.editLabel]
   * @param {string} [options.baseLabel]
   * @param {string} [options.baseHint]
   * @returns {Promise<void>}
   */
  async #editMovementBonusDialog({baseAttribute, bonusAttribute, minValue, editLabel, baseLabel, baseHint}={}) {
    const bonusField = this.actor.system.schema.getField(`movement.${bonusAttribute}`);
    if ( !bonusField ) throw new Error(`Actor ${this.actor.name} does not have a movement.${bonusAttribute} field`);
    const baseValue = this.actor.system.movement[baseAttribute];
    const bonusValue = this.actor.system._source.movement[bonusAttribute];
    const minBonus = minValue - baseValue;

    // Structure form content
    const baseGroup = bonusField.toFormGroup({label: _loc(baseLabel), hint: _loc(baseHint), classes: ["slim"]},
      {name: "", value: baseValue, disabled: true});
    const bonusGroup = bonusField.toFormGroup({classes: ["slim"]}, {value: bonusValue, min: minBonus, step: 1});
    bonusGroup.querySelector("input").toggleAttribute("autofocus", true);
    const content = document.createElement("div");
    content.append(baseGroup, bonusGroup);

    // Process user-input dialog
    const title = `${_loc(editLabel)}: ${this.actor.name}`;
    const formData = await api.DialogV2.input({window: {title}, content});
    if (formData) await this.actor.update(formData);
  }

  /* -------------------------------------------- */
  /*  Drag and Drop                               */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onDragStart(event) {
    const li = event.currentTarget;

    // Crucible Actions. The dataTransfer is only writable during synchronous dragstart handling, so set it first.
    if ( li.classList.contains("action-drag") ) {
      const actionId = li.closest(".action").dataset.actionId;
      const action = this.actor.actions[actionId];
      if ( !action ) return;
      event.dataTransfer.setData("text/plain", JSON.stringify(action.toMacroDragData()));
      return;
    }

    // Items and ActiveEffects
    await super._onDragStart(event);
  }

  /* -------------------------------------------- */

  /** @override */
  async _onDropItem(event, item) {
    if ( !this.actor.isOwner ) return;
    const section = event.target.closest("[data-inventory-section]")?.dataset.inventorySection;
    const targetSection = CrucibleBaseActorSheet.#EQUIPMENT_SECTION_TYPES[item.type];
    const targetId = event.target.closest("[data-item-id]")?.dataset.itemId;
    const targetItem = targetId ? this.actor.items.get(targetId) : null;

    // Moving already owned items
    if ( this.actor.uuid === item.parent?.uuid ) {

      // Combine stacks of unequipped items
      if ( targetItem && item.isStackable({target: targetItem}) ) {
        await item.combineStack(targetItem);
        return;
      }

      // Equip or unequip items
      switch ( section ) {
        case "backpack":
          if ( item.system.equipped ) {
            try {
              await this.actor.equipItem(item, {equipped: false});
            } catch(err) {
              ui.notifications.warn(err.message);
            }
          }
          else await this._onSortItem(event, item);
          break;
        default:
          if ( section === targetSection ) {
            try {
              await this.actor.equipItem(item, {equipped: true});
            } catch(err) {
              ui.notifications.warn(err.message);
            }
          }
          break;
      }
      return;
    }

    // Absorb the dropped item into a matching stack already owned by this Actor, if one exists
    const isPhysical = item.system instanceof crucible.api.models.CruciblePhysicalItem;
    if ( await item.combineStack(undefined, {actor: this.actor}) ) return;

    // Create a new item
    item = item.clone({system: {equipped: false}}, {keepId: !isPhysical});
    if ( section === targetSection ) {
      try {
        const equipResult = this.actor.canEquipItem(item);
        if ( (this.actor.type === "adversary") && item.system.requiresInvestment && equipResult.equipped ) {
          equipResult.invested = true;
        }
        item.updateSource({system: equipResult});
      } catch(err) {
        return ui.notifications.warn(err.message);
      }
    }

    // Prompt to configure blank spell scrolls
    if ( (item.type === "consumable") && (item.system.category === "scroll") ) {
      const {runes, gestures, inflections} = item.system.scroll;
      if ( !runes.size && !gestures.size && !inflections.size ) {
        try {
          const scrollUpdate = await item.system.configureScrollDialog();
          if ( scrollUpdate === null ) return;
        } catch(err) {
          return;
        }
      }
    }

    // Create the new item
    const itemData = this.actor._cleanItemData(item);
    await Item.implementation.create(itemData, {parent: this.actor, keepId: !isPhysical});
  }

  /* -------------------------------------------- */
  /*  Formatting Helpers                          */
  /* -------------------------------------------- */

  /**
   * Express a point total as a percentage of the maximum any training may hold, for use as a CSS width.
   * @param {number} points
   * @returns {string}
   */
  static #trainingPct(points) {
    return `${(Math.clamp(points / SYSTEM.PROFICIENCY.POINTS_MAX, 0, 1) * 100).toFixed(2)}%`;
  }

  /* -------------------------------------------- */
  /**
   * Join terms into an additive expression, each operator taking the sign of the term which follows it.
   * @param {Array<string|number>} terms   Terms in display order
   * @returns {string}                     For example "12 - 3"
   */
  static #sumExpression(terms) {
    let expression = "";
    for ( const term of terms ) {
      if ( !expression ) expression = String(term);
      else if ( typeof term === "string" ) expression += ` ${term}`;
      else expression += ` ${term < 0 ? "-" : "+"} ${Math.abs(term)}`;
    }
    return expression;
  }
}
