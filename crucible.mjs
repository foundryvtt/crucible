/**
 * Crucible Game System
 * Author: Atropos of Foundry Virtual Tabletop
 * Software License: MIT
 * Repository: https://github.com/foundryvtt/crucible
 */

// Configuration
import {SYSTEM} from "./module/const/system.mjs";
globalThis.SYSTEM = SYSTEM;

// Import Modules
import * as applications from "./module/applications/_module.mjs";
import * as canvas from "./module/canvas/_module.mjs";
import * as dice from "./module/dice/_module.mjs";
import * as documents from "./module/documents/_module.mjs";
import * as models from "./module/models/_module.mjs";
import * as audio from "./module/audio.mjs";
import * as hooks from "./module/hooks/_module.mjs";
import {applyEmberPatches} from "./module/hooks/ember.mjs";
import * as areaSchematic from "./module/area-schematic.mjs";
import * as migrations from "./module/migrations.mjs";

// Helpers
import {handleSocketEvent} from "./module/socket.mjs";
import {registerEnrichers} from "./module/enrichers.mjs";
import * as chat from "./module/chat.mjs";
import CrucibleTooltipManager from "./module/tooltip-manager.mjs";
import CrucibleTalentNode from "./module/const/talent-node.mjs";
import {statusEffects} from "./module/const/statuses.mjs";
import {MERCHANT_PRESETS} from "./module/const/trade.mjs";
import * as methods from "./module/methods.mjs";

/** @import {CrucibleFootfallSound} from "./module/const/footfalls.mjs"; */

// Party
let party = null;

/* -------------------------------------------- */
/*  Foundry VTT Initialization                  */
/* -------------------------------------------- */

