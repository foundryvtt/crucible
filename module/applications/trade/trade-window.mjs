/**
 * @import {ApplicationConfiguration} from "@client/applications/_types.mjs";
 * @import CrucibleActor from "../../documents/actor.mjs";
 * @import CrucibleItem from "../../documents/item.mjs";
 * @import CrucibleTradeMessage, {TradeItemLine} from "../../models/message-trade.mjs";
 */
import {CrucibleCurrencyField} from "../../models/fields.mjs";

const {ApplicationV2, DialogV2, HandlebarsApplicationMixin} = foundry.applications.api;

/**
 * A window in which trader actors and a target actor exchange items and currency through a trade ChatMessage.
 * Every change is requested of the active Gamemaster, and the window re-renders when the message updates.
 */
export default class CrucibleTradeWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {{message: ChatMessage} & Partial<ApplicationConfiguration>} options  The trade message to display, and
   *   other Application configuration options
   */
  constructor({message, ...options}) {
    const isBarter = message.system.isBarter;
    const size = CrucibleTradeWindow.#SIZES[isBarter ? "barter" : "direct"];
    super({...options, id: `trade-${message.id}`, position: {...size, ...options.position}});
    this.#message = message;
    this.#isBarter = isBarter;
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["crucible", "trade"],
    window: {
      title: "TRADE.Title",
      icon: "fa-solid fa-scale-balanced",
      resizable: true
    },
    form: {
      handler: CrucibleTradeWindow.#onSubmit,
      submitOnChange: true,
      closeOnSubmit: false
    },
    actions: {
      addParty: CrucibleTradeWindow.#onAddParty,
      balance: CrucibleTradeWindow.#onBalance,
      cancelTrade: CrucibleTradeWindow.#onCancelTrade,
      configureTrader: CrucibleTradeWindow.#onConfigureTrader,
      confirm: CrucibleTradeWindow.#onConfirm,
      editCurrency: CrucibleTradeWindow.#onEditCurrency,
      expandRoll: CrucibleTradeWindow.#onExpandRoll,
      purchase: CrucibleTradeWindow.#onPurchase,
      removeActor: CrucibleTradeWindow.#onRemoveActor,
      removeLine: CrucibleTradeWindow.#onRemoveLine,
      resetTrade: CrucibleTradeWindow.#onResetTrade,
      restock: CrucibleTradeWindow.#onRestock,
      rollCheck: CrucibleTradeWindow.#onRollCheck,
      selectTrader: CrucibleTradeWindow.#onSelectTrader,
      toggleMode: CrucibleTradeWindow.#onToggleMode,
      viewActor: CrucibleTradeWindow.#onViewActor,
      viewWare: CrucibleTradeWindow.#onViewWare
    }
  };

  /** @override */
  static PARTS = {
    trade: {
      template: "systems/crucible/templates/trade/trade-window.hbs",
      scrollable: [".trade-ledger", ".wares-list", ".trade-checks .dice-rolls"]
    }
  };

  /**
   * The field which renders every amount of currency in the window.
   * @type {CrucibleCurrencyField}
   */
  static #CURRENCY_FIELD = new CrucibleCurrencyField();

  /**
   * The default window size of each trade mode, which the application constrains to the viewport.
   * @type {Record<"barter"|"direct", {width: number, height: number}>}
   */
  static #SIZES = {
    barter: {width: 1200, height: 1000},
    direct: {width: 480, height: 640}
  };

  /**
   * The item types whose wares this user has collapsed, preserved across renders.
   * @type {Set<string>}
   */
  #collapsedWares = new Set();

  /**
   * The seed of the target's stock once this window has generated it, showing a spinner until then.
   * @type {number|null|undefined}
   */
  #stockSeed;

  /**
   * The seed of the target's stock which this window has scheduled to generate.
   * @type {number|null|undefined}
   */
  #stockScheduled;

  /**
   * Whether the trade was a barter trade when last rendered, to resize the window when its mode changes.
   * @type {boolean}
   */
  #isBarter;

  /**
   * The ids of actors whose changes re-render this window.
   * @type {Set<string>}
   */
  #registeredActors = new Set();

  /**
   * The trader which this user is acting as, if any.
   * @type {string|null}
   */
  get selectedTrader() {
    if ( this.trade.traders.has(this.#selectedTrader) ) return this.#selectedTrader;
    return [...this.trade.traders].find(id => game.actors.get(id)?.isOwner) ?? null;
  }

  #selectedTrader = null;

  /**
   * The trade ChatMessage displayed by this window.
   * @type {ChatMessage}
   */
  get message() {
    return this.#message;
  }

  #message;

  /**
   * The trade displayed by this window.
   * @type {CrucibleTradeMessage}
   */
  get trade() {
    return this.#message.system;
  }

  /* -------------------------------------------- */

  /**
   * Join a trade by displaying the window of its message, reusing one already rendered.
   * @param {ChatMessage} message                 The trade message
   * @returns {Promise<CrucibleTradeWindow>}
   */
  static join(message) {
    const app = foundry.applications.instances.get(`trade-${message.id}`) ?? new this({message});
    return app.render({force: true});
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const trade = this.trade;
    this.#registerActors();
    const traders = [...trade.traders];
    const isBarter = trade.isBarter;
    const target = game.actors.get(trade.target);
    const wares = (isBarter && target) ? this.#prepareWares(target) : null;
    return Object.assign(context, {
      isBarter,
      loading: !!wares?.loading,
      isGM: game.user.isGM,
      canCancel: trade.canCancel(),
      currencyField: CrucibleTradeWindow.#CURRENCY_FIELD,
      traders: traders.map(id => this.#prepareRecipient(id)).filter(Boolean),
      target: target ? this.#prepareRecipient(target.id) : null,
      fills: { // Sides which hold a drop region, either a drop hint or a recipient which accepts items
        trader: !isBarter && ((traders.length > 0) || game.user.isGM),
        target: !!target || (game.user.isGM && !isBarter)
      },
      balance: this.#prepareBalance(),
      mode: this.#prepareMode(),
      summaries: isBarter ? traders.map(id => this.#prepareSummary(id)).filter(Boolean) : null,
      checks: isBarter ? await trade.renderChecks() : "",
      wares,
      personality: (isBarter && target) ? this.#preparePersonality(target) : null
    });
  }

  /* -------------------------------------------- */

  /**
   * Prepare the identity shown in the actor header of every column.
   * @param {CrucibleActor} actor         The actor
   * @returns {{id: string, name: string, img: string, isOwner: boolean, canView: boolean}}
   */
  #prepareActor(actor) {
    const canView = actor.testUserPermission(game.user, "LIMITED");
    return {id: actor.id, name: actor.name, img: actor.img, isOwner: actor.isOwner, canView};
  }

  /* -------------------------------------------- */

  /**
   * Prepare the outstanding balance, displayed on the side of the ledger which owes it.
   * @returns {{underpaid: boolean, label: string, amount: number}|null}
   */
  #prepareBalance() {
    const {balance} = this.trade.state.balance;
    if ( !balance ) return null;
    const underpaid = balance < 0;
    const target = game.actors.get(this.trade.target)?.name ?? _loc("TRADE.Target");
    const label = _loc(underpaid ? "TRADE.BALANCE.Underpaid" : "TRADE.BALANCE.Overpaid", {target});
    return {underpaid, label, amount: Math.abs(balance)};
  }

  /* -------------------------------------------- */

  /**
   * Prepare one item line of the ledger.
   * @param {TradeItemLine} line          The item line
   * @param {boolean} showGiver           Label the line with its giving actor
   * @returns {object}
   */
  #prepareLine(line, showGiver) {
    const item = this.trade.getItem(line.from, line.item);
    const stack = item?.system.quantity ?? 1;
    const editable = this.trade.canModifyLine(line);
    return {
      id: line._id,
      actorId: line.from,
      itemId: line.item,
      name: item?.name ?? line.item,
      img: item?.img,
      quantity: line.quantity,
      editable,
      quantityField: editable && (stack > 1) ? new foundry.data.fields.NumberField({integer: true, min: 0, max: stack})
        : null,
      giver: showGiver ? game.actors.get(line.from)?.name : null,
      value: this.trade.getItemValue(line, {rates: this.trade.state.rates.current})
    };
  }

  /* -------------------------------------------- */

  /**
   * Prepare the control which converts between a direct trade and a barter trade.
   * @returns {{icon: string, label: string, disabled: boolean}}
   */
  #prepareMode() {
    const isBarter = this.trade.isBarter;
    return {
      icon: isBarter ? "fa-handshake" : "fa-store",
      label: _loc(isBarter ? "TRADE.ACTIONS.DirectMode" : "TRADE.ACTIONS.BarterMode"),
      disabled: isBarter && (this.trade.traders.size > 1)
    };
  }

  /* -------------------------------------------- */

  /**
   * Prepare the target's personality profile, disposition, and trade rates.
   * @param {CrucibleActor} target        The target actor
   * @returns {object}
   */
  #preparePersonality(target) {
    const {rates: {current: {sell, buy}}, disposition: {initial: start, current, retention: share, retained}} =
      this.trade.state;
    const rates = target.isOwner ? {
      buy: _loc("TRADE.RATES.Buy", {pct: Math.round(buy * 100)}),
      sell: _loc("TRADE.RATES.Sell", {pct: Math.round(sell * 100)})
    } : null;

    // Disposition, marking its change from the start of the trade
    const {min, max} = SYSTEM.TRADE.disposition;
    const toPct = value => Math.round(((value - min) / (max - min)) * 100);
    const formatDisposition = value => (value ? value.signedString() : _loc("TRADE.DISPOSITION.Neutral"));
    const disposition = {
      pct: toPct(current),
      startPct: toPct(start),
      shift: current === start ? null : {
        left: toPct(Math.min(start, current)),
        width: Math.abs(toPct(current) - toPct(start)),
        cssClass: current > start ? "gain" : "loss"
      },
      label: _loc("TRADE.DISPOSITION.Meter", {disposition: formatDisposition(current)})
    };

    // The share of the change which lasts beyond the trade
    const retentionPct = Math.round(share * 100);
    const rolled = this.trade.checks.length > 0;
    const formatSwing = value => (value ? value.signedString() : (rolled ? "0" : ""));
    const retention = {
      pct: retentionPct,
      label: `${retentionPct}%`,
      current: formatSwing(current - start),
      lasting: formatSwing(retained)
    };

    // Preferred approaches, in a fixed order which reveals nothing about preferences unknown to the user
    const trade = target.system.trade;
    if ( !trade ) return {skills: [], rates, disposition, retention};
    const trader = game.actors.get(this.selectedTrader);
    const checks = this.trade.checks;
    const canRoll = !!trader?.isOwner && !checks.some(c => c.data.actorId === trader.id);
    const skills = Object.keys(trade.personality).sort().map(id => {
      const check = checks.find(c => c.data.type === id);
      const learned = trade.revealed.has(id) || (!!check && this.trade.revealsPreference(check));
      const preference = (learned || target.isOwner) ? SYSTEM.TRADE.preferences[trade.personality[id]] : null;
      const rollable = canRoll && !check;
      let tooltip = null;
      if ( rollable ) tooltip = _loc("TRADE.ACTIONS.RollCheck", {actor: trader.name});
      else if ( check ) tooltip = _loc("TRADE.CheckTried", {actor: game.actors.get(check.data.actorId)?.name});
      return {
        id,
        rollable,
        tried: !!check,
        unlearned: !learned && target.isOwner,
        tooltip,
        label: SYSTEM.SKILLS[id].label,
        img: SYSTEM.SKILLS[id].icon,
        preference: preference ? _loc(preference.label) : _loc("TRADE.PERSONALITY.Unknown"),
        icon: preference?.icon ?? "fa-question",
        cssClass: preference?.id ?? "unknown"
      };
    });
    return {skills, rates, disposition, retention};
  }

  /* -------------------------------------------- */

  /**
   * Prepare the ledger section of one participating actor: the currency it gives and the items it receives.
   * @param {string} actorId              The world actor id
   * @returns {object|null}
   */
  #prepareRecipient(actorId) {
    const trade = this.trade;
    const actor = game.actors.get(actorId);
    if ( !actor ) return null;
    const isTarget = trade.getSide(actorId) === "target";
    const showGivers = isTarget && (trade.traders.size > 1);
    const confirmedBy = game.users.get(trade.confirmations[actorId]);
    let confirmTooltip = _loc("COMMON.Confirm");
    if ( confirmedBy ) {
      confirmTooltip = actor.isOwner ? _loc("TRADE.ACTIONS.Unconfirm")
        : _loc("TRADE.ConfirmedBy", {user: confirmedBy.name});
    }
    return {
      ...this.#prepareActor(actor),
      confirmed: !!confirmedBy,
      selected: trade.isBarter && (actorId === this.selectedTrader),
      selectable: trade.isBarter && actor.isOwner && trade.traders.has(actorId),
      confirmTooltip,
      signatory: trade.signatories.has(actorId),
      given: trade.currency.reduce((total, l) => total + (l.from === actorId ? l.amount : 0), 0),
      droppable: isTarget || !trade.isBarter,
      removable: !trade.isBarter && game.user.isGM,
      dropHint: _loc("TRADE.DropItems", {actor: actor.name}),
      items: trade.items.filter(l => l.to === actorId).map(l => this.#prepareLine(l, showGivers))
    };
  }

  /* -------------------------------------------- */

  /**
   * Prepare the summary of one trader in the left column of a barter trade.
   * @param {string} actorId              The world actor id
   * @returns {object|null}
   */
  #prepareSummary(actorId) {
    const actor = game.actors.get(actorId);
    if ( !actor ) return null;
    return {
      ...this.#prepareActor(actor),
      funds: actor.isOwner ? actor.system.currency : null,
      selected: actorId === this.selectedTrader,
      removable: true
    };
  }

  /* -------------------------------------------- */

  /**
   * Prepare the target's tradeable items in the right column of a barter trade, grouped by type and category.
   * @param {CrucibleActor} target        The target actor
   * @returns {object}
   */
  #prepareWares(target) {
    const trade = this.trade;
    const offered = new Map();
    for ( const line of trade.items ) {
      if ( line.from === target.id ) offered.set(line.item, (offered.get(line.item) ?? 0) + line.quantity);
    }

    // A merchant's generated stock, which _onRender schedules
    const isMerchant = !!target.system.trade?.enabled;
    const loading = isMerchant && (target.system.trade.stock.seed !== this.#stockSeed);

    // Group wares by type
    const types = new Map();
    for ( const item of target.tradeWares ) {
      const type = types.get(item.type) ?? {type: item.type, label: _loc(`TYPES.Item.${item.type}Plural`), items: []};
      types.set(item.type, type);
      const available = item.system.quantity - (offered.get(item.id) ?? 0);
      type.items.push({
        id: item.id,
        name: item.name,
        img: item.img,
        available,
        showStack: available > 1,
        price: Math.round(item.system.price * trade.state.rates.current.sell),
        cssClass: available > 0 ? "" : "unavailable"
      });
    }

    // Sort groups by label and wares by ascending price
    const groups = [...types.values()].sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang)).map(type => {
      type.items.sort((a, b) => (a.price - b.price) || a.name.localeCompare(b.name, game.i18n.lang));
      return {...type, expanded: !this.#collapsedWares.has(type.type)};
    });
    return {
      ...this.#prepareActor(target),
      funds: target.isOwner ? target.system.currency : null,
      canPurchase: !!this.selectedTrader,
      removable: true,
      configurable: (target.type === "adversary") && game.user.isGM && trade.isUntouched && !loading,
      restockable: isMerchant && game.user.isGM && trade.isUntouched && !loading,
      loading,
      groups
    };
  }

  /* -------------------------------------------- */
  /*  Life-Cycle                                  */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if ( !game.user.isGM ) return controls;
    controls.push({icon: "fa-solid fa-arrow-rotate-left", label: "TRADE.ACTIONS.Reset", action: "resetTrade"});
    return controls;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onClose(options) {
    super._onClose(options);
    this.#unregisterActors();
    delete this.message.apps[this.id];
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.message.apps[this.id] = this;
    this.element.style.setProperty("--trade-width", `${this.position.width}px`);
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    if ( this.trade.isBarter !== this.#isBarter ) this.#resize(this.trade.isBarter);
    new foundry.applications.ux.DragDrop.implementation({
      dropSelector: ".trade-columns",
      permissions: {drop: () => true},
      callbacks: {drop: this.#onDrop.bind(this)}
    }).bind(this.element);
    for ( const ware of this.element.querySelectorAll(".wares-group .line-item") ) {
      ware.addEventListener("contextmenu", this.#onReturnWare.bind(this));
    }
    for ( const details of this.element.querySelectorAll(".wares-group") ) {
      details.addEventListener("toggle", () => {
        if ( details.open ) this.#collapsedWares.delete(details.dataset.type);
        else this.#collapsedWares.add(details.dataset.type);
      });
    }
    if ( context.loading ) this.#scheduleStock();
  }

  /* -------------------------------------------- */

  /**
   * Generate the target's stock once the loading spinner has painted, re-rendering once generated.
   */
  #scheduleStock() {
    const target = game.actors.get(this.trade.target);
    const seed = target.system.trade.stock.seed;
    if ( seed === this.#stockScheduled ) return;
    this.#stockScheduled = seed;

    // Generation never yields to the browser, so wait until after the next paint
    requestAnimationFrame(() => setTimeout(async () => {
      await target.generateStock();
      this.#stockSeed = seed;
      this.trade.clearState(); // A restock changes the target's coin
      this.render();
    }));
  }

  /* -------------------------------------------- */

  /**
   * Register this window to re-render when any participating actor changes.
   */
  #registerActors() {
    const participants = new Set(this.trade.participants);
    for ( const id of this.#registeredActors ) {
      if ( !participants.has(id) ) delete game.actors.get(id)?.apps[this.id];
    }
    for ( const id of participants ) {
      const actor = game.actors.get(id);
      if ( actor ) actor.apps[this.id] = this;
    }
    this.#registeredActors = participants;
  }

  /* -------------------------------------------- */

  /**
   * Resize the window around its center to suit the trade mode.
   * @param {boolean} isBarter                    Is the trade now a barter trade?
   */
  #resize(isBarter) {
    this.#isBarter = isBarter;
    const {left, top, width, height} = this.position;
    const size = CrucibleTradeWindow.#SIZES[isBarter ? "barter" : "direct"];
    this.element.style.setProperty("--trade-width", `${size.width}px`); // Before the position, which it constrains
    this.setPosition({...size, left: left + ((width - size.width) / 2), top: top + ((height - size.height) / 2)});
  }

  /* -------------------------------------------- */

  /**
   * Stop re-rendering this window when any participating actor changes.
   */
  #unregisterActors() {
    for ( const id of this.#registeredActors ) delete game.actors.get(id)?.apps[this.id];
    this.#registeredActors.clear();
  }

  /* -------------------------------------------- */
  /*  Event Handlers                              */
  /* -------------------------------------------- */

  /**
   * Change the trade as this user if able, otherwise request the change of the active Gamemaster, reporting failure.
   * @param {string} method               The trade method name
   * @param {...*} args                   The method arguments
   * @returns {Promise<void>}
   */
  async #modify(method, ...args) {
    try {
      if ( this.message.canUserModify(game.user, "update") ) await this.trade[method](...args);
      else await this.trade.request(method, ...args);
    } catch(err) {
      ui.notifications.warn(err.message);
      await this.render(); // Restore inputs which the rejected change left edited
    }
  }

  /* -------------------------------------------- */

  /**
   * Offer an item from its owning actor, inferring the recipient from the giver and the drop location.
   * @param {CrucibleItem} item           The offered item
   * @param {object} [options]
   * @param {HTMLElement} [options.element]     The element the item was dropped onto
   * @param {number} [options.quantity]         A quantity to offer, otherwise the whole remaining stack
   * @param {CrucibleActor} [options.giver]       The giving actor, if not the item's parent as for generated stock
   * @returns {Promise<void>}
   */
  async #offerItem(item, {element, quantity, giver=item?.parent}={}) {
    const trade = this.trade;
    if ( !giver || (game.actors.get(giver.id) !== giver) || !trade.getSide(giver.id) ) {
      ui.notifications.warn(_loc("TRADE.ERRORS.ItemUnavailable", {item: item?.name, actor: giver?.name}));
      return;
    }

    // A trader can only give to the target; the target gives to the trader dropped onto, else the selected trader
    let recipient = trade.target;
    if ( giver.id === trade.target ) {
      const dropped = element?.closest("[data-recipient]")?.dataset.recipient;
      recipient = trade.traders.has(dropped) ? dropped : this.selectedTrader;
      if ( !recipient ) {
        ui.notifications.warn("TRADE.ERRORS.SelectTrader", {localize: true});
        return;
      }
    }
    if ( !quantity ) {
      const offered = trade.items.filter(l => (l.from === giver.id) && (l.item === item.id));
      quantity = Math.max((item.system.quantity ?? 1) - offered.reduce((n, l) => n + l.quantity, 0), 1);
    }
    await this.#modify("addItem", {from: giver.id, to: recipient, item: item.id, quantity});
  }

  /* -------------------------------------------- */

  /**
   * Handle a drop anywhere in the window, inferring its effect from what was dropped and where.
   * @param {DragEvent} event
   * @returns {Promise<void>}
   */
  async #onDrop(event) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if ( data.type === "Actor" ) {
      const dropped = await fromUuid(data.uuid);
      const actor = dropped?.isToken ? dropped.baseActor : dropped;
      if ( !actor || (game.actors.get(actor.id) !== actor) ) {
        ui.notifications.warn("TRADE.ERRORS.WorldActor", {localize: true});
        return;
      }
      let side = event.target.closest("[data-side]")?.dataset.side ?? "trader";
      if ( (actor.type === "adversary") && !this.trade.target ) side = "target";
      return this.#modify("addActors", [actor.id], side);
    }
    if ( data.type === "Item" ) return this.#offerItem(await fromUuid(data.uuid), {element: event.target});
  }

  /* -------------------------------------------- */

  /**
   * Return one unit of a purchased ware from the selected trader to the target.
   * @param {PointerEvent} event
   * @returns {Promise<void>}
   */
  async #onReturnWare(event) {
    event.preventDefault();
    const itemId = event.currentTarget.dataset.itemId;
    const trader = this.selectedTrader;
    const line = this.trade.items.find(l => (l.from === this.trade.target) && (l.to === trader) && (l.item === itemId));
    if ( line ) await this.#modify("updateItem", line._id, {quantity: line.quantity - 1});
  }

  /* -------------------------------------------- */

  /**
   * Add the members of the party as traders.
   * @this {CrucibleTradeWindow}
   * @returns {Promise<void>}
   */
  static async #onAddParty() {
    const party = crucible.api.models.CrucibleGroupActor.getParty();
    if ( !party ) return;
    const actors = party.getPreferredActors().filter(a => a.id !== this.trade.target);
    await this.#modify("addActors", actors.map(a => a.id), "trader");
  }

  /* -------------------------------------------- */

  /**
   * Balance the currency exchanged in the trade.
   * @this {CrucibleTradeWindow}
   * @returns {Promise<void>}
   */
  static async #onBalance() {
    await this.#modify("balance");
  }

  /* -------------------------------------------- */

  /**
   * Configure the target as a merchant while the trade is untouched.
   * @this {CrucibleTradeWindow}
   * @returns {Promise<void>}
   */
  static async #onConfigureTrader() {
    const target = game.actors.get(this.trade.target);
    if ( (target?.type !== "adversary") || !this.trade.isUntouched ) return;
    await target.system.configureTraderDialog();
  }

  /* -------------------------------------------- */

  /**
   * Toggle the confirmation of one participating actor's side of the trade.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onConfirm(event, target) {
    const actorId = target.closest("[data-recipient]").dataset.recipient;
    const confirmed = !(actorId in this.trade.confirmations);
    await this.#modify("setConfirmedState", actorId, confirmed, {revision: this.trade.revision});
  }

  /* -------------------------------------------- */

  /**
   * Cancel the trade for every participant.
   * @this {CrucibleTradeWindow}
   * @returns {Promise<void>}
   */
  static async #onCancelTrade() {
    const {target, state: {disposition: {initial, current}}} = this.trade;
    const loss = initial - current;
    let content = `<p>${_loc("TRADE.ACTIONS.CancelConfirm")}</p>`;
    if ( loss > 0 ) {
      const warning = _loc("TRADE.ACTIONS.CancelLoss", {actor: game.actors.get(target)?.name, loss});
      content += `<p class="notification warning">${warning}</p>`;
    }
    const confirmed = await DialogV2.confirm({
      window: {title: _loc("TRADE.ACTIONS.Cancel"), icon: "fa-solid fa-ban"},
      content: `<div>${content}</div>` // Flow layout, so paragraph margins collapse rather than add to the form gap
    });
    if ( confirmed ) await this.#modify("cancel");
  }

  /* -------------------------------------------- */

  /**
   * Toggle the breakdown of a barter check, as in the chat log.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onExpandRoll(event, target) {
    target.classList.toggle("expanded");
  }

  /* -------------------------------------------- */

  /**
   * Edit the currency one participating actor gives to each actor on the opposite side.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onEditCurrency(event, target) {
    const trade = this.trade;
    const giver = game.actors.get(target.closest("[data-recipient]").dataset.recipient);
    const recipients = trade.getSide(giver.id) === "target" ? [...trade.traders] : [trade.target];
    const content = document.createElement("div");
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = _loc("TRADE.CurrencyTransfer", {actor: giver.name});
    content.append(hint);
    for ( const id of recipients ) {
      const to = game.actors.get(id);
      if ( !to ) continue;
      const field = new CrucibleCurrencyField({label: to.name});
      const value = trade.currency.find(l => (l.from === giver.id) && (l.to === id))?.amount ?? 0;
      content.append(field.toFormGroup({stacked: true}, {name: id, value}));
    }
    const data = await DialogV2.input({
      window: {title: _loc("TRADE.ACTIONS.EditCurrency"), icon: "fa-solid fa-coins"},
      position: {width: 360},
      content,
      rejectClose: false
    });
    if ( !data ) return;
    const amounts = Object.fromEntries(Object.entries(data).map(([to, amount]) => [to, amount ?? 0]));
    await this.#modify("setCurrencies", giver.id, amounts);
  }

  /* -------------------------------------------- */

  /**
   * Offer one unit of a ware to the selected trader.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onPurchase(event, target) {
    const item = this.trade.getItem(this.trade.target, target.closest("[data-item-id]").dataset.itemId);
    await this.#offerItem(item, {quantity: 1, giver: game.actors.get(this.trade.target)});
  }

  /* -------------------------------------------- */

  /**
   * Remove a participating actor from the trade.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onRemoveActor(event, target) {
    const actorId = target.closest("[data-actor-id]").dataset.actorId;
    await this.#modify("removeActor", actorId);
  }

  /* -------------------------------------------- */

  /**
   * Remove an item line from the trade.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onRemoveLine(event, target) {
    const lineId = target.closest("[data-line]").dataset.line;
    await this.#modify("removeItem", lineId);
  }

  /* -------------------------------------------- */

  /**
   * Reset the trade to untouched, keeping its participants.
   * @this {CrucibleTradeWindow}
   * @returns {Promise<void>}
   */
  static async #onResetTrade() {
    const confirmed = await DialogV2.confirm({
      window: {title: _loc("TRADE.ACTIONS.Reset"), icon: "fa-solid fa-arrow-rotate-left"},
      content: `<p>${_loc("TRADE.ACTIONS.ResetConfirm")}</p>`
    });
    if ( confirmed ) await this.#modify("reset");
  }

  /* -------------------------------------------- */

  /**
   * Make a barter check in a social skill as the selected trader.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onRollCheck(event, target) {
    const trader = game.actors.get(this.selectedTrader);
    if ( !trader?.isOwner ) return;
    const merchant = game.actors.get(this.trade.target);
    const tried = new Set(this.trade.checks.map(c => c.data.type));
    const skills = {};
    for ( const id of Object.keys(merchant.system.trade.personality).sort() ) {
      if ( !tried.has(id) ) skills[id] = {dc: this.trade.getCheckDC(id)};
    }
    const check = await trader.rollSkill(target.dataset.skill, {
      usage: {barter: {}},
      dialog: {title: _loc("TRADE.CheckTitle"), configurable: false, skills}
    });
    if ( check ) await this.#modify("recordCheck", check);
  }

  /* -------------------------------------------- */

  /**
   * Restock the target merchant's wares and coin while the trade is untouched.
   * @this {CrucibleTradeWindow}
   */
  static async #onRestock() {
    const merchant = game.actors.get(this.trade.target);
    if ( !merchant || !this.trade.isUntouched ) return;
    await merchant.generateStock({restock: true});
    ui.notifications.info(_loc("TRADE.Restocked", {actor: merchant.name}));
  }

  /* -------------------------------------------- */

  /**
   * Select the trader this user acts as.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onSelectTrader(event, target) {
    if ( event.target.closest("input, select, textarea, button") ) return; // Leave form controls their focus
    const actorId = target.dataset.trader ?? target.dataset.recipient;
    if ( actorId === this.#selectedTrader ) return;
    this.#selectedTrader = actorId;
    await this.render();
  }

  /* -------------------------------------------- */

  /**
   * Apply edited item quantities to the trade.
   * @this {CrucibleTradeWindow}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {FormDataExtended} formData
   * @returns {Promise<void>}
   */
  static async #onSubmit(event, form, formData) {
    const {items={}} = foundry.utils.expandObject(formData.object);
    for ( const [lineId, {quantity}] of Object.entries(items) ) {
      const line = this.trade.items.find(l => l._id === lineId);
      if ( line && (quantity !== line.quantity) ) await this.#modify("updateItem", lineId, {quantity});
    }
  }

  /* -------------------------------------------- */

  /**
   * Convert between a direct trade and a barter trade.
   * @this {CrucibleTradeWindow}
   * @returns {Promise<void>}
   */
  static async #onToggleMode() {
    await this.#modify("setMode", this.trade.isBarter ? "direct" : "barter");
  }

  /* -------------------------------------------- */

  /**
   * Open the sheet of a participating actor, also selecting it when it is a trader this user owns.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onViewActor(event, target) {
    const actor = game.actors.get(target.closest("[data-actor-id]").dataset.actorId);
    if ( !actor ) return;
    if ( target.closest("[data-trader]") && actor.isOwner && (this.#selectedTrader !== actor.id) ) {
      this.#selectedTrader = actor.id;
      await this.render();
    }
    await actor.sheet.render({force: true});
  }

  /* -------------------------------------------- */

  /**
   * Open the read-only sheet of a ware.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onViewWare(event, target) {
    const item = this.trade.getItem(this.trade.target, target.closest("[data-item-id]").dataset.itemId);
    await item?.sheet.render({force: true});
  }
}
