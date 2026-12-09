/**
 * @import {ApplicationConfiguration} from "@client/applications/_types.mjs";
 * @import CrucibleActor from "../../documents/actor.mjs";
 * @import CrucibleItem from "../../documents/item.mjs";
 * @import CrucibleTrade, {TradeItemLine} from "../../models/trade.mjs";
 */
import {CrucibleCurrencyField} from "../../models/fields.mjs";

const {ApplicationV2, DialogV2, HandlebarsApplicationMixin} = foundry.applications.api;

/**
 * A window in which trader actors and a target actor exchange items and currency through a proposed trade.
 */
export default class CrucibleTradeWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {{trade?: CrucibleTrade} & Partial<ApplicationConfiguration>} [options]  The trade to display, otherwise a
   *   new empty trade, and other Application configuration options
   */
  constructor({trade, ...options}={}) {
    trade ??= new crucible.api.models.CrucibleTrade();
    const size = CrucibleTradeWindow.#SIZES[trade.isBarter ? "barter" : "direct"];
    super({...options, id: `trade-${trade.id}`, position: {...size, ...options.position}});
    this.#trade = trade;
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
      confirm: CrucibleTradeWindow.#onConfirm,
      editCurrency: CrucibleTradeWindow.#onEditCurrency,
      purchase: CrucibleTradeWindow.#onPurchase,
      removeActor: CrucibleTradeWindow.#onRemoveActor,
      removeLine: CrucibleTradeWindow.#onRemoveLine,
      selectTrader: CrucibleTradeWindow.#onSelectTrader,
      toggleMode: CrucibleTradeWindow.#onToggleMode,
      viewActor: CrucibleTradeWindow.#onViewActor
    }
  };

  /** @override */
  static PARTS = {
    trade: {
      template: "systems/crucible/templates/trade/trade-window.hbs",
      scrollable: [".trade-ledger", ".wares-list"]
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
   * The trade displayed by this window.
   * @type {CrucibleTrade}
   */
  get trade() {
    return this.#trade;
  }

  #trade;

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
    return Object.assign(context, {
      isBarter,
      currencyField: CrucibleTradeWindow.#CURRENCY_FIELD,
      traders: traders.map(id => this.#prepareRecipient(id)).filter(Boolean),
      target: target ? this.#prepareRecipient(target.id) : null,
      balance: this.#prepareBalance(),
      mode: this.#prepareMode(),
      summaries: isBarter ? traders.map(id => this.#prepareSummary(id)).filter(Boolean) : null,
      wares: (isBarter && target) ? this.#prepareWares(target) : null,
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
    const {balance} = this.trade.getBalance();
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
    const giver = game.actors.get(line.from);
    const item = giver?.items.get(line.item);
    const stack = item?.system.quantity ?? 1;
    return {
      id: line._id,
      name: item?.name ?? line.item,
      img: item?.img,
      quantity: line.quantity,
      quantityField: stack > 1 ? new foundry.data.fields.NumberField({integer: true, min: 0, max: stack}) : null,
      giver: showGiver ? giver?.name : null,
      value: this.trade.getItemValue(line)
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
    const {buy, sell} = this.trade.rates;
    const rates = target.isOwner ? {
      buy: _loc("TRADE.RATES.Buy", {pct: Math.round(sell * 100)}),
      sell: _loc("TRADE.RATES.Sell", {pct: Math.round(buy * 100)})
    } : null;

    // TODO mockup only, replaced by the target's actual personality and disposition in steps 9 and 10
    const preferences = {diplomacy: "loved", performance: "liked", deception: "disliked", intimidation: "loathed"};
    const icons = {loved: "fa-heart", liked: "fa-thumbs-up", disliked: "fa-thumbs-down", loathed: "fa-heart-crack"};
    const skills = Object.entries(preferences).map(([id, preference]) => ({
      label: SYSTEM.PROFICIENCY.SKILLS[id].label,
      img: SYSTEM.PROFICIENCY.SKILLS[id].icon,
      preference: _loc(`TRADE.PERSONALITY.${preference.capitalize()}`),
      icon: icons[preference],
      cssClass: preference
    }));
    const disposition = {pct: 50, label: _loc("TRADE.DISPOSITION.Label", {disposition: _loc("TRADE.DISPOSITION.Neutral")})};
    return {skills, rates, disposition};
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
      confirmTooltip,
      signatory: trade.signatories.has(actorId),
      given: trade.currency.reduce((total, l) => total + (l.from === actorId ? l.amount : 0), 0),
      droppable: isTarget || !trade.isBarter,
      removable: !trade.isBarter,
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

    // Group tradeable items by type, then by category
    const types = new Map();
    for ( const item of target.items ) {
      if ( !item.isTradeable ) continue;
      const available = item.system.quantity - (offered.get(item.id) ?? 0);
      const type = types.get(item.type)
        ?? {type: item.type, label: _loc(`TYPES.Item.${item.type}Plural`), categories: new Map()};
      types.set(item.type, type);
      const categoryLabel = item.system.config.category?.label ?? "";
      const category = type.categories.get(categoryLabel) ?? {label: categoryLabel, items: []};
      type.categories.set(categoryLabel, category);
      category.items.push({
        id: item.id,
        name: item.name,
        img: item.img,
        available,
        showStack: available > 1,
        price: Math.round(item.system.price * trade.rates.buy),
        cssClass: available > 0 ? "" : "unavailable"
      });
    }

    // Sort groups and items by label
    const byLabel = (a, b) => a.label.localeCompare(b.label, game.i18n.lang);
    const groups = [...types.values()].sort(byLabel).map(type => {
      const categories = [...type.categories.values()].sort(byLabel);
      for ( const c of categories ) c.items.sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
      return {
        type: type.type,
        label: type.label,
        categories,
        showCategories: categories.length > 1,
        expanded: !this.#collapsedWares.has(type.type)
      };
    });
    return {
      ...this.#prepareActor(target),
      funds: target.isOwner ? target.system.currency : null,
      canPurchase: !!this.selectedTrader,
      removable: true,
      groups
    };
  }

  /* -------------------------------------------- */
  /*  Life-Cycle                                  */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _onClose(options) {
    super._onClose(options);
    this.#unregisterActors();
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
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
   * Apply a change to the trade, reporting any validation failure, then re-render.
   * @param {function(CrucibleTrade): void|Promise<void>} change    A function which modifies the trade
   * @returns {Promise<void>}
   */
  async #modifyTrade(change) {
    try {
      await change(this.trade);
    } catch(err) {
      ui.notifications.warn(err.message);
    }
    await this.render();
  }

  /* -------------------------------------------- */

  /**
   * Offer an item from its owning actor, inferring the recipient from the giver and the drop location.
   * @param {CrucibleItem} item           The offered item
   * @param {object} [options]
   * @param {HTMLElement} [options.element]     The element the item was dropped onto
   * @param {number} [options.quantity]         A quantity to offer, otherwise the whole remaining stack
   * @returns {Promise<void>}
   */
  async #offerItem(item, {element, quantity}={}) {
    const giver = item?.parent;
    return this.#modifyTrade(trade => {
      if ( !giver || (game.actors.get(giver.id) !== giver) || !trade.getSide(giver.id) ) {
        throw new Error(_loc("TRADE.ERRORS.ItemUnavailable", {item: item?.name, actor: giver?.name}));
      }

      // A trader can only give to the target; the target gives to the trader dropped onto, else the selected trader
      let recipient = trade.target;
      if ( giver.id === trade.target ) {
        const dropped = element?.closest("[data-recipient]")?.dataset.recipient;
        recipient = trade.traders.has(dropped) ? dropped : this.selectedTrader;
        if ( !recipient ) throw new Error(_loc("TRADE.ERRORS.SelectTrader"));
      }
      if ( !quantity ) {
        const offered = trade.items.filter(l => (l.from === giver.id) && (l.item === item.id));
        quantity = Math.max((item.system.quantity ?? 1) - offered.reduce((n, l) => n + l.quantity, 0), 1);
      }
      trade.addItem({from: giver.id, to: recipient, item: item.id, quantity});
    });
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
      return this.#modifyTrade(trade => {
        if ( !actor || (game.actors.get(actor.id) !== actor) ) throw new Error(_loc("TRADE.ERRORS.WorldActor"));
        let side = event.target.closest("[data-side]")?.dataset.side ?? "trader";
        if ( (actor.type === "adversary") && !trade.target ) side = "target";
        trade.addActor(actor.id, side);
      });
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
    if ( line ) await this.#modifyTrade(trade => trade.setItemQuantity(line._id, line.quantity - 1));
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
    await this.#modifyTrade(trade => {
      for ( const actor of party.getPreferredActors() ) {
        if ( actor.id !== trade.target ) trade.addActor(actor.id, "trader");
      }
    });
  }

  /* -------------------------------------------- */

  /**
   * Balance the currency exchanged in the trade.
   * @this {CrucibleTradeWindow}
   */
  static #onBalance() {
    ui.notifications.info("Balancing a trade is not yet implemented."); // TODO implement in step 6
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
    await this.#modifyTrade(async trade => {
      if ( actorId in trade.confirmations ) trade.unconfirm(actorId);
      else trade.confirm(actorId);
      if ( !trade.isConfirmed ) return;
      await trade.execute();
      await this.close();
    });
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
      content.append(field.toFormGroup({}, {name: id, value}));
    }
    const data = await DialogV2.prompt({
      window: {title: _loc("TRADE.ACTIONS.EditCurrency"), icon: "fa-solid fa-coins"},
      position: {width: 360},
      content,
      ok: {callback: (_event, button) => new foundry.applications.ux.FormDataExtended(button.form).object},
      rejectClose: false
    });
    if ( !data ) return;
    await this.#modifyTrade(t => {
      for ( const [to, amount] of Object.entries(data) ) t.setCurrency(giver.id, to, amount ?? 0);
    });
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
    const item = game.actors.get(this.trade.target)?.items.get(target.dataset.itemId);
    await this.#offerItem(item, {quantity: 1});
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
    await this.#modifyTrade(trade => trade.removeActor(actorId));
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
    await this.#modifyTrade(trade => trade.removeItem(lineId));
  }

  /* -------------------------------------------- */

  /**
   * Select the trader this user acts as.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onSelectTrader(event, target) {
    this.#selectedTrader = target.closest("[data-trader]").dataset.trader;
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
    await this.#modifyTrade(trade => {
      for ( const [lineId, {quantity}] of Object.entries(items) ) {
        const line = trade.items.find(l => l._id === lineId);
        if ( line && (quantity !== line.quantity) ) trade.setItemQuantity(lineId, quantity);
      }
    });
  }

  /* -------------------------------------------- */

  /**
   * Convert between a direct trade and a barter trade, resizing the window around its center to suit.
   * @this {CrucibleTradeWindow}
   * @returns {Promise<void>}
   */
  static async #onToggleMode() {
    const isBarter = !this.trade.isBarter;
    await this.#modifyTrade(trade => trade.setBarter(isBarter));
    if ( this.trade.isBarter !== isBarter ) return;
    const {left, top, width, height} = this.position;
    const size = CrucibleTradeWindow.#SIZES[isBarter ? "barter" : "direct"];
    this.setPosition({...size, left: left + ((width - size.width) / 2), top: top + ((height - size.height) / 2)});
  }

  /* -------------------------------------------- */

  /**
   * Open the sheet of a participating actor.
   * @this {CrucibleTradeWindow}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onViewActor(event, target) {
    const actor = game.actors.get(target.closest("[data-actor-id]").dataset.actorId);
    await actor?.sheet.render({force: true});
  }
}