Hooks.once("init", async function() {
  console.log("Initializing Crucible Game System");
  const crucible = globalThis.crucible = game.system;
  crucible.CONST = SYSTEM;
  CrucibleTalentNode.defineTree();
  crucible.developmentMode = game.data.options.debug;

  /**
   * The effective world migration version cached at setup; see {@link migrations.getMigrationVersion}.
   * @type {string|null}
   */
  crucible._migrationVersion = null;

  /**
   * A Promise which resolves once this world is known to be at the current system version.
   * Once this Promise is resolved, the world is safe for downstream migrations.
   * @type {Promise<void>}
   */
  crucible.migrating = migrations.migrating;

  // Expose the system API
  crucible.api = {
    applications,
    audio,
    canvas,
    chat,
    dice,
    models,
    documents,
    methods: {
      ...methods,
      performMigrations: migrations.performMigrations,
      syncWorldActors: migrations.syncWorldActors,
      syncWorldEquipment: migrations.syncWorldEquipment
    },
    talents: {
      CrucibleTalentNode,
      nodes: CrucibleTalentNode.nodes,
      talentIds: CrucibleTalentNode.talentIds
    },
    hooks
  };

  /**
   * Configurable properties of the system which affect its behavior.
   */
  crucible.CONFIG = {
    /**
     * Configured setting-specific currency denominations.
     * @type {Record{string, CrucibleCurrencyDenomination}
     * @see @link{SYSTEM.ACTOR.CURRENCY_DENOMINATIONS}
     */
    currency: foundry.utils.deepClone(SYSTEM.ACTOR.CURRENCY_DENOMINATIONS),

    /**
     * Configuration of compendium packs which are used as sources for system workflows.
     * @type {Record<string, Set<string>>}
     */
    packs: {
      ancestry: new Set([SYSTEM.COMPENDIUM_PACKS.ancestry]),
      background: new Set([SYSTEM.COMPENDIUM_PACKS.background]),
      equipment: new Set([SYSTEM.COMPENDIUM_PACKS.equipment]),
      spell: new Set([SYSTEM.COMPENDIUM_PACKS.spell]),
      talent: new Set([SYSTEM.COMPENDIUM_PACKS.talent])
    },

    /**
     * The character creation sheet class which should be registered
     * @type {typeof applications.CrucibleHeroCreationSheet}
     */
    heroCreationSheet: applications.CrucibleHeroCreationSheet,

    /**
     * The knowledge topics configured for the system.
     * @type {Record<string, CrucibleKnowledgeConfig>}
     */
    knowledge: foundry.utils.deepClone(SYSTEM.PROFICIENCY.DEFAULT_KNOWLEDGE),

    /**
     * The categories a language can belong to.
     * @type {Record<string, {label: string}}
     */
    languageCategories: foundry.utils.deepClone(SYSTEM.ACTOR.LANGUAGE_CATEGORIES),

    /**
     * The languages a creature can know.
     * @type {Record<string, {label: string, category?: string}>}
     */
    languages: foundry.utils.deepClone(SYSTEM.ACTOR.LANGUAGES),

    /**
     * Configuration of trade and the economy. Its stock presets are those which a merchant may use, keyed by id. An
     * archetype or actor may name a preset which is not configured, for example one provided by a module which is no
     * longer active, and such a merchant has no preset. Stock rules are an array, or a function of the merchant and a
     * seeded random source which returns an array.
     * @type {{presets: Record<string, {label: string,
     *   rules?: object[]|function(CrucibleActor, function(): number): object[]}>}}
     */
    trade: {
      presets: foundry.utils.deepClone(MERCHANT_PRESETS)
    },

    /**
     * Visually scale tokens smaller the farther they are away from the 'camera' (viewed level).
     * @type {boolean}
     */
    elevationScaling: true,

    /**
     * Footfall sounds made by moving tokens. Expected to move into core CONFIG in V15.
     * @type {{
     *   materials: Record<string, {label: string, fluid?: boolean}>,
     *   sounds: Record<string, CrucibleFootfallSound>
     * }}
     */
    footfalls: {
      materials: foundry.utils.deepClone(SYSTEM.FOOTFALLS.MATERIALS),
      sounds: foundry.utils.deepClone(SYSTEM.FOOTFALLS.SOUNDS)
    }
  };
  /** @deprecated */
  crucible.CONFIG.ancestryPacks = crucible.CONFIG.packs.ancestry;

  /**
   * The primary party of player characters.
   * @type {CrucibleActor|null}
   */
  Object.defineProperty(crucible, "party", {
    get() {
      return party;
    }
  });

  /**
   * The primary party, for packages which look up a party through any game system.
   * @returns {CrucibleActor|null}
   */
  crucible.getPrimaryParty = () => party;

  /**
   * The members of the primary party, for packages which look up a party through any game system.
   * @returns {Iterable<CrucibleActor>}
   */
  crucible.getPrimaryPartyMembers = () => party?.system.actors ?? [];

  // Active Effect document configuration
  CONFIG.ActiveEffect.documentClass = documents.CrucibleActiveEffect;
  CONFIG.ActiveEffect.dataModels = {
    affix: models.CrucibleAffixActiveEffect,
    base: models.CrucibleBaseActiveEffect
  };
  Object.assign(CONFIG.ActiveEffect, {
    compendiumIndexFields: ["system.identifier", "system.affixType"],
    expiryAction: "delete"
  });
  CONFIG.ActiveEffect.changeTypes.scaleResource = {
    label: "ACTIVE_EFFECT.CHANGE_TYPES.scaleResource",
    defaultPriority: 100,
    handler: documents.CrucibleActiveEffect.applyScaleResource
  };

  // Actor document configuration
  CONFIG.Actor.documentClass = documents.CrucibleActor;
  CONFIG.Actor.dataModels = {
    adversary: models.CrucibleAdversaryActor,
    hero: models.CrucibleHeroActor,
    group: models.CrucibleGroupActor
  };

  // Combat document configuration
  CONFIG.Combat.documentClass = documents.CrucibleCombat;
  CONFIG.Combat.dataModels = {
    combat: models.CrucibleCombatChallenge,
    exploration: models.CrucibleExplorationChallenge,
    social: models.CrucibleSocialChallenge
  };

  // Item document configuration
  CONFIG.Item.documentClass = documents.CrucibleItem;
  CONFIG.Item.dataModels = {
    accessory: models.CrucibleAccessoryItem,
    ancestry: models.CrucibleAncestryItem,
    archetype: models.CrucibleArchetypeItem,
    armor: models.CrucibleArmorItem,
    background: models.CrucibleBackgroundItem,
    consumable: models.CrucibleConsumableItem,
    loot: models.CrucibleLootItem,
    schematic: models.CrucibleSchematicItem,
    spell: models.CrucibleSpellItem,
    talent: models.CrucibleTalentItem,
    taxonomy: models.CrucibleTaxonomyItem,
    tool: models.CrucibleToolItem,
    weapon: models.CrucibleWeaponItem
  };
  CONFIG.Item.compendiumIndexFields = ["system.identifier"];

  // Region Behavior document configuration
  Object.assign(CONFIG.RegionBehavior.dataModels, {
    "crucible.action": models.CrucibleActionRegionBehavior,
    "crucible.hazard": models.CrucibleHazardRegionBehavior
  });
  Object.assign(CONFIG.RegionBehavior.typeIcons, {
    "crucible.action": "fa-solid fa-burst",
    "crucible.hazard": "fa-solid fa-triangle-exclamation"
  });

  // Configure dynamic constants
  for ( const [type, model] of Object.entries(CONFIG.Item.dataModels) ) {
    if ( foundry.utils.isSubclass(model, models.CruciblePhysicalItem) ) {
      SYSTEM.ITEM.PHYSICAL_ITEM_TYPES.add(type);
      if ( model.EQUIPABLE ) SYSTEM.ITEM.EQUIPABLE_ITEM_TYPES.add(type);
      if ( model.AFFIXABLE ) SYSTEM.ITEM.AFFIXABLE_ITEM_TYPES.add(type);
    }
  }
  Object.freeze(SYSTEM.ITEM.PHYSICAL_ITEM_TYPES);
  Object.freeze(SYSTEM.ITEM.EQUIPABLE_ITEM_TYPES);
  Object.freeze(SYSTEM.ITEM.AFFIXABLE_ITEM_TYPES);

  // ChatMessage document configuration
  CONFIG.ChatMessage.documentClass = documents.CrucibleChatMessage;
  CONFIG.ChatMessage.dataModels.rest = models.CrucibleRestMessage;
  CONFIG.ChatMessage.dataModels.trade = models.CrucibleTradeMessage;

  // Other Document Configuration
  CONFIG.Combatant.documentClass = documents.CrucibleCombatant;
  CONFIG.Scene.documentClass = documents.CrucibleScene;
  CONFIG.Token.documentClass = documents.CrucibleToken;
  CONFIG.Token.objectClass = canvas.CrucibleTokenObject;
  CONFIG.Wall.documentClass = documents.CrucibleWall;

  // Spellcraft Initialization
  Hooks.callAll("crucible.initializeSpellcraft");
  SYSTEM.SPELL.initializeComponents(); // Re-index now that modules have contributed their own components
  models.CrucibleSpellcraftGesture.initialize();
  models.CrucibleSpellcraftInflection.initialize();
  models.CrucibleSpellcraftRune.initialize();

  // Time
  CONFIG.time.roundTime = SYSTEM.TIME.roundSeconds;

  // Sheet Registrations
  const sheets = foundry.applications.apps.DocumentSheetConfig;
  sheets.unregisterSheet(Actor, "core", foundry.appv1.sheets.ActorSheet);
  sheets.registerSheet(Actor, "crucible", applications.HeroSheet, {types: ["hero"], label: "CRUCIBLE.SHEETS.Hero", makeDefault: true});
  sheets.registerSheet(Actor, "crucible", applications.AdversarySheet, {types: ["adversary"], label: "CRUCIBLE.SHEETS.Adversary", makeDefault: true});
  sheets.registerSheet(Actor, "crucible", applications.CrucibleGroupActorSheet, {types: ["group"], label: "CRUCIBLE.SHEETS.Group", makeDefault: true});

  sheets.unregisterSheet(Item, "core", foundry.appv1.sheets.ItemSheet);
  sheets.registerSheet(Item, "crucible", applications.CrucibleAccessoryItemSheet, {types: ["accessory"], label: "CRUCIBLE.SHEETS.Accessory", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleAncestryItemSheet, {types: ["ancestry"], label: "CRUCIBLE.SHEETS.Ancestry", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleArchetypeItemSheet, {types: ["archetype"], label: "CRUCIBLE.SHEETS.Archetype", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleArmorItemSheet, {types: ["armor"], label: "CRUCIBLE.SHEETS.Armor", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleBackgroundItemSheet, {types: ["background"], label: "CRUCIBLE.SHEETS.Background", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleConsumableItemSheet, {types: ["consumable"], label: "CRUCIBLE.SHEETS.Consumable", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleLootItemSheet, {types: ["loot"], label: "CRUCIBLE.SHEETS.Loot", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleTaxonomyItemSheet, {types: ["taxonomy"], label: "CRUCIBLE.SHEETS.Taxonomy", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleToolItemSheet, {types: ["tool"], label: "CRUCIBLE.SHEETS.Tool", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleWeaponItemSheet, {types: ["weapon"], label: "CRUCIBLE.SHEETS.Weapon", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleSchematicItemSheet, {types: ["schematic"], label: "CRUCIBLE.SHEETS.Schematic", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleSpellItemSheet, {types: ["spell"], label: "CRUCIBLE.SHEETS.Spell", makeDefault: true});
  sheets.registerSheet(Item, "crucible", applications.CrucibleTalentItemSheet, {types: ["talent"], label: "CRUCIBLE.SHEETS.Talent", makeDefault: true});

  sheets.registerSheet(ActiveEffect, "crucible", applications.CrucibleAffixEffectSheet, {types: ["affix"], label: "CRUCIBLE.SHEETS.Affix", makeDefault: true});
  sheets.registerSheet(ActiveEffect, "crucible", applications.CrucibleActiveEffectSheet, {types: ["base"], label: "CRUCIBLE.SHEETS.Effect", makeDefault: true});

  sheets.registerSheet(JournalEntry, "crucible", applications.CrucibleJournalSheet, {label: "CRUCIBLE.SHEETS.Journal"});

  sheets.unregisterSheet(RegionBehavior, "core", foundry.applications.sheets.RegionBehaviorConfig, {
    types: ["crucible.action"]
  });
  sheets.registerSheet(RegionBehavior, "crucible", applications.CrucibleActionBehaviorRegionConfig, {
    types: ["crucible.action"],
    label: "CRUCIBLE.SHEETS.ActionBehavior"
  });

  sheets.unregisterSheet(WallDocument, "core", foundry.applications.sheets.WallConfig);
  sheets.registerSheet(WallDocument, "crucible", applications.CrucibleWallConfig);

  // Core Application Overrides
  CONFIG.ui.combat = applications.CrucibleCombatTracker;
  CONFIG.ux.TooltipManager = CrucibleTooltipManager;

  // Custom HTML Elements
  for ( const element of Object.values(applications.elements) ) {
    window.customElements.define(element.tagName, element);
  }

  // Font Definitions
  CONFIG.fontDefinitions.AwerySmallcaps = {
    editor: true,
    fonts: [{urls: ["systems/crucible/fonts/AwerySmallcaps/AwerySmallcaps.ttf"]}]
  };
  CONFIG.fontDefinitions.CaslonAntique = {
    editor: true,
    fonts: [
      {urls: ["systems/crucible/fonts/CaslonAntique/CaslonAntique.ttf"]},
      {urls: ["systems/crucible/fonts/CaslonAntique/CaslonAntique-Italic.ttf"], style: "italic"},
      {urls: ["systems/crucible/fonts/CaslonAntique/CaslonAntique-Bold.ttf"], weight: "700"},
      {urls: ["systems/crucible/fonts/CaslonAntique/CaslonAntique-BoldItalic.ttf"], weight: "700", style: "italic"}
    ]
  };
  CONFIG.fontDefinitions.Vollkorn = {
    editor: true,
    fonts: [
      {urls: ["systems/crucible/fonts/Vollkorn/Vollkorn-VariableFont_wght.ttf"], weight: "400 900"},
      {urls: ["systems/crucible/fonts/Vollkorn/Vollkorn-Italic-VariableFont_wght.ttf"], weight: "400 900", style: "italic"}
    ]
  };

  // Rich Text Enrichers
  registerEnrichers();

  // Encounters from the area-schematic library, which a module defines as its scripts load
  if ( CONFIG.AreaSchematic ) areaSchematic.registerEncounterClass();

  // Register Handlebars helpers
  Handlebars.registerHelper({
    crucibleTags: (tags, options={}) => {
      const {enclosed=true, additionalClasses=null, tagType=null} = options.hash ?? {};
      const tagSpans = Object.entries(tags).map(([id, tag]) => {
        let classes = "tag";
        if ( tag.unmet ) classes += " unmet";
        if ( tag.cssClasses ) classes += ` ${foundry.utils.escapeHTML(tag.cssClasses)}`;
        const label = foundry.utils.escapeHTML(tag.label ?? tag);
        const styleString = tag.color ? ` style="--tag-color: ${tag.color.css}"` : "";
        const tooltipString = tag.tooltip ? ` data-crucible-tooltip-text="${tag.tooltip}"` : "";
        const tooltipType = tag.tooltipType ?? "tag";
        let datasetString = "";
        for ( const [k, v] of Object.entries(tag.dataset ?? {}) ) datasetString += ` data-${k}="${foundry.utils.escapeHTML(v)}"`;
        return `<span class="${classes}" data-crucible-tooltip="${tooltipType}" data-tag="${id}"${styleString}${tooltipString}${datasetString}>${label}</span>`;
      });
      if ( !enclosed) return new Handlebars.SafeString(tagSpans.join(""));
      const enclosingClasses = `tags${additionalClasses ? ` ${foundry.utils.escapeHTML(additionalClasses)}` : ""}`;
      const tagTypeString = tagType ? ` data-tag-type="${foundry.utils.escapeHTML(tagType)}"` : "";
      return new Handlebars.SafeString(`<div class="${enclosingClasses}"${tagTypeString}>${tagSpans.join("")}</div>`);
    }
  });

  // Dice system configuration
  CONFIG.Dice.rolls.push(dice.StandardCheck, dice.AttackRoll, dice.PassiveCheck, dice.InitiativeCheck);

  // Queries
  CONFIG.queries.requestSkillCheck = dice.StandardCheck.handle.bind(dice.StandardCheck);
  CONFIG.queries.requestGroupCheck = dice.GroupCheck.handle.bind(dice.GroupCheck);
  CONFIG.queries.designateRestAction = models.CrucibleRestMessage.handleDesignation.bind(models.CrucibleRestMessage);
  CONFIG.queries.submitRestAction = models.CrucibleRestMessage.handleSubmission.bind(models.CrucibleRestMessage);
  CONFIG.queries.modifyTrade = models.CrucibleTradeMessage.handleModifyTrade.bind(models.CrucibleTradeMessage);
  CONFIG.queries.startTrade = models.CrucibleTradeMessage.handleStartTrade.bind(models.CrucibleTradeMessage);
  CONFIG.queries.requestCounterspell =({actorUuid, ...options}) => {
    return models.CrucibleCounterspellAction.prompt(actorUuid, options);
  };

  // Status Effects
  for ( const status of Object.values(statusEffects) ) status._id = SYSTEM.EFFECTS.getEffectId(`Toggled ${status.id}`);
  Object.defineProperty(CONFIG, "statusEffects", {value: statusEffects, configurable: true, enumerable: true});
  CONFIG.specialStatusEffects.BLIND = "blinded";
  CONFIG.specialStatusEffects.BURROW = "burrowing";
  CONFIG.specialStatusEffects.FLY = "flying";

  // Canvas Configuration
  canvas.configure();

  game.settings.register("crucible", "autoConfirm", {
    name: "SETTINGS.AutoConfirmName",
    hint: "SETTINGS.AutoConfirmHint",
    scope: "world",
    config: true,
    type: Number,
    choices: {
      0: "SETTINGS.AutoConfirmNone",
      1: "SETTINGS.AutoConfirmSelf",
      2: "SETTINGS.AutoConfirmAll"
    }
  });

  game.settings.register("crucible", "enableVFX", {
    name: "SETTINGS.EnableVFXName",
    hint: "SETTINGS.EnableVFXHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register("crucible", "flexibleAncestryAbilities", {
    name: "SETTINGS.FlexibleAncestryAbilitiesName",
    hint: "SETTINGS.FlexibleAncestryAbilitiesHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  // Migration Required Version
  game.settings.register("crucible", "migrationVersion", {
    scope: "world",
    config: false,
    default: "0.0.0",
    type: String
  });

  // Primary party
  game.settings.register("crucible", "party", {
    name: "SETTINGS.CruciblePartyLabel",
    hint: "SETTINGS.CruciblePartyHint",
    scope: "world",
    config: true,
    type: new foundry.data.fields.ForeignDocumentField(documents.CrucibleActor,
      {required: false, idOnly: true, choices: () => game.actors.reduce((obj, a) => {
        if ( a.type === "group" ) obj[a.id] = a.name;
        return obj;
      }, {"": "-- None -- "})
      }),
    default: null,
    onChange: actorId => party = game.actors.get(actorId)
  });

  game.settings.register("crucible", "welcome", {
    scope: "client",
    config: false,
    type: Boolean,
    default: false
  });

  const fields = foundry.data.fields;
  /**
   * Get the schema field for a given document and subtype.
   * @param {string} documentType
   * @param {string|null} type
   * @param {string} [labelKey]
   */
  function fieldForType(documentType, type, labelKey) {
    labelKey ??= type;
    const getPacks = (documentType, type) => {
      const potentialPacks = {};
      for (const pack of game.packs) {
        if (pack.metadata.type !== documentType) continue;
        for (const item of pack.index) {
          if (!type || item.type === type) {
            let group = `${_loc(`PACKAGE.Type.${pack.metadata.packageType}`)}: `;
            if ( pack.metadata.packageType === "system" ) group += game.system.title;
            else if ( pack.metadata.packageType === "world" ) group += game.world.title;
            else group += game.modules.get(pack.metadata.packageName).title;
            potentialPacks[pack.metadata.id] = {
              label: `${pack.metadata.label} (${pack.metadata.id})`,
              group
            };
            break;
          }
        }
      }
      return potentialPacks;
    };
    return new fields.SetField(new fields.StringField({ required: true, choices: () => getPacks(documentType, type)}), {
      label: `SETTINGS.COMPENDIUM_SOURCES.${labelKey}.label`,
      hint: `SETTINGS.COMPENDIUM_SOURCES.${labelKey}.hint`
    });
  }

  game.settings.register("crucible", "compendiumSources", {
    name: "SETTINGS.CompendiumSources.label",
    hint: "SETTINGS.CompendiumSources.hint",
    scope: "world",
    config: false,
    type: new fields.SchemaField({
      affix: fieldForType("ActiveEffect", "affix"),
      ancestry: fieldForType("Item", "ancestry"),
      archetype: fieldForType("Item", "archetype"),
      background: fieldForType("Item", "background"),
      equipment: fieldForType("Item", null, "equipment"),
      spell: fieldForType("Item", "spell"),
      talent: fieldForType("Item", "talent"),
      taxonomy: fieldForType("Item", "taxonomy")
    }),
    default: {
      affix: [SYSTEM.COMPENDIUM_PACKS.affix],
      ancestry: [SYSTEM.COMPENDIUM_PACKS.ancestry],
      archetype: [SYSTEM.COMPENDIUM_PACKS.archetype],
      background: [SYSTEM.COMPENDIUM_PACKS.background],
      equipment: [SYSTEM.COMPENDIUM_PACKS.equipment],
      spell: [SYSTEM.COMPENDIUM_PACKS.spell],
      talent: [SYSTEM.COMPENDIUM_PACKS.talent],
      taxonomy: [SYSTEM.COMPENDIUM_PACKS.taxonomy]
    },
    requiresReload: true
  });

  // Register settings menus
  game.settings.registerMenu("crucible", "compendiumSourcesConfig", {
    name: "SETTINGS.COMPENDIUM_SOURCES.name",
    label: "SETTINGS.COMPENDIUM_SOURCES.label",
    hint: "SETTINGS.COMPENDIUM_SOURCES.hint",
    icon: "fa-solid fa-book-open",
    type: applications.CompendiumSourcesConfig,
    restricted: true
  });

  // Register keybindings
  game.keybindings.register("crucible", "confirm", {
    name: "KEYBINDINGS.ConfirmAction",
    hint: "KEYBINDINGS.ConfirmActionHint",
    editable: [{key: "KeyX"}],
    restricted: true,
    onDown: chat.onKeyboardConfirmAction
  });

  // Patch door sound radius - can we do this better elsewhere?
  Object.defineProperty(foundry.canvas.placeables.Wall.prototype, "soundRadius", {
    get() {
      const scene = globalThis.canvas.scene;
      if ( !scene ) return 0;
      return scene.useMicrogrid ? 60 : globalThis.canvas.dimensions.distance * 12;
    }
  });

  // Activate socket handler
  game.socket.on("system.crucible", handleSocketEvent);

  // System Debugging Flags
  CONFIG.debug.talentTree = false;
  CONFIG.debug.flanking = false;
  CONFIG.debug.vfx = true;


  // Replace core layer class with custom grid layer class
  CONFIG.Canvas.layers.grid.layerClass = canvas.grid.CrucibleGridLayer;

  // Crucible-specific detection modes
  Object.assign(CONFIG.Canvas.detectionModes, {
    blindsight: new canvas.detectionModes.DetectionModeBlindsight(),
    bloodSense: new canvas.detectionModes.DetectionModeBloodSense(),
    echolocation: new canvas.detectionModes.DetectionModeEcholocation(),
    senseCreature: new canvas.detectionModes.DetectionModeSenseCreature(),
    thermalVision: new canvas.detectionModes.DetectionModeThermalVision()
  });
});

/* -------------------------------------------- */
/*  Game Setup                                  */
/* -------------------------------------------- */

Hooks.once("setup", function() {
  if ( crucible.developmentMode ) {
    registerDevelopmentHooks();
    enableSpellcheckContext();
  }
});

/* -------------------------------------------- */
/*  Config                                      */
/* -------------------------------------------- */

Hooks.once("canvasConfig", () => {
  canvas.grid.CrucibleHitBoxShader.registerPlugin();
  canvas.particles.CrucibleParticleShader.registerPlugin();
});

/* -------------------------------------------- */
/*  Localization                                */
/* -------------------------------------------- */

Hooks.once("i18nInit", function() {
  const L = foundry.helpers.Localization;

  // Localize CrucibleAction data models. Each subclass maintains a separate cache of fields
  for ( const model of Object.values(models) ) {
    if ( !foundry.utils.isSubclass(model, models.CrucibleAction) ) continue;
    L.localizeDataModel(model);
    L.localizeSchema(model.schema.fields.effects.element, ["EFFECT"], {prefixPath: "effects.element."});
  }

  // The partial CrucibleAction embedded within a CrucibleActionRegionBehavior is a separate schema
  const actionBehaviorEffectSchema = models.CrucibleActionRegionBehavior.schema.fields.action.fields.effects.element;
  L.localizeSchema(actionBehaviorEffectSchema, ["EFFECT"], {prefixPath: "system.action.effects.element."});
  L.localizeSchema(actionBehaviorEffectSchema, ["ACTION"], {prefixPath: "system.action."});

  // Pre-localize configuration objects
  preLocalizeConfig();

  // Preload Handlebars Templates
  foundry.applications.handlebars.loadTemplates([
    ...Object.values(chat.TEMPLATES),
    "systems/crucible/templates/sheets/item/talent-summary.hbs"
  ]);
});

/* -------------------------------------------- */

/**
 * Perform one-time pre-localization of system configuration objects, mutating their `label` (and other localized
 * string fields) into resolved language strings before the SYSTEM is deep-frozen at the `setup` hook.
 */
function preLocalizeConfig() {
  const localizeConfigObject = (obj, keys=["label"]) => {

    // Integer-keyed enums (defineIntEnum) keep their labels in a separate dictionary
    if ( obj.labels && (typeof obj.labels === "object") ) {
      for ( const k in obj.labels ) obj.labels[k] = _loc(obj.labels[k]);
      return;
    }

    // Record-style enums where each entry is an object containing one or more localizable string keys
    for ( const o of Object.values(obj) ) {
      for ( const k of keys ) {
        const v = o[k];
        if ( typeof v === "function" ) o[k] = v();
        else if ( typeof v === "string" ) o[k] = _loc(v);
      }
    }
  };

  // Top-level system constants
  localizeConfigObject(SYSTEM.ABILITIES, ["abbreviation", "label", "group", "tooltip"]);
  localizeConfigObject(SYSTEM.DAMAGE_CATEGORIES);
  localizeConfigObject(SYSTEM.DAMAGE_TYPES, ["label", "abbreviation"]);
  localizeConfigObject(SYSTEM.DEFENSES, ["label", "shortLabel"]); // `tooltip` resolves lazily
  localizeConfigObject(SYSTEM.RESOURCES);
  localizeConfigObject(SYSTEM.TEMPERATURE_TIERS);
  localizeConfigObject(SYSTEM.THREAT_RANKS);

  // Accessory
  localizeConfigObject(SYSTEM.ACCESSORY.CATEGORIES);
  localizeConfigObject(SYSTEM.ACCESSORY.PROPERTIES);

  // Action
  localizeConfigObject(SYSTEM.ACTION.DEFAULT_ACTIONS, ["name", "description"]);
  localizeConfigObject(SYSTEM.ACTION.EFFECT_RESULT_TYPES);
  localizeConfigObject(SYSTEM.ACTION.TAG_CATEGORIES);
  localizeConfigObject(SYSTEM.ACTION.TAGS, ["label", "tooltip"]);
  localizeConfigObject(SYSTEM.ACTION.TARGET_TYPES);

  // Actor
  localizeConfigObject(SYSTEM.ACTOR.CREATURE_CATEGORIES);
  localizeConfigObject(SYSTEM.ACTOR.TRAVEL_PACES);

  // Armor
  localizeConfigObject(SYSTEM.ARMOR.CATEGORIES);
  localizeConfigObject(SYSTEM.ARMOR.PROPERTIES, ["label", "tooltip"]);

  // Consumable
  localizeConfigObject(SYSTEM.CONSUMABLE.CATEGORIES);
  localizeConfigObject(SYSTEM.CONSUMABLE.PROPERTIES, ["label", "tooltip"]);

  // Effects
  localizeConfigObject(SYSTEM.EFFECTS.PROPERTIES, ["label", "tooltip"]);
  localizeConfigObject(SYSTEM.EFFECTS.SUPPRESSION_REASONS);

  // Item
  localizeConfigObject(SYSTEM.ITEM.AFFIX_PROPERTIES);
  localizeConfigObject(SYSTEM.ITEM.ENCHANTMENT_TIERS);
  localizeConfigObject(SYSTEM.ITEM.LOOT_CATEGORIES);
  localizeConfigObject(SYSTEM.ITEM.QUALITY_TIERS);
  localizeConfigObject(SYSTEM.ITEM.SCHEMATIC_CATEGORIES);
  localizeConfigObject(SYSTEM.ITEM.SCHEMATIC_PROPERTIES);
  localizeConfigObject(SYSTEM.ITEM.TOOL_CATEGORIES);

  // Proficiencies
  localizeConfigObject(SYSTEM.PROFICIENCY.GROUPS, ["label", "hint"]);
  localizeConfigObject(SYSTEM.PROFICIENCY.SKILLS, ["label", "short"]);
  localizeConfigObject(SYSTEM.PROFICIENCY.WEAPONS, ["label", "short"]);
  localizeConfigObject(SYSTEM.PROFICIENCY.EQUIPMENT, ["label", "short"]);
  localizeConfigObject(SYSTEM.PROFICIENCY.PROFICIENCIES, ["label", "short"]);

  // Spellcraft
  localizeConfigObject(SYSTEM.SPELL.COMPONENTS, ["label", "group"]);
  localizeConfigObject(SYSTEM.PROFICIENCY.SPELLCRAFT, ["label", "short"]);
  localizeConfigObject(SYSTEM.SPELL.GESTURES, ["name", "adjective"]);
  localizeConfigObject(SYSTEM.SPELL.INFLECTIONS, ["name", "adjective"]);
  localizeConfigObject(SYSTEM.SPELL.RUNES, ["name", "adjective", "spellName"]);

  // Talent
  localizeConfigObject(SYSTEM.TALENT.KEYWORD_GROUPS);
  localizeConfigObject(SYSTEM.TALENT.KEYWORDS, ["label", "group"]);
  localizeConfigObject(SYSTEM.TALENT.NODE_TYPES);

  // Training
  localizeConfigObject(SYSTEM.PROFICIENCY.GROUPS);
  localizeConfigObject(SYSTEM.PROFICIENCY.RANKS);
  localizeConfigObject(SYSTEM.PROFICIENCIES, ["group", "label"]);

  // Weapon
  localizeConfigObject(SYSTEM.WEAPON.CATEGORIES);
  localizeConfigObject(SYSTEM.WEAPON.PROPERTIES, ["label", "tooltip"]);
  localizeConfigObject(SYSTEM.WEAPON.SLOTS);
  localizeConfigObject(SYSTEM.PROFICIENCY.WEAPONS);

  // CONFIG objects (not in SYSTEM)
  localizeConfigObject(crucible.CONFIG.currency, ["label", "abbreviation"]);
  localizeConfigObject(crucible.CONFIG.footfalls.materials);
  localizeConfigObject(crucible.CONFIG.knowledge);
  localizeConfigObject(crucible.CONFIG.languageCategories);
  localizeConfigObject(crucible.CONFIG.languages);
  localizeConfigObject(crucible.CONFIG.trade.presets);
}

/* -------------------------------------------- */
/*  Ready Hooks                                 */
/* -------------------------------------------- */

/**
 * On game setup, configure document data.
 */
Hooks.once("setup", function() {

  // Apply compatibility patches for Ember module hooks
  applyEmberPatches();

  // Resolve and cache the effective migration version (inferred for quickstart worlds)
  const mv = crucible._migrationVersion = migrations.getMigrationVersion();

  // Cull deprecated item properties that have been fully migrated
  for ( const model of Object.values(CONFIG.Item.dataModels) ) {
    const properties = model.ITEM_PROPERTIES;
    if ( !properties ) continue;
    for ( const [id, prop] of Object.entries(properties) ) {
      if ( prop.deprecated && !foundry.utils.isNewerVersion(prop.deprecated, mv) ) delete properties[id];
    }
  }

  // Deep freeze CONST
  foundry.utils.deepFreeze(SYSTEM);

  // Update compendium sources from settings
  const sources = game.settings.get("crucible", "compendiumSources");
  crucible.CONFIG.packs = Object.entries(sources).reduce((acc, [type, packs]) => {
    acc[type] = new Set(packs.filter(p => game.packs.has(p)));
    if ( !acc[type].size ) acc[type] = new Set([crucible.CONST.COMPENDIUM_PACKS[type]]);
    return acc;
  }, {});

  // Deferred registration of the hero creation sheet
  const sheets = foundry.applications.apps.DocumentSheetConfig;
  sheets.registerSheet(Actor, "crucible", crucible.CONFIG.heroCreationSheet, {types: ["hero"],
    label: "CRUCIBLE.SHEETS.HeroCreation", makeDefault: false, canBeDefault: false, canConfigure: false});

  // Initialize Party
  party = game.actors.get(game.settings.get("crucible", "party")) || null;

  // Initialize Talent tree data
  CrucibleTalentNode.initialize();

  // Create Talent Tree canvas
  crucible.tree = new canvas.tree.CrucibleTalentTree();
});

/* -------------------------------------------- */

/**
 * On game ready, display the welcome journal if the user has not yet seen it.
 */
Hooks.once("ready", async function() {

  // System-specific interaction
  document.body.addEventListener("pointerenter", CrucibleTooltipManager.onPointerEnter, true);
  document.body.addEventListener("pointerleave", CrucibleTooltipManager.onPointerLeave, true);
  document.body.addEventListener("click", chat.onClickChatReadaloud);

  // Resolve performance-mode-derived values onto `canvas.performance` (particle density, etc.)
  canvas.vfx.blocks.configurePerformanceMode();

  // Perform World Migrations, resolve the migration only on the else branch because the migration path reloads
  const mv = crucible._migrationVersion;
  if ( game.users.activeGM?.isSelf && foundry.utils.isNewerVersion(crucible.version, mv) ) {
    await migrations.performMigrations(mv);
  }
  else migrations.resolveMigrating();

  // Display Welcome Journal
  const welcome = game.settings.get("crucible", "welcome");
  if ( !welcome ) {
    const entry = await fromUuid("Compendium.crucible.rules.JournalEntry.5SgXrAKS2EnqVggJ");
    await entry.sheet.render({force: true});
    await game.settings.set("crucible", "welcome", true);
    await _initializePrototypeTokenSettings();
  }
});

/* -------------------------------------------- */

/**
 * On open detached windows, apply crucible interaction listeners
 */
Hooks.on("openDetachedWindow", (_id, window) => {
  window.document.body.addEventListener("pointerenter", CrucibleTooltipManager.onPointerEnter, true);
  window.document.body.addEventListener("pointerleave", CrucibleTooltipManager.onPointerLeave, true);
  window.document.body.addEventListener("click", chat.onClickChatReadaloud);
});

/* -------------------------------------------- */

/**
 * One time initialization of prototype token override preferences.
 * @returns {Promise<void>}
 */
async function _initializePrototypeTokenSettings() {
  if ( !game.user.isGM ) return;
  const overrides = game.settings.get("core", foundry.data.PrototypeTokenOverrides.SETTING);
  overrides.updateSource({
    base: {
      displayName: CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER
    },
    hero: {
      displayBars: CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER,
      sight: {
        enabled: true
      }
    },
    adversary: {
      displayBars: CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER,
      sight: {
        enabled: false
      }
    }
  });
  await game.settings.set("core", foundry.data.PrototypeTokenOverrides.SETTING, overrides.toObject());
}

/* -------------------------------------------- */
/*  Rendering Hooks                             */
/* -------------------------------------------- */

Hooks.on("getActorContextOptions", models.CrucibleTradeMessage.addActorContextOptions.bind(models.CrucibleTradeMessage));
Hooks.on("getChatMessageContextOptions", chat.addChatMessageContextOptions);
Hooks.on("renderChatMessageHTML", documents.CrucibleChatMessage.onRenderHTML);
Hooks.on("targetToken", dice.ActionUseDialog.debounceChangeTarget);
Hooks.on("targetToken", () => canvas.CrucibleTokenObject.refreshFlankingVisualization());
Hooks.on("preDeleteChatMessage", models.CrucibleAction.onDeleteChatMessage);
Hooks.on("getSceneControlButtons", controls => {
  controls.tokens.tools.forcedMovement = {
    name: "forcedMovement",
    order: 5,
    title: "CONTROLS.CrucibleForcedMovement",
    icon: "fa-solid fa-wind",
    toggle: true,
    active: false,
    visible: game.user.isGM
  };

  controls.tokens.tools.debugFlanking = {
    name: "debugFlanking",
    order: 6,
    title: "CONTROLS.VisualizeFlanking",
    icon: "fa-solid fa-circles-overlap",
    toggle: true,
    active: false,
    visible: !!game.canvas.scene?.useMicrogrid,
    onChange: (_event, active) => {
      CONFIG.debug.flanking = active;
      canvas.CrucibleTokenObject.refreshFlankingVisualization();
    }
  };
});
Hooks.on("renderCombatTracker", models.CrucibleCombatChallenge.onRenderCombatTracker);
Hooks.on("renderRegionBehaviorConfig", canvas.movementAnimation.CrucibleTokenMovementAnimation.onRenderRegionBehaviorConfig);

/* -------------------------------------------- */
/*  Canvas Hooks                                */
/* -------------------------------------------- */

/**
 * Register VFX spritesheet atlases for loading as part of the centralized scene texture load.
 */
Hooks.on("canvasInit", () => {
  canvas.vfx.sprites.loadVFXSpritesheets();
});

/* -------------------------------------------- */

/**
 * Actions to take when the main game canvas is re-rendered.
 * Re-open the talent tree if it was previously open for a certain Actor.
 */
Hooks.on("canvasReady", () => {
  if ( crucible.tree.actor ) crucible.tree.open(crucible.tree.actor, {resetView: false});
  const gameCanvas = globalThis.canvas;
  const scene = gameCanvas.scene;
  for ( const token of gameCanvas.tokens.placeables ) token.renderFlags.set({refreshFlanking: true}); // No commit
  if ( game.user.isGM && scene?._microgrid?.warning ) ui.notifications.warn(scene._microgrid.warning);
  gameCanvas.sceneTextures["crucible.particle.white"] = PIXI.Texture.WHITE;
  canvas.vfx.sprites.registerVFXSprites();

  // Use the token-collision movement polygon as the move backend on microgrid scenes
  CONFIG.Canvas.polygonBackends.move = scene?.useMicrogrid
    ? canvas.CrucibleMovementPolygon
    : foundry.canvas.geometry.ClockwiseSweepPolygon;
});

// Restore the core move backend when a scene is torn down
Hooks.on("canvasTearDown", () => {
  CONFIG.Canvas.polygonBackends.move = foundry.canvas.geometry.ClockwiseSweepPolygon;
});

/* -------------------------------------------- */

Hooks.on("hotbarDrop", async (bar, data, slot) => {
  if ( data.type === "crucible.action" ) {
    const macro = await Macro.create(data.macroData);
    await game.user.assignHotbarMacro(macro, slot);
  }
});

/* -------------------------------------------- */
/*  Convenience Functions                       */
/* -------------------------------------------- */

/**
 * Register development-only hooks for debugging and ID management.
 */
function registerDevelopmentHooks() {
  Hooks.on("preCreateItem", (item, data, options, _user) => {
    if ( options.keepId === false || !crucible.developmentMode ) return;
    // Generate a new ID
    if ( !item.parent && !item.id ) {
      const id = methods.generateId(item.name, 16);
      const collection = item.pack ? game.packs.get(item.pack)?.index : game.items;
      if ( collection?.has(id) ) {
        ui.notifications.error(`A document with standardized ID "${id}" already exists. Resolve the conflict manually.`);
        return false;
      }
      item.updateSource({_id: id});
      options.keepId = true;
    }
  });

  Hooks.on("createItem", async item => {
    if ( (item.type === "talent") && item.system.nodes.size && crucible.CONFIG.packs.talent.has(item.pack) ) {
      await CrucibleTalentNode.initialize();
      crucible.tree.refresh();
    }
  });

  Hooks.on("updateItem", async item => {
    if ( (item.type === "talent") && item.system.nodes.size && crucible.CONFIG.packs.talent.has(item.pack) ) {
      await CrucibleTalentNode.initialize();
      crucible.tree.refresh();
    }
  });

  // Standardized IDs for Rules journal entry pages
  Hooks.on("preCreateJournalEntryPage", (page, data, options, _user) => {
    if ( (page.parent?.pack === "crucible.rules") && (options.keepId !== false) ) {
      const id = methods.generateId(page.name, 16);
      if ( page.parent.pages.has(id) ) {
        ui.notifications.error(`A page with standardized ID "${id}" already exists in ${page.parent.name}. Resolve the conflict manually.`);
        return false;
      }
      page.updateSource({_id: id});
      options.keepId = true;
    }
  });
}

/* -------------------------------------------- */

/**
 * Allow context menu interaction inside prose-mirror if the CDT is enabled for spellcheck.
 */
function enableSpellcheckContext() {
  document.addEventListener("contextmenu", event => {
    if ( event.target.closest("prose-mirror .editor-content") ) event.stopPropagation();
  }, {capture: true});
}

/* -------------------------------------------- */
/*  Module Hooks                                */
/* -------------------------------------------- */

Hooks.once("diceSoNiceReady", dice3d => {
  // Improve Group Skill Checks rendering by hiding only the roll result
  dice3d.setMessageUpdateHideSelector?.(".dice-result");
});

/* -------------------------------------------- */
/*  ESModules API                               */
/* -------------------------------------------- */

export {SYSTEM, applications, canvas, dice, documents, models, audio, chat};
