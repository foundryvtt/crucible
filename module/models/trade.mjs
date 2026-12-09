/**
 * @import CrucibleActor from "../documents/actor.mjs";
 */

/**
 * An item exchanged in a trade, given by one actor to another on the opposite side.
 * @typedef TradeItemLine
 * @property {string} _id             The line id
 * @property {string} from            The id of the giving actor
 * @property {string} to              The id of the receiving actor
 * @property {string} item            The id of the given item, owned by the giving actor
 * @property {number} quantity        The quantity given
 */

/**
 * Currency passed from one actor to another on the opposite side of a trade.
 * @typedef TradeCurrencyLine
 * @property {string} from            The id of the giving actor
 * @property {string} to              The id of the receiving actor
 * @property {number} amount          The amount given, in base currency units
 */

/**
 * The value exchanged in a merchant trade, measured from the trade target's perspective.
 * @typedef TradeBalance
 * @property {number} itemsIn         Value of items the target receives, at its sell rate
 * @property {number} itemsOut        Value of items the target gives, at its buy rate
 * @property {number} currencyIn      Currency the target receives
 * @property {number} currencyOut     Currency the target gives
 * @property {number} balance         Net value the traders overpay, negative if they underpay
 */

/**
 * The ephemeral state of a proposed trade between one or more trader actors and a single target actor.
 */
export default class CrucibleTrade extends foundry.abstract.DataModel {

  /** @override */
  static defineSchema() {
    const fields = foundry.data.fields;
    const {BaseActor, BaseUser} = foundry.documents;
    const actorField = () => new fields.ForeignDocumentField(BaseActor, {idOnly: true, nullable: false});
    const idField = options => new fields.DocumentIdField({nullable: false, readonly: false, ...options});
    return {
      id: idField({initial: () => foundry.utils.randomID()}),
      broker: new fields.ForeignDocumentField(BaseUser, {idOnly: true, initial: () => game.user?.id}),
      revision: new fields.NumberField({required: true, nullable: false, integer: true, min: 0, initial: 0}),
      traders: new fields.SetField(actorField()),
      target: new fields.ForeignDocumentField(BaseActor, {idOnly: true}),
      rates: new fields.SchemaField({
        buy: new fields.NumberField({required: true, nullable: false, positive: true, initial: 1}),
        sell: new fields.NumberField({required: true, nullable: false, positive: true, initial: 0.5})
      }, {nullable: true, initial: null}),
      items: new fields.ArrayField(new fields.SchemaField({
        _id: idField({initial: () => foundry.utils.randomID()}),
        from: actorField(),
        to: actorField(),
        item: idField(),
        quantity: new fields.NumberField({required: true, nullable: false, integer: true, positive: true, initial: 1})
      })),
      currency: new fields.ArrayField(new fields.SchemaField({
        from: actorField(),
        to: actorField(),
        amount: new fields.NumberField({required: true, nullable: false, integer: true, positive: true})
      })),
      confirmations: new fields.TypedObjectField(new fields.ForeignDocumentField(BaseUser,
        {idOnly: true, nullable: false}))
    };
  }

  /* -------------------------------------------- */

  /**
   * Is every participating actor's side of a non-empty trade confirmed?
   * @type {boolean}
   */
  get isConfirmed() {
    if ( this.isEmpty || !this.target || !this.traders.size ) return false;
    return this.participants.every(id => id in this.confirmations);
  }

  /**
   * Does this trade exchange nothing?
   * @type {boolean}
   */
  get isEmpty() {
    return !this.items.length && !this.currency.length;
  }

  /**
   * Is this a merchant trade, priced at the target's buy and sell rates?
   * @type {boolean}
   */
  get isMerchant() {
    return !!this.rates;
  }

  /**
   * The ids of every participating actor, traders first.
   * @type {string[]}
   */
  get participants() {
    return this.target ? [...this.traders, this.target] : [...this.traders];
  }

  /* -------------------------------------------- */
  /*  Participants                                */
  /* -------------------------------------------- */

  /**
   * Add an actor to one side of the trade, replacing any prior target.
   * @param {string} actorId                      The world actor id
   * @param {"trader"|"target"} side              The side to join
   * @returns {this}
   */
  addActor(actorId, side) {
    const priorSide = this.getSide(actorId);
    if ( priorSide === side ) return this;
    if ( priorSide ) this.removeActor(actorId);
    if ( side === "target" ) {
      if ( this.target ) this.removeActor(this.target);
      this.#commit({target: actorId});
    }
    else this.#commit({traders: [...this._source.traders, actorId]});
    return this;
  }

  /* -------------------------------------------- */

