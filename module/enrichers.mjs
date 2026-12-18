/** @import {GroupCheckSkillConfig} from "./dice/group-check.mjs"; */

import {TEMPLATES} from "./chat.mjs";

/**
 * An optional `{Display Name}` label following an enricher tag.
 * @type {RegExp}
 */
const LABEL = /(?:\{([^}]+)\})?/;

/**
 * Compose a global enricher pattern from a tag pattern followed by an optional label.
 * @param {RegExp} tag
 * @returns {RegExp}
 */
function withLabel(tag) {
  return new RegExp(tag.source + LABEL.source, "g");
}

/**
 * The pattern which matches `@ref` annotations, shared by the registered enricher and {@link resolveReferences}.
 * @type {RegExp}
 */
const REFERENCE_PATTERN = withLabel(/@ref\[([\w.]+)]/);

/**
 * Register custom text editor enrichers that are applied to Crucible content.
 */
export function registerEnrichers() {
  CONFIG.TextEditor.enrichers.push(
    {
      id: "award",
      pattern: /\[\[\/award ([-\w\s]+)]]/g,
      enricher: enrichAward,
      onRender: renderAward
    },
    {
      id: "crucibleCounterspell",
      pattern: /\[\[\/counterspell ([\w\s=]+)]]/g,
      enricher: enrichCounterspell,
      onRender: renderCounterspell
    },
    { // Crucible Hazards
      id: "crucibleHazard",
      pattern: withLabel(/\[\[\/hazard ([\w\s]+)]]/),
      enricher: enrichHazard,
      onRender: renderHazard
    },
    { // Crucible Skill Checks
      id: "crucibleSkill",
      pattern: withLabel(/\[\[\/skillCheck ([\w\s=]+)]]/),
      enricher: enrichSkillCheck,
      onRender: renderSkillCheck
    },
    { // Knowledge Test
      id: "crucibleKnowledge",
      pattern: /\[\[\/knowledge (\w+)]]/g,
      enricher: enrichKnowledge
    },
    { // Language Test
      id: "crucibleLanguage",
      pattern: /\[\[\/language (\w+)]]/g,
      enricher: enrichLanguage
    },
    { // D&D5e Skill Checks
      id: "dnd5eSkill",
      pattern: /\[\[\/skill ([\w\s]+)]]/g,
      enricher: enrichDND5ESkill,
      onRender: renderSkillCheck
    },
    {
      id: "crucibleEncounterDifficulty",
      pattern: /\[\[\/encounterDifficulty ([\d.]+)]]/g,
      enricher: enrichEncounterDifficulty
    },
    {
      id: "crucibleTalent",
      pattern: /\[\[\/talent ([\w-.]+)]]/g,
      enricher: enrichTalent
    },
    {
      id: "crucibleCondition",
      pattern: /@Condition\[(\w+)]/g,
      enricher: enrichCondition
    },
    {
      id: "crucibleAction",
      pattern: /@Action\[([\w-.]+) (\w+)]/g,
      enricher: enrichAction
    },
    {
      id: "crucibleSpell",
      pattern: /@Spell\[(?:([\w-.]+) )?([\w.]+)]/g,
      enricher: enrichSpell
    },
    {
      id: "crucibleRule",
      pattern: withLabel(/@Rule\[([^\]]+)]/),
      enricher: enrichRule
    },
    {
      id: "milestone",
      pattern: withLabel(/\[\[\/milestone(?: (\d+))?(?: ([A-Za-z][\w-]*))?]]/),
      enricher: enrichMilestone,
      onRender: renderMilestone
    },
    {
      id: "reference",
      pattern: REFERENCE_PATTERN,
      enricher: enrichRef
    },
    {
      id: "crucibleLoot",
      pattern: withLabel(/@Loot\[([^\]]+)]/),
      enricher: enrichLoot,
      onRender: renderLoot
    },
    {
      id: "crucibleScroll",
      pattern: withLabel(/@Scroll\[([\w\s]+)]/),
      enricher: enrichScroll,
      onRender: renderScroll
    }
  );
}

/* -------------------------------------------- */

const DND5E_SKILL_MAPPING = {
  acr: "athletics",
  acrobatics: "athletics",
  ani: "wilderness",
  animalHandling: "wilderness",
  arc: "arcana",
  arcana: "arcana",
  ath: "athletics",
  athletics: "athletics",
  dec: "deception",
  deception: "deception",
  his: "society",
  history: "society",
  ins: "deception",
  insight: "deception",
  itm: "intimidation",
  intimidation: "intimidation",
  inv: "awareness",
  investigation: "awareness",
  med: "medicine",
  medicine: "medicine",
  nat: "wilderness",
  nature: "wilderness",
  prc: "awareness",
  perception: "awareness",
  prf: "performance",
  performance: "performance",
  per: "diplomacy",
  persuasion: "diplomacy",
  rel: "arcana",
  religion: "arcana",
  slt: "stealth",
  sleightOfHand: "stealth",
  ste: "stealth",
  stealth: "stealth",
  sur: "wilderness",
  survival: "wilderness"
};

/**
 * Enrich a D&D 5e skill check notation and convert it to the equivalent Crucible skill check element.
 * @param {RegExpMatchArray} matchArray
 */
function enrichDND5ESkill([match, terms]) {
  const [skillId, dc, ...rest] = terms.split(" ");
  if ( !(skillId in DND5E_SKILL_MAPPING) ) return new Text(match);
  const skill = SYSTEM.SKILLS[DND5E_SKILL_MAPPING[skillId]];
  const passive = rest.includes("passive");
  const tag = createSkillCheckElement([{skill, dc}], {passive, group: false});
  tag.classList.add("dnd5e-skill-check");
  return tag;
}

/* -------------------------------------------- */
/*  Awards                                      */
/* -------------------------------------------- */

/**
 * Parse an award's terms into an object representing what should be gained
 * @param {string} terms
 * @returns {{currency: Record<string, string>, each: boolean}}
 * @throws {Error}
 */
function parseAwardTerms(terms) {
  const pattern = new RegExp(/^(.+?)(\D+)$/);
  const units = {};
  for ( const [k, {abbreviation}] of Object.entries(crucible.CONFIG.currency) ) {
    units[k] = units[abbreviation.toLowerCase()] = k;
  }
  const currency = {};
  const invalid = [];
  let each = false;
  for ( const part of terms.split(" ") ) {
    if ( !part ) continue;
    const [, amount, unit] = part.match(pattern) ?? [];
    const key = units[unit?.toLowerCase()];
    if ( part === "each" ) each = true;
    else if ( !Roll.validate(amount) ) invalid.push(part);
    else if ( key ) currency[key] = amount;
    else invalid.push(part);
  }

  if ( invalid.length ) throw new Error(_loc("AWARD.WARNINGS.InvalidTerms", {
    terms: game.i18n.getListFormatter().format(invalid.map(i => `"${i}"`))
  }));

  return { currency, each };
}

