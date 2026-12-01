export const NAME_FORMATS = Object.freeze({
  NOUN: 1,
  ADJ: 2
});


/**
 * The Arcane Runes which exist in the Crucible spellcraft system.
 * These config objects are instantiated as CrucibleSpellcraftRune instances during system initialization.
 * @enum {object}
 */
export const RUNES = {
  control: {
    id: "control",
    name: "SPELL.RUNES.Control",
    img: "icons/magic/control/hypnosis-mesmerism-eye.webp",
    color: "#584fb1",
    resource: "morale",
    damageType: "psychic",
    opposed: "kinesis",
    defense: "willpower",
    scaling: "wisdom",
    training: "physical",
    nameFormat: NAME_FORMATS.NOUN
  },
  death: {
    id: "death",
    name: "SPELL.RUNES.Death",
    img: "icons/magic/unholy/hand-claw-fire-blue.webp",
    color: "#7e9c71",
    resource: "health",
    damageType: "corruption",
    opposed: "life",
    defense: "fortitude",
    scaling: "presence",
    training: "physical",
    nameFormat: NAME_FORMATS.NOUN
  },
  earth: {
    id: "earth",
    name: "SPELL.RUNES.Earth",
    img: "icons/magic/earth/projectile-boulder-debris.webp",
    color: "#427028",
    resource: "health",
    damageType: "acid",
    opposed: "storm",
    defense: "reflex",
    scaling: "wisdom",
    training: "elemental",
    nameFormat: NAME_FORMATS.ADJ
  },
  flame: {
    id: "flame",
    name: "SPELL.RUNES.Flame",
    img: "icons/magic/fire/barrier-wall-flame-ring-yellow.webp",
    color: "#d53c08",
    resource: "health",
    damageType: "fire",
    opposed: "frost",
    defense: "reflex",
    scaling: "intellect",
    training: "elemental",
    nameFormat: NAME_FORMATS.NOUN
  },
  frost: {
    id: "frost",
    name: "SPELL.RUNES.Frost",
    img: "icons/magic/water/snowflake-ice-snow-white.webp",
    color: "#81d8ff",
    resource: "health",
    damageType: "cold",
    opposed: "flame",
    defense: "fortitude",
    scaling: "wisdom",
    training: "elemental",
    nameFormat: NAME_FORMATS.NOUN
  },
  illumination: {
    id: "illumination",
    name: "SPELL.RUNES.Illumination",
    img: "icons/magic/light/projectile-beam-yellow.webp",
    color: "#ffca52",
    resource: "health",
    damageType: "radiant",
    opposed: "illusion",
    defense: "reflex",
    scaling: "presence",
    training: "spiritual",
    nameFormat: NAME_FORMATS.ADJ
  },
  illusion: {
    id: "illusion",
    name: "SPELL.RUNES.Illusion",
    img: "icons/magic/light/projectile-smoke-blue-white.webp",
    color: "#d81e8e",
    resource: "morale",
    damageType: "psychic",
    opposed: "illumination",
    defense: "willpower",
    scaling: "intellect",
    training: "spiritual",
    nameFormat: NAME_FORMATS.ADJ
  },
  kinesis: {
    id: "kinesis",
    name: "SPELL.RUNES.Kinesis",
    img: "icons/magic/movement/pinwheel-turning-blue.webp",
    color: "#dfe4dd",
    resource: "health",
    damageType: "physical",
    damageTypes: ["bludgeoning", "piercing", "slashing"],
    opposed: "control",
    defense: "physical",
    scaling: "presence",
    training: "physical",
    nameFormat: NAME_FORMATS.ADJ
  },
  life: {
    id: "life",
    name: "SPELL.RUNES.Life",
    img: "icons/magic/life/heart-shadow-red.webp",
    color: "#ff5fa2",
    resource: "health",
    restoration: true,
    damageType: "poison",
    opposed: "death",
    defense: "fortitude",
    scaling: "wisdom",
    training: "physical",
    nameFormat: NAME_FORMATS.NOUN
  },
  oblivion: {
    id: "oblivion",
    name: "SPELL.RUNES.Oblivion",
    img: "icons/magic/unholy/barrier-shield-glowing-pink.webp",
    color: "#40070d",
    resource: "morale",
    damageType: "void",
    opposed: "soul",
    defense: "willpower",
    scaling: "intellect",
    training: "spiritual",
    nameFormat: NAME_FORMATS.NOUN
  },
  soul: {
    id: "soul",
    name: "SPELL.RUNES.Soul",
    img: "icons/magic/light/projectile-halo-teal.webp",
    color: "#00f3fc",
    resource: "morale",
    restoration: true,
    damageType: "void",
    opposed: "oblivion",
    defense: "willpower",
    scaling: "presence",
    training: "spiritual",
    nameFormat: NAME_FORMATS.NOUN
  },
  storm: {
    id: "storm",
    name: "SPELL.RUNES.Storm",
    img: "icons/magic/lightning/bolt-strike-blue.webp",
    color: "#264e6e",
    resource: "health",
    damageType: "electricity",
    opposed: "earth",
    defense: "reflex",
    scaling: "intellect",
    training: "elemental",
    nameFormat: NAME_FORMATS.ADJ
  }
};

