import * as ATTRIBUTES from "./attributes.mjs";
import * as ACTION from "./action.mjs";
import * as ARMOR from "./armor.mjs";
import * as CONSUMABLE from "./consumable.mjs";
import * as PROFICIENCY from "./proficiencies.mjs";
import * as DICE from "./dice.mjs";
import * as ITEM from "./items.mjs";
import * as EFFECTS from "./effects.mjs";
import * as FOOTFALLS from "./footfalls.mjs";
import * as SPELL from "./spellcraft.mjs";
import * as WEAPON from "./weapon.mjs";
import * as ACCESSORY from "./accessory.mjs";
import * as ACTOR from "./actor.mjs";
import * as TALENT from "./talents.mjs";
import * as TRADE_STOCK from "./trade.mjs";
import {defineEnum} from "./enum.mjs";
import {derivedConditions, statusEffects} from "./statuses.mjs";

/* -------------------------------------------- */

/**
 * The amount of damage resistance granted by ancestries.
 * @type {object}
 */
export const ANCESTRIES = {
  primaryAbilityStart: 3,
  secondaryAbilityStart: 2,
  resistanceAmount: 3
};

/* -------------------------------------------- */

/**
 * The compendium pack IDs which should be used as the source for character creation materials.
 * Modules that want to configure base system behavior should define `crucible.CONFIG.packs` instead.
 * @enum {string}
 */
export const COMPENDIUM_PACKS = Object.freeze({
  ancestry: "crucible.ancestry",
  archetype: "crucible.archetype",
  background: "crucible.background",
  affix: "crucible.affixes",
  equipment: "crucible.equipment",
  spell: "crucible.spell",
  talent: "crucible.talent",
  taxonomy: "crucible.taxonomy"
});

/* -------------------------------------------- */

/**
 * Combat encounter difficulty tiers, by the ratio of total adversary threat to total party level.
 * Each tier applies below its `maximumRatio`, and its `icon` and `color` accent the tier's name, the color being
 * `colorLight` in light mode.
 * @type {Readonly<Record<string, {id: string, label: string, maximumRatio: number, icon: string, color: string,
 *   colorLight: string}>>}
 */
export const ENCOUNTER_DIFFICULTIES = defineEnum({
  trivial: {label: "ENCOUNTER.DIFFICULTIES.Trivial", maximumRatio: 0.5,
    icon: "fa-solid fa-angles-down", color: "#3cb043", colorLight: "#2e7d32"},
  easy: {label: "ENCOUNTER.DIFFICULTIES.Easy", maximumRatio: 0.75,
    icon: "fa-solid fa-angle-down", color: "#3d8bff", colorLight: "#1f5fbf"},
  moderate: {label: "ENCOUNTER.DIFFICULTIES.Moderate", maximumRatio: 1,
    icon: "fa-solid fa-equals", color: "#f2c94c", colorLight: "#d6a104"},
  challenging: {label: "ENCOUNTER.DIFFICULTIES.Challenging", maximumRatio: 1.25,
    icon: "fa-solid fa-angle-up", color: "#f2994a", colorLight: "#b85c14"},
  deadly: {label: "ENCOUNTER.DIFFICULTIES.Deadly", maximumRatio: 1.75,
    icon: "fa-solid fa-angles-up", color: "#eb3b3b", colorLight: "#b71c1c"},
  hopeless: {label: "ENCOUNTER.DIFFICULTIES.Hopeless", maximumRatio: Infinity,
    icon: "fa-solid fa-skull", color: "#a855f7", colorLight: "#7e22ce"}
});

/* -------------------------------------------- */

/**
 * Temperature tiers used categorically to classify creature body temperatures, environmental hazards, and detection
 * rules. The persisted value of any field that references a temperature tier is the string key (e.g. `"warm"`).
 * Each tier additionally carries a signed `sort` weight centered on `neutral = 0` for ordering and comparison:
 * positive weights are hot, negative weights are cold, and the absolute value indicates intensity. Differences
 * between two tiers' sort values give a signed delta.
 * @type {Readonly<Record<string, {id: string, label: string, sort: number}>>}
 */
export const TEMPERATURE_TIERS = defineEnum({
  boiling: {label: "TEMPERATURE_TIERS.Boiling", sort: 2},
  warm: {label: "TEMPERATURE_TIERS.Warm", sort: 1},
  neutral: {label: "TEMPERATURE_TIERS.Neutral", sort: 0},
  cool: {label: "TEMPERATURE_TIERS.Cool", sort: -1},
  gelid: {label: "TEMPERATURE_TIERS.Gelid", sort: -2}
});

/* -------------------------------------------- */

/**
 * The threat ranks that an adversary may have.
 * @type {Readonly<Record<string, {
 *   id: string,
 *   label: string,
 *   actionMax: number,
 *   herosimMax: number,
 *   scaling: number,
 *   icon: string
 * }>>}
 */