/* -------------------------------------------- */

/**
 * Transform a currency object (currency key to amount) into a list of HTML entries for well-formatted display
 * @param {Record<string, string>} currency Currency object
 * @param {boolean} [forcePositive=false]   Whether to return positive-formatted text (to avoid double-negatives)
 * @returns {string[]}
 */
function formatAwardEntries(currency, forcePositive=false) {
  const entries = [];
  for ( const [currencyKey, amount] of Object.entries(currency) ) {
    const {icon, abbreviation} = crucible.CONFIG.currency[currencyKey];
    if ( icon ) {
      const i = `<i class="currency ${currencyKey}" style="background-image: url(${icon});"></i>`;
      entries.push(i, forcePositive ? Math.abs(amount) : amount);
    } else entries.push(forcePositive ? Math.abs(amount) : amount, abbreviation);
  }
  return entries;
}

/* -------------------------------------------- */

/**
 * Enrich an Award with the format [[/award {...awards}]]
 * @param {RegExpMatchArray} matchArray
 */
function enrichAward([match, terms]) {
  let parsed;
  try {
    parsed = parseAwardTerms(terms);
  } catch(err) {
    return new Text(match);
  }
  const {currency, each} = parsed;
  const dataset = {};

  // Award Currency
  for ( const [currencyKey, amount] of Object.entries(currency) ) dataset[`currency.${currencyKey}`] = amount;
  dataset.each = each;
  const entries = formatAwardEntries(currency);
  if ( entries.length && each ) entries.push(_loc("AWARD.Each"));

  // Return the enriched content tag
  const tag = document.createElement("enriched-content");
  tag.classList.add("award");
  tag.classList.add("currencies-inline");
  Object.assign(tag.dataset, dataset);
  tag.innerHTML = entries.join(" ");
  tag.setAttribute("aria-label", _loc("AWARD.TOOLTIPS.Currency"));
  tag.toggleAttribute("data-tooltip", true);
  return tag;
}

/* -------------------------------------------- */

/**
 * Add interactivity to a rendered award enrichment.
 * @param {HTMLElement} element
 */
function renderAward(element) {
  element.addEventListener("click", onClickAward);
}

/* -------------------------------------------- */

/**
 * Handle a click on an award enriched element, prompting the GM to distribute currency to selected actors.
 * @param {Event} event
 */
async function onClickAward(event) {
  event.preventDefault();
  if ( !game.user.isGM ) return ui.notifications.warn(_loc("AWARD.WARNINGS.RequiresGM"));

  const { currency, each: eachString } = foundry.utils.expandObject({...event.currentTarget.dataset});
  const each = eachString === "true";

  const rolls = [];

  for ( const [key, formula] of Object.entries(currency) ) {
    const roll = await new Roll(`${formula}[${crucible.CONFIG.currency[key]?.label ?? key}]`).evaluate();
    currency[key] = roll.total;
    if ( !roll.isDeterministic ) rolls.push(roll);
  }
  await awardCurrency(currency, {each, rolls});
}

/* -------------------------------------------- */

/**
 * Prompt the GM to choose recipients, then grant (or charge) an amount of currency to each or split among them.
 * A split remainder is dealt one unit at a time to recipients in a shuffled order.
 * @param {Record<keyof crucible.CONFIG.currency, number>} currency   The amount in configured denominations
 * @param {object} [options]
 * @param {boolean} [options.each=false]    Apply the full amount to each recipient rather than splitting it
 * @param {Roll[]} [options.rolls]          Rolls which determined the amount, displayed in the summary
 * @returns {Promise<Set<CrucibleActor>>}   The recipients, empty if the award was not made
 */
export async function awardCurrency(currency, {each=false, rolls=[]}={}) {
  const total = crucible.api.documents.CrucibleActor.convertCurrency(currency);
  const isCost = total < 0;
  const targets = await chooseActorsDialog({
    dialogTitle: _loc(`AWARD.Title${isCost ? "Cost" : "Reward"}`),
    dialogIcon: "fa-solid fa-trophy"
  });
  if ( !targets.size ) return targets;

  // Determine the amount applied to each recipient
  const recipients = Array.from(targets);
  const amounts = new Map();
  if ( each ) for ( const actor of recipients ) amounts.set(actor, total);
  else {
    const magnitude = Math.abs(total);
    const share = Math.floor(magnitude / recipients.length);
    const remainder = magnitude % recipients.length;
    const shuffled = recipients.map(actor => ({actor, key: Math.random()})).sort((a, b) => a.key - b.key);
    shuffled.forEach(({actor}, i) => {
      const amount = share + ((i < remainder) ? 1 : 0);
      amounts.set(actor, isCost ? -amount : amount);
    });
  }

  // Confirm that every recipient can afford a cost
  if ( isCost ) {
    const cannotAfford = recipients.filter(a => a.system.currency < -amounts.get(a)).map(a => a.name);
    if ( cannotAfford.length ) {
      ui.notifications.warn(_loc("AWARD.WARNINGS.CannotAfford", {actors: cannotAfford.join(", ")}));
      return new Set();
    }
  }
  await Promise.all(recipients.map(a => a.update({"system.currency": Math.max(a.system.currency + amounts.get(a), 0)})));

  // Summarize the award in chat, reporting the amount each recipient received
  const formatAmount = amount => {
    const allocated = crucible.api.documents.CrucibleActor.allocateCurrency(Math.abs(amount));
    for ( const [k, v] of Object.entries(allocated) ) {
      if ( !v ) delete allocated[k];
    }
    return formatAwardEntries(allocated).join(" ");
  };
  const currencyHTML = html => new Handlebars.SafeString(`<span class="currencies-inline">${html}</span>`);
  const summaryHTML = await foundry.applications.handlebars.renderTemplate(TEMPLATES.reportTable, {
    cssClass: "award-summary",
    header: {
      label: _loc(`AWARD.SUMMARIES.${isCost ? "Cost" : "Reward"}${each ? "" : "Split"}`),
      value: currencyHTML(formatAwardEntries(currency, true).join(" "))
    },
    rows: recipients.map(a => ({label: a.name, value: currencyHTML(formatAmount(amounts.get(a)))}))
  });
  const rollsHTML = await Promise.all(rolls.map(r => r.render()));
  await ChatMessage.implementation.create({
    content: summaryHTML.concat(rollsHTML.join("")),
    rolls,
    speaker: {user: game.user},
    flags: {crucible: {isAwardSummary: true}}
  });
  return targets;
}

/* -------------------------------------------- */
/*                 Counterspell                 */
/* -------------------------------------------- */