/**
 * The Somatic Gestures which exist in the Crucible spellcraft system.
 * These config objects are instantiated as CrucibleSpellcraftGesture instances during system initialization.
 * @enum {object}
 */
export const GESTURES = Object.seal({
  arrow: {
    id: "arrow",
    name: "SPELL.GESTURES.Arrow",
    cost: {
      action: 3,
      focus: 1
    },
    damage: {
      base: 8
    },
    hands: 1,
    range: {
      minimum: 1,
      maximum: 60
    },
    scaling: "intellect",
    target: {
      type: "single",
      number: 1
    }
  },
  aspect: {
    id: "aspect",
    name: "SPELL.GESTURES.Aspect",
    cost: {
      action: 2,
      focus: 1
    },
    hands: 1,
    nameFormat: NAME_FORMATS.NOUN,
    scaling: "presence",
    target: {
      type: "self"
    }
  },
  aura: {
    id: "aura",
    name: "SPELL.GESTURES.Aura",
    cost: {
      action: 5,
      focus: 1 // Maintained
    },
    damage: {
      base: 6 // Zeroed on the cast itself; delivered by the recurring region action instead
    },
    hands: 2,
    nameFormat: NAME_FORMATS.NOUN,
    scaling: "presence",
    target: {
      type: "aura",
      size: 20
    }
  },
  blast: {
    id: "blast",
    name: "SPELL.GESTURES.Blast",
    cost: {
      action: 5,
      focus: 2
    },
    damage: {
      base: 8
    },
    hands: 2,
    nameFormat: NAME_FORMATS.ADJ,
    range: {
      maximum: 60
    },
    scaling: "intellect",
    target: {
      type: "blast",
      size: 6
    }
  },
  cone: {
    id: "cone",
    name: "SPELL.GESTURES.Cone",
    cost: {
      action: 5,
      focus: 2
    },
    damage: {
      base: 8
    },
    hands: 2,
    nameFormat: NAME_FORMATS.NOUN,
    range: {
      maximum: 30
    },
    scaling: "intellect",
    target: {
      type: "cone"
    }
  },
  conjure: {
    id: "conjure",
    name: "SPELL.GESTURES.Conjure",
    cost: {
      action: 4,
      focus: 1
    },
    hands: 2,
    range: {
      maximum: 30
    },
    nameFormat: NAME_FORMATS.NOUN,
    scaling: "wisdom",
    target: {
      type: "summon"
    }
  },
  create: {
    id: "create",
    name: "SPELL.GESTURES.Create",
    cost: {
      action: 4,
      focus: 1
    },
    hands: 2,
    range: {
      maximum: 10
    },
    nameFormat: NAME_FORMATS.ADJ,
    scaling: "wisdom",
    target: {
      type: "summon"
    }
  },
  fan: {
    id: "fan",
    name: "SPELL.GESTURES.Fan",
    cost: {
      action: 3,
      focus: 1
    },
    damage: {
      base: 6
    },
    hands: 1,
    range: {
      maximum: 6
    },
    scaling: "intellect",
    target: {
      type: "fan"
    }
  },
  influence: {
    id: "influence",
    name: "SPELL.GESTURES.Influence",
    cost: {
      action: 3,
      focus: 1
    },
    damage: {
      base: 10
    },
    hands: 1,
    range: {
      maximum: 1
    },
    nameFormat: NAME_FORMATS.ADJ,
    scaling: "presence",
    target: {
      type: "single"
    }
  },
  pulse: {
    id: "pulse",
    name: "SPELL.GESTURES.Pulse",
    cost: {
      action: 4,
      focus: 1
    },
    damage: {
      base: 8
    },
    hands: 2,
    range: {
      maximum: 0
    },
    scaling: "presence",
    target: {
      type: "pulse",
      size: 10
    }
  },
  ray: {
    id: "ray",
    name: "SPELL.GESTURES.Ray",
    cost: {
      action: 4,
      focus: 1
    },
    damage: {
      base: 6
    },
    hands: 1,
    range: {
      maximum: 30
    },
    scaling: "wisdom",
    target: {
      type: "ray",
      size: 1
    }
  },
  sense: {
    id: "sense",
    name: "SPELL.GESTURES.Sense",
    cost: {
      action: 3,
      focus: 1 // Maintained
    },
    hands: 1,
    nameFormat: NAME_FORMATS.ADJ,
    scaling: "presence",
    target: {
      type: "aura",
      size: 30
    }
  },
  step: {
    id: "step",
    name: "SPELL.GESTURES.Step",
    cost: {
      action: 1,
      focus: 1
    },
    damage: {
      base: 2
    },
    hands: 0,
    range: {
      maximum: 20
    },
    nameFormat: NAME_FORMATS.ADJ,
    scaling: "dexterity",
    target: {
      type: "movement"
    }
  },
  strike: {
    id: "strike",
    name: "SPELL.GESTURES.Strike",
    cost: {
      action: 0,
      focus: 1,
      weapon: true
    },
    damage: {},
    hands: 0,
    range: {
      weapon: true
    },
    nameFormat: NAME_FORMATS.ADJ,
    scaling: "strength",
    target: {
      type: "single"
    }
  },
  surge: {
    id: "surge",
    name: "SPELL.GESTURES.Surge",
    cost: {
      action: 5,
      focus: 2
    },
    damage: {
      base: 8
    },
    hands: 2,
    range: {
      maximum: 15
    },
    nameFormat: NAME_FORMATS.ADJ,
    scaling: "wisdom",
    target: {
      type: "ray",
      size: 10
    }
  },
  touch: {
    id: "touch",
    name: "SPELL.GESTURES.Touch",
    img: "icons/magic/light/hand-sparks-smoke-teal.webp",
    description: "<p>Touch is one of the most universal somatic gestures. This gesture is easily performed and is typically the first gesture learned by novice spellcasters.</p><p>Touch-based spells cause a small amount of damage or healing, but can be performed quickly requiring less Action than more complex gestures.</p>",
    cost: {
      action: 2,
      focus: 1
    },
    damage: {
      base: 4
    },
    hands: 1,
    range: {
      maximum: 1
    },
    scaling: "presence",
    target: {
      type: "single"
    }
  },
  ward: {
    id: "ward",
    name: "SPELL.GESTURES.Ward",
    cost: {
      action: 2,
      focus: 1
    },
    damage: {
      base: 6
    },
    hands: 1,
    scaling: "toughness",
    target: {
      type: "self"
    }
  }
});