  /**
   * Identify which side of the trade an actor participates on.
   * @param {string} actorId                      The world actor id
   * @returns {"trader"|"target"|null}
   */
  getSide(actorId) {
    if ( actorId === this.target ) return "target";
    if ( this.traders.has(actorId) ) return "trader";
    return null;
  }

  /* -------------------------------------------- */

  /**
   * Remove an actor from the trade along with every item and currency line it gives or receives.
   * @param {string} actorId                      The world actor id
   * @returns {this}
   */
  removeActor(actorId) {
    if ( !this.getSide(actorId) ) return this;
    const involves = line => (line.from === actorId) || (line.to === actorId);
    this.#commit({
      traders: this._source.traders.filter(id => id !== actorId),
      target: this._source.target === actorId ? null : this._source.target,
      items: this._source.items.filter(line => !involves(line)),
      currency: this._source.currency.filter(line => !involves(line))
    });
    return this;
  }

  /* -------------------------------------------- */
  /*  Ledger                                      */
  /* -------------------------------------------- */

  /**
   * Offer a quantity of an item, merging into an existing line for the same item and recipient.
   * @param {object} line
   * @param {string} line.from                    The id of the giving actor
   * @param {string} line.to                      The id of the receiving actor
   * @param {string} line.item                    The id of an item owned by the giving actor
   * @param {number} [line.quantity=1]            The quantity to offer
   * @returns {this}
   */
  addItem({from, to, item, quantity=1}) {
    this.#validateDirection({from, to});
    const items = foundry.utils.deepClone(this._source.items);
    const existing = items.find(l => (l.from === from) && (l.to === to) && (l.item === item));
    if ( existing ) existing.quantity += quantity;
    else items.push({_id: foundry.utils.randomID(), from, to, item, quantity});
    this.#validateItem(from, item, items);
    this.#commit({items});
    return this;
  }

  /* -------------------------------------------- */

  /**
   * Measure the value exchanged in a merchant trade.
   * @returns {TradeBalance|null}     The balance, or null for a trade which is not priced
   */
  getBalance() {
    if ( !this.isMerchant ) return null;
    const result = {itemsIn: 0, itemsOut: 0, currencyIn: 0, currencyOut: 0, balance: 0};
    for ( const line of this.items ) {
      if ( line.to === this.target ) result.itemsIn += this.getItemValue(line);
      else result.itemsOut += this.getItemValue(line);
    }
    for ( const line of this.currency ) {
      if ( line.to === this.target ) result.currencyIn += line.amount;
      else result.currencyOut += line.amount;
    }
    result.balance = (result.itemsIn + result.currencyIn) - (result.itemsOut + result.currencyOut);
    return result;
  }

  /* -------------------------------------------- */

  /**
   * Price an item line at the merchant's rate, or at list price for a trade which is not priced.
   * @param {TradeItemLine} line      The item line
   * @returns {number}                The value in base currency units
   */
  getItemValue(line) {
    const item = game.actors.get(line.from)?.items.get(line.item);
    if ( !item ) return 0;
    let rate = 1;
    if ( this.isMerchant ) rate = line.to === this.target ? this.rates.sell : this.rates.buy;
    return Math.round(item.system.price * line.quantity * rate);
  }

  /* -------------------------------------------- */

  /**
   * Remove an item line from the trade.
   * @param {string} lineId                       The line id
   * @returns {this}
   */
  removeItem(lineId) {
    this.#commit({items: this._source.items.filter(l => l._id !== lineId)});
    return this;
  }

  /* -------------------------------------------- */

  /**
   * Set the currency one actor gives another, removing the line if the amount is zero.
   * @param {string} from                         The id of the giving actor
   * @param {string} to                           The id of the receiving actor
   * @param {number} amount                       The amount in base currency units
   * @returns {this}
   */
  setCurrency(from, to, amount) {
    this.#validateDirection({from, to});
    const currency = this._source.currency.filter(l => (l.from !== from) || (l.to !== to));
    if ( amount > 0 ) currency.push({from, to, amount});
    this.#validateCurrency(from, currency);
    this.#commit({currency});
    return this;
  }

  /* -------------------------------------------- */

  /**
   * Change the quantity of an item line, removing the line if the quantity is zero.
   * @param {string} lineId                       The line id
   * @param {number} quantity                     The new quantity
   * @returns {this}
   */
  setItemQuantity(lineId, quantity) {
    if ( quantity <= 0 ) return this.removeItem(lineId);
    const items = foundry.utils.deepClone(this._source.items);
    const line = items.find(l => l._id === lineId);
    if ( !line ) return this;
    line.quantity = quantity;
    this.#validateItem(line.from, line.item, items);
    this.#commit({items});
    return this;
  }

  /* -------------------------------------------- */

  /**
   * Validate every line of the ledger against current actor data, throwing the first problem found.
   * @throws {Error}
   */
  validateLedger() {
    const {items, currency} = this._source;
    for ( const line of [...items, ...currency] ) this.#validateDirection(line);
    for ( const {from, item} of items ) this.#validateItem(from, item, items);
    for ( const from of new Set(currency.map(l => l.from)) ) this.#validateCurrency(from, currency);
  }

  /* -------------------------------------------- */

  /**
   * Apply a ledger change, which increments the revision and withdraws every confirmation.
   * @param {object} changes                      Source changes to apply
   */
  #commit(changes) {
    this.updateSource({...changes, revision: this.revision + 1, confirmations: _replace({})});
  }

  /* -------------------------------------------- */

  /**
   * Resolve a participating actor, throwing if it is not part of this trade.
   * @param {string} actorId                      The world actor id
   * @returns {CrucibleActor}
   */
  #getParticipant(actorId) {
    const actor = game.actors.get(actorId);
    if ( !actor || !this.getSide(actorId) ) {
      throw new Error(_loc("TRADE.ERRORS.NotParticipant", {actor: actor?.name ?? actorId}));
    }
    return actor;
  }

  /* -------------------------------------------- */

  /**
   * Validate that an actor can afford the total currency it gives across all lines.
   * @param {string} from                         The id of the giving actor
   * @param {TradeCurrencyLine[]} lines           The currency lines
   */
  #validateCurrency(from, lines) {
    const actor = this.#getParticipant(from);
    const amount = lines.reduce((total, l) => total + (l.from === from ? l.amount : 0), 0);
    if ( amount <= actor.system.currency ) return;
    const formatted = crucible.api.documents.CrucibleItem.formatCurrency(amount);
    throw new Error(_loc("TRADE.ERRORS.InsufficientCurrency", {actor: actor.name, amount: formatted}));
  }

  /* -------------------------------------------- */

  /**
   * Validate that a line passes between participants on opposite sides of the trade.
   * @param {{from: string, to: string}} line     The item or currency line
   */
  #validateDirection({from, to}) {
    this.#getParticipant(from);
    this.#getParticipant(to);
    if ( this.getSide(from) === this.getSide(to) ) throw new Error(_loc("TRADE.ERRORS.SameSide"));
  }

  /* -------------------------------------------- */

  /**
   * Validate that an item is tradeable and that its total quantity offered across all lines is owned.
   * @param {string} from                         The id of the giving actor
   * @param {string} itemId                       The id of the offered item
   * @param {TradeItemLine[]} lines               The item lines
   */
  #validateItem(from, itemId, lines) {
    const actor = this.#getParticipant(from);
    const item = actor.items.get(itemId);
    if ( !item?.isTradeable ) {
      throw new Error(_loc("TRADE.ERRORS.ItemUnavailable", {item: item?.name ?? itemId, actor: actor.name}));
    }
    const quantity = lines.reduce((total, l) => total + ((l.from === from) && (l.item === itemId) ? l.quantity : 0), 0);
    if ( quantity <= item.system.quantity ) return;
    throw new Error(_loc("TRADE.ERRORS.InsufficientQuantity", {actor: actor.name, item: item.name,
      available: item.system.quantity}));
  }

  /* -------------------------------------------- */
  /*  Confirmation                                */
  /* -------------------------------------------- */

  /**
   * Confirm one participating actor's side of a valid, non-empty trade.
   * @param {string} actorId                      The world actor id
   * @param {User} [user]                         The confirming user, who must own the actor
   * @returns {this}
   */
  confirm(actorId, user=game.user) {
    const actor = this.#getParticipant(actorId);
    if ( !actor.testUserPermission(user, "OWNER") ) {
      throw new Error(_loc("TRADE.ERRORS.ConfirmPermission", {actor: actor.name}));
    }
    if ( this.isEmpty ) throw new Error(_loc("TRADE.ERRORS.Empty"));
    this.validateLedger();
    if ( this.confirmations[actorId] === user.id ) return this;
    this.updateSource({confirmations: {[actorId]: user.id}, revision: this.revision + 1});
    return this;
  }

  /* -------------------------------------------- */

  /**
   * Withdraw the confirmation of one participating actor's side of the trade.
   * @param {string} actorId                      The world actor id
   * @returns {this}
   */
  unconfirm(actorId) {
    if ( !(actorId in this.confirmations) ) return this;
    this.updateSource({confirmations: {[actorId]: _del}, revision: this.revision + 1});
    return this;
  }
}