/**
 * Parse a counterspell's terms into an object representing the configuration of the counterspell
 * @param {string} terms
 * @returns {{rune: string, gesture: string, inflection: string|undefined, dc: string}}
 * @throws {Error}
 */
function parseCounterspellTerms(terms) {
  const pattern = new RegExp(/^(\w+)=?(\w+)?$/);
  const matches = {};
  const invalid = [];

  // TODO: Handle multiple same-component values. Currently, just keeping the last one
  for ( const part of terms.split(" ") ) {
    if ( !part ) continue;
    const [, component, value] = part.match(pattern) ?? [];
    switch ( component ) {
      case "rune":
        if ( value in SYSTEM.SPELL.RUNES ) matches[component] = value;
        else invalid.push(part);
        break;
      case "gesture":
        if ( value in SYSTEM.SPELL.GESTURES ) matches[component] = value;
        else invalid.push(part);
        break;
      case "inflection":
        if ( value in SYSTEM.SPELL.INFLECTIONS ) matches[component] = value;
        else invalid.push(part);
        break;
      case "dc":
        matches[component] = value;
        break;
      default:
        invalid.push(part);
    }
  }

  if ( invalid.length ) throw new Error(_loc("SPELL.COUNTERSPELL.WARNINGS.InvalidTerms", {
    terms: game.i18n.getListFormatter().format(invalid.map(i => `"${i}"`))
  }));

  if ( ["rune", "gesture"].some(c => !(c in matches)) ) throw new Error(_loc("SPELL.COUNTERSPELL.WARNINGS.MissingComponents"));

  return matches;
}

/**
 * Enrich a Counterspell with the format [[/counterspell {...config}]]
 * @param {RegExpMatchArray} matchArray
 */
function enrichCounterspell([match, terms]) {
  let parsed;
  try {
    parsed = parseCounterspellTerms(terms);
  } catch(err) {
    return new Text(match);
  }
  const {rune, gesture, inflection, dc="15"} = parsed;
  const dataset = {rune, gesture, dc};
  if ( inflection ) dataset.inflection = inflection;

  // Return the enriched content tag
  const tag = document.createElement("enriched-content");
  tag.classList.add("counterspell");
  Object.assign(tag.dataset, dataset);
  const innerElements = [];
  innerElements.push(SYSTEM.SPELL.RUNES[rune].name);
  innerElements.push(SYSTEM.SPELL.GESTURES[gesture].name);
  if ( inflection ) innerElements.push(SYSTEM.SPELL.INFLECTIONS[inflection].name);
  innerElements.push(_loc("DICE.DCSpecific", {dc}));
  tag.innerHTML = _loc("SPELL.COUNTERSPELL.Detailed", {details: innerElements.join(", ")});
  tag.dataset.crucibleTooltip = "talentCheck";
  tag.dataset.talentUuid = "Compendium.crucible.talent.Item.counterspell0000";
  return tag;
}

/* -------------------------------------------- */

/**
 * Add interactivity to a rendered counterspell enrichment.
 * @param {HTMLElement} element
 */
function renderCounterspell(element) {
  element.addEventListener("click", onClickCounterspell);
}

/* -------------------------------------------- */

/**
 * Handle a click on a counterspell enriched element, prompting eligible actors to attempt a counterspell.
 * @param {Event} event
 */
async function onClickCounterspell(event) {
  event.preventDefault();
  const {rune, gesture, inflection, dc: dcString} = event.currentTarget.dataset;
  const dc = Number(dcString);
  const actor = inferEnricherActors(true);

  // If inferred can counterspell, prompt
  if ( actor?.actions.counterspell ) return crucible.api.models.CrucibleCounterspellAction
    .prompt(actor, {rune, gesture, inflection, dc});

  // Prompt GM to pick among counterspellable party members
  const actors = crucible.party?.system.members.reduce((acc, {actor}) => {
    if ( actor.actions.counterspell ) acc.push(actor);
    return acc;
  }, []);
  const targets = await chooseActorsDialog({
    dialogTitle: "SPELL.COUNTERSPELL.Name",
    dialogIcon: "fa-solid fa-magic-wand",
    actors
  });
  if (!targets.size) return;

  // Iterate over actor targets
  for ( const actor of targets ) {
    if ( !actor?.actions.counterspell ) {
      ui.notifications.warn(_loc("SPELL.COUNTERSPELL.WARNINGS.NoTalent", {actor: actor?.name}));
      continue;
    }
    // TODO: Consider whether to prompt multiple users
    const designatedUser = game.users.getDesignatedUser(user => {
      if ( !user.active ) return false;
      if ( user.isGM ) return false;
      return actor?.testUserPermission(user, "OWNER");
    });
    if ( designatedUser ) designatedUser.query("requestCounterspell", {actorUuid: actor.uuid, rune, gesture, inflection, dc});
    else {
      ui.notifications.warn(_loc("SPELL.COUNTERSPELL.WARNINGS.NoUser", {actor: actor?.name}));
      crucible.api.models.CrucibleCounterspellAction.prompt(actor, {rune, gesture, inflection, dc});
    }
  }
}

/* -------------------------------------------- */
/*  Milestones                                  */
/* -------------------------------------------- */

/**
 * Enrich a Milestone award with the format [[/milestone {quantity?} {identifier?}]]{name?}.
 * @param {RegExpMatchArray} terms
 * @returns {HTMLEnrichedContentElement}
 */
function enrichMilestone([_match, term, identifier, name]) {
  const quantity = Number.isNumeric(term) ? Number(term) : 1;
  const plurals = new Intl.PluralRules(game.i18n.lang);
  const tag = document.createElement("enriched-content");
  tag.classList.add("award", "milestone");
  tag.dataset.quantity = String(quantity);
  if ( identifier ) tag.dataset.identifier = identifier;
  if ( name ) tag.dataset.name = name;
  const label = `${quantity} ${_loc(`AWARD.MILESTONE.${plurals.select(quantity)}`)}`;
  tag.textContent = name ? `${name} (${label})` : label;
  tag.setAttribute("aria-label", _loc("AWARD.TOOLTIPS.Milestone"));
  tag.toggleAttribute("data-tooltip", true);
  return tag;
}

/* -------------------------------------------- */

/**
 * Add interactivity to a rendered milestone enrichment.
 * @param {HTMLElement} element
 */
function renderMilestone(element) {
  element.addEventListener("click", onClickMilestone);
}

/* -------------------------------------------- */

/**
 * Handle a click on a milestone enriched element, prompting the GM to award milestones to party members.
 * @param {Event} event
 */