export const THREAT_RANKS = defineEnum({
  minion: {
    actionMax: 4,
    heroismMax: 0,
    label: "ACTOR.ADVERSARY.THREAT_RANKS.Minion",
    scaling: 0.5,
    icon: "fa-solid fa-chevron-down"
  },
  normal: {
    actionMax: 6,
    heroismMax: 1,
    label: "ACTOR.ADVERSARY.THREAT_RANKS.Normal",
    scaling: 1.0,
    icon: "fa-solid fa-chevron-up"
  },
  elite: {
    actionMax: 8,
    heroismMax: 2,
    label: "ACTOR.ADVERSARY.THREAT_RANKS.Elite",
    scaling: 1.5,
    icon: "fa-solid fa-chevrons-up"
  },
  boss: {
    actionMax: 10,
    heroismMax: 3,
    label: "ACTOR.ADVERSARY.THREAT_RANKS.Boss",
    scaling: 2.0,
    icon: "fa-solid fa-skull"
  }
});

/* -------------------------------------------- */

/**
 * Define the Action life-cycle hooks which are supported for an Action.
 * @enum {Readonly<Record<string, {argNames: string[], argLabels: string[], async?: boolean, throws?: boolean}>>}
 */
export const ACTION_HOOKS = Object.freeze({
  initialize: {
    argNames: [],
    argLabels: ["this: CrucibleAction"]
  },
  prepare: {
    argNames: [],
    argLabels: ["this: CrucibleAction"]
  },
  displayOnSheet: {
    argNames: [],
    argLabels: ["this: CrucibleAction"],
    deprecated: true /** @deprecated */
  },
  canUse: {
    argNames: [],
    argLabels: ["this: CrucibleAction"]
  },
  configure: {
    argNames: [],
    argLabels: ["this: CrucibleAction"]
  },
  acquireTargets: {
    argNames: ["targets"],
    argLabels: ["this: CrucibleAction", "targets: ActionUseTarget[]"],
    throws: true
  },
  preActivate: {
    argNames: ["targets"],
    argLabels: ["this: CrucibleAction", "targets: ActionUseTarget[]"],
    async: true,
    throws: true
  },
  roll: {
    argNames: ["target", "token"],
    argLabels: ["this: CrucibleAction", "target: CrucibleActor", "token: CrucibleTokenObject"],
    async: true,
    throws: true
  },
  postActivate: {
    argNames: [],
    argLabels: ["this: CrucibleAction"],
    async: true,
    throws: true
  },
  prepareMessage: {
    argNames: ["element"],
    argLabels: ["this: CrucibleAction", "element: HTMLElement"],
    async: true
  },
  confirm: {
    argNames: ["reverse"],
    argLabels: ["this: CrucibleAction", "reverse: boolean"],
    async: true
  },
  postConfirm: {
    argNames: ["reverse"],
    argLabels: ["this: CrucibleAction", "reverse: boolean"],
    async: true
  },
  summon: {
    argNames: ["reverse"],
    argLabels: ["this: CrucibleAction", "reverse: boolean"],
    async: true
  },
  configureVFX: {
    argNames: ["vfxConfig"],
    argLabels: ["this: CrucibleAction", "vfxConfig: object|null"]
  },
  resolveVFX: {
    argNames: ["vfxEffect", "references"],
    argLabels: ["this: CrucibleAction", "vfxEffect: VFXEffect", "references: Record<string, any>"]
  },
  finalizeVFX: {
    argNames: ["vfxEffect", "references"],
    argLabels: ["this: CrucibleAction", "vfxEffect: VFXEffect", "references: Record<string, any>"]
  }
});

/* -------------------------------------------- */

/**
 * Configuration how long certain actions in Crucible take to perform.
 * @type {{restSeconds: number, roundSeconds: number, recoverSeconds: number}}
 */
export const TIME = Object.freeze({
  roundSeconds: 10,
  recoverSeconds: 60 * 10,
  restSeconds: 60 * 60 * 10
});

/* -------------------------------------------- */

/**
 * Configuration of trading with merchants. A merchant's rates move one percentage point per point of disposition,
 * selling cheaper and buying dearer as its opinion of the party improves.
 * @type {{rates: {sell: number, buy: number}, disposition: {min: number, max: number}, purseFloor: number,
 *   restockSeconds: number, stockBreadth: {min: number, max: number},
 *   restockCurrency: {base: number, variance: number}, presets: Record<string, {label: string, rules?: Function}>,
 *   preferences: Record<string, {id: string, label: string, icon: string, dc: number, success: number,
 *   failure: number}>}}
 */
