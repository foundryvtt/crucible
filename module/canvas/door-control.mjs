/**
 * A DoorControl which routes door toggles by a combatant during tracked combat through the Interact action.
 * @extends {foundry.canvas.containers.DoorControl}
 */
export default class CrucibleDoorControl extends foundry.canvas.containers.DoorControl {

  /**
   * Whether the wall responsible for this control is a locked door.
   * @returns {boolean}
   */
  get isLocked() {
    return this.wall.document.isLocked;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onMouseDown(event) {
    if ( !this.#requiresAction(event) ) return super._onMouseDown(event);
    const actor = this.#identifyActor();
    if ( !actor && !game.user.isGM ) {
      event.stopPropagation();
      return ui.notifications.warn(_loc("ACTOR.WARNINGS.NoToken"));
    }
    if ( !actor ) return super._onMouseDown(event);
    if ( this.isLocked ) {
      event.stopPropagation();
      return this.wall.document.bypassLock(actor);
    }
    if ( !game.combat?.getCombatantsByActor(actor).length ) return super._onMouseDown(event);
    event.stopPropagation();
    return this.wall.document.interact(actor);
  }

  /* -------------------------------------------- */

  /**
   * Identify the actor on whose behalf the user interacts with this door.
   * @returns {CrucibleActor|null}
   */
  #identifyActor() {
    const controlled = canvas.tokens.controlled;
    if ( !game.user.isGM ) return (controlled.length === 1) ? controlled[0].actor : game.user.character;

    // A Gamemaster acts only as a controlled combatant, preferring the one whose turn it is. An exception
    // is made in the case of attempting to force/pick a locked door, in which case controlled is acceptable
    const combatants = controlled.filter(t => t.actor && game.combat?.getCombatantsByActor(t.actor).length);
    if ( !combatants.length && this.isLocked ) return (controlled.length === 1) ? controlled[0].actor : null;
    const current = combatants.find(t => t.actor === game.combat.combatant?.actor);
    return (current ?? combatants[0])?.actor ?? null;
  }

  /* -------------------------------------------- */

  /**
   * Should this click be routed through an Action rather than toggling the door directly?
   * @param {PIXI.FederatedEvent} event
   * @returns {boolean}
   */
  #requiresAction(event) {
    if ( (event.button !== 0) || !game.user.can("WALL_DOORS") || (game.paused && !game.user.isGM) ) return false;
    return !!game.combat?.started || this.isLocked;
  }
}