async function onClickMilestone(event) {
  event.preventDefault();
  if ( !game.user.isGM ) return ui.notifications.warn(_loc("AWARD.WARNINGS.RequiresGM"));

  const party = crucible.api.models.CrucibleGroupActor.getParty();
  if ( !party ) return;

  // An explicitly identified milestone can only be awarded once
  const {quantity, identifier, name} = event.currentTarget.dataset;
  if ( identifier && (identifier in party.advancement.milestones) ) {
    return ui.notifications.warn(_loc("AWARD.WARNINGS.DuplicateMilestone", {identifier, group: party.parent.name}));
  }
  await party.awardMilestoneDialog({number: Number(quantity), identifier, reason: name});
}

/* -------------------------------------------- */
/*  Encounter Difficulty                        */
/* -------------------------------------------- */

/**
 * Enrich a combat encounter's difficulty with the format [[/encounterDifficulty {threat}]].
 * @param {RegExpMatchArray} terms
 * @returns {HTMLEnrichedContentElement}
 */
function enrichEncounterDifficulty([match, term]) {
  const threat = Number(term);
  if ( Number.isNaN(threat) ) return new Text(match);
  const tag = document.createElement("enriched-content");
  tag.classList.add("encounter-difficulty");
  tag.dataset.threat = term;
  const partyThreat = crucible.party?.system.members.reduce((t, {actor, quantity}) => {
    return t + ((actor?.threat ?? 0) * quantity);
  }, 0);
  const {difficulty} = crucible.api.models.CrucibleGroupActor.evaluateEncounter(threat, partyThreat);
  if ( !difficulty ) {
    tag.textContent = _loc("ENCOUNTER.Threat", {threat});
    return tag;
  }
  tag.classList.add(difficulty.id);
  tag.dataset.difficulty = difficulty.id;
  tag.textContent = _loc("ENCOUNTER.ThreatDifficulty", {threat, difficulty: _loc(difficulty.label)});
  return tag;
}

/* -------------------------------------------- */
/*  Hazard Tests                                */
/* -------------------------------------------- */

/**
 * Enrich a hazard test with the format [[/hazard {level} {...tags}]]
 * @param {RegExpMatchArray} matchArray
 */
function enrichHazard([_match, terms, name]) {
  const [danger, ...tags] = terms.split(" ");

  // Build a temporary Action that resolves tags into hazard attributes
  const action = crucible.api.models.CrucibleAction.createHazard({danger: Number(danger), tags});
  action.prepare();
  const {damageType, defenseType, resource, restoration} = action.usage;

  // Prepare label. Severity is the one tag kept inline; readers need it before they decide to hover
  const listFormatter = game.i18n.getListFormatter({style: "short", type: "unit"});
  const hazardRank = _loc("HAZARD.Rank", {danger});
  const parenthetical = name ? [hazardRank] : [];
  if ( tags.includes("severe") ) parenthetical.push(SYSTEM.ACTION.TAGS.severe.label);
  let label = name || hazardRank;
  if ( parenthetical.length ) label = _loc("HAZARD.Parenthetical", {label, tags: listFormatter.format(parenthetical)});

  // Prepare tooltip
  const defenseLabel = SYSTEM.DEFENSES[defenseType]?.label;
  const resourceLabel = SYSTEM.RESOURCES[resource]?.label;
  const damageLabel = SYSTEM.DAMAGE_TYPES[damageType]?.label || "";
  let tooltip = restoration
    ? _loc("HAZARD.TooltipRestoration", {rank: hazardRank, defense: defenseLabel, resource: resourceLabel})
    : _loc("HAZARD.TooltipDamage", {rank: hazardRank, defense: defenseLabel, damage: damageLabel, resource: resourceLabel});

  // Append any tag not already conveyed by the sentence above or by the inline label, so nothing is silently dropped
  const conveyedTags = new Set([defenseType, damageType, resource, "severe"].filter(Boolean));
  const extraTags = [];
  for ( const t of tags ) {
    if ( conveyedTags.has(t) ) continue;
    const cfg = SYSTEM.ACTION.TAGS[t];
    if ( !cfg?.label || cfg.internal ) continue; // Unrecognized tags are dropped rather than shown as raw identifiers
    const tagLabel = _loc(cfg.label);
    extraTags.push(cfg.tooltip ? _loc("HAZARD.TooltipTag", {label: tagLabel, tooltip: _loc(cfg.tooltip)}) : tagLabel);
  }
  if ( extraTags.length ) tooltip = _loc("HAZARD.TooltipTags", {tooltip, tags: listFormatter.format(extraTags)});

  // Return the enriched content tag
  const tag = document.createElement("enriched-content");
  tag.classList.add("hazard-check");
  Object.assign(tag.dataset, {danger, tags, defenseType, resource, tooltip});
  if ( damageType ) tag.dataset.damageType = damageType;
  if ( name ) tag.dataset.hazardName = name;
  tag.innerHTML = label;
  return tag;
}

/* -------------------------------------------- */

/**
 * Add interactivity to a rendered hazard enrichment.
 * @param {HTMLElement} element
 */
function renderHazard(element) {
  element.addEventListener("click", onClickHazard);
}

/* -------------------------------------------- */

/**
 * Handle a click on a hazard enriched element, executing the hazard check action for the actor.
 * @param {Event} event
 */
async function onClickHazard(event) {
  event.preventDefault();
  if ( !game.user.isGM ) return;
  const {danger, tags, damageType, defenseType, resource, hazardName} = event.target.dataset;
  return crucible.api.dice.HazardDialog.prompt({
    danger: Number(danger),
    tags: tags ? tags.split(",") : [],
    damageType: damageType || "void",
    defenseType: defenseType || "physical",
    resource: resource || undefined,
    name: hazardName || event.target.innerText
  });
}

/* -------------------------------------------- */
/*  Conditions                                  */
/* -------------------------------------------- */

/**
 * Enrich a condition reference into an interactive element displaying the condition name and tooltip.
 * @param {RegExpMatchArray} matchArray
 */
function enrichCondition([match, conditionId]) {
  return enrichRule([match, `condition.${conditionId}`]);
}

/* -------------------------------------------- */
/*  Actions                                     */
/* -------------------------------------------- */

/**
 * Enrich a reference to a specific action using syntax @Action[{ownerUUID} {actionId}].
 * The ownerUUID may point towards an Actor or Item, or may be the literal string "default" used for default actions.
 * @param {RegExpMatchArray} matchArray
 * @returns {HTMLEnrichedContentElement|string}
 */
