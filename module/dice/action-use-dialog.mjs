import StandardCheckDialog from "./standard-check-dialog.mjs";

/**
 * Prompt the user to activate an action which may involve the rolling of a standard dice pool.
 * @extends {StandardCheckDialog}
 */
export default class ActionUseDialog extends StandardCheckDialog {
  /**
   * @param {object} options
   * @param {CrucibleAction} options.action                   The Action being performed
   * @param {CrucibleActor} options.actor                     The Actor performing the action
   * @param {CrucibleToken[]} [options.targets]               The Tokens which are targeted by the action
   * @param {boolean|Iterable<string>} [options.lockedFields]  Fields the user cannot change, or true for all lockable
   */
  constructor({action, actor, targets, lockedFields, ...options}) {
    super(options);
    this.action = action;
    this.actor = actor;
    this.targets = targets;
    this._lockedFields = new Set((lockedFields === true) ? this.constructor.LOCKABLE_FIELDS : (lockedFields || []));
    const choice = action.getValidWeaponChoices().find(c => c.item === action.usage.weapon);
    this.#weaponChoice = choice?.id ?? (action.usage.weapon?.id || "");
  }

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    classes: ["action-roll"],
    position: {
      width: 400
    },
    window: {
      minimizable: true
    },
    actions: {
      placeRegion: ActionUseDialog.#onPlaceRegion,
      planMovement: ActionUseDialog.#onPlanMovement
    },
    form: {
      closeOnSubmit: false
    }
  };

  /** @override */
  static TEMPLATE = "systems/crucible/templates/dice/action-use-dialog.hbs";

  /**
   * The configuration fields of this dialog which a caller may lock.
   * @type {string[]}
   */
  static LOCKABLE_FIELDS = ["weapon"];

  /**
   * Targets acquired from the most recently placed region for this Action.
   * @type {ActionUseTarget[]|null}
   */
  #regionTargets = null;

  /**
   * A lazy action clone used for per-frame target preview during movement planning.
   * Only set when the action has target.type === "movement". Cleared after planning ends.
   * @type {CrucibleAction|null}
   */
  #previewMovementAction = null;

  /**
   * The canvas preview object created after region placement, kept alive for the dialog's lifetime.
   * @type {RegionObject|null}
   */
  #regionPreview = null;

  /**
   * Tracks whether the dialog was submitted successfully via _onRoll.
   * Used by #clearMovementPlan to avoid cancelling planned movement on a successful submission,
   * since _onClose fires for both cancellation and submission.
   * @type {boolean}
   */
  #submitted = false;

  /**
   * The Action being performed
   * @type {CrucibleAction}
   */
  action;

  /**
   * The Actor performing the action.
   * @type {CrucibleActor}
   */
  actor;

  /**
   * The Tokens which are targeted by the action.
   * @type {CrucibleToken[]}
   */
  targets;

  /**
   * Configuration fields the user cannot change.
   * @type {Set<string>}
   * @protected
   */
  _lockedFields;

  /**
   * The current weapon choice made by the user
   * @type {string}
   */
  #weaponChoice;

  /* -------------------------------------------- */

  /** @override */
  get title() {
    return `[${this.actor.name}] ${this.action.name}`;
  }

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const targets = this.#prepareTargets(); // Before tags, since targets may change the action cost
    const tags = this._getTags();

    // Identify requirements for configuration
    const {disabled: submitDisabled, tooltip: submitTooltip} = this._canSubmit({targets});
    const noScene = this.action.requiresScene && !canvas.ready;
    const requiresRegion = this.action.requiresRegion;
    const requiresMovement = this.action.requiresMovement;
    const involvesRegion = requiresRegion || this.action.region;
    const involvesMovement = requiresMovement || this.action.movement;
    const descriptionHTML = await CONFIG.ux.TextEditor.enrichHTML(this.action.description, {relativeTo: this.action});

    // Prepare dialog rendering context
    return foundry.utils.mergeObject(context, {
      action: this.action,
      actor: this.actor,
      additionalChoices: this.#prepareAdditionalChoices(),
      descriptionHTML,
      tags,
      hasActionTags: !tags.action.empty,
      hasContextTags: !tags.context.empty,
      hasTargetTags: !["self", "none"].includes(this.action.target.type) || involvesRegion || involvesMovement,
      hasDice: this.action.usage.hasDice ?? false,
      involvesRegion,
      involvesMovement,
      requiresRegion,
      requiresMovement,
      placementDisabled: noScene,
      placementTooltip: noScene ? _loc("ACTION.WARNINGS.NoViewedScene") : "",
      tagRegion: this.action.region && !targets.length,
      tagMovement: this.action.movement,
      targets,
      submitDisabled,
      submitLabel: _loc("ACTION.UseAction"),
      submitTooltip,
      weaponChoice: this.#prepareWeaponChoice()
    });
  }

  /* -------------------------------------------- */

  /**
   * Determine whether the dialog can currently be submitted, and if not, the reason why.
   * @param {object} [context]                          Submission context
   * @param {ActionUseTarget[]} [context.targets]       Resolved targets to validate
   * @returns {{disabled: boolean, tooltip: string}}    Whether submission is blocked and the localized reason
   * @protected
   */
  _canSubmit({targets=[]}={}) {
    if ( this.action.requiresScene && !canvas.ready ) {
      return {disabled: true, tooltip: _loc("ACTION.WARNINGS.NoViewedScene")};
    }
    const invalid = targets.some(t => t.error) || ((this.action.target.type === "single") && !targets.length);
    if ( invalid ) return {disabled: true, tooltip: _loc("ACTION.WARNINGS.InvalidTargetsGeneric")};

    // Restrict action affordability by disabling submission
    if ( this.action.cost.action > this.actor.resources.action.value ) {
      return {disabled: true, tooltip: _loc("ACTION.WARNINGS.CannotAffordCost", {
        name: this.actor.name, resource: SYSTEM.RESOURCES.action.label, action: this.action.name})};
    }
    return {disabled: false, tooltip: ""};
  }

  /* -------------------------------------------- */

  /**
   * Rebuild the previewed roll from the current state of the Action, carrying over the boons and banes which the
   * user added by hand. A fresh roll is constructed rather than re-initialized because {@link StandardCheck#initialize}
   * merges, and so cannot drop a boon which the Action no longer offers.
   */
  #rebuildRoll() {
    const {boons={}, banes={}} = this.roll?.data ?? {};
    this.roll = crucible.api.dice.StandardCheck.fromAction(this.action);
    const special = {};
    if ( boons.special ) special.boons = {special: boons.special};
    if ( banes.special ) special.banes = {special: banes.special};
    if ( !foundry.utils.isEmpty(special) ) this.roll.initialize(special);
  }

  /* -------------------------------------------- */

  /**
   * Prepare the field and value for choosing which weapon to use if the action supports weapon choice.
   * @returns {{field: StringField, value: string, disabled: boolean}|null}
   */
  #prepareWeaponChoice() {
    if ( !this.action.allowWeaponChoice ) return null;
    const choices = this.action.getValidWeaponChoices();
    if ( choices.length <= 1 ) return null;

    // Every VALID weapon is selectable, even if UNAVAILABLE. The player can select it and see the reason.
    const weapon = new foundry.data.fields.StringField({blank: true, required: true, choices,
      label: _loc("ACTION.ChooseWeaponLabel"), hint: _loc("ACTION.ChooseWeaponHint")});
    weapon.name = "weapon";
    return {field: weapon, value: this.#weaponChoice, disabled: this._lockedFields.has("weapon")};
  }

  /* -------------------------------------------- */

  /**
   * Prepare the field and value for each additional choice dropdown (if any) provided via action hooks.
   * @returns {{field: StringField, value: string}[]}
   */
  #prepareAdditionalChoices() {
    return this.action.usage.additionalChoices.map(c => {
      const field = new foundry.data.fields.StringField({
        blank: false, required: true, choices: c.choices,
        label: _loc(c.label), hint: _loc(c.hint)
      });
      field.name = c.name;
      return {field, value: c.value};
    });
  }

  /* -------------------------------------------- */

  /**
   * Prepare the list of targets for rendering in the action use dialog.
   * @returns {ActionUseTarget[]}
   */
  #prepareTargets() {
    if ( this.action.usage.summons?.length ) {
      return this.action.usage.summons.map(({actorUuid}) => ({
        uuid: actorUuid,
        name: fromUuidSync(actorUuid)?.name ?? "Unknown" // Shouldn't be possible, but just in case
      }));
    }
    const targetMap = this.#regionTargets ?? this.action.acquireTargets({strict: false});
    const targets = Array.from(targetMap.values());
    for ( const t of targets ) {
      t.cssClass = t.error ? "unmet" : "";
      t.tooltip = t.error ?? null;
      t.hidden = t.token?.isVisible === false;
    }
    return targets;
  }

  /* -------------------------------------------- */

  /**
   * Get the tags that apply to this dialog.
   * @returns {ActionTags}
   * @protected
   */
  _getTags() {
    return this.action.getTags();
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);

    // Allow the action icon to be dragged to the hotbar to create a Macro for the configured action
    const icon = this.element.querySelector("img.action-drag");
    if ( icon ) icon.addEventListener("dragstart", this.#onDragStart.bind(this));

    if ( !context.requiresRegion || !canvas.ready ) return;
    const regionConfig = SYSTEM.ACTION.TARGET_TYPES[this.action.target.type]?.region;
    if ( !regionConfig ) return;
    const autoPlace = (regionConfig.anchor === "self") && (["emanation", "circle"].includes(regionConfig.shape));
    if ( autoPlace ) await ActionUseDialog.#onPlaceRegion.call(this);
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  /**
   * Package the configured action into drag data when its icon is dragged toward the hotbar.
   * @param {DragEvent} event
   */
  #onDragStart(event) {
    event.dataTransfer.setData("text/plain", JSON.stringify(this.action.toMacroDragData()));
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    if ( event.target.name === "weapon" ) {
      this.#weaponChoice = this.action.usage.weaponChoice = event.target.value; // Lock explicit choice
      this.action.reset();
      this.action._configureFlanking(); // A different weapon choice may change flanking eligibility
      this.#rebuildRoll();
      this.render();
    }
    const additionalChoice = this.action.usage.additionalChoices.find(c => c.name === event.target.name);
    if ( additionalChoice ) {
      additionalChoice.value = event.target.value;
      this.action.reset();
      this.#rebuildRoll();
      this.render();
    }
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onSubmit(target, event) {
    if ( this.action.requiresScene && !canvas.ready ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      ui.notifications.warn(_loc("ACTION.WARNINGS.NoViewedScene"));
      return;
    }
    if ( this.action.requiresRegion || this.action.requiresMovement ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if ( this.action.requiresRegion ) {
        await ActionUseDialog.#onPlaceRegion.call(this);
        if ( !this.#regionPreview ) return;
      }
      if ( this.action.requiresMovement ) {
        await ActionUseDialog.#onPlanMovement.call(this);
        if ( !this.action.movement ) return;
      }

      // If targets are invalid following this selection, don't proceed with submission
      try {
        this.action.acquireTargets({strict: true});
      } catch(err) {
        ui.notifications.warn(err);
        return;
      }
    }
    await super._onSubmit(target, event);
    this.close({submitted: true});
  }

  /* -------------------------------------------- */

  /**
   * Resolve dialog submission to enact a Roll.
   * @param {Event} _event
   * @param {HTMLButtonElement} _button
   * @param {Dialog} _dialog
   * @returns {StandardCheck}
   * @protected
   */
  _onRoll(_event, _button, _dialog) {
    this.#submitted = true;
    this.action.usage.messageMode = this.messageMode;
    if ( "special" in this.roll.data.boons ) this.action.usage.boons.special = this.roll.data.boons.special;
    if ( "special" in this.roll.data.banes ) this.action.usage.banes.special = this.roll.data.banes.special;
    return this.action;
  }

  /* -------------------------------------------- */
  /*  Target Management                           */
  /* -------------------------------------------- */

  /**
   * Respond when the set of User Targets changes by re-rendering currently visible action use apps.
   */
  static debounceChangeTarget = foundry.utils.debounce(() => {
    for ( const app of foundry.applications.instances.values() ) {
      if ( app instanceof ActionUseDialog ) app.render();
    }
  }, 20);

  /* -------------------------------------------- */
  /*  Region Management                           */
  /* -------------------------------------------- */

  /**
   * Handle left-click events to begin the region targeting workflow.
   * @this {ActionUseDialog}
   * @param {Event} event
   * @returns {Promise<void>}
   */
  static async #onPlaceRegion(event) {
    if ( !canvas.ready ) return;
    this.#clearRegionPreview();
    const {range, token, target} = this.action;
    const targetConfig = SYSTEM.ACTION.TARGET_TYPES[target.type];
    if ( !targetConfig.region ) return;
    const regionConfig = targetConfig?.region;

    // Resolve the size of the first summon if applicable, preferring an explicit token-data size override
    if ( (target.type === "summon") && this.action.usage.summons.length ) {
      const summon = this.action.usage.summons[0];
      const summonActor = await fromUuid(summon.actorUuid);
      if ( summonActor ) target.size = summon.tokenData?.width ?? summonActor.size;
    }

    // Build initial region document data
    const origin = token?.getCenterPoint(token._source) ?? canvas.dimensions.sceneRect.center;
    const regionData = this.#getRegionData(origin, token, range, target, targetConfig);
    const autoPlace = (regionConfig.anchor === "self") && (["emanation", "circle"].includes(regionConfig.shape));

    // Placed regions rest upon the surface beneath them unless the action specifies its own elevation
    const restOnSurface = !!token && (regionConfig.anchor === "vertex") && (target.type !== "wall")
      && !this.action.usage.region.elevation;
    const casterSpan = {...regionData.elevation};

    // Clear existing targets before placement begins
    canvas.tokens.setTargets([]);

    // Create a lazy clone of the action for use during preview target acquisition
    const previewAction = this.action.clone({}, {lazy: true});

    // Build what will be the onChange callback - fires after each position update with fresh constraints
    const setNewTargets = ({action=previewAction, document}) => {
      Object.defineProperty(action, "region", {value: document, configurable: true});
      this.#regionTargets = action.acquireTargets({strict: false});
      const newTargets = this.#regionTargets.size ? Array.from(this.#regionTargets.values()).map(t => t.token.id) : [];
      canvas.tokens.setTargets(newTargets);
    };
    let region;
    if ( autoPlace ) region = new CONFIG.Region.documentClass(regionData, {parent: canvas.scene});
    else {
      // Minimize open windows
      const minimizedWindows = [];
      for ( const app of foundry.applications.instances.values() ) {
        if ( !app.minimized && !app.window.windowId ) minimizedWindows.push(app);
      }
      await Promise.allSettled(minimizedWindows.map(app => app.minimize()));

      // Build the onMove callback
      const onMove = ({shape, position, document, snap}) => {
        switch (regionConfig.anchor) {
          case "self": // Lock position and rotate based on mouse position
            if ( regionConfig.directionDelta ) {
              const rawAngle = Math.toDegrees(Math.atan2(position.y - origin.y, position.x - origin.x));
              const snappedAngle = rawAngle.toNearest(regionConfig.directionDelta);
              shape.updateSource({rotation: snappedAngle});
            }
            return false; // Prevent core handling
          case "vertex": {

            // For summon specifically, enforce base-to-base range excluding caster overlap
            if ( (target.type === "summon") && token ) {
              const summonPos = {x: position.x, y: position.y, width: target.size, height: target.size,
                depth: target.size, elevation: token._source.elevation ?? 0};
              const placement = crucible.api.canvas.grid.clampSummonPlacement(token, summonPos,
                range.maximum ?? 0, {snap});
              Object.assign(position, placement);
              shape.move(position, {snap: false});
              if ( restOnSurface ) this.#restOnSurface(document, shape, {origin, token, casterSpan});
              return false;
            }

            // For other vertex types measure maximum distance origin -> target
            const maxDistance = range.maximum ?? 0;
            if ( maxDistance === 0 ) Object.assign(position, origin);
            else {
              origin.elevation ??= 0;
              const elevation = Math.clamp(origin.elevation, document.elevation.bottom, document.elevation.top);
              const d = canvas.grid.measurePath([origin, {elevation, ...position}]).distance;
              if ( d > maxDistance ) {
                const rawAngle = Math.toDegrees(Math.atan2(position.y - origin.y, position.x - origin.x));
                Object.assign(position, canvas.grid.getTranslatedPoint(origin, rawAngle, maxDistance));
              }
            }
            // Enforce vertex snapping
            if ( snap ) {
              Object.assign(position, canvas.grid.getSnappedPoint(position, {mode: CONST.GRID_SNAPPING_MODES.VERTEX}));
            }
            shape.move(position, {snap: false});
            if ( restOnSurface ) this.#restOnSurface(document, shape, {origin, token, casterSpan});
            return false; // Bypass core default snapping
          }
        }
      };

      // Place the region and record its created data
      region = await canvas.regions.placeRegion(regionData, {create: false, onMove, onChange: setNewTargets});
      await Promise.allSettled(minimizedWindows.map(app => app.maximize()));
    }

    // Handle user workflow cancellation
    if ( !region ) {
      this.#regionTargets = null;
      canvas.tokens.setTargets([]);
      return;
    }

    // Acquire targets for the final region
    region.updateShapeConstraints();
    setNewTargets({action: this.action, document: region});

    // Rebuilt after acquisition so the preview reflects the flanking afforded by the placed region
    this.#rebuildRoll();

    // If the placement produces an invalid target, discard the region and require the user to place again
    const invalidRegion = this.#regionTargets && Array.from(this.#regionTargets.values()).find(t => t.error);
    if ( invalidRegion ) {
      ui.notifications.warn(invalidRegion.error);
      delete this.action.region;
      this.action.acquireTargets({strict: false}); // Discarding the region discards the targets it covered
      this.#regionTargets = null;
      this.#rebuildRoll();
      canvas.tokens.setTargets([]);
      await this.render();
      return;
    }

    // Keep the placed region visible as a canvas preview for the remainder of the dialog
    this.#regionPreview = new foundry.canvas.placeables.Region(region);
    this.#regionPreview._previewType = "creation";
    canvas.regions.addChild(this.#regionPreview);
    // noinspection ES6MissingAwait
    this.#regionPreview.draw();

    // Re-render the dialog
    this.render();
  }

  /* -------------------------------------------- */

  /**
   * Find the surface which supports a placed region, reaching other levels only downward along an open path.
   * @param {Point[]} points                  Test points which the surface must contain
   * @param {Point} center                    The center of the placed region
   * @param {object} context
   * @param {CrucibleToken} context.token     The acting token
   * @param {number} context.coverage         The fraction of test points which the surface must contain
   * @returns {{elevation: number, region: RegionDocument|null, level: Level|null}|null}
   */
  #findPlacementSurface(points, center, {token, coverage}) {
    const scene = canvas.scene;
    const casterLevel = scene.levels.get(token.level);
    if ( !casterLevel ) return null;

    // Without surfaces the floor of every level is solid, so only the caster's own level can be reached
    if ( !scene.usesSurfaces ) return {elevation: casterLevel.elevation.base, region: null, level: casterLevel};

    // Search downward from the top of the viewed level, a finite top belonging to the level above
    const viewed = canvas.level ?? casterLevel;
    const {top} = viewed.elevation;
    const surface = scene.findSupportingSurface(points, {elevation: top, level: viewed.id, coverage,
      inclusive: !Number.isFinite(top)});
    if ( !surface?.level || (surface.level === casterLevel) ) return surface;

    // A surface upon another level must lie below the caster, unobstructed by any surface in between
    if ( surface.elevation > token._source.elevation ) return null;
    const origin = token.getMovementOrigin(token._source);
    const destination = {...center, elevation: surface.elevation};
    const levels = [casterLevel, surface.level];
    const blocked = levels.some(level => scene.testSurfaceCollision(origin, destination, {level}));
    return blocked ? null : surface;
  }

  /* -------------------------------------------- */

  /**
   * Build the initial RegionDocument data for a placement workflow.
   * @param {Point} origin                     The origin point in canvas pixels
   * @param {CrucibleToken} token              The token performing the action
   * @param {ActionRange} range                The action's range configuration
   * @param {ActionTarget} target              The action's target configuration
   * @param {ActionTargetType} targetConfig    The region config for this target type
   * @returns {Partial<RegionData>}            RegionDocument data with a single shape
   */
  #getRegionData(origin, token, range, target, targetConfig) {
    const regionConfig = targetConfig.region;
    const d = canvas.dimensions.distancePixels;

    // Determine relevant ranges
    const maxRange = range.maximum ?? 0;
    const baseRange = target.size ? target.size : maxRange;
    const addRange = regionConfig.addSize ? (this.actor.size / 2) : 0;

    // Get token data, or place a tokenless caster's region on the viewed Level
    const level = token?.level ?? canvas.level.id;
    const tokenElevation = token?._source.elevation ?? 0;
    const tokenDepth = token?._source.depth ?? 0;
    const {bottom=tokenElevation, top=tokenElevation + tokenDepth} = this.action.usage.region.elevation ?? {};
    const elevation = {bottom, top};
    const attachment = {};

    // Common configurations based on the shape
    let shape;
    switch ( regionConfig.shape ) {
      case "circle":
        shape = {
          type: "circle",
          x: origin.x,
          y: origin.y,
          radius: (baseRange + addRange) * d
        };
        elevation.bottom -= baseRange;
        elevation.top += baseRange;
        break;
      case "cone":
        shape = {
          type: "cone",
          x: origin.x,
          y: origin.y,
          radius: (baseRange + addRange) * d,
          angle: regionConfig.angle ?? 60,
          rotation: 0,
          curvature: (regionConfig.angle ?? 60) <= 90 ? "flat" : "round"
        };
        break;
      case "emanation":
        if ( !token ) {
          const warn = _loc("ACTION.WARNINGS.AuraNoToken");
          ui.notifications.warn(warn);
          throw new Error(warn);
        }
        shape = {
          type: "emanation",
          x: origin.x,
          y: origin.y,
          radius: (baseRange + addRange) * d,
          base: {type: "token", x: token.x, y: token.y, width: token.width, height: token.height, shape: token.shape}
        };
        break;
      case "line":
        shape = {
          type: "line",
          x: origin.x,
          y: origin.y,
          length: (maxRange + addRange) * d,
          width: (regionConfig.width ?? 1) * d,
          rotation: 0
        };
        break;
      case "rectangle":
        const size = regionConfig.width ?? 1;
        shape = {
          type: "rectangle",
          x: origin.x,
          y: origin.y,
          width: size * d,
          height: maxRange * d,
          anchorX: 0.5,
          anchorY: 0.5,
          rotation: 0
        };
        elevation.top = elevation.bottom + size;
        break;
      default:
        throw new Error(`Unsupported region shape "${regionConfig.shape}" for action ${this.action.id}`);
    }

    // Custom configurations based on the target type
    switch ( target.type ) {
      case "aura":
        attachment.token = token.id;
        break;
      case "summon":
        const size = (target.size ?? regionConfig.size ?? 1);
        shape.height = shape.width = size * d;
        shape.anchorX = shape.anchorY = 0;
        elevation.top = elevation.bottom + size;
        break;
      case "pulse":
        elevation.bottom -= baseRange;
        elevation.top += baseRange;
        break;
      case "ray":
        if ( target.size ) shape.width = target.size * d;
        break;
      case "wall":
        shape.length = baseRange * d;
        elevation.top = elevation.bottom = null; // Span the full level
        break;
    }

    // Return the RegionData
    return {
      name: this.action.name,
      color: this.action.usage.region.color ?? game.user.color,
      displayMeasurements: true,
      restriction: {enabled: this.action.usage.region.wallRestriction ?? true, type: "move"},
      elevation,
      levels: [level],
      shapes: [shape],
      attachment
    };
  }

  /* -------------------------------------------- */

  /**
   * Rest a placed region upon the supporting surface beneath it, if one is within range.
   * @param {RegionDocument} document                  The region being placed
   * @param {BaseShapeData} shape                       The placed shape, already moved to its final position
   * @param {object} context
   * @param {ElevatedPoint} context.origin              The center of the acting token
   * @param {CrucibleToken} context.token               The acting token
   * @param {{bottom: number, top: number}} context.casterSpan   The caster-relative elevation span
   */
  #restOnSurface(document, shape, {origin, token, casterSpan}) {
    const {range, target} = this.action;
    const d = canvas.dimensions.distancePixels;
    const isSummon = target.type === "summon";

    // Test the center of a blast, or the footprint of a summon
    let height;
    let center;
    let points;
    if ( isSummon ) {
      height = target.size;
      const s = target.size * d;
      const f = [0.25, 0.5, 0.75];
      center = {x: shape.x + (s / 2), y: shape.y + (s / 2)};
      points = f.flatMap(fx => f.map(fy => ({x: shape.x + (fx * s), y: shape.y + (fy * s)})));
    }
    else {
      height = shape.radius / d;
      center = {x: shape.x, y: shape.y};
      points = [center];
    }
    const surface = this.#findPlacementSurface(points, center, {token, coverage: isSummon ? 0.75 : 1});

    // Rest upon a surface which is within range, otherwise revert to the caster-relative span
    let elevation = casterSpan;
    let targetLevel = null;
    if ( surface ) {
      const span = {bottom: surface.elevation, top: surface.elevation + height};
      const distance = isSummon
        ? crucible.api.canvas.grid.getLinearRange(token, {x: shape.x, y: shape.y, width: target.size,
          height: target.size, depth: target.size, elevation: span.bottom})
        : canvas.grid.measurePath([origin, {x: shape.x, y: shape.y,
          elevation: Math.clamp(origin.elevation ?? 0, span.bottom, span.top)}]).distance;
      if ( distance <= (range.maximum ?? 0) ) {
        elevation = span;

        // The region stays within the caster's level to remain wall-constrained, so record the surface's level
        if ( surface.level && (surface.level.id !== token.level) ) targetLevel = surface.level.id;
      }
    }
    document.updateSource({elevation, flags: {crucible: {targetLevel}}});
  }

  /* -------------------------------------------- */

  /**
   * Expose an internal method that subclasses can use to clear a target region.
   * @internal
   */
  _clearTargetRegion() {
    this.#clearRegionPreview();
    if ( this.#regionTargets && canvas.ready ) canvas.tokens.setTargets([]);
    this.#regionTargets = null;
    Object.defineProperty(this.action, "region", {value: null, configurable: true});
  }

  /* -------------------------------------------- */

  /**
   * Destroy the current canvas region preview, if one exists.
   */
  #clearRegionPreview() {
    this.#regionPreview?.destroy({children: true});
    this.#regionPreview = null;
  }

  /* -------------------------------------------- */
  /*  Movement Planning                           */
  /* -------------------------------------------- */

  /**
   * Get the active movement planning dialog for the given token, if any.
   * Returns non-null only while the movement drag is in flight (not after the plan is confirmed).
   * @param {CrucibleToken|string} token    The token document or its ID
   * @returns {ActionUseDialog|null}
   */
  static getActiveMovementPlan(token) {
    const id = typeof token === "string" ? token : token.id;
    if ( canvas.tokens._movementPlanningContext?.object?.document?.id !== id ) return null;
    for ( const app of foundry.applications.instances.values() ) {
      if ( (app instanceof ActionUseDialog) && (app.action.token?.id === id) ) return app;
    }
    return null;
  }

  /* -------------------------------------------- */

  /**
   * Handle left-click events to begin the movement planning workflow.
   * @this {ActionUseDialog}
   * @param {PointerEvent} _event
   * @returns {Promise<void>}
   */
  static async #onPlanMovement(_event) {
    if ( !canvas.ready ) return;
    const {token, target, usage} = this.action;
    const movementUsage = usage.movement;

    // Minimize open windows
    const minimizedWindows = [];
    for ( const app of foundry.applications.instances.values() ) {
      if ( !app.minimized && !app.window.windowId ) minimizedWindows.push(app);
    }
    await Promise.allSettled(minimizedWindows.map(app => app.minimize()));

    // Initialize real-time target preview for movement-type actions
    if ( target.type === "movement" ) {
      canvas.tokens.setTargets([]);
      this.#previewMovementAction = this.action.clone({}, {lazy: true});
    }

    // Await the user designating a movement plan, including crucible-specific movement constraint options. A collision
    // predicate cannot be serialized through constrainOptions, so it is stashed on the token for the planning session
    // and ALSO baked into a static excludeTokens id list, which (unlike the predicate) survives to the execution phase.
    token.object._movementExcludeTest = movementUsage.excludeTokenTest ?? null;
    let excludeTokens = movementUsage.excludeTokens;
    if ( movementUsage.excludeTokenTest ) {
      const tested = canvas.tokens.placeables.filter(t => t.actor && movementUsage.excludeTokenTest(t)).map(t => t.id);
      excludeTokens = excludeTokens ? [...excludeTokens, ...tested] : tested;
    }
    let plan;
    try {
      plan = await token.object.planMovement({
        allowedActions: movementUsage.action ? [movementUsage.action] : null,
        // Constrain by raw distance, not cost: a movement action's range is authored in feet, so cost multipliers
        // (e.g. jump's 2x) must not shrink the reachable distance. Cost still feeds the action's AP cost.
        minDistance: this.action.range?.minimum ?? undefined,
        maxDistance: this.action.range?.maximum ?? undefined,
        direct: movementUsage.direct ?? true,
        constrainOptions: {
          ...(movementUsage.constrainOptions ?? {}),
          crucible: {
            excludeTokens,
            movementStrength: movementUsage.strength
          }
        },
        measureOptions: movementUsage.measureOptions ?? {}
      });
    } finally {
      token.object._movementExcludeTest = null;
    }
    this.#previewMovementAction = null;

    // Restore minimized windows
    await Promise.allSettled(minimizedWindows.map(app => app.maximize()));

    // Handle user cancellation
    if ( !plan ) {
      canvas.tokens.setTargets([]);
      await this.render();
      return;
    }

    // Measure the cost of the planned path, then store the movement on the action
    const {cost} = token.object.measureMovementPath([plan.origin, ...plan.waypoints], movementUsage.measureOptions);
    const movement = {id: plan.id, origin: plan.origin, waypoints: plan.waypoints, cost, plan};
    Object.defineProperty(this.action, "movement", {value: movement, configurable: true});
    this.action.prepare();

    // Acquire targets from the planned movement path and highlight on canvas
    this.action.acquireTargets({strict: false});

    // Built after acquisition so the preview reflects the flanking afforded at the planned destination
    this.#rebuildRoll();

    // If the planned path produces an invalid target, discard the plan and require the user to plan again
    const invalid = Array.from(this.action.targets.values()).find(t => t.error);
    if ( invalid ) {
      ui.notifications.warn(invalid.error);
      delete this.action.movement;
      this.action.prepare();
      this.action.acquireTargets({strict: false}); // Discarding the plan discards the targets it reached
      this.#rebuildRoll();
      canvas.tokens.setTargets([]);
      await this.render();
      return;
    }
    const targetTokenIds = Array.from(this.action.targets.values()).map(t => t.token?.id).filter(Boolean);
    canvas.tokens.setTargets(targetTokenIds);
    await this.render();
  }

  /* -------------------------------------------- */

  /**
   * Handle per-frame movement preview updates during the movement planning workflow.
   * Called by CrucibleTokenObject#_refreshRuler when this dialog has an active movement plan.
   * Simulate target acquisition based on the planned movement.
   * @param {object|undefined} plannedMovement    Current _plannedMovement for the user
   * @internal
   */
  _onPreviewMovement(plannedMovement) {
    if ( !this.#previewMovementAction || !canvas.ready ) return;
    if ( !plannedMovement?.foundPath?.length ) {
      canvas.tokens.setTargets([]);
      return;
    }
    const foundPath = plannedMovement.foundPath;
    const previewMovement = {origin: foundPath[0], waypoints: foundPath.slice(1)};
    Object.defineProperty(this.#previewMovementAction, "movement", {value: previewMovement, configurable: true});
    this.#previewMovementAction.acquireTargets({strict: false});
    const targetTokens = Array.from(this.#previewMovementAction.targets.values());
    canvas.tokens.setTargets(targetTokens.map(t => t.token?.id).filter(Boolean));
  }

  /* -------------------------------------------- */

  /**
   * Clear any in-progress movement plan, cancelling a planned token movement if one exists.
   */
  #clearMovementPlan() {
    this.#previewMovementAction = null;
    if ( this.#submitted ) return;
    const token = this.action.token;

    // Cancel any already-confirmed movement stored on this action
    if ( this.action.movement ) {
      token?.stopMovement();
      Object.defineProperty(this.action, "movement", {value: null, configurable: true});
    }

    // Canvas-side cleanup is only valid while a Scene is active
    if ( !canvas.ready ) return;
    if ( canvas.tokens._movementPlanningContext?.object?.document === token ) {
      canvas.tokens._cancelMovementPlanning();
    }
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onClose(options) {
    this.#clearMovementPlan();
    this.#clearRegionPreview();
    this.action.usage.weaponChoice = null;
    super._onClose(options);
  }
}