export const TRADE = Object.freeze({
  rates: Object.freeze({sell: 1, buy: 0.5}),
  disposition: Object.freeze({min: -20, max: 20}),
  purseFloor: 500, // Per level; the least purse which a trade's value is measured against
  restockSeconds: 60 * 60 * 24 * 7,
  stockBreadth: Object.freeze({min: 0.55, max: 1.15}), // Factor of stock rule counts drawn at each restock
  restockCurrency: Object.freeze({base: 2500, variance: 0.25}), // Per level; the broadest stock carries the least
  presets: Object.freeze({
    alchemist: {label: "TRADE.PRESETS.Alchemist", rules: TRADE_STOCK.alchemist},
    arcanist: {label: "TRADE.PRESETS.Arcanist", rules: TRADE_STOCK.arcanist},
    armorer: {label: "TRADE.PRESETS.Armorer", rules: TRADE_STOCK.armorer},
    bowyer: {label: "TRADE.PRESETS.Bowyer", rules: TRADE_STOCK.bowyer},
    general: {label: "TRADE.PRESETS.General", rules: TRADE_STOCK.general},
    jeweler: {label: "TRADE.PRESETS.Jeweler", rules: TRADE_STOCK.jeweler},
    tailor: {label: "TRADE.PRESETS.Tailor", rules: TRADE_STOCK.tailor},
    weaponsmith: {label: "TRADE.PRESETS.Weaponsmith", rules: TRADE_STOCK.weaponsmith}
  }),
  preferences: Object.freeze(defineEnum({
    loved: {label: "TRADE.PERSONALITY.Loved", icon: "fa-heart", dc: -2, success: 4, failure: -1},
    liked: {label: "TRADE.PERSONALITY.Liked", icon: "fa-thumbs-up", dc: -1, success: 3, failure: -2},
    disliked: {label: "TRADE.PERSONALITY.Disliked", icon: "fa-thumbs-down", dc: 2, success: 2, failure: -3},
    loathed: {label: "TRADE.PERSONALITY.Loathed", icon: "fa-heart-crack", dc: 4, success: 1, failure: -4}
  }))
});

/* -------------------------------------------- */

/**
 * Prepare a provided system const enum for use in RULES, when its tooltip must be derived from a rules compendium
 * page. Removes any existing tooltip (as these, if present, are not explanation of the rules but of value calculation)
 * and adds the input page to each entry.
 * @param {Record<string, object>} rulesEnum  The unprepared enum
 * @param {string} page                       The UUID of the rules compendium journal page containing the tooltip text
 * @returns {RulesRecord}
 */
function prepareRules(rulesEnum, page) {
  return Object.values(rulesEnum).reduce((acc, {tooltip: _t, ...entry}) => {
    return {...acc, [entry.id]: {...entry, page}};
  }, {});
}

/**
 * Prepare a system const enum for use in RULES as aliases of the same entries under another rules category.
 * @param {Record<string, object>} rulesEnum  The unprepared enum
 * @param {string} category                   The RULES category whose entries are aliased
 * @returns {RulesRecord}
 */
function prepareAliasRules(rulesEnum, category) {
  return Object.values(rulesEnum).reduce((acc, {id, label}) => {
    acc[id] = {id, label, alias: `${category}.${id}`};
    return acc;
  }, {});
}

/**
 * Prepare an item type's property enum for use in RULES, aliasing shared item properties to their `item` rule.
 * @param {Record<string, object>} properties   The item type's property enum
 * @param {string} page                         The UUID of the rules compendium journal page documenting the type
 * @returns {RulesRecord}
 */
function preparePropertyRules(properties, page) {
  return Object.values(properties).reduce((acc, {tooltip: _t, ...entry}) => {
    if ( entry.deprecated ) return acc;
    acc[entry.id] = (entry.id in ITEM.PROPERTIES) ? {...entry, alias: `item.${entry.id}`} : {...entry, page};
    return acc;
  }, {});
}

/**
 * Prepare an item type's category enum for use in RULES, reading each label from the enum once it is localized.
 * @param {Record<string, object>} categories   The item type's category enum
 * @param {string} page                         The UUID of the rules compendium journal page documenting the type
 * @returns {RulesRecord}
 */
function prepareCategoryRules(categories, page) {
  return Object.keys(categories).reduce((acc, id) => {
    acc[id] = {id, page, get label() { return categories[id].label; }};
    return acc;
  }, {});
}

const EQUIPMENT_PAGE = "Compendium.crucible.rules.JournalEntry.e33DSvx0cfa7fey6.JournalEntryPage";

/**
 * @typedef {{name?: string, label?: string, tooltip?: string, page?: string, alias?: string}} RuleItem
 * @typedef {Record<string, RuleItem|RulesRecord>} RulesRecord
 * Define rules objects used by the `@Rule` enricher.
 * A rule whose `tooltip` resolves blank derives its content from the `data-rule` element of its `page`.
 * A rule with an `alias` displays the tooltip of the rule it names.
 * @type {RulesRecord}
 */