function enrichAction([match, ownerUUID, actionId]) {
  let action;
  if ( ownerUUID === "default" ) action = crucible.api.models.CrucibleAction.getDefaultAction(actionId);
  else {
    const owner = fromUuidSync(ownerUUID);
    if ( !owner ) return match;
    if ( owner instanceof Actor ) {

      // Consumable actions are keyed by an item-aware id, which a bare action id resolves to
      if ( !(actionId in owner.actions) ) {
        actionId = Object.keys(owner.actions).find(k => owner.actions[k].id === actionId) ?? actionId;
      }
      action = owner.actions[actionId];
    }
    else if ( owner instanceof Item ) action = owner.actions?.find(a => a.id === actionId);
  }
  if ( !action ) return match;
  const tag = document.createElement("enriched-content");
  tag.classList.add("rule", "action");
  tag.dataset.uuid = ownerUUID;
  tag.dataset.actionId = actionId;
  tag.dataset.crucibleTooltip = "action";
  tag.innerText = action.name;
  return tag;
}

/* -------------------------------------------- */


/**
 * Enrich a spell reference with format @Spell[{ownerUUID?} {spellId}] into an element linking to the spell action.
 * An owner Actor composes the spell from its own grimoire, so the name reflects how that Actor would cast it.
 * @param {RegExpMatchArray} matchArray
 * @returns {HTMLEnrichedContentElement|Text}
 */
function enrichSpell([match, ownerUUID, spellId]) {
  let actor;
  if ( ownerUUID ) {
    actor = fromUuidSync(ownerUUID);
    if ( !(actor instanceof Actor) ) return new Text(match);
  }
  let spell;
  if ( !spellId.startsWith("spell.") ) spellId = `spell.${spellId}`;
  try {
    spell = crucible.api.models.CrucibleSpellAction.fromId(spellId,
      {actor: actor ?? crucible.api.documents.CrucibleActor.environment});
  } catch(err) {
    return new Text(match);
  }
  const tag = document.createElement("enriched-content");
  tag.innerHTML = spell.name;
  tag.dataset.spellId = spell.id;
  if ( ownerUUID ) tag.dataset.uuid = ownerUUID;
  tag.classList.add("rule", "spell");
  tag.dataset.crucibleTooltip = "composedSpell";
  return tag;
}

/* -------------------------------------------- */
/*  Rules                                       */
/* -------------------------------------------- */

/**
 * Enrich a rule reference with format @Rule[{ruleId} {detail?}]{label?}, where an optional detail (quoted if it
 * contains spaces) is appended to the rule name or label as a parenthetical.
 * @param {RegExpMatchArray} matchArray
 */
async function enrichRule([match, terms, label]) {
  const [ruleId, detail] = terms.trim().split(/\s+(.*)/s);
  const cfg = foundry.utils.getProperty(SYSTEM.RULES, ruleId);
  if ( !cfg ) return new Text(match);
  const tag = document.createElement("enriched-content");
  const title = label ?? _loc(cfg.label) ?? _loc(cfg.name);
  tag.innerHTML = detail ? _loc("CRUCIBLE.Parenthetical", {label: title, detail: detail.replace(/^"(.*)"$/s, "$1")})
    : title;
  tag.dataset.crucibleTooltip = "tag";
  tag.dataset.ruleId = ruleId;
  tag.classList.add("rule", "basic-rule", ruleId.split(".")[0]);
  return tag;
}


/* -------------------------------------------- */
/*  Skill Checks                                */
/* -------------------------------------------- */

/**
 * Enrich a skill check with format [[/skillCheck {skill}={dc} {...skill}={dc} {...flags}]]{name}.
 * A single skill may also be written positionally as [[/skillCheck {skill} {dc} {...flags}]].
 * @param {RegExpMatchArray} matchArray
 */
function enrichSkillCheck([match, terms, name]) {
  const parsed = parseSkillCheckTerms(terms);
  if ( !parsed ) return new Text(match);
  const {skills, passive, group} = parsed;
  if ( passive && (skills.length > 1) ) return new Text(match);
  return createSkillCheckElement(skills, {passive, group, name});
}

/* -------------------------------------------- */

/**
 * Parse the terms of a skill check into its allowed skills and flags.
 * Returns null for invalid syntax: an unknown skill or term, a repeated skill, or a positional DC among several skills.
 * @param {string} terms
 * @returns {{skills: {skill: object, dc: number}[], passive: boolean, group: boolean}|null}
 */
function parseSkillCheckTerms(terms) {
  const skills = [];
  const flags = new Set();
  let positional = false;
  for ( const term of terms.trim().split(/\s+/) ) {
    if ( (term === "passive") || (term === "group") ) {
      flags.add(term);
      continue;
    }

    // A bare number is the DC of the bare skill before it
    if ( /^\d+$/.test(term) ) {
      const previous = skills.at(-1);
      if ( !previous?.bare || positional ) return null;
      previous.dc = Number(term);
      positional = true;
      continue;
    }

    // A skill, with or without its DC
    const [, id, dc] = term.match(/^(\w+)(?:=(\d+))?$/) ?? [];
    const skill = SYSTEM.SKILLS[DND5E_SKILL_MAPPING[id] ?? id];
    if ( !skill || skills.some(s => s.skill === skill) ) return null;
    skills.push({skill, dc: dc ? Number(dc) : SYSTEM.PASSIVE_BASE + 3, bare: !dc});
  }
  if ( !skills.length || (positional && (skills.length > 1)) ) return null;
  return {skills: skills.map(({skill, dc}) => ({skill, dc})), passive: flags.has("passive"), group: flags.has("group")};
}

/* -------------------------------------------- */

/**
 * Create an enriched-content element representing a skill check with the given skills, DCs, and options.
 * Unnamed, the first skill is named inline; every allowed skill is listed in the tooltip.
 * @param {{skill: object, dc: number}[]} skills
 * @param {object} options
 * @param {boolean} [options.passive=false]
 * @param {boolean} [options.group=false]
 * @param {string} [options.name]                   A name which replaces the skill in the label
 */
function createSkillCheckElement(skills, {passive=false, group=false, name}={}) {
  const [{skill, dc}] = skills;
  const tag = document.createElement("enriched-content");
  tag.classList.add("skill-check", skill.group);
  const dataset = {skillId: skill.id, dc};
  if ( skills.length > 1 ) dataset.skills = skills.map(s => `${s.skill.id}=${s.dc}`).join(" ");
  if ( name ) dataset.checkName = name;
  if ( group ) {
    tag.classList.add("group-check");
    dataset.group = "true";
  }

  // A named check shows its lowest DC, marked when some skills are harder
  let dcLabel = _loc("DICE.DCSpecific", {dc});
  if ( name ) {
    const lowest = Math.min(...skills.map(s => s.dc));
    const range = skills.some(s => s.dc > lowest) ? _loc("DICE.DCMinimum", {dc: lowest}) : lowest;
    dcLabel = _loc("DICE.DCSpecific", {dc: range});
  }

  // Passive checks only
  if ( passive ) {
    dcLabel = _loc("DICE.DCAdditionalPassive", {dcLabel});
    tag.classList.add("passive-check");
    dataset.crucibleTooltip = "passiveCheck";
  }

  // Group checks only
  if ( group ) dcLabel = _loc("DICE.DCAdditionalGroup", {dcLabel});

  // List every allowed skill in the tooltip when the label does not show them all
  if ( !passive && (name || (skills.length > 1)) ) {
    const listFormatter = game.i18n.getListFormatter({type: "disjunction"});
    dataset.tooltipText = listFormatter.format(skills.map(s => {
      return `${s.skill.label} (${_loc("DICE.DCSpecific", {dc: s.dc})})`;
    }));
  }

  // Create label
  Object.assign(tag.dataset, dataset);
  tag.innerHTML = `${name ?? skill.label} (${dcLabel})`;
  return tag;
}

