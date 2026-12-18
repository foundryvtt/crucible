/**
 * @import CrucibleActor from "../documents/actor.mjs";
 */
import {CrucibleCurrencyField} from "./fields.mjs";
import StandardCheck from "../dice/standard-check.mjs";
import {getExpectedWealth} from "../const/trade.mjs";

/**
 * @typedef CrucibleTradeState
 * @property {CrucibleTradeDisposition} disposition  The target's disposition, from the trade's start to its outcome
 * @property {CrucibleTradeRates} rates         The target's barter rates at its initial and current disposition
 * @property {CrucibleTradeValue} value         The value of the items exchanged, and the purse it is measured against
 * @property {TradeBalance} balance             The value exchanged at the current rates
 */

/**
 * @typedef CrucibleTradeDisposition
 * @property {number} initial                   The target's disposition when the trade started
 * @property {number} swing                     The total change from every barter check, or zero
 * @property {number} current                   The initial disposition moved by the swing, within its bounds
 * @property {number} retention                 The share of a gain which executing the trade makes permanent
 * @property {number} retained                  The change which executing the trade makes permanent
 */

/**
 * @typedef CrucibleTradeRates
 * @property {{sell: number, buy: number}|null} initial  Rates at the initial disposition, or null in a direct trade
 * @property {{sell: number, buy: number}|null} current  Rates at the current disposition, or null in a direct trade
 */

/**
 * @typedef CrucibleTradeValue
 * @property {number} total                     The list value of every item exchanged
 * @property {number} barter                    The value of every item exchanged at the target's starting rates
 * @property {number} purse                     The target's coin, floored at its coin share of expected wealth
 */

/**
 * The trade's copy of its target's personality, keyed by social skill and empty unless the target is a merchant.
 * Copied when the target joins, its revelations are written back to the target when the trade ends.
 * @typedef {Record<string, {preference: string, revealed: boolean}>} CrucibleTradePersonality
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
 * The value exchanged in a trade, measured from the trade target's perspective.
 * @typedef TradeBalance
 * @property {number} itemsIn         Value of items the target receives, at its sell rate or list price
 * @property {number} itemsOut        Value of items the target gives, at its buy rate or list price
 * @property {number} currencyIn      Currency the target receives
 * @property {number} currencyOut     Currency the target gives
 * @property {number} balance         Net value the traders overpay, negative if they underpay
 */

/**
 * The system data of a trade ChatMessage: a proposed exchange between one or more trader actors and a target actor.
 * Each public method changes the trade as the current user, who must be able to update the message.
 * Other users ask the active Gamemaster to make a change on their behalf with {@link CrucibleTradeMessage#request}.
 */
export default class CrucibleTradeMessage extends foundry.abstract.TypeDataModel {

  /**
   * The lifecycle states of a trade, labelled by the message flavor.
   * @type {Readonly<Record<string, string>>}
   */
  static STATUSES = Object.freeze({
    active: "TRADE.STATUSES.Active",
    completed: "TRADE.STATUSES.Completed",
    cancelled: "TRADE.STATUSES.Cancelled"
  });

  /**
   * The modes of a trade: a direct trade at list price, or a barter trade with a merchant at its rates.
   * @type {Readonly<Record<string, string>>}
   */
  static MODES = Object.freeze({
    direct: "TRADE.MODES.Direct",
    barter: "TRADE.MODES.Barter"
  });

  /**
   * The Handlebars template which renders the trade card content.
   * @type {string}
   */
  static TEMPLATE = "systems/crucible/templates/chat/trade-card.hbs";

  /**
   * The ids of trade messages which this client has already joined automatically.
   * @type {Set<string>}
   */
  static #autoJoined = new Set();

  /**
   * Serialize changes so that concurrent changes apply in sequence.
   * @type {foundry.utils.Semaphore}
   */
  static #SEMAPHORE = new foundry.utils.Semaphore(1);

  /* -------------------------------------------- */