/**
 * The Metamagic Inflections which exist in the Crucible spellcraft system.
 * These config objects are instantiated as CrucibleSpellcraftInflection instances during system initialization.
 * Until that occurs, this object can be mutated by downstream modules to register additional inflection types.
 * After initialization, this record becomes frozen and can no longer be extended.
 * @type {Record<string, object>}
 */
export const INFLECTIONS = {
  compose: {
    id: "compose",
    name: "SPELL.INFLECTIONS.Compose",
    cost: {
      action: 1,
      focus: -1
    }
  },
  determine: {
    id: "determine",
    name: "SPELL.INFLECTIONS.Determine",
    cost: {
      focus: 1
    }
  },
  eluding: {
    id: "eluding",
    name: "SPELL.INFLECTIONS.Elude",
    cost: {
      focus: 1
    }
  },
  extend: {
    id: "extend",
    name: "SPELL.INFLECTIONS.Extend",
    cost: {
      action: 1,
      focus: 1
    }
  },
  negate: {
    id: "negate",
    name: "SPELL.INFLECTIONS.Negate",
    cost: {
      focus: 0
    }
  },
  pull: {
    id: "pull",
    name: "SPELL.INFLECTIONS.Pull",
    cost: {
      focus: 1
    }
  },
  push: {
    id: "push",
    name: "SPELL.INFLECTIONS.Push",
    cost: {
      focus: 1
    }
  },
  quicken: {
    id: "quicken",
    name: "SPELL.INFLECTIONS.Quicken",
    cost: {
      action: -1,
      focus: 1
    }
  },
  reach: {
    id: "reach",
    name: "SPELL.INFLECTIONS.Reach",
    cost: {
      action: 1,
      focus: 1
    }
  },
  react: {
    id: "react",
    name: "SPELL.INFLECTIONS.React",
    cost: {
      focus: 2
    }
  },
  reshape: {
    id: "reshape",
    name: "SPELL.INFLECTIONS.Reshape",
    cost: {
      focus: 2
    }
  }
};