/* -------------------------------------------- */

/**
 * Enrich a knowledge check with format [[/knowledge {knowledgeId}]]
 * @param {RegExpMatchArray} matchArray
 * @returns {HTMLSpanElement|string}
 */
function enrichKnowledge([match, knowledgeId]) {
  let knowledge = crucible.CONFIG.knowledge[knowledgeId];
  if ( !knowledge ) {
    const alias = Object.entries(crucible.CONFIG.knowledge).find(([, v]) => v.aliases?.includes(knowledgeId));
    if ( alias ) [knowledgeId, knowledge] = alias;
  }
  if ( !knowledge ) return new Text(match);
  const tag = document.createElement("enriched-content");
  tag.classList.add("knowledge-check", "passive-check", "group-check");
  tag.dataset.crucibleTooltip = "knowledgeCheck";
  tag.dataset.knowledgeId = knowledgeId;
  tag.innerHTML = _loc("ACTOR.KnowledgeSpecific", {knowledge: knowledge.label});
  return tag;
}

/* -------------------------------------------- */

/**
 * Enrich a talent check with format [[/talent {talentUuid}]]
 * @param {RegExpMatchArray} matchArray
 * @returns {HTMLSpanElement|string}
 */
function enrichTalent([match, talentUuid]) {
  const talentIndex = fromUuidSync(talentUuid); // We only need the index
  if ( !talentIndex ) return new Text(match);
  const tag = document.createElement("enriched-content");
  tag.classList.add("talent-check", "passive-check", "group-check");
  tag.dataset.crucibleTooltip = "talentCheck";
  tag.dataset.talentUuid = talentUuid;
  tag.innerHTML = `Talent: ${talentIndex.name}`;
  return tag;
}

/* -------------------------------------------- */

/**
 * Enrich a language check with format [[/language {languageId}]]
 * @param {RegExpMatchArray} matchArray
 * @returns {HTMLSpanElement|string}
 */
function enrichLanguage([match, languageId]) {
  const language = crucible.CONFIG.languages[languageId];
  if ( !language ) return new Text(match);
  const tag = document.createElement("enriched-content");
  tag.classList.add("language-check", "passive-check", "group-check");
  tag.dataset.crucibleTooltip = "languageCheck";
  tag.dataset.languageId = languageId;
  tag.innerHTML = _loc("ACTOR.LanguageSpecific", {language: language.label});
  return tag;
}

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

/**
 * Add interactivity to a rendered skill check enrichment.
 * @param {HTMLElement} element
 */
function renderSkillCheck(element) {
  const {group} = element.dataset;
  const listener = group === "true" ? onClickGroupCheck : onClickSkillCheck;
  element.addEventListener("click", listener);
}

/* -------------------------------------------- */

/**
 * Handle a click on a skill check enriched element, creating and optionally displaying a skill check roll.
 * @param {Event} event
 */
async function onClickSkillCheck(event) {
  event.preventDefault();
  const {check, actor, skills, checkName} = prepareSkillCheck(event);
  const request = game.user.isGM && !actor;
  const requestedActors = request ? inferEnricherActors() : [];
  const roll = await check.dialog({request, requestedActors, skills, checkName});
  if ( !roll ) return;
  const flavor = checkName ?? _loc("ACTION.SkillCheck", {skill: SYSTEM.SKILLS[roll.data.type].label});
  return roll.toMessage({flavor});
}

/* -------------------------------------------- */

/**
 * Handle a click on a group skill check enriched element.
 * @param {Event} event
 */
function onClickGroupCheck(event) {
  event.preventDefault();
  if ( !game.user.isGM ) return ui.notifications.warn(_loc("DICE.GROUP_CHECK.RequiresGM"));
  let requestedActors = inferEnricherActors();
  if ( !requestedActors.length ) {
    const party = crucible.api.models.CrucibleGroupActor.getParty();
    if ( !party ) return;
    requestedActors = Array.from(party.actors);
  }
  const {check, skills, checkName} = prepareSkillCheck(event);
  return check.dialog({request: true, requestedActors, skills, checkName});
}

/* -------------------------------------------- */

/**
 * Prepare a skill check instance from an enriched element click event, with any alternative skills it allows.
 * @param {Event} event
 * @returns {{actor: CrucibleActor|null, check: StandardCheck,
 *   skills: Record<string, GroupCheckSkillConfig>|undefined, checkName: string|undefined}}
 */
function prepareSkillCheck(event) {
  const {skillId, dc: dcStr, group, skills: skillTerms, checkName} = event.currentTarget.dataset;
  const parsedDc = Number(dcStr);
  const dc = Number.isNaN(parsedDc) ? SYSTEM.PASSIVE_BASE + 3 : parsedDc;
  const checkData = {type: skillId, dc};
  const actor = inferEnricherActors(true);
  const rollCls = group ? crucible.api.dice.GroupCheck : crucible.api.dice.StandardCheck;
  const check = actor ? actor.getSkillCheck(skillId, checkData) : new rollCls(checkData);
  let skills;
  if ( skillTerms ) {
    skills = {};
    for ( const term of skillTerms.split(" ") ) {
      const [id, skillDc] = term.split("=");
      skills[id] = {dc: Number(skillDc)};
    }
  }
  return {actor, check, skills, checkName};
}

/* -------------------------------------------- */

/**
 * Resolve the participant actors associated with the current user for use in enricher click handlers.
 * Top priority given to controlled tokens (group actors expand to constituent members).
 * Non-GM users fall back to their assigned character.
 * @param {boolean} [singular=false]
 * @returns {CrucibleActor[]|CrucibleActor|null}
 */
function inferEnricherActors(singular=false) {
  let actors;
  if ( canvas.ready && canvas.tokens.controlled.length ) {
    const owned = canvas.tokens.controlled.map(t => t.actor).filter(a => a?.isOwner);
    actors = crucible.api.documents.CrucibleActor.expandGroups(owned);
  }
  else if ( !game.user.isGM && game.user.character?.isOwner ) actors = [game.user.character];
  else actors = [];
  if ( singular ) return actors.length === 1 ? actors[0] : null;
  return actors;
}

/* -------------------------------------------- */