  /** @override */
  static defineSchema() {
    const fields = foundry.data.fields;
    const {BaseActor, BaseUser} = foundry.documents;
    const actorField = () => new fields.ForeignDocumentField(BaseActor, {idOnly: true, nullable: false});
    const idField = options => new fields.DocumentIdField({nullable: false, readonly: false, ...options});
    return {
      status: new fields.StringField({required: true, choices: this.STATUSES, initial: "active"}),
      revision: new fields.NumberField({required: true, nullable: false, integer: true, min: 0, initial: 0}),
      traders: new fields.SetField(actorField()),
      target: new fields.ForeignDocumentField(BaseActor, {idOnly: true}),
      mode: new fields.StringField({required: true, choices: this.MODES, initial: "direct"}),
      disposition: new fields.NumberField({required: true, integer: true, nullable: false, initial: 0}),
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
        amount: new CrucibleCurrencyField({positive: true})
      })),
      confirmations: new fields.TypedObjectField(new fields.ForeignDocumentField(BaseUser,
        {idOnly: true, nullable: false})),
      personality: new fields.TypedObjectField(new fields.SchemaField({
        preference: new fields.StringField({required: true, choices: SYSTEM.TRADE.preferences}),
        revealed: new fields.BooleanField()
      }), {validateKey: k => k in SYSTEM.TRADE.personality}),
      summary: new fields.ArrayField(new fields.SchemaField({
        name: new fields.StringField({required: true, blank: false}),
        items: new fields.ArrayField(new fields.SchemaField({
          name: new fields.StringField({required: true, blank: false}),
          quantity: new fields.NumberField({required: true, nullable: false, integer: true, positive: true})
        })),
        currency: new CrucibleCurrencyField()
      }))
    };
  }

  /* -------------------------------------------- */

  /**
   * Barter checks changed in this working copy of the trade, saved as the rolls of its message.
   * @type {StandardCheck[]|undefined}
   */
  #checks;

  /**
   * Changes to the target merchant made by this working copy of the trade, saved in the same batch as its message.
   * @type {object|undefined}
   */
  #targetUpdate;

  /* -------------------------------------------- */

  /**
   * Is this trade still in progress?
   * @type {boolean}
   */
  get isActive() {
    return this.status === "active";
  }

  /**
   * Has every signatory of a non-empty trade confirmed it?
   * @type {boolean}
   */
  get isConfirmed() {
    if ( this.isEmpty || !this.target || !this.traders.size ) return false;
    return [...this.signatories].every(id => id in this.confirmations);
  }

  /**
   * Does this trade exchange nothing?
   * @type {boolean}
   */
  get isEmpty() {
    return !this.items.length && !this.currency.length;
  }

  /**
   * Does this trade have no ledger lines and no barter checks yet?
   * @type {boolean}
   */
  get isUntouched() {
    return this.isEmpty && !this.checks.length;
  }

  /**
   * Is this a barter trade with a merchant, priced at its rates, rather than a direct trade at list price?
   * @type {boolean}
   */
  get isBarter() {
    return this.mode === "barter";
  }

  /**
   * The ids of every participating actor, traders first.
   * @type {string[]}
   */
  get participants() {
    return this.target ? [...this.traders, this.target] : [...this.traders];
  }

  /**
   * The ids of participating actors which give or receive something, and so must confirm the trade.
   * @type {Set<string>}
   */
  get signatories() {
    const ids = new Set();
    for ( const line of [...this.items, ...this.currency] ) ids.add(line.from).add(line.to);
    return ids;
  }

  /**
   * The barter checks which traders have made in this trade.
   * @type {StandardCheck[]}
   */
  get checks() {
    return this.#checks ?? this.parent?.rolls.filter(r => r instanceof StandardCheck) ?? [];
  }

  /**
   * The state of the trade which its barter checks and its target determine, prepared on first access after each
   * initialization of its data.
   * @type {CrucibleTradeState}
   */
  get state() {
    return this.#state ??= this.#prepareState();
  }

  /** @type {CrucibleTradeState|undefined} */
  #state;

  /* -------------------------------------------- */
  /*  Data Preparation                            */
  /* -------------------------------------------- */

  /**
   * Discard the prepared state, so that it is prepared again on next access after the target or its stock changes.
   */
  clearState() {
    this.#state = undefined;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _initialize(options) {
    super._initialize(options);
    if ( #state in this ) this.#state = undefined; // Not yet declared while the constructor initializes
  }

  /* -------------------------------------------- */

  /**
   * Prepare the state of the trade which its barter checks and its target determine. This is prepared lazily rather
   * than in the standard data preparation pass, which serves rendering the message in the chat log and should stay
   * cheap, while this state is needed only by interfaces which work with the trade itself.
   * @returns {CrucibleTradeState}
   */
  #prepareState() {
    const isBarter = this.isBarter;

    // Disposition moved by barter checks, and the rates it sets
    const initial = this.disposition;
    const swing = isBarter ? this.checks.reduce((total, check) => total + this.getCheckSwing(check), 0) : 0;
    const {min, max} = SYSTEM.TRADE.disposition;
    const current = Math.clamp(initial + swing, min, max);
    const rates = {
      initial: isBarter ? CrucibleTradeMessage.getRates(initial) : null,
      current: isBarter ? CrucibleTradeMessage.getRates(current) : null
    };

    // Value of the items exchanged, and the balance at the current rates
    const value = {total: 0, barter: 0, purse: 0};
    const balance = {itemsIn: 0, itemsOut: 0, currencyIn: 0, currencyOut: 0, balance: 0};
    for ( const line of this.items ) {
      value.total += this.getItemValue(line, {rates: null});
      if ( isBarter ) value.barter += this.getItemValue(line, {rates: rates.initial});
      const priced = this.getItemValue(line, {rates: rates.current});
      if ( line.to === this.target ) balance.itemsIn += priced;
      else balance.itemsOut += priced;
    }
    for ( const line of this.currency ) {
      if ( line.to === this.target ) balance.currencyIn += line.amount;
      else balance.currencyOut += line.amount;
    }
    balance.balance = (balance.itemsIn + balance.currencyIn) - (balance.itemsOut + balance.currencyOut);

    // Retention of the change in disposition, measured against the target's purse
    let retention = 0;
    const target = game.actors.get(this.target);
    if ( isBarter && target ) {
      const wealth = getExpectedWealth(target.system.advancement?.threatLevel ?? 1);
      value.purse = Math.max(target.system.currency, SYSTEM.TRADE.coinShare * wealth, 1);
      retention = Math.min(value.barter / value.purse, 1);
    }
    const net = current - initial;
    const retained = net < 0 ? net : Math.round(net * retention);
    const disposition = {initial, swing, current, retention, retained};
    return foundry.utils.deepFreeze({disposition, rates, value, balance});
  }

  /* -------------------------------------------- */
  /*  Participants                                */
  /* -------------------------------------------- */

  /**
   * Add actors to one side of the trade. An existing target must be removed before another can replace it.
   * A target willing to trade makes it a barter trade, any other target a direct trade.
   * @param {string[]} actorIds                   The world actor ids
   * @param {"trader"|"target"} side              The side to join
   * @returns {Promise<void>}
   */
  async addActors(actorIds, side) {
    return this.#transact(trade => {
      for ( const actorId of actorIds ) trade.#attachActor(actorId, side);
    });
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
   * @returns {Promise<void>}
   */
  async removeActor(actorId) {
    return this.#transact(trade => trade.#detachActor(actorId));
  }

  /* -------------------------------------------- */

  /**
   * Replace the target of an untouched trade.
   * @param {string} actorId                      The world actor id
   * @returns {Promise<void>}
   */
  async replaceTarget(actorId) {
    return this.#transact(trade => {
      if ( !trade.isUntouched ) throw new Error(_loc("TRADE.ERRORS.TargetExists"));
      if ( trade.target ) trade.#detachActor(trade.target);
      trade.#attachActor(actorId, "target");
    });
  }

  /* -------------------------------------------- */

  /**
   * Change the mode of the trade, which re-prices the ledger.
   * @param {string} mode                         A mode in {@link CrucibleTradeMessage.MODES}
   * @returns {Promise<void>}
   */
  async setMode(mode) {
    return this.#transact(trade => {
      if ( mode === trade.mode ) return;
      if ( (mode === "direct") && (trade.traders.size > 1) ) throw new Error(_loc("TRADE.ERRORS.DirectTrader"));
      trade.#commit({mode});
      if ( trade.isBarter ) trade.updateSource({currency: trade.#prepareSettlement()});
    });
  }

  /* -------------------------------------------- */

  /**
   * The persisted disposition of a prospective target, neutral for an actor which is not a merchant.
   * @param {string|null} actorId                 The world actor id
   * @returns {number}
   */
  static #getDisposition(actorId) {
    return game.actors.get(actorId)?.system.trade?.disposition ?? 0;
  }

  /* -------------------------------------------- */

  /**
   * Copy the personality of a prospective target, empty for an actor which is not a merchant.
   * @param {string|null} actorId                 The world actor id
   * @returns {CrucibleTradePersonality}
   */
  static #getPersonality(actorId) {
    return foundry.utils.deepClone(game.actors.get(actorId)?.system.trade?.personality ?? {});
  }

  /* -------------------------------------------- */

  /**
   * Is an actor a merchant willing to trade, so that trades with it are barter trades?
   * @param {string|null} actorId                 The world actor id
   * @returns {boolean}
   */
  static #isMerchant(actorId) {
    return !!game.actors.get(actorId)?.system.trade?.enabled;
  }

  /* -------------------------------------------- */

  /**
   * Add an actor to one side of this trade's source, moving it from the other side if it is already a participant.
   * @param {string} actorId                      The world actor id
   * @param {"trader"|"target"} side              The side to join
   */
  #attachActor(actorId, side) {
    const priorSide = this.getSide(actorId);
    if ( priorSide === side ) return;
    if ( (side === "target") && this.target ) throw new Error(_loc("TRADE.ERRORS.TargetExists"));
    if ( (side === "trader") && !this.isBarter && this.traders.size ) {
      throw new Error(_loc("TRADE.ERRORS.DirectTrader"));
    }
    if ( priorSide ) this.#detachActor(actorId);
    if ( side === "target" ) {
      const isBarter = CrucibleTradeMessage.#isMerchant(actorId) || (this.traders.size > 1);
      const disposition = CrucibleTradeMessage.#getDisposition(actorId);
      const personality = _replace(CrucibleTradeMessage.#getPersonality(actorId));
      this.#commit({target: actorId, mode: isBarter ? "barter" : "direct", disposition, personality});
      for ( const id of this.participants ) this.#joinActor(id);
    }
    else {
      this.#commit({traders: [...this._source.traders, actorId]});
      if ( this.target ) this.#joinActor(actorId);
    }
  }

  /* -------------------------------------------- */

  /**
   * Remove an actor and every line it gives or receives from this trade's source.
   * @param {string} actorId                      The world actor id
   */
  #detachActor(actorId) {
    if ( !this.getSide(actorId) ) return;
    const isTarget = actorId === this._source.target;
    if ( isTarget ) for ( const id of this.participants ) this.#leaveActor(id);
    else if ( this.target ) this.#leaveActor(actorId);
    const involves = line => (line.from === actorId) || (line.to === actorId);
    this.#commit({
      traders: this._source.traders.filter(id => id !== actorId),
      target: isTarget ? null : this._source.target,
      items: this._source.items.filter(line => !involves(line)),
      currency: this._source.currency.filter(line => !involves(line))
    });
    if ( isTarget ) this.updateSource({personality: _replace({})});
    if ( this.isBarter ) this.updateSource({currency: this.#prepareSettlement()});
  }

  /* -------------------------------------------- */

  /**
   * Let an actor's talents change the trade's copy of its target's personality as the actor joins it.
   * @param {string} actorId                      The world actor id
   */
  #joinActor(actorId) {
    this.#callTradeHooks(actorId, "joinTrade");
  }

  /* -------------------------------------------- */

  /**
   * Let an actor's talents change the trade's copy of its target's personality as the actor leaves it.
   * @param {string} actorId                      The world actor id
   */
  #leaveActor(actorId) {
    this.#callTradeHooks(actorId, "leaveTrade");
  }

  /* -------------------------------------------- */

  /**
   * Call an actor's trade hooks on a working copy of the trade's personality, then save the copy.
   * @param {string} actorId                      The world actor id
   * @param {"joinTrade"|"leaveTrade"} hook       The actor hook
   */
  #callTradeHooks(actorId, hook) {
    const personality = this.toObject().personality;
    game.actors.get(actorId)?.callActorHooks(hook, this, personality);
    this.updateSource({personality: _replace(personality)});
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
   * @returns {Promise<void>}
   */
  async addItem({from, to, item, quantity=1}) {
    return this.#transact(trade => {
      trade.#validateDirection({from, to});
      const items = foundry.utils.deepClone(trade._source.items);
      const existing = items.find(l => (l.from === from) && (l.to === to) && (l.item === item));
      if ( existing ) existing.quantity += quantity;
      else items.push({_id: foundry.utils.randomID(), from, to, item, quantity});
      trade.#validateItem(from, item, items);
      trade.#commitItems(items);
    });
  }

  /* -------------------------------------------- */

  /**
   * Settle the currency of the trade so that each trader pays for its own items, and any trader's shortfall is split
   * as evenly as possible among the traders with funds to spare. In a direct trade, whichever side is short pays.
   * @returns {Promise<void>}
   */
  async balance() {
    return this.#transact(trade => {
      const currency = trade.#prepareSettlement({pool: true});
      if ( !foundry.utils.objectsEqual(currency, trade._source.currency) ) trade.#commit({currency});
    });
  }

  /* -------------------------------------------- */

  /**
   * Resolve one of the wares an actor offers in the trade, which is undefined if it is no longer tradeable.
   * @param {string} actorId                      The id of the giving actor
   * @param {string} itemId                       The item id
   * @returns {CrucibleItem|undefined}
   */
  getItem(actorId, itemId) {
    return game.actors.get(actorId)?.tradeWares.get(itemId);
  }

  /* -------------------------------------------- */

  /**
   * Price an item line at the merchant's rate in a barter trade, or at list price in a direct trade.
   * @param {TradeItemLine} line      The item line
   * @param {object} [options]
   * @param {{sell: number, buy: number}|null} [options.rates]  Rates to price at, by default the prepared current rates
   * @returns {number}                The value in base currency units
   */
  getItemValue(line, {rates}={}) {
    if ( rates === undefined ) {
      if ( !this.#state ) throw new Error("CrucibleTradeMessage#getItemValue requires explicit or prepared rates");
      rates = this.#state.rates.current;
    }
    const item = this.getItem(line.from, line.item);
    if ( !item ) return 0;
    let rate = 1;
    if ( rates ) rate = line.from === this.target ? rates.sell : rates.buy;
    return Math.round(item.system.price * line.quantity * rate);
  }

  /* -------------------------------------------- */

  /**
   * Remove an item line from the trade.
   * @param {string} lineId                       The line id
   * @returns {Promise<void>}
   */
  async removeItem(lineId) {
    return this.#transact(trade => {
      if ( !trade.items.some(l => l._id === lineId) ) return;
      trade.#commitItems(trade._source.items.filter(l => l._id !== lineId));
    });
  }

  /* -------------------------------------------- */

  /**
   * Set the currency one actor gives each actor on the opposite side, removing a line whose amount is zero.
   * @param {string} from                         The id of the giving actor
   * @param {Record<string, number>} amounts      Amounts in base currency units, keyed by receiving actor id
   * @returns {Promise<void>}
   */
  async setCurrencies(from, amounts) {
    return this.#transact(trade => {
      let currency = trade._source.currency;
      for ( const [to, amount] of Object.entries(amounts) ) {
        trade.#validateDirection({from, to});
        currency = currency.filter(l => (l.from !== from) || (l.to !== to));
        if ( amount > 0 ) currency.push({from, to, amount});
      }
      trade.#validateCurrency(from, currency);
      trade.#commit({currency});
    });
  }

  /* -------------------------------------------- */

  /**
   * Update an item line, removing it if its quantity becomes zero.
   * @param {string} lineId                       The line id
   * @param {object} changes
   * @param {number} [changes.quantity]           A new quantity
   * @returns {Promise<void>}
   */
  async updateItem(lineId, {quantity}) {
    return this.#transact(trade => {
      let items = foundry.utils.deepClone(trade._source.items);
      const line = items.find(l => l._id === lineId);
      if ( !line || (quantity === undefined) || (line.quantity === quantity) ) return;
      if ( quantity > 0 ) line.quantity = quantity;
      else items = items.filter(l => l !== line);
      if ( quantity > 0 ) trade.#validateItem(line.from, line.item, items);
      trade.#commitItems(items);
    });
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
   * Apply a change to the item lines. In a barter trade, each trader then pays for its own items.
   * @param {TradeItemLine[]} items               The new item lines
   */
  #commitItems(items) {
    this.#commit({items});
    if ( this.isBarter ) this.updateSource({currency: this.#prepareSettlement()});
  }

  /* -------------------------------------------- */

  /**
   * Prepare currency lines in which each trader pays for its own items as far as it can afford, and the target pays
   * each trader it owes as far as it can afford.
   * @param {object} [options]
   * @param {boolean} [options.pool=false]        Split any trader's shortfall among the traders with funds to spare
   * @returns {TradeCurrencyLine[]}
   */
  #prepareSettlement({pool=false}={}) {
    const target = game.actors.get(this.target);
    if ( !target ) return [];
    const funds = id => game.actors.get(id)?.system.currency ?? 0;

    // Net value each trader owes the target for its own items, negative if the target owes the trader
    const owed = new Map(Array.from(this.traders, id => [id, 0]));
    const rates = this.state.rates.current;
    for ( const line of this.items ) {
      const value = this.getItemValue(line, {rates});
      if ( line.to === this.target ) owed.set(line.from, (owed.get(line.from) ?? 0) - value);
      else owed.set(line.to, (owed.get(line.to) ?? 0) + value);
    }

    // Each trader pays for its own items
    const payments = new Map();
    let shortfall = 0;
    for ( const [id, amount] of owed ) {
      const paid = Math.min(amount, funds(id));
      payments.set(id, paid);
      shortfall += amount - paid;
    }

    // Split the shortfall evenly, capped by each trader's spare funds, with the remainder falling to the wealthiest
    if ( pool && shortfall ) {
      const spare = Array.from(payments, ([id, paid]) => ({id, spare: funds(id) - paid}))
        .filter(s => s.spare > 0)
        .sort((a, b) => a.spare - b.spare);
      for ( const [i, {id, spare: available}] of spare.entries() ) {
        const share = Math.min(available, Math.floor(shortfall / (spare.length - i)));
        payments.set(id, payments.get(id) + share);
        shortfall -= share;
      }
    }

    // Currency lines
    const currency = [];
    let targetFunds = target.system.currency;
    for ( const [id, paid] of payments ) {
      if ( paid > 0 ) currency.push({from: id, to: this.target, amount: paid});
      else if ( paid < 0 ) {
        const amount = Math.min(-paid, targetFunds);
        targetFunds -= amount;
        if ( amount > 0 ) currency.push({from: this.target, to: id, amount});
      }
    }
    return currency;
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
    const item = this.getItem(from, itemId);
    if ( !item?.isTradeable ) {
      throw new Error(_loc("TRADE.ERRORS.ItemUnavailable", {item: item?.name ?? itemId, actor: actor.name}));
    }
    const quantity = lines.reduce((total, l) => total + ((l.from === from) && (l.item === itemId) ? l.quantity : 0), 0);
    if ( quantity <= item.system.quantity ) return;
    throw new Error(_loc("TRADE.ERRORS.InsufficientQuantity", {actor: actor.name, item: item.name,
      available: item.system.quantity}));
  }

  /* -------------------------------------------- */
  /*  Barter Checks                               */
  /* -------------------------------------------- */

  /**
   * The DC of a barter check: the target's passive score in the skill, adjusted by its preference for the skill.
   * @param {string} skillId                      A social skill of the target's personality
   * @returns {number}
   */
  getCheckDC(skillId) {
    const target = game.actors.get(this.target);
    const preference = this.personality[skillId]?.preference;
    if ( !target || !preference ) throw new Error(`Invalid barter check skill ${skillId}`);
    return target.system.skills[skillId].passive + SYSTEM.TRADE.preferences[preference].dc;
  }

  /* -------------------------------------------- */

  /**
   * The change in disposition from one barter check: the margin by which it beats or misses its DC.
   * A check flagged to protect failure loses nothing unless it fails critically.
   * @param {StandardCheck} check                 A recorded barter check
   * @returns {number}
   */
  getCheckSwing(check) {
    const swing = check.total - check.data.dc;
    if ( (swing < 0) && !check.isCriticalFailure && check.data.usage.barter?.protectFailure ) return 0;
    return swing;
  }

  /* -------------------------------------------- */

  /**
   * Record a trader's barter check, at most one per trader and one per skill, against the DC this trade sets.
   * @param {StandardCheck} check                 An evaluated skill check made by a trader
   * @returns {Promise<void>}
   */
  async recordCheck(check) {
    return this.#transact(trade => {
      if ( !trade.isBarter ) throw new Error(_loc("TRADE.ERRORS.CheckBarter"));
      const {actorId, type: skillId} = check.data;
      const actor = trade.#getParticipant(actorId);
      if ( !trade.traders.has(actorId) ) throw new Error(_loc("TRADE.ERRORS.Permission"));
      for ( const {data} of trade.checks ) {
        if ( data.actorId === actorId ) throw new Error(_loc("TRADE.ERRORS.CheckTaken", {actor: actor.name}));
        if ( data.type === skillId ) {
          throw new Error(_loc("TRADE.ERRORS.CheckSkill", {skill: _loc(SYSTEM.SKILLS[skillId].label)}));
        }
      }
      const recorded = StandardCheck.fromData(check.toJSON());
      recorded.data.dc = trade.getCheckDC(skillId);
      trade.#checks = [...trade.checks, recorded];
      trade.#commit({});
      trade.updateSource({currency: trade.#prepareSettlement()}); // Re-price at the new rates
      if ( trade.revealsPreference(recorded) ) {
        trade.updateSource({personality: {[skillId]: {revealed: true}}});
      }
    });
  }

  /* -------------------------------------------- */

  /**
   * Does a barter check reveal the target's preference for its skill? A critical success reveals a skill the target
   * favors, and a critical failure one it disfavors. A check flagged to reveal always does.
   * @param {StandardCheck} check                 A recorded barter check
   * @returns {boolean}
   */
  revealsPreference(check) {
    const preference = SYSTEM.TRADE.preferences[this.personality[check.data.type]?.preference];
    if ( !preference ) return false;
    if ( check.data.usage.barter?.reveal ) return true;
    return preference.dc < 0 ? check.isCriticalSuccess : check.isCriticalFailure;
  }

  /* -------------------------------------------- */
  /*  Confirmation and Execution                  */
  /* -------------------------------------------- */

  /**
   * Cancel the trade, so that nothing is exchanged. A net loss of disposition from barter checks lasts in full, and
   * preferences learned during the trade stay learned.
   * @returns {Promise<void>}
   */
  async cancel() {
    return this.#transact(trade => {
      trade.updateSource({status: "cancelled"});
      const target = game.actors.get(trade.target);
      if ( !trade.isBarter || !target?.system.trade ) return;
      const update = {_id: target.id, ...trade.#prepareRevealedUpdate(target)};
      const {initial, current} = trade.state.disposition;
      const net = current - initial;
      if ( net < 0 ) {
        const {min, max} = SYSTEM.TRADE.disposition;
        update["system.trade.disposition"] = Math.clamp(target.system.trade.disposition + net, min, max);
      }
      trade.#targetUpdate = update;
    });
  }

  /* -------------------------------------------- */

  /**
   * Reset the trade to untouched, clearing its ledger and barter checks while keeping its participants.
   * @returns {Promise<void>}
   */
  async reset() {
    return this.#transact(trade => {
      trade.#checks = [];
      trade.#commit({items: [], currency: []});
    });
  }

  /* -------------------------------------------- */

  /**
   * Record whether a user confirms one participating actor's side of the trade, executing it once every signatory
   * has confirmed.
   * @param {string} actorId                      The world actor id
   * @param {boolean} confirmed                   Is the actor's side confirmed?
   * @param {object} [options]
   * @param {User} [options.user]                 The user whose confirmation is recorded, who must own the actor
   * @param {number} [options.revision]           A ledger revision which the trade must still be at
   * @returns {Promise<void>}
   */
  async setConfirmedState(actorId, confirmed, {user=game.user, revision}={}) {
    return this.#transact(trade => {
      const actor = trade.#getParticipant(actorId);
      if ( !actor.testUserPermission(user, "OWNER") ) {
        throw new Error(_loc("TRADE.ERRORS.ConfirmPermission", {actor: actor.name}));
      }
      if ( !confirmed ) {
        if ( actorId in trade.confirmations ) trade.updateSource({confirmations: {[actorId]: _del}});
        return;
      }
      if ( (revision !== undefined) && (revision !== trade.revision) ) throw new Error(_loc("TRADE.ERRORS.Stale"));
      if ( trade.isEmpty ) throw new Error(_loc("TRADE.ERRORS.Empty"));
      if ( !trade.signatories.has(actorId) ) {
        throw new Error(_loc("TRADE.ERRORS.NotSignatory", {actor: actor.name}));
      }
      trade.validateLedger();
      trade.updateSource({confirmations: {[actorId]: user.id}});
    });
  }

  /* -------------------------------------------- */

  /**
   * Execute a confirmed trade and complete its message with a summary, as one atomic batch.
   * A ledger which no longer matches current actor data withdraws every confirmation instead.
   * @returns {Promise<void>}
   */
  async #execute() {
    let operations;
    try {
      this.validateLedger();
      operations = this.#prepareOperations();
    } catch(err) {
      this.#commit({});
      await this.#save();
      throw err;
    }
    this.updateSource({status: "completed", summary: this.#prepareSummary()});
    const message = {action: "update", documentName: "ChatMessage", updates: [this.#prepareMessageUpdate()],
      recursive: false};
    await foundry.documents.modifyBatch([...operations, message]);
  }

  /* -------------------------------------------- */

  /**
   * Prepare the batched database operations which move every item and unit of currency in the ledger.
   * Items join an identical stack owned by the recipient where possible.
   * @returns {DatabaseWriteOperation[]}
   */
  #prepareOperations() {
    const changes = new Map(this.participants.map(id => [id, {currency: 0, quantities: new Map(), create: [],
      purchased: {}}]));
    const adjustQuantity = (actorId, item, delta) => {
      const {quantities} = changes.get(actorId);
      quantities.set(item.id, (quantities.get(item.id) ?? item.system.quantity) + delta);
    };

    // Item lines, where generated stock is purchased rather than reduced
    for ( const line of this.items ) {
      const giver = game.actors.get(line.from);
      const item = this.getItem(line.from, line.item);
      const recipient = game.actors.get(line.to);
      if ( giver.items.has(item.id) ) adjustQuantity(line.from, item, -line.quantity);
      else {
        const {purchased} = changes.get(line.from);
        purchased[item.id] = (purchased[item.id] ?? giver.system.trade.stock.purchased[item.id] ?? 0) + line.quantity;
      }

      // Join a stack the recipient owns, or create a stack, or create each unit of an item which does not stack
      const stackable = item.isStackable();
      const stack = stackable && recipient.itemTypes[item.type].find(o => item.isStackable({target: o}));
      if ( stack ) adjustQuantity(line.to, stack, line.quantity);
      else {
        const data = game.items.fromCompendium(item, {clearFolder: true});
        data.system.quantity = stackable ? line.quantity : 1;
        const create = changes.get(line.to).create;
        for ( let i = 0; i < (stackable ? 1 : line.quantity); i++ ) create.push(foundry.utils.deepClone(data));
      }
    }

    // Currency lines
    for ( const {from, to, amount} of this.currency ) {
      changes.get(from).currency -= amount;
      changes.get(to).currency += amount;
    }

    // Batch operations
    const actorUpdates = [];
    const operations = [];
    for ( const [actorId, {currency, quantities, create, purchased}] of changes ) {
      const actor = game.actors.get(actorId);
      const update = {_id: actorId};
      if ( currency ) update["system.currency"] = actor.system.currency + currency;
      for ( const [itemId, quantity] of Object.entries(purchased) ) {
        update[`system.trade.stock.purchased.${itemId}`] = quantity;
      }
      if ( (actorId === this.target) && this.isBarter && actor.system.trade ) {
        Object.assign(update, this.#prepareBarterUpdate(actor));
      }
      if ( Object.keys(update).length > 1 ) actorUpdates.push(update);
      const updateItems = [];
      const deleteItems = [];
      for ( const [itemId, quantity] of quantities ) {
        if ( quantity > 0 ) updateItems.push({_id: itemId, "system.quantity": quantity});
        else deleteItems.push(itemId);
      }
      operations.push(...actor.defineBatchOperations({}, {createItems: create, updateItems, deleteItems}));
    }
    if ( actorUpdates.length ) operations.unshift({action: "update", documentName: "Actor", updates: actorUpdates});
    return operations;
  }

  /* -------------------------------------------- */

  /**
   * Prepare the changes a barter trade makes to its target: its net swing in disposition, in full if a loss or scaled
   * by retention if a gain, the list value of its items in volume, and the preferences its traders knew.
   * @param {CrucibleActor} target                The target merchant
   * @returns {object}                            Flattened actor update data
   */
  #prepareBarterUpdate(target) {
    const {disposition, volume} = target.system.trade;
    const {min, max} = SYSTEM.TRADE.disposition;
    const {disposition: {retained}, value: {total}} = this.state;
    return {
      "system.trade.disposition": Math.clamp(disposition + retained, min, max),
      "system.trade.volume": volume + total,
      ...this.#prepareRevealedUpdate(target)
    };
  }

  /* -------------------------------------------- */

  /**
   * Prepare the changes which reveal to the target's future trades each preference revealed during this trade.
   * @param {CrucibleActor} target                The target merchant
   * @returns {object}                            Flattened actor update data
   */
  #prepareRevealedUpdate(target) {
    const update = {};
    for ( const [skillId, {revealed}] of Object.entries(this.personality) ) {
      if ( revealed && (skillId in target.system.trade.personality) ) {
        update[`system.trade.personality.${skillId}.revealed`] = true;
      }
    }
    return update;
  }

  /* -------------------------------------------- */

  /**
   * Summarize what each participating actor receives, captured before execution moves the items.
   * @returns {{name: string, items: {name: string, quantity: number}[], currency: number}[]}
   */
  #prepareSummary() {
    const recipients = [];
    for ( const actorId of this.participants ) {
      const items = this.items.filter(l => l.to === actorId).map(l => {
        return {name: this.getItem(l.from, l.item).name, quantity: l.quantity};
      });
      const currency = this.currency.reduce((total, l) => total + (l.to === actorId ? l.amount : 0), 0);
      if ( items.length || currency ) recipients.push({name: game.actors.get(actorId).name, items, currency});
    }
    return recipients;
  }

  /* -------------------------------------------- */
  /*  Persistence                                 */
  /* -------------------------------------------- */

  /**
   * Whisper the trade message to Gamemasters and the owners of every participating actor.
   * @returns {string[]}                          The recipient user ids
   */
  #getWhisperRecipients() {
    const actors = this.participants.map(id => game.actors.get(id)).filter(Boolean);
    const users = game.users.filter(u => u.isGM || actors.some(a => a.testUserPermission(u, "OWNER")));
    return users.map(u => u.id);
  }

  /* -------------------------------------------- */

  /**
   * Prepare the message flavor, which labels the trade status and names its target while in progress.
   * @returns {string}
   */
  #prepareFlavor() {
    const target = game.actors.get(this.target)?.name;
    if ( this.isActive && target ) return _loc("TRADE.STATUSES.ActiveWith", {target});
    return _loc(CrucibleTradeMessage.STATUSES[this.status]);
  }

  /* -------------------------------------------- */

  /**
   * Prepare the message update which stores this trade, labelled by its status and whispered to its participants.
   * @returns {object}
   */
  #prepareMessageUpdate() {
    const update = {
      _id: this.parent.id,
      system: this.toObject(),
      flavor: this.#prepareFlavor(),
      whisper: this.#getWhisperRecipients()
    };
    if ( this.#checks ) update.rolls = this.#checks.map(c => JSON.stringify(c));
    return update;
  }

  /* -------------------------------------------- */

  /**
   * Store this trade in its message, replacing the prior trade data wholesale.
   * @returns {Promise<void>}
   */
  async #save() {
    const operations = [{action: "update", documentName: "ChatMessage", updates: [this.#prepareMessageUpdate()],
      recursive: false}];
    if ( this.#targetUpdate ) operations.unshift({action: "update", documentName: "Actor", updates: [this.#targetUpdate]});
    await foundry.documents.modifyBatch(operations);
  }

  /* -------------------------------------------- */

  /**
   * Change the trade as the current user, who must be able to update its message.
   * The change applies to a copy of the latest trade data, which is then executed if confirmed, otherwise saved.
   * @param {function(CrucibleTradeMessage): void} change   A function which changes the copy, throwing if invalid
   * @returns {Promise<void>}
   */
  async #transact(change) {
    if ( !this.parent.canUserModify(game.user, "update") ) throw new Error(_loc("TRADE.ERRORS.Permission"));
    return CrucibleTradeMessage.#SEMAPHORE.add(async () => {
      const trade = this.parent.system.clone();
      if ( !trade.isActive ) throw new Error(_loc("TRADE.ERRORS.Inactive"));
      await game.actors.get(trade.target)?.generateStock(); // Resolve lines which give generated stock
      change(trade);
      if ( trade.isConfirmed ) await trade.#execute();
      else await trade.#save();
    });
  }

  /* -------------------------------------------- */
  /*  Permissions and Requests                    */
  /* -------------------------------------------- */

  /**
   * May a user cancel this trade? Players may cancel a direct trade in which they own a participant.
   * @param {User} [user]                         The user
   * @returns {boolean}
   */
  canCancel(user=game.user) {
    if ( user.isGM ) return true;
    return !this.isBarter && this.participants.some(id => this.#isOwner(id, user));
  }

  /* -------------------------------------------- */

  /**
   * Would a request from a user to change an item line be allowed? Players change what their own actors give, and
   * buy wares for their own actors in a barter trade.
   * @param {{from: string, to: string}} line     The item line
   * @param {User} [user]                         The user
   * @returns {boolean}
   */
  canModifyLine({from, to}, user=game.user) {
    if ( user.isGM || this.#isOwner(from, user) ) return true;
    return this.isBarter && (from === this.target) && this.#isOwner(to, user);
  }

  /* -------------------------------------------- */

  /**
   * Ask the active Gamemaster to call a method of this trade on behalf of the current user.
   * @param {string} method                       The method name
   * @param {...*} args                           The method arguments
   * @returns {Promise<void>}
   */
  async request(method, ...args) {
    const gm = game.users.activeGM;
    if ( !gm ) throw new Error(_loc("TRADE.ERRORS.NoGM"));
    await gm.query("modifyTrade", {messageId: this.parent.id, method, args});
  }

  /* -------------------------------------------- */

  /**
   * Assert that a request is allowed for the requesting user.
   * @param {boolean} allowed                     Is the request allowed?
   */
  #assertRequestAllowed(allowed) {
    if ( !allowed ) throw new Error(_loc("TRADE.ERRORS.Permission"));
  }

  /* -------------------------------------------- */

  /**
   * Does a user own an actor?
   * @param {string} actorId                      The world actor id
   * @param {User} user                           The user
   * @returns {boolean}
   */
  #isOwner(actorId, user) {
    return !!game.actors.get(actorId)?.testUserPermission(user, "OWNER");
  }

  /* -------------------------------------------- */

  /**
   * May a user start a trade with a target? Players may start one only from their assigned character with another
   * member of the primary party.
   * @param {CrucibleActor|null} target           The prospective target
   * @param {User} [user]                         The user
   * @returns {boolean}
   */
  static canStartTrade(target, user=game.user) {
    if ( user.isGM ) return true;
    const party = crucible.party?.system.actors;
    const trader = user.character;
    return !!party?.has(trader) && party.has(target) && (target !== trader);
  }

  /* -------------------------------------------- */

  /**
   * Handle a request from another user, sent by {@link CrucibleTradeMessage#request}, to change a trade on their
   * behalf. The active Gamemaster asserts that the request is allowed for the requesting user, then performs it.
   * @param {object} params
   * @param {string} params.messageId             The trade ChatMessage id
   * @param {string} params.method                The requested method name
   * @param {Array} params.args                   The requested method arguments
   * @param {{user: User}} context                The query context, which identifies the requesting user
   * @returns {Promise<void>}
   */
  static async handleModifyTrade({messageId, method, args}, {user}) {
    const message = game.messages.get(messageId);
    if ( message?.type !== "trade" ) throw new Error(_loc("TRADE.ERRORS.Inactive"));
    const trade = message.system;
    const getLine = lineId => trade.items.find(l => l._id === lineId);
    switch ( method ) {
      case "addItem": {
        const [line] = args;
        trade.#assertRequestAllowed(trade.canModifyLine(line, user));
        return trade.addItem(line);
      }
      case "cancel":
        trade.#assertRequestAllowed(trade.canCancel(user));
        return trade.cancel();
      case "removeItem": {
        const [lineId] = args;
        const line = getLine(lineId);
        trade.#assertRequestAllowed(!line || trade.canModifyLine(line, user));
        return trade.removeItem(lineId);
      }
      case "updateItem": {
        const [lineId, changes] = args;
        const line = getLine(lineId);
        trade.#assertRequestAllowed(!line || trade.canModifyLine(line, user));
        return trade.updateItem(lineId, changes);
      }
      case "setCurrencies": {
        const [from, amounts] = args;
        trade.#assertRequestAllowed(trade.#isOwner(from, user));
        return trade.setCurrencies(from, amounts);
      }
      case "recordCheck": {
        const check = StandardCheck.fromData(args[0]);
        trade.#assertRequestAllowed((check instanceof StandardCheck) && trade.#isOwner(check.data.actorId, user));
        return trade.recordCheck(check);
      }
      case "setConfirmedState": {
        const [actorId, confirmed, {revision}={}] = args;
        trade.#assertRequestAllowed(trade.#isOwner(actorId, user));
        return trade.setConfirmedState(actorId, confirmed, {user, revision}); // Record the requester's confirmation
      }
      default:
        throw new Error(_loc("TRADE.ERRORS.Permission"));
    }
  }

  /* -------------------------------------------- */

  /**
   * Handle a request from a player, sent by {@link CrucibleTradeMessage.start}, to start a trade from their assigned
   * character with another member of the primary party.
   * @param {object} params
   * @param {string} params.targetId              The world id of the target actor
   * @param {{user: User}} context                The query context, which identifies the requesting user
   * @returns {Promise<void>}
   */
  static async handleStartTrade({targetId}, {user}) {
    const target = game.actors.get(targetId);
    if ( !this.canStartTrade(target, user) ) throw new Error(_loc("TRADE.ERRORS.PartyOnly"));
    return CrucibleTradeMessage.#SEMAPHORE.add(async () => {
      if ( CrucibleTradeMessage.#findActive() ) throw new Error(_loc("TRADE.ERRORS.ActiveTrade"));
      await CrucibleTradeMessage.#create({target, traders: [user.character.id]});
    });
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /**
   * Activate interactive listeners on the rendered trade card.
   * @param {HTMLElement} html                    The rendered ChatMessage element
   */
  activateListeners(html) {
    html.querySelector("[data-trade-join]")?.addEventListener("click", () => {
      crucible.api.applications.CrucibleTradeWindow.join(this.parent);
    });
  }

  /* -------------------------------------------- */

  /**
   * Render the trade card content: a Join control while active, barter checks, and the summary once completed.
   * @returns {Promise<string>}
   */
  async renderCard() {
    return foundry.applications.handlebars.renderTemplate(CrucibleTradeMessage.TEMPLATE, {
      isActive: this.isActive,
      canJoin: this.isActive && (game.user.isGM || this.participants.some(id => this.#isOwner(id, game.user))),
      currencyLabel: _loc("ACTOR.LABELS.Currency"),
      summary: this.summary.map(r => ({...r, label: _loc("TRADE.Receives", {actor: r.name})})),
      checks: await this.renderChecks()
    });
  }

  /* -------------------------------------------- */

  /**
   * Render the barter checks of the trade, each as a standard check with its swing to disposition.
   * @returns {Promise<string>}
   */
  async renderChecks() {
    const rendered = await Promise.all(this.checks.map(c => {
      return c.render({message: this.parent, damage: this.#prepareSwingResult(c)});
    }));
    return rendered.join("");
  }

  /* -------------------------------------------- */

  /**
   * Prepare the result row beneath a barter check: its swing to disposition and the target's preference for its skill,
   * shown to a Gamemaster or once the check reveals it.
   * @param {StandardCheck} check                 A recorded barter check
   * @returns {{display: boolean, label: string, total: string, typeLabel: string}}
   */
  #prepareSwingResult(check) {
    const {preference: id, revealed} = this.personality[check.data.type] ?? {};
    const preference = SYSTEM.TRADE.preferences[id];
    const known = preference && (game.user.isGM || revealed);
    const swing = this.getCheckSwing(check);
    return {
      display: true,
      label: _loc("TRADE.DISPOSITION.Label"),
      total: swing ? swing.signedString() : "0",
      typeLabel: known ? _loc(preference.label) : ""
    };
  }

  /* -------------------------------------------- */

  /**
   * The rates at which a merchant sells and buys items at a disposition.
   * @param {number} disposition                  The merchant's disposition
   * @returns {{sell: number, buy: number}}
   */
  static getRates(disposition) {
    const {sell, buy} = SYSTEM.TRADE.rates;
    return {sell: sell - (disposition / 100), buy: buy + (disposition / 100)};
  }

  /* -------------------------------------------- */

  /**
   * Retrieve a configured stock preset, tolerating an id which no configured preset matches.
   * @param {string|null} id              The preset id
   * @returns {{label: string}|null}      The preset configuration, or null if not configured
   */
  static getTradePreset(id) {
    const presets = crucible.CONFIG.trade.presets;
    return (id && Object.hasOwn(presets, id)) ? presets[id] : null;
  }

  /* -------------------------------------------- */

  /**
   * Prepare the configured stock presets as select options, including a chosen preset which is not configured.
   * @param {string|null} current         The chosen preset id
   * @returns {FormSelectOption[]}
   */
  static getTradePresetOptions(current) {
    const options = Object.entries(crucible.CONFIG.trade.presets).map(([value, {label}]) => ({value, label}));
    if ( current && !this.getTradePreset(current) ) {
      options.push({value: current, label: _loc("TRADE.PRESETS.Unknown", {id: current})});
    }
    return options;
  }

  /* -------------------------------------------- */

  /**
   * Offer Gamemasters a context option to start a trade with an actor in the Actors sidebar.
   * @param {foundry.applications.sidebar.tabs.ActorDirectory} application
   * @param {ContextMenuEntry[]} options
   */
  static addActorContextOptions(application, options) {
    const getActor = li => game.actors.get(li.closest("[data-entry-id]").dataset.entryId);
    options.push({
      label: "TRADE.ACTIONS.Start",
      icon: "fa-solid fa-scale-balanced",
      visible: li => this.canStartTrade(getActor(li)),
      onClick: async (_event, li) => {
        try {
          await this.start({target: getActor(li)});
        } catch(err) {
          ui.notifications.warn(err.message);
        }
      }
    });
  }

  /* -------------------------------------------- */
  /*  Database Workflows                          */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);
    this.#autoJoin();
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onDelete(options, userId) {
    super._onDelete(options, userId);
    foundry.applications.instances.get(`trade-${this.parent.id}`)?.close();
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    if ( this.isActive ) this.#autoJoin();
    else foundry.applications.instances.get(`trade-${this.parent.id}`)?.close();
  }

  /* -------------------------------------------- */

  /**
   * Join the trade once for a player when an actor they own becomes a participant.
   */
  #autoJoin() {
    const autoJoined = CrucibleTradeMessage.#autoJoined;
    if ( !this.isActive || game.user.isGM || autoJoined.has(this.parent.id) ) return;
    if ( !this.participants.some(id => this.#isOwner(id, game.user)) ) return;
    autoJoined.add(this.parent.id);
    crucible.api.applications.CrucibleTradeWindow.join(this.parent);
  }

  /* -------------------------------------------- */
  /*  Factories                                   */
  /* -------------------------------------------- */

  /**
   * Start a new trade brokered by the Gamemasters and open its window. Only one trade is active at a time.
   * An untouched active trade takes the new target instead, unless it is a trade between party members.
   * A player's trade is created by the active Gamemaster and opens for its participants as it is created.
   * @param {object} [options]
   * @param {CrucibleActor} [options.target]      A world actor to trade with
   * @returns {Promise<ChatMessage|null>}         The trade message, an existing one if a trade is in progress
   */
  static async start({target}={}) {
    if ( !game.user.isGM ) {
      if ( !this.canStartTrade(target) ) throw new Error(_loc("TRADE.ERRORS.PartyOnly"));
      const gm = game.users.activeGM;
      if ( !gm ) throw new Error(_loc("TRADE.ERRORS.NoGM"));
      await gm.query("startTrade", {targetId: target.id});
      return CrucibleTradeMessage.#findActive();
    }
    let message = CrucibleTradeMessage.#findActive();
    if ( message ) {
      const trade = message.system;
      const current = game.actors.get(trade.target);
      const isPartyTrade = !!current && !!crucible.party?.system.actors.has(current);
      if ( target && (target !== current) ) {
        if ( trade.isUntouched && !isPartyTrade ) await trade.replaceTarget(target.id);
        else ui.notifications.warn("TRADE.ERRORS.ActiveTrade", {localize: true});
      }
    }
    else message = await CrucibleTradeMessage.#create({target});
    await crucible.api.applications.CrucibleTradeWindow.join(message);
    return message;
  }

  /* -------------------------------------------- */

  /**
   * Create the message of a new trade.
   * @param {object} options
   * @param {CrucibleActor} [options.target]      A world actor to trade with
   * @param {string[]} [options.traders]         The world ids of actors who start as traders
   * @returns {Promise<ChatMessage>}
   */
  static async #create({target, traders=[]}) {
    const targetId = target?.id ?? null;
    const mode = CrucibleTradeMessage.#isMerchant(targetId) ? "barter" : "direct";
    const disposition = CrucibleTradeMessage.#getDisposition(targetId);
    const personality = CrucibleTradeMessage.#getPersonality(targetId);
    const trade = new CrucibleTradeMessage({target: targetId, traders, mode, disposition, personality});
    if ( targetId ) for ( const id of trade.participants ) trade.#joinActor(id);
    return ChatMessage.implementation.create({
      type: "trade",
      system: trade.toObject(),
      flavor: trade.#prepareFlavor(),
      whisper: trade.#getWhisperRecipients()
    });
  }

  /* -------------------------------------------- */

  /**
   * Find the active trade, if any.
   * @returns {ChatMessage|undefined}
   */
  static #findActive() {
    return game.messages.find(m => (m.type === "trade") && m.system.isActive);
  }
}