export const RULES = {
  ability: ATTRIBUTES.ABILITIES,
  accessory: preparePropertyRules(ACCESSORY.PROPERTIES, `${EQUIPMENT_PAGE}.Accessories00000`),
  action: ACTION.TAGS, // Tags which pertain to an action; `reload`, `rest`, and `strike` also exist under `actions`
  actions: Object.fromEntries(ACTION.DEFAULT_ACTIONS.map(a => [a.id, a])),
  affix: prepareRules(ITEM.AFFIX_PROPERTIES, `${EQUIPMENT_PAGE}.Affixes000000000`),
  armor: {
    ...preparePropertyRules(ARMOR.PROPERTIES, `${EQUIPMENT_PAGE}.JTsl6ENdxSDW765Q`),
    ...prepareCategoryRules(ARMOR.CATEGORIES, `${EQUIPMENT_PAGE}.JTsl6ENdxSDW765Q`) // Natural shares its property rule
  },
  condition: {...statusEffects, ...derivedConditions}, // Encompasses everything `@Condition` may link to
  consumable: preparePropertyRules(CONSUMABLE.PROPERTIES, `${EQUIPMENT_PAGE}.Text000000000000`),
  damageType: prepareRules(ATTRIBUTES.DAMAGE_TYPES, "Compendium.crucible.rules.JournalEntry.characterMechani.JournalEntryPage.Resistances00000"),
  defense: ATTRIBUTES.DEFENSES,
  dice: DICE.RULES,
  item: {
    ...prepareRules(ITEM.PROPERTIES, `${EQUIPMENT_PAGE}.6QxbcLoOhUkXTbAj`),
    ...prepareAliasRules(ITEM.AFFIX_PROPERTIES, "affix"),
    ...prepareAliasRules(ITEM.QUALITY_TIERS, "quality")
  },
  movement: ACTOR.MOVEMENT_RULES,
  quality: prepareRules(ITEM.QUALITY_TIERS, `${EQUIPMENT_PAGE}.6QxbcLoOhUkXTbAj`),
  resource: prepareRules(ATTRIBUTES.RESOURCES, "Compendium.crucible.rules.JournalEntry.characterMechani.JournalEntryPage.Resources0000000"),
  skill: prepareRules(PROFICIENCY.SKILLS, "Compendium.crucible.rules.JournalEntry.characterMechani.JournalEntryPage.skills0000000000"),
  weapon: {
    ...preparePropertyRules(WEAPON.PROPERTIES, `${EQUIPMENT_PAGE}.LYj7sghAMoQj9FFR`),
    ...prepareCategoryRules(WEAPON.CATEGORIES, `${EQUIPMENT_PAGE}.LYj7sghAMoQj9FFR`)
  }
};

/* -------------------------------------------- */

/**
 * Include all constant definitions within the SYSTEM global export.
 * Export removing submodule structure such that the entire system constant structure is a plain object.
 * @type {object}
 */
export const SYSTEM = {
  ABILITIES: ATTRIBUTES.ABILITIES,
  ACCESSORY: {...ACCESSORY},
  ACTION: {...ACTION},
  ACTION_HOOKS,
  ACTOR: {...ACTOR},
  ANCESTRIES,
  ARMOR: {...ARMOR},
  COMPENDIUM_PACKS,
  CONSUMABLE: {...CONSUMABLE},
  DAMAGE_CATEGORIES: ATTRIBUTES.DAMAGE_CATEGORIES,
  DAMAGE_TYPE_CHOICES: ATTRIBUTES.DAMAGE_TYPE_CHOICES,
  DAMAGE_TYPES: ATTRIBUTES.DAMAGE_TYPES,
  DEFENSES: ATTRIBUTES.DEFENSES,
  DICE: {...DICE},
  EFFECTS: {...EFFECTS},
  ENCOUNTER_DIFFICULTIES,
  FOOTFALLS: {...FOOTFALLS},
  ITEM: {...ITEM},
  PASSIVE_BASE: ATTRIBUTES.PASSIVE_BASE,
  RESOURCES: ATTRIBUTES.RESOURCES,
  RULES,
  RESOURCE_CONSTRAINTS: ATTRIBUTES.RESOURCE_CONSTRAINTS,
  PROFICIENCY: {...PROFICIENCY},
  PROFICIENCIES: PROFICIENCY.PROFICIENCIES,
  SKILLS: PROFICIENCY.SKILLS,
  SPELL: {...SPELL},
  TALENT: {...TALENT},
  TEMPERATURE_TIERS,
  THREAT_RANKS,
  TIME,
  TRADE,
  WEAPON: {...WEAPON}
};