/**
 * Creates a dialog for selecting from a specific group of world actors, and/or from arbitrary world actors
 * @param {object} [options]
 * @param {string} [options.dialogTitle]    The title of the dialog
 * @param {string} [options.dialogIcon]     The FontAwesome classes used for the dialog's Icon
 * @param {Actor[]} [options.actors]        Which specific actors to show checkboxes for
 * @param {boolean} [options.showSpecific]  Whether to show checkboxes for specific actors
 * @param {boolean} [options.showAny]       Whether to show the inputs for "any actor"
 * @returns {Promise<Set<CrucibleActor>>} A set of selected actor UUIDs
 */
async function chooseActorsDialog({dialogTitle="DICE.REQUESTS.ChooseTarget", dialogIcon="fa-solid fa-bullseye", actors, showSpecific=true, showAny=true}={}) {
  let content = "";
  if ( showSpecific ) {
    actors ??= crucible.party?.system.members.map(a => a.actor) || [];
    const specificActorInput = foundry.applications.fields.createMultiSelectInput({
      name: "specificActor",
      type: "checkboxes",
      options: actors.reduce((arr, actor) => {
        if ( actor ) arr.push({value: actor.uuid, label: actor.name, selected: true});
        return arr;
      }, [])
    });
    const specificActor = foundry.applications.fields.createFormGroup({
      label: "DICE.REQUESTS.SpecificActors",
      hint: "DICE.REQUESTS.SpecificActorsHint",
      stacked: true,
      localize: true,
      input: specificActorInput
    });
    content += specificActor.outerHTML;
  }

  // Don't respect showAny if showSpecific is false or there are no specific actors to show
  if ( showAny || !showSpecific || !actors?.length ) {
    const anyActorInput = foundry.applications.elements.HTMLDocumentTagsElement.create({
      type: "Actor",
      name: "anyActor"
    });
    const anyActor = foundry.applications.fields.createFormGroup({
      label: "DICE.REQUESTS.AnyActor",
      hint: "DICE.REQUESTS.AnyActorHint",
      localize: true,
      input: anyActorInput
    });
    content += anyActor.outerHTML;
  }
  const result = await foundry.applications.api.DialogV2.input({
    window: {title: dialogTitle, icon: dialogIcon},
    content
  });
  if ( !result ) return new Set();
  const selectedActors = [...(result.specificActor ?? []), ...(result.anyActor ?? [])].reduce((acc, uuid) => {
    if ( !uuid.startsWith("Compendium") ) acc.push(fromUuidSync(uuid));
    return acc;
  }, []);
  return new Set(selectedActors);
}

/* -------------------------------------------- */
/*  Journal Helpers                             */
/* -------------------------------------------- */

/**
 * Enrich a reference annotation by resolving a property path on the relative document.
 * @param {RegExpMatchArray} matchArray
 * @param {object} options
 */
function enrichRef([match, path, fallback], options) {
  const doc = options.relativeTo;
  if ( !doc ) return new Text(fallback || match);
  const attr = foundry.utils.getProperty(doc, path);
  return new Text(attr || fallback || match);
}

/* -------------------------------------------- */

/**
 * Resolve `@ref` annotations to literal text eagerly, rather than deferring them to display-time enrichment.
 * Used when text is copied onto another document which would otherwise become the referent, see GH #1310.
 * @param {string} text           Source text which may contain `@ref` annotations
 * @param {object} relativeTo     The document against which property paths are resolved
 * @returns {string}              The text with every reference replaced by its resolved value
 */
export function resolveReferences(text, relativeTo) {
  if ( !text ) return text;
  return text.replace(REFERENCE_PATTERN, (match, path, fallback) =>
    enrichRef([match, path, fallback], {relativeTo}).textContent);
}

/* -------------------------------------------- */
/*  Loot Items                                  */
/* -------------------------------------------- */

/**
 * Enrich a loot item reference into a draggable link that materializes a composed item on drop.
 * Tokens after the base UUID are parsed as affix identifiers (optionally with =tier), quality=tierName, broken,
 * description="Public description text", img=path/to/icon.webp, or quantity=number.
 * A quantity which is not stackable is displayed, but each drop composes a single copy.
 * A description replaces the base item's public description and clears its private one.
 * @param {RegExpMatchArray} matchArray
 * @returns {Promise<HTMLAnchorElement|DocumentFragment|Text>}
 * @example Explicit name and quality
 * ```html
 * @Loot[Compendium.crucible.equipment.Item.longsword0000000 keen weaponPotency quality=fine]{Keen Longsword of Potency}
 * ```
 * @example Auto-generated name and auto-selected quality
 * ```html
 * @Loot[Compendium.crucible.equipment.Item.longsword0000000 keen fireDamage=2]
 * ```
 * @example Multiple affixes with mixed tiers
 * ```html
 * @Loot[Compendium.crucible.equipment.Item.longsword0000000 keen weaponPotency fireDamage=3]
 * ```
 * @example A broken item
 * ```html
 * @Loot[Compendium.crucible.equipment.Item.longsword0000000 broken]{Rusted Longsword}
 * ```
 * @example A custom public description
 * ```html
 * @Loot[Compendium.crucible.equipment.Item.amulet0000000000 description="A gold pendant chain."]{Gold Pendant}
 * ```
 * @example A custom icon
 * ```html
 * @Loot[Compendium.crucible.equipment.Item.amulet0000000000 img=icons/equipment/neck/pendant-gold.webp]
 * ```
 * @example A stack of several
 * ```html
 * @Loot[Compendium.crucible.equipment.Item.antitoxin0000000 quality=fine quantity=3]
 * ```
 */