/**
 * The configuration record which declares each type of spellcraft component. Entries of these records are replaced
 * by model instances during system initialization, so the record identities are stable but their values are not.
 * @type {Readonly<Record<"rune"|"gesture"|"inflection", Record<string, object>>>}
 */
export const COMPONENT_RECORDS = Object.freeze({rune: RUNES, gesture: GESTURES, inflection: INFLECTIONS});

/**
 * Every spellcraft component which a Talent may grant, keyed by component id and tagged with the type of component
 * it is. Ids are unique across runes, gestures, and inflections, so one identifier names a component unambiguously.
 * @type {Record<string, {id: string, label: string, group: string, type: "rune"|"gesture"|"inflection"}>}
 */
export const COMPONENTS = {};

export const GESTURE_SUMMONS = {
  create: {
    death: "Compendium.crucible.summons.Actor.56puGK932Qc0cowe",
    earth: "Compendium.crucible.summons.Actor.xTFgTg5Rh2s0s5gZ",
    flame: "Compendium.crucible.summons.Actor.RuNh1bFGiHKdHeKI",
    frost: "Compendium.crucible.summons.Actor.me5glbOshiijlVUH",
    kinesis: {
      bludgeoning: "Compendium.crucible.summons.Actor.animatedBludgeon",
      piercing: "Compendium.crucible.summons.Actor.animatedNeedle00",
      slashing: "Compendium.crucible.summons.Actor.animatedBlade000"
    },
    storm: "Compendium.crucible.summons.Actor.Ne25xsSqYijgcrm0",
    fallback: "Compendium.crucible.summons.Actor.RuNh1bFGiHKdHeKI" // FIXME flame
  },
  conjure: {
    earth: "Compendium.crucible.summons.Actor.ugQYiiEmj9idwvqW",
    flame: "Compendium.crucible.summons.Actor.AlwoqQKoL1BnnZjd",
    frost: "Compendium.crucible.summons.Actor.mMBMYzpipJdqVf7k",
    storm: "Compendium.crucible.summons.Actor.c5B0l3VQPNMSw0MQ",
    fallback: "Compendium.crucible.summons.Actor.AlwoqQKoL1BnnZjd" // FIXME flame
  }
};

/**
 * Custom names for specific composed spell combinations, stored as localization keys.
 * Keys use format "spell.{rune}.{gesture}.{inflection}" and are either strings or an object with further
 * differentiation defined by damage type variants (example for Kinesis).
 * A matching key overrides the dynamically generated name for that composed spell.
 * @type {Record<string, string|Record<string, string>>}
 */
export const COMPOSED_SPELL_NAMES = {
  "spell.control.aspect.negate": "SPELL.NAMES.CurseParanoia",
  "spell.death.aspect.negate": "SPELL.NAMES.CurseMortality",
  "spell.earth.aspect.negate": "SPELL.NAMES.CursePorosity",
  "spell.flame.aspect.negate": "SPELL.NAMES.CurseFlammability",
  "spell.frost.aspect.negate": "SPELL.NAMES.CurseFrostbite",
  "spell.illumination.aspect.negate": "SPELL.NAMES.CurseRadiance",
  "spell.illusion.aspect.negate": "SPELL.NAMES.CurseFigments",
  "spell.kinesis.aspect.negate": {
    bludgeoning: "SPELL.NAMES.CurseShattering",
    piercing: "SPELL.NAMES.CursePerforation",
    slashing: "SPELL.NAMES.CurseLaceration"
  },
  "spell.life.aspect.negate": "SPELL.NAMES.CurseToxicity",
  "spell.oblivion.aspect.negate": "SPELL.NAMES.CurseNullification",
  "spell.soul.aspect.negate": "SPELL.NAMES.CurseCowardice",
  "spell.storm.aspect.negate": "SPELL.NAMES.CurseConductivity"
};

/**
 * Rebuild the component index from the current records, called again once modules have contributed their own.
 * Rebuilding mutates in place because Talent schema fields captured this object as their choices.
 */
export function initializeComponents() {
  for ( const [type, records] of Object.entries(COMPONENT_RECORDS) ) {
    const group = `SPELL.COMPONENTS.${type.capitalize()}Pl`;
    for ( const [id, c] of Object.entries(records) ) COMPONENTS[id] = {id, label: c.name, group, type};
  }
}
initializeComponents();
