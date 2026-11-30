import CrucibleAction from "../models/action.mjs";

export default class CrucibleWall extends foundry.documents.WallDocument {

  /**
   * The maximum separation in feet between a token's border and a door it may interact with.
   * @type {number}
   */
  static #DOOR_INTERACTION_RANGE = 1;

  /* -------------------------------------------- */

  /**
   * The fields which can edit the force & pick difficulties of a door-type Wall document.
   * @type {foundry.data.fields.SchemaField}
   */
  static get doorSchema() {
    return CrucibleWall.#getDoorSchema();
  }

  static #doorSchema;

  /**
   * The default DCs for methods of unlocking a door.
   * @type {Record<string, number>}
   */
  static #DEFAULT_UNLOCK_DCS = {
    force: 15,
    pick: 15
  };

  /* -------------------------------------------- */

  /**
   * Get the fields which edit the force & pick difficulties of a door-type Wall document, localized on first use.
   * @returns {foundry.data.fields.SchemaField}
   */
  static #getDoorSchema() {
    if ( CrucibleWall.#doorSchema ) return CrucibleWall.#doorSchema;
    const {SchemaField, NumberField} = foundry.data.fields;
    const schema = new SchemaField({
      force: new NumberField({required: true, integer: true, min: 0, initial: CrucibleWall.#DEFAULT_UNLOCK_DCS.force}),
      pick: new NumberField({required: true, integer: true, min: 0, initial: CrucibleWall.#DEFAULT_UNLOCK_DCS.pick})
    });
    foundry.helpers.Localization.localizeSchema(schema, ["WALL"]);
    return CrucibleWall.#doorSchema = schema;
  }

  /* -------------------------------------------- */

  /**
   * The DCs for each method for unlocking this wall, if it were a door.
   * @returns {Record<string, number>}
   */
  get unlockDCs() {
    return {
      force: this.getFlag("crucible", "force") ?? CrucibleWall.#DEFAULT_UNLOCK_DCS.force,
      pick: this.getFlag("crucible", "pick") ?? CrucibleWall.#DEFAULT_UNLOCK_DCS.pick
    };
  }

  /* -------------------------------------------- */

  /**
   * Whether this wall is a locked door.
   * @returns {boolean}
   */
  get isLocked() {
    return this.ds === CONST.WALL_DOOR_STATES.LOCKED;
  }

  /* -------------------------------------------- */

  /**
   * Measure the separation in feet between a token's border and the nearest point of this door.
   * @param {CrucibleTokenObject} token
   * @returns {number}
   */
  #measureDistance(token) {
    const r = token.bounds;
    const [x0, y0, x1, y1] = this.c;
    const a = {x: x0, y: y0};
    const b = {x: x1, y: y1};
    if ( r.lineSegmentIntersects(a, b, {inside: true}) ) return 0;
    let d = Infinity;
    const {left, right, top, bottom} = r;
    for ( const c of [{x: left, y: top}, {x: right, y: top}, {x: right, y: bottom}, {x: left, y: bottom}] ) {
      const p = foundry.utils.closestPointToSegment(c, a, b);
      d = Math.min(d, Math.hypot(p.x - c.x, p.y - c.y));
    }
    for ( const p of [a, b] ) {
      d = Math.min(d, Math.hypot(p.x - Math.clamp(p.x, r.left, r.right), p.y - Math.clamp(p.y, r.top, r.bottom)));
    }
    return d / (canvas.grid.size / canvas.grid.distance);
  }

  /* -------------------------------------------- */

  /**
   * Return whether the provided token placeable is within interaction range of this wall document.
   * @param {CrucibleTokenObject} token
   * @returns {boolean}
   */
  tokenInRange(token) {
    if ( !token ) return false;
    return this.#measureDistance(token) <= CrucibleWall.#DOOR_INTERACTION_RANGE;
  }

  /* -------------------------------------------- */

  /**
   * Use the Interact action to toggle this door's open state during combat.
   * @param {CrucibleActor} actor
   * @returns {Promise<void>}
   */
  async interact(actor) {
    const interact = actor.actions.interact;
    if ( game.combat.combatant?.actor !== actor ) {
      ui.notifications.warn(_loc("ACTION.WARNINGS.NotYourTurn", {action: interact.name}));
      return;
    }
    const token = canvas.tokens.controlled.find(t => t.actor === actor) ?? actor.getActiveTokens()[0];
    if ( !this.tokenInRange(token) ) {
      ui.notifications.warn(_loc("ACTION.WARNINGS.InteractRange"));
      return;
    }

    // Record the door change as the interaction applied when the action is confirmed
    const {OPEN, CLOSED} = CONST.WALL_DOOR_STATES;
    const prior = this.ds;
    const ds = (prior === OPEN) ? CLOSED : OPEN;
    const label = _loc(`ACTION.DEFAULT_ACTIONS.Interact.${(ds === OPEN) ? "OpenDoor" : "CloseDoor"}`);
    const interaction = {uuid: this.uuid, changes: {ds}, prior: {ds: prior}};
    const action = interact.clone({name: `${interact._source.name} (${label})`}, {metadata: {interaction}});
    await action.use({dialog: false});
  }

  /* -------------------------------------------- */

  /**
   * Use the Bypass Lock action to attempt to toggle this door's lock state.
   * @param {CrucibleActor} actor
   * @returns {Promise<void>}
   */
  async bypassLock(actor) {
    const action = new CrucibleAction({
      id: "bypassLock",
      name: _loc("ACTION.DEFAULT_ACTIONS.BypassLock.Name"),
      img: "icons/sundries/misc/lock-open-yellow.webp",
      description: _loc("ACTION.DEFAULT_ACTIONS.BypassLock.Description"),
      cost: {action: 2},
      target: {type: "self", scope: 1}
    }, {actor, metadata: {interaction: {uuid: this.uuid}}});
    await action.use();
  }
}