async function enrichLoot([match, params, displayName]) {
  const [baseUuid, tokenString=""] = params.trim().split(/\s+(.*)/s);
  const baseItem = fromUuidSync(baseUuid);
  if ( !baseItem ) return new Text(match);

  // Parse tokens
  const affixes = [];
  let quality = null;
  let broken = false;
  let description = null;
  let img = null;
  let quantity = null;
  for ( const [, key, quotedValue, plainValue] of tokenString.matchAll(/(\w+)(?:="([^"]*)"|=([^\s"]*))?/g) ) {
    const value = quotedValue ?? plainValue;
    if ( key === "quality" ) quality = value;
    else if ( key === "quantity" ) quantity = Number(value) || null;
    else if ( key === "broken" ) broken = (value === undefined) || (value === "true");
    else if ( key === "description" ) description = value || null;
    else if ( key === "img" ) img = value || null;
    else affixes.push({id: key, tier: value ? Number(value) : 1});
  }

  // Build the loot configuration
  const config = {baseUuid, affixes, quality, broken, description, img, quantity, name: displayName || null};

  // Compose a display name by resolving affix documents from configured packs
  let label = displayName;
  if ( !label && (affixes.length || quality) ) {
    const affixPacks = Array.from(crucible.CONFIG.packs.affix).map(id => game.packs.get(id)).filter(Boolean);
    const affixDocs = [];
    for ( const {id} of affixes ) {
      let found = false;
      for ( const pack of affixPacks ) {
        if ( !pack.indexed ) await pack.getIndex();
        const entry = pack.index.find(e => e.system?.identifier === id);
        if ( entry ) {
          affixDocs.push(await pack.getDocument(entry._id));
          found = true;
          break;
        }
      }
      if ( !found ) return new Text(match);
    }

    // Determine whether the item should be marked with a quality prefix
    const base = await fromUuid(baseUuid);
    const unmarked = base.system.properties?.has("natural") || (quality === base.system.quality);
    label = crucible.api.models.CruciblePhysicalItem.composeItemName(baseItem.name, affixDocs, unmarked ? "" : quality,
      {broken});
  }
  if ( !label ) label = baseItem.name;

  // Create a draggable link element that mirrors a standard content-link
  const a = document.createElement("a");
  a.classList.add("content-link");
  a.draggable = true;
  a.dataset.link = "";
  a.dataset.uuid = baseUuid;
  a.dataset.loot = JSON.stringify(config);
  a.dataset.crucibleTooltip = "loot";
  a.innerHTML = `<i class="fa-solid fa-wand-sparkles"></i> ${label}`;
  if ( !(quantity > 1) ) return a;

  // Suffix the link with a stacked quantity
  const span = document.createElement("span");
  span.classList.add("quantity");
  span.innerHTML = _loc("ITEM.QuantityMultiple", {quantity});
  const fragment = document.createDocumentFragment();
  fragment.append(a, " ", span);
  return fragment;
}

/* -------------------------------------------- */

/**
 * Add click and drag interactivity to a rendered loot item enrichment.
 * @param {HTMLElement} element
 */
function renderLoot(element) {
  const a = element.querySelector("a[data-loot]");
  if ( !a ) return;
  a.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();
    const config = JSON.parse(a.dataset.loot);
    const {baseUuid, affixes, ...options} = config;
    const item = await Item.implementation.fromDropData({
      type: "Item", uuid: baseUuid, loot: config
    });
    if ( item ) item.sheet.render(true);
  });
  a.addEventListener("dragstart", event => {
    event.stopPropagation();
    const config = JSON.parse(a.dataset.loot);
    event.dataTransfer.setData("text/plain", JSON.stringify({
      type: "Item",
      uuid: config.baseUuid,
      loot: config
    }));
  });
}

/* -------------------------------------------- */
/*  Spell Scrolls                               */
/* -------------------------------------------- */

/**
 * Compose a scroll Item from the minimal config encoded on a rendered enricher anchor.
 * Resolves the matching base scroll via {@link SYSTEM.ITEM.QUALITY_TIERS}, loads it from its compendium,
 * and overlays the selected components and optional display name.
 * @param {HTMLAnchorElement} anchor    The rendered anchor whose `dataset.scroll` carries the config
 * @returns {Promise<CrucibleItem|null>}  A temporary unowned scroll item, or null if reconstruction fails
 */
async function composeScrollItem(anchor) {
  const {scroll, name} = JSON.parse(anchor.dataset.scroll);
  const total = scroll.runes.length + scroll.gestures.length + scroll.inflections.length;
  let quality;
  let baseUuid;
  const model = crucible.api.models.CrucibleConsumableItem;
  for ( const q of Object.keys(SYSTEM.ITEM.QUALITY_TIERS) ) {
    if ( (model.getScrollBudget(q) === total) && SYSTEM.CONSUMABLE.SCROLLS[q] ) {
      quality = q;
      baseUuid = SYSTEM.CONSUMABLE.SCROLLS[q];
      break;
    }
  }
  if ( !baseUuid ) return null;
  const baseItem = await fromUuid(baseUuid);
  if ( !baseItem ) return null;
  const itemData = foundry.utils.mergeObject(baseItem.toObject(), model.getInscription(scroll, {name}));
  itemData.system.quality = quality;
  itemData._stats ??= {};
  itemData._stats.compendiumSource = baseUuid;
  delete itemData._id;
  return new Item.implementation(itemData, {preview: true});
}

/* -------------------------------------------- */

/**
 * Enrich a scroll reference into a draggable link that opens or transfers a fully-composed scroll item.
 * Tokens after the bracket are parsed as rune, gesture, or inflection identifiers; the matching base scroll
 * and quality tier are resolved by {@link composeScrollItem}.
 * @param {RegExpMatchArray} matchArray
 * @returns {Promise<HTMLAnchorElement|Text>}
 * @example Auto-named single component
 * ```html
 * @Scroll[earth]
 * ```
 * @example Composed rune + gesture with explicit name
 * ```html
 * @Scroll[earth arrow]{Stoneshot Scroll}
 * ```
 * @example Three-component masterwork scroll
 * ```html
 * @Scroll[frost ray extend]
 * ```
 */
async function enrichScroll([match, tokenString, displayName]) {
  const scroll = {runes: [], gestures: [], inflections: []};
  for ( const token of new Set(tokenString.trim().split(/\s+/).filter(Boolean)) ) {
    if ( token in SYSTEM.SPELL.RUNES ) scroll.runes.push(token);
    else if ( token in SYSTEM.SPELL.GESTURES ) scroll.gestures.push(token);
    else if ( token in SYSTEM.SPELL.INFLECTIONS ) scroll.inflections.push(token);
    else return new Text(match);
  }

  // Optimistically build the anchor; composeScrollItem validates and provides the final name
  const a = document.createElement("a");
  a.classList.add("content-link");
  a.draggable = true;
  a.dataset.link = "";
  a.dataset.scroll = JSON.stringify({scroll, name: displayName || null});
  const item = await composeScrollItem(a);
  if ( !item ) return new Text(match);
  a.dataset.uuid = item._stats.compendiumSource;
  a.dataset.tooltip = item.name;
  a.innerHTML = `<i class="fa-solid fa-scroll"></i> ${item.name}`;
  return a;
}

/* -------------------------------------------- */

/**
 * Add click and drag interactivity to a rendered scroll enrichment, sharing one composed item via closure.
 * @param {HTMLElement} element
 */
async function renderScroll(element) {
  const a = element.matches?.("a[data-scroll]") ? element : element.querySelector?.("a[data-scroll]");
  if ( !a ) return;
  const item = await composeScrollItem(a);
  if ( !item ) return;
  a.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    item.sheet.render(true);
  });
  a.addEventListener("dragstart", event => {
    event.stopPropagation();
    event.dataTransfer.setData("text/plain", JSON.stringify({type: "Item", data: item.toObject()}));
  });
}
