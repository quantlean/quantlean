// A simulated exchange that misbehaves on purpose (tests/live/chaos.test.mjs). Random walk ticks every 100 ms on the real clock,
// REST-like latency on orders. What goes wrong is chosen by the tag of the order and by QC_CHAOS_SCENARIO:
//   order tags: partial (three partial fills), duplicate (every event sent twice), reject-sync (placeOrder returns false),
//               reject-async (Submitted, then Invalid from the exchange), throw (placeOrder throws), out-of-order (Filled before
//               Submitted), late-fill (a limit order: the cancel is confirmed, then the exchange reports it filled anyway),
//               vanish (a limit order that is gone from the exchange after a disconnect), unknown (a fill for an order id LEAN
//               never placed is emitted along with the real one), plain (nothing special); round 98: dup-partial (three partial
//               fills with trade ids, the second reported twice), cumulative (the fills reported as cumulative quantities and
//               average prices, the last report twice), dark-fill (a limit order the exchange fills while the link is down,
//               without a report: getOrder tells after the reconnect), timeout-place (placeOrder throws after the exchange
//               took the order), update-refused (updateOrder returns false), no-ack (placeOrder returns true and nothing is
//               ever reported); round 101: late-report (filled while the link is down, the report comes well after the
//               reconciliation), fill-after-snapshot (filled and reported right after the reconciliation read it open);
//               round 102: every fill carries a trade id and the snapshots list the fills, late-report-anonymous (no fills in
//               the snapshot, no id in the report), race-order (a new fill reported before the late report of the credited one),
//               late-report-rounded (the fills of the snapshot without ids and with eight decimals, the report with two)
//               round 104: cancel-replay (a limit order partially filled, cancelled by the strategy, and the partial fill
//               replayed by the exchange after the cancel with the same trade id), hang-place (placeOrder never settles);
//               round 110: split-report (half filled while the link was down and credited from a snapshot without a fills list,
//               then replayed by the exchange as two anonymous reports, then the other half filling at the same price),
//               slow-place (placeOrder answers after three seconds: a reconnect's reconciliation runs while the order is in flight)
//               round 107: freeze-place (placeOrder spins in a synchronous loop: the brokerage thread never returns to its
//               event loop, so nothing of the transport runs any more and nothing the engine posts is read)
//   QC_CHAOS_SCENARIO: disconnect:<at ms>:<for ms> (with a foreign open order appearing meanwhile), flap:<at ms>:<count>,
//               reconcile-throws:<at ms>:<for ms> (getOpenOrders fails on reconnect), lookup-throws:<at ms>:<for ms> (the
//               reconnect's reconciliation reads the open orders but getOrder/getOrders fail: an order gone from the open list
//               cannot be verified), crash:<at ms> (an uncaught exception in
//               the brokerage thread), silent:<at ms>[:<for ms>] (the exchange stops sending ticks without a disconnect, for
//               good or for a while; ping() answers false while silent, so the watcher sees a lost link), bad-tick:<at ms> (a
//               trade without a price and a quote without a time among good ticks), preexisting:<at ms>
//               (a limit order resting at the exchange before the deployment, which fills at <at>: the report carries no LEAN id,
//               only the exchange's), freeze:<at ms> (round 107: the brokerage thread's event loop stops turning at <at>, a
//               synchronous loop that never ends, as a busy wait for a socket or a synchronous HTTP helper would hold it)
//   QC_CHAOS_DURATION_MS stops the deployment. Settings chaos-heartbeat-ms and chaos-ack-ms set the silence and the
//   acknowledgement watchers of the transport (off and 30 s by default).
import fs from 'node:fs';
import { LeanBrokerage } from 'quantlean/live';
import type { LiveSubscription, OrderSnapshot, HoldingSnapshot, CashAmountInput, SymbolSnapshot } from 'quantlean/types/live';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The brokerage thread stops turning its event loop (round 107): a synchronous loop that never ends, as a `while (!connected)`
 * busy wait for a socket or a synchronous HTTP helper that never answers would. The thread is alive, so no `exit` or `error`
 * reaches the engine; its timers (the ticks, the silence and acknowledgement watchers, the duration of the test) never fire,
 * and the calls the engine posts to it (orders, subscriptions, the stop) are never read.
 */
function freeze(): never {
  for (;;) { /* the thread never returns to its event loop */ }
}

interface ChaosFill { tradeId: string; quantity: number; price: number; time: number }
interface ChaosOrder { snapshot: OrderSnapshot; brokerId: string; open: boolean; filled: number; averagePrice: number; fills: ChaosFill[]; vanished?: boolean; canceled?: boolean }
interface FillOptions { repeat?: boolean; tradeId?: string; cumulative?: boolean; silent?: boolean; noPrice?: boolean }

export default class ChaosBrokerage extends LeanBrokerage {
  static brokerageName = 'Chaos Exchange';
  static options = [
    { name: 'chaos-latency-ms', env: 'CHAOS_LATENCY_MS', default: '30', help: 'Simulated REST latency in ms' },
    { name: 'chaos-heartbeat-ms', env: 'CHAOS_HEARTBEAT_MS', default: '0', help: 'Silence watcher of the transport (heartbeatTimeoutMs), 0 = off' },
    { name: 'chaos-ack-ms', env: 'CHAOS_ACK_MS', default: '30000', help: 'Acknowledgement watcher of the transport (orderAckTimeoutMs), 0 = off' },
  ];
  static reconcileOnReconnect = true;

  // the instance values win over the statics in the transport: the tests choose them per run
  get heartbeatTimeoutMs(): number { return Number(this.settings['chaos-heartbeat-ms'] ?? 0); }
  get orderAckTimeoutMs(): number { return Number(this.settings['chaos-ack-ms'] ?? 30000); }

  accountBaseCurrency = 'USD';
  private connected = false;
  private price = 50_000;
  private cash = 100_000;
  private positions = new Map<string, { symbol: SymbolSnapshot; quantity: number; averagePrice: number; marketPrice?: number }>();
  private orders = new Map<number, ChaosOrder>();
  private foreign: OrderSnapshot | null = null;
  private nextBrokerId = 1;
  private ticker: NodeJS.Timeout | null = null;
  private timers: NodeJS.Timeout[] = [];
  private paused = false;
  private silent = false;
  private openOrdersThrow = false;
  private lookupThrow = false;
  private fillAfterSnapshot = 0;
  private reconnected = false;
  /** an order resting at the exchange before the deployment (scenario preexisting): known to the exchange by its own id only */
  private preexisting: OrderSnapshot | null = null;

  private get latency(): number { return Number(this.settings['chaos-latency-ms'] ?? 30); }

  /**
   * The kill switch with a synchronous stretch in front of it (round 110): QC_CHAOS_KILL_SWITCH_BLOCK_MS milliseconds during
   * which the thread beats nothing (a blocking HTTP helper, a synchronous retry loop), after which it goes on cancelling.
   * QC_CHAOS_KILL_SWITCH_MARKER names a file written the moment the thread resumes: proof that it acted after the host
   * declared it frozen.
   */
  async killSwitch(): Promise<void> {
    const block = Number(process.env.QC_CHAOS_KILL_SWITCH_BLOCK_MS ?? 0);
    const marker = process.env.QC_CHAOS_KILL_SWITCH_MARKER;
    // the first instance asked blocks (and says so in a second file); the fresh instance the host starts afterwards runs normally
    const armed = marker ? `${marker}.armed` : null;
    if (block > 0 && (!armed || !fs.existsSync(armed))) {
      if (armed) fs.writeFileSync(armed, '1');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, block);
      if (marker) fs.writeFileSync(marker, String(Date.now()));
      this.log('kill switch resumed after the synchronous block');
    }
    await super.killSwitch();
  }

  /**
   * The venue's open orders outlive the instance when QC_CHAOS_STATE_FILE is set (round 110): written on every change, read
   * back by connect(), so that a fresh instance running the kill switch (the cold kill switch of the host) finds and cancels
   * the orders the dead instance placed, as a real exchange's would; without the file the venue dies with the thread
   */
  private persistOpenOrders(): void {
    const file = process.env.QC_CHAOS_STATE_FILE;
    if (!file) return;
    const open = [...this.orders.values()].filter((o) => o.open).map((o) => ({ id: o.snapshot.id, brokerId: o.brokerId, snapshot: o.snapshot }));
    fs.writeFileSync(file, JSON.stringify({ open, nextBrokerId: this.nextBrokerId }));
  }

  async connect(): Promise<void> {
    await delay(this.latency);
    this.connected = true;
    // positions the account holds before the deployment (setting `chaos-holdings`, a JSON array of {symbol, quantity,
    // averagePrice, marketPrice}): the setup handler must put them on the books and subscribe the ones the strategy did not add
    const holdings = this.settings['chaos-holdings'];
    if (holdings && this.positions.size === 0) {
      for (const p of JSON.parse(String(holdings)) as Array<{ symbol: SymbolSnapshot; quantity: number; averagePrice: number; marketPrice?: number }>) {
        this.positions.set(p.symbol.id ?? p.symbol.value, { symbol: p.symbol, quantity: p.quantity, averagePrice: p.averagePrice, marketPrice: p.marketPrice });
      }
    }
    const file = process.env.QC_CHAOS_STATE_FILE;
    if (file && fs.existsSync(file) && this.orders.size === 0) {
      const state = JSON.parse(fs.readFileSync(file, 'utf8')) as { open: Array<{ id: number; brokerId: string; snapshot: OrderSnapshot }>; nextBrokerId: number };
      for (const o of state.open) this.orders.set(o.id, { snapshot: o.snapshot, brokerId: o.brokerId, open: true, filled: 0, averagePrice: 0, fills: [] });
      this.nextBrokerId = state.nextBrokerId;
      if (state.open.length) this.log(`${state.open.length} open order(s) of a previous instance found at the venue: ${state.open.map((o) => o.brokerId).join(', ')}`);
    }
    if ((process.env.QC_CHAOS_SCENARIO ?? '').startsWith('preexisting')) {
      this.preexisting = { id: 0, brokerIds: ['pre-1'], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Limit', quantity: 0.25, absoluteQuantity: 0.25, limitPrice: 1, status: 'Submitted', time: Date.now(), tag: 'resting before the deployment' };
    }
  }

  /** the link is probed by the transport's silence watcher: an exchange that went silent does not answer */
  async ping(): Promise<boolean> {
    await delay(this.latency);
    return this.connected && !this.silent;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.stop();
  }

  isConnected(): boolean { return this.connected; }

  async getCashBalance(): Promise<CashAmountInput[]> {
    await delay(this.latency);
    return [{ currency: 'USD', amount: this.cash }];
  }

  async getAccountHoldings(): Promise<HoldingSnapshot[]> {
    await delay(this.latency);
    const holdings: HoldingSnapshot[] = [...this.positions.values()].filter((p) => p.quantity !== 0).map((p) => ({ symbol: p.symbol, quantity: p.quantity, averagePrice: p.averagePrice, marketPrice: p.marketPrice ?? this.price, currency: 'USD' }));
    // round 113: after a reconnect the account lists a position whose quantity is not a number (a malformed message of the
    // exchange); the reconciliation must drop that snapshot by name and compare the others
    if (this.reconnected && this.settings['chaos-bad-holding-after-reconnect']) holdings.push({ symbol: { value: 'ETHUSD', market: 'coinbase', securityType: 'Crypto' }, quantity: Number.NaN, averagePrice: 150, marketPrice: 155, currency: 'USD' });
    return holdings;
  }

  async getOpenOrders(): Promise<OrderSnapshot[]> {
    await delay(this.latency);
    if (this.openOrdersThrow) throw new Error('simulated getOpenOrders outage');
    const open = [...this.orders.values()].filter((o) => o.open).map((o) => this.describe(o));
    // round 113: after a reconnect the open list carries an order whose quantity is not a number: the reconciliation cannot
    // tell what is open and must stop by name, cancelling nothing
    if (this.reconnected && this.settings['chaos-bad-order-after-reconnect']) open.push({ id: 0, brokerIds: ['garbled-1'], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Limit', quantity: Number.NaN, absoluteQuantity: Number.NaN, limitPrice: 1, status: 'Submitted', time: Date.now(), tag: 'garbled at the exchange' });
    if (this.foreign) open.push(this.foreign);
    if (this.preexisting) open.push(this.preexisting);
    if (this.fillAfterSnapshot) {
      // the reconciliation has just read the order open: the exchange fills part of it and reports at once, before the answer
      // is applied (the order stays open, so the answer still looks at it); the rest fills later
      const id = this.fillAfterSnapshot;
      this.fillAfterSnapshot = 0;
      const o = this.orders.get(id)!;
      this.timers.push(setTimeout(() => this.fill(id, o.snapshot.limitPrice ?? this.price, 0.4 * o.snapshot.quantity), 1));
      this.timers.push(setTimeout(() => this.fill(id, o.snapshot.limitPrice ?? this.price, 0.6 * o.snapshot.quantity), 600));
    }
    return open;
  }

  /** by brokerIds, or by the LEAN id used as the client order id; null for an order the exchange has forgotten */
  async getOrder(order: OrderSnapshot): Promise<OrderSnapshot | null> {
    await delay(this.latency);
    if (this.lookupThrow) throw new Error('simulated order lookup outage');
    const found = [...this.orders.values()].find((o) => order.brokerIds?.includes(o.brokerId)) ?? this.orders.get(order.id);
    if (!found || found.vanished) return null;
    return this.describe(found);
  }

  private describe(o: ChaosOrder): OrderSnapshot {
    const done = Math.abs(o.filled - o.snapshot.quantity) < 1e-9;
    const status = o.open ? (o.filled !== 0 ? 'PartiallyFilled' : 'Submitted') : done ? 'Filled' : o.canceled ? 'Canceled' : 'Invalid';
    const snapshot: OrderSnapshot = { ...o.snapshot, brokerIds: [o.brokerId], status: status as OrderSnapshot['status'], filledQuantity: o.filled, averageFillPrice: o.averagePrice };
    const tag = o.snapshot.tag ?? '';
    // an exchange that does not list the fills of an order: the engine credits one fill at the average price
    if (tag === 'late-report-anonymous' || tag === 'split-report') return snapshot;
    // an exchange that reports the status and the filled quantity of an order, and no price at all
    if (tag === 'dark-fill-market') { delete snapshot.averageFillPrice; return snapshot; }
    // an exchange whose executions carry no ids and eight decimals, while its reports carry two
    if (tag === 'late-report-rounded') { snapshot.fills = o.fills.map((f) => ({ quantity: f.quantity, price: f.price + 0.00001234, time: f.time })); return snapshot; }
    snapshot.fills = o.fills.map((f) => ({ ...f }));
    return snapshot;
  }

  async placeOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    const tag = order.tag ?? '';
    if (tag === 'reject-sync') return false;
    if (tag === 'throw') throw new Error('simulated exchange error 503');
    if (tag === 'no-ack') return true; // taken, never reported
    if (tag === 'hang-place') return new Promise<boolean>(() => {}); // the call never settles (a socket that never answers)
    // the exchange takes three seconds to answer the placement (round 110): a reconnect and its reconciliation fall inside
    // that window, while the order is on its way and listed nowhere yet
    if (tag === 'slow-place') await delay(3000);
    if (tag === 'freeze-place') freeze(); // the thread itself never comes back: a synchronous loop inside the brokerage
    const brokerId = `chaos-${this.nextBrokerId++}`;
    this.orders.set(order.id, { snapshot: order, brokerId, open: true, filled: 0, averagePrice: 0, fills: [] });
    this.persistOpenOrders();
    const submitted = { orderId: order.id, status: 'Submitted' as const, brokerIds: [brokerId] };
    if (tag === 'timeout-place') {
      // the exchange took the order (it fills a little later) but the answer never came back
      this.timers.push(setTimeout(() => this.fill(order.id, this.price, order.quantity), this.latency * 6));
      throw new Error('simulated timeout waiting for the exchange answer');
    }
    if (tag === 'out-of-order') {
      // the fill report overtakes the acknowledgement
      this.fill(order.id, this.price, order.quantity);
      this.emitOrderEvent(submitted);
      return true;
    }
    this.emitOrderEvent(submitted);
    if (tag === 'duplicate') this.emitOrderEvent(submitted);
    // the exchange works the market order slowly; it matches while the link is down (the disconnect window fills it silently)
    // and its snapshot then carries the status and the filled quantity, no average price and no fills list
    if (tag === 'dark-fill-market') return true;
    if (tag === 'reject-async') {
      this.timers.push(setTimeout(() => {
        const o = this.orders.get(order.id);
        if (o) o.open = false;
        this.emitOrderEvent({ orderId: order.id, status: 'Invalid', message: 'insufficient funds at the exchange' });
      }, this.latency));
      return true;
    }
    if (tag === 'cancel-replay') {
      // a resting limit order the exchange fills in part; the strategy cancels it later, and the exchange replays the partial
      // fill's report after the cancel (cancelOrder)
      this.timers.push(setTimeout(() => this.fill(order.id, order.limitPrice ?? this.price, 0.3 * order.quantity), this.latency * 2));
      return true;
    }
    if (order.type !== 'Market') return true;
    if (tag === 'partial' || tag === 'dup-partial' || tag === 'cumulative') {
      const parts = [0.3, 0.3, 0.4].map((f) => f * order.quantity);
      parts.forEach((q, i) => this.timers.push(setTimeout(() => {
        const tradeId = tag === 'dup-partial' ? `trade-${order.id}-${i}` : undefined;
        this.fill(order.id, this.price, q, { tradeId, cumulative: tag === 'cumulative' });
        // the exchange replays the second part (same trade id) / sends the final report twice (same cumulative quantity)
        if (tag === 'dup-partial' && i === 1) this.fill(order.id, this.price, q, { repeat: true, tradeId });
        if (tag === 'cumulative' && i === 2) this.fill(order.id, this.price, q, { repeat: true, cumulative: true });
      }, this.latency * (i + 1))));
      return true;
    }
    if (tag === 'fill-no-price') {
      // the fill report carries the quantity and no price at all (round 114): the engine must not book the position at 0; the
      // market price stands in, with a warning to the strategy
      this.timers.push(setTimeout(() => this.fill(order.id, this.price, order.quantity, { noPrice: true }), this.latency));
      return true;
    }
    if (tag === 'bad-report') {
      // a malformed report of the exchange (round 113): a fill whose quantity is not a number (NaN travels as JSON null), then a
      // batch that holds a fill without a price next to the real fill of the order. The bad reports must be dropped with a
      // line naming the field, the good report of the batch applied, the deployment go on
      this.timers.push(setTimeout(() => {
        this.emitOrderEvent({ orderId: order.id, status: 'Filled', fillPrice: this.price, fillQuantity: Number.NaN, message: 'a fill with no quantity' });
        const o = this.orders.get(order.id)!;
        const price = this.price;
        const tradeId = `trade-${order.id}-0`;
        o.fills.push({ tradeId, quantity: order.quantity, price, time: Date.now() });
        o.averagePrice = price;
        o.filled = order.quantity;
        o.open = false;
        const fee = Math.round(Math.abs(order.quantity * price) * 0.001 * 100) / 100;
        this.cash -= order.quantity * price + fee;
        const key = order.symbol.id ?? order.symbol.value;
        const pos = this.positions.get(key) ?? { symbol: order.symbol, quantity: 0, averagePrice: 0 };
        pos.averagePrice = pos.quantity + order.quantity !== 0 ? (pos.averagePrice * pos.quantity + price * order.quantity) / (pos.quantity + order.quantity) : 0;
        pos.quantity += order.quantity;
        this.positions.set(key, pos);
        this.persistOpenOrders();
        this.emitOrderEvents([
          { orderId: 9999, status: 'Filled', fillPrice: Number.NaN, fillQuantity: 1, message: 'a fill with no price' },
          { orderId: order.id, status: 'Filled', fillPrice: price, fillQuantity: order.quantity, fee, feeCurrency: 'USD', message: 'filled', tradeId },
        ]);
        this.emitAccountChanged('USD', Number.NaN);
        this.emitAccountChanged('USD', this.cash);
        this.emitOrderIdChanged(Number.NaN, ['garbled-id']);
        this.log('bad reports pushed');
      }, this.latency));
      return true;
    }
    this.timers.push(setTimeout(() => {
      if (tag === 'unknown') this.emitOrderEvent({ orderId: 9999, status: 'Filled', fillPrice: this.price, fillQuantity: 1, message: 'fill for an order LEAN never placed' });
      this.fill(order.id, this.price, order.quantity);
      if (tag === 'duplicate') this.fill(order.id, this.price, order.quantity, { repeat: true });
      // the exchange acknowledges a cancel it received after the match: a Canceled report follows the Filled one
      if (tag === 'cancel-after-fill') this.timers.push(setTimeout(() => this.emitOrderEvent({ orderId: order.id, status: 'Canceled', message: 'cancel acknowledged after the fill' }), this.latency * 2));
    }, this.latency));
    return true;
  }

  async updateOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    const existing = this.orders.get(order.id);
    if (!existing?.open) return false;
    if ((existing.snapshot.tag ?? '') === 'update-refused') return false; // the exchange does not allow amendments
    existing.snapshot = order;
    this.emitOrderEvent({ orderId: order.id, status: 'UpdateSubmitted', message: 'updated' });
    return true;
  }

  async cancelOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    // by LEAN's id, else by the exchange's: a fresh instance running the kill switch knows the orders by their broker ids only
    const existing = this.orders.get(order.id) ?? [...this.orders.values()].find((o) => order.brokerIds?.includes(o.brokerId));
    if (!existing?.open) return false;
    if ((existing.snapshot.tag ?? '') === 'phantom-cancel') {
      // the exchange acknowledges the cancel and loses it: the order stays open at the venue while LEAN has it Canceled
      this.log(`cancel of ${existing.brokerId} acknowledged and lost at the exchange`);
      this.emitOrderEvent({ orderId: order.id, status: 'Canceled', message: 'canceled' });
      return true;
    }
    existing.open = false;
    existing.canceled = true;
    this.persistOpenOrders();
    this.log(`cancelled ${existing.brokerId} (order ${existing.snapshot.id})`);
    this.emitOrderEvent({ orderId: order.id, status: 'Canceled', message: 'canceled' });
    // LEAN rewrites the order's tag with the cancel request's tag: the scenario is in the tag the order was placed with
    if ((existing.snapshot.tag ?? '') === 'late-fill') {
      // the exchange had already matched it when the cancel arrived: a fill report follows the cancel confirmation
      this.timers.push(setTimeout(() => {
        existing.open = true;
        this.fill(order.id, existing.snapshot.limitPrice ?? this.price, existing.snapshot.quantity);
      }, this.latency * 2));
    }
    if ((existing.snapshot.tag ?? '') === 'cancel-replay' && existing.fills.length) {
      // the exchange replays the execution report of the partial fill (the same trade id) once the order is cancelled
      const recorded = existing.fills[existing.fills.length - 1];
      this.timers.push(setTimeout(() => this.fill(order.id, recorded.price, recorded.quantity, { repeat: true, tradeId: recorded.tradeId }), this.latency * 2));
    }
    return true;
  }

  start(): void {
    this.ticker = setInterval(() => this.tick(), 100);
    const scenario = process.env.QC_CHAOS_SCENARIO ?? '';
    const [kind, a, b] = scenario.split(':');
    const at = Number(a ?? 0);
    const after = (ms: number, fn: () => void) => this.timers.push(setTimeout(fn, ms));
    if (kind === 'disconnect' || kind === 'reconcile-throws' || kind === 'lookup-throws') {
      after(at, () => {
        this.paused = true;
        this.emitDisconnected('simulated link loss');
        after(Number(b), () => {
          this.paused = false;
          for (const o of this.orders.values()) {
            if (o.open && o.snapshot.tag === 'vanish') { o.open = false; o.vanished = true; }
            // matched while the link was down: the exchange knows, nobody was told
            if (o.open && o.snapshot.tag === 'dark-fill') this.fill(o.snapshot.id, o.snapshot.limitPrice ?? this.price, o.snapshot.quantity, { silent: true });
            if (o.open && o.snapshot.tag === 'dark-fill-market') this.fill(o.snapshot.id, this.price, o.snapshot.quantity, { silent: true });
            if (o.open && (o.snapshot.tag === 'late-report' || o.snapshot.tag === 'late-report-anonymous' || o.snapshot.tag === 'late-report-rounded')) {
              // matched while the link was down, and the report of it comes long after the reconciliation has read the state
              const price = o.snapshot.limitPrice ?? this.price;
              this.fill(o.snapshot.id, price, o.snapshot.quantity, { silent: true });
              const recorded = o.fills[o.fills.length - 1];
              const tradeId = o.snapshot.tag === 'late-report' ? recorded.tradeId : undefined;
              after(600, () => this.emitOrderEvent({ orderId: o.snapshot.id, status: 'Filled', fillPrice: price, fillQuantity: o.snapshot.quantity, tradeId, message: 'late report of the fill' }));
            }
            if (o.open && o.snapshot.tag === 'race-order') {
              // 0.6 matched while the link was down (reported late), then a new fill of 0.4 at another price reported at once,
              // before the late report: the new fill must keep its own price, the late report must be dropped
              const price = o.snapshot.limitPrice ?? this.price;
              this.fill(o.snapshot.id, price, 0.6 * o.snapshot.quantity, { silent: true });
              const recorded = o.fills[o.fills.length - 1];
              after(400, () => this.fill(o.snapshot.id, price * 1.1, 0.4 * o.snapshot.quantity));
              after(700, () => this.emitOrderEvent({ orderId: o.snapshot.id, status: 'PartiallyFilled', fillPrice: recorded.price, fillQuantity: recorded.quantity, tradeId: recorded.tradeId, message: 'late report of the fill' }));
            }
            if (o.open && o.snapshot.tag === 'split-report') {
              // half matched while the link was down, credited by the reconciliation from a snapshot without a fills list (one
              // anonymous credit of 0.5 at the limit price); the exchange then replays the execution stream of that half as two
              // anonymous reports (0.3 and 0.2), and the other half fills afterwards at the same limit price: a new fill of the
              // same quantity and price as the credit, which the engine must apply (round 110)
              const price = o.snapshot.limitPrice ?? this.price;
              const id = o.snapshot.id;
              const quantity = o.snapshot.quantity;
              this.fill(id, price, 0.5 * quantity, { silent: true });
              after(600, () => this.emitOrderEvent({ orderId: id, status: 'PartiallyFilled', fillPrice: price, fillQuantity: 0.3 * quantity, message: 'replayed execution 1 of the fill while the link was down' }));
              after(700, () => this.emitOrderEvent({ orderId: id, status: 'PartiallyFilled', fillPrice: price, fillQuantity: 0.2 * quantity, message: 'replayed execution 2 of the fill while the link was down' }));
              after(1300, () => this.fill(id, price, 0.5 * quantity));
            }
            // fill-after-snapshot: armed here, fired by the next getOpenOrders (the reconciliation's read), so that the fill is
            // reported after the snapshot and before the answer whatever the latencies
            if (o.open && o.snapshot.tag === 'fill-after-snapshot') this.fillAfterSnapshot = o.snapshot.id;
          }
          if (kind === 'disconnect') {
            // an order placed outside LEAN while the link was down (another client of the same account)
            const first = [...this.orders.values()][0]?.snapshot;
            if (first) this.foreign = { ...first, id: 0, brokerIds: ['foreign-1'], tag: 'placed elsewhere', status: 'Submitted', type: 'Limit', limitPrice: 1, quantity: 0.25, absoluteQuantity: 0.25 };
          }
          this.openOrdersThrow = kind === 'reconcile-throws';
          this.lookupThrow = kind === 'lookup-throws';
          this.reconnected = true;
          this.emitReconnected('simulated link restored');
          after(500, () => { this.openOrdersThrow = false; this.lookupThrow = false; });
        });
      });
    } else if (kind === 'flap') {
      const count = Number(b ?? 3);
      for (let i = 0; i < count; i++) {
        after(at + i * 400, () => { this.paused = true; this.emitDisconnected(`flap ${i + 1} down`); });
        after(at + i * 400 + 150, () => { this.paused = false; this.emitReconnected(`flap ${i + 1} up`); });
      }
    } else if (kind === 'crash') {
      after(at, () => { throw new Error('simulated crash of the brokerage thread'); });
    } else if (kind === 'freeze') {
      after(at, freeze);
    } else if (kind === 'silent') {
      after(at, () => { this.silent = true; });
      if (b) after(at + Number(b), () => { this.silent = false; });
    } else if (kind === 'bad-tick') {
      // a malformed message of the exchange: a trade without a price (NaN) next to good ticks, then a quote with no time
      after(at, () => {
        for (const [id, configs] of this.subscriptions) {
          if ((configs[0] as LiveSubscription).securityType !== 'Crypto') continue;
          const now = Date.now();
          this.pushTicks(id, [
            { time: now, type: 'trade', price: this.price, quantity: 0.01 },
            { time: now, type: 'trade', price: Number.NaN, quantity: 0.01 },
            { time: now, type: 'trade', price: this.price + 0.01, quantity: 0.02 },
          ]);
          this.pushTicks(id, [{ time: Number.POSITIVE_INFINITY, type: 'quote', bidPrice: this.price - 0.5, bidSize: 1, askPrice: this.price + 0.5, askSize: 1 }]);
          this.log('bad ticks pushed');
        }
      });
    } else if (kind === 'preexisting') {
      // the resting order fills: the exchange reports it under its own id, LEAN gave it an id of its own at start
      after(at, () => {
        const resting = this.preexisting;
        if (!resting) return;
        this.preexisting = null;
        const price = this.price;
        const key = resting.symbol.id ?? resting.symbol.value;
        const pos = this.positions.get(key) ?? { symbol: resting.symbol, quantity: 0, averagePrice: 0 };
        pos.averagePrice = (pos.averagePrice * pos.quantity + price * resting.quantity) / (pos.quantity + resting.quantity);
        pos.quantity += resting.quantity;
        this.positions.set(key, pos);
        this.cash -= resting.quantity * price;
        this.emitOrderEvent({ orderId: 0, brokerIds: ['pre-1'], status: 'Filled', fillPrice: price, fillQuantity: resting.quantity, fee: 1, feeCurrency: 'USD', tradeId: 'pre-trade-1', message: 'the resting order filled' });
      });
    }
    const duration = Number(process.env.QC_CHAOS_DURATION_MS ?? 0);
    if (duration > 0) after(duration, () => this.engine?.stop());
  }

  stop(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private tick(): void {
    if (this.paused || this.silent || !this.connected) return;
    this.price = Math.round((this.price + (Math.random() - 0.5) * 20) * 100) / 100;
    const now = Date.now();
    for (const [id, configs] of this.subscriptions) {
      const sub = configs[0] as LiveSubscription;
      if (sub.securityType !== 'Crypto') continue;
      this.pushTicks(id, [
        { time: now, type: 'trade', price: this.price, quantity: 0.01 },
        { time: now, type: 'quote', bidPrice: this.price - 0.5, bidSize: 1, askPrice: this.price + 0.5, askSize: 1 },
      ]);
    }
  }

  private fill(orderId: number, price: number, quantity: number, { repeat = false, tradeId, cumulative = false, silent = false, noPrice = false }: FillOptions = {}): void {
    const o = this.orders.get(orderId);
    if (!o || (!o.open && !repeat)) return;
    // every fill has the exchange's id; a repeat carries the id of the fill it repeats (cumulative reports carry none)
    if (!repeat) tradeId ??= `trade-${orderId}-${o.fills.length}`;
    else tradeId ??= o.fills[o.fills.length - 1]?.tradeId;
    if (!repeat) {
      o.fills.push({ tradeId: tradeId!, quantity, price, time: Date.now() });
      o.averagePrice = o.filled + quantity !== 0 ? (o.averagePrice * o.filled + price * quantity) / (o.filled + quantity) : 0;
      o.filled += quantity;
      const fee = Math.round(Math.abs(quantity * price) * 0.001 * 100) / 100;
      this.cash -= quantity * price + fee;
      const key = o.snapshot.symbol.id ?? o.snapshot.symbol.value;
      const pos = this.positions.get(key) ?? { symbol: o.snapshot.symbol, quantity: 0, averagePrice: 0 };
      pos.averagePrice = pos.quantity + quantity !== 0 ? (pos.averagePrice * pos.quantity + price * quantity) / (pos.quantity + quantity) : 0;
      pos.quantity += quantity;
      this.positions.set(key, pos);
      if (Math.abs(o.filled - o.snapshot.quantity) < 1e-9) { o.open = false; this.persistOpenOrders(); }
    }
    if (silent) return;
    const fee = Math.round(Math.abs(quantity * price) * 0.001 * 100) / 100;
    const done = Math.abs(o.filled - o.snapshot.quantity) < 1e-9;
    const status = done ? 'Filled' as const : 'PartiallyFilled' as const;
    const message = repeat ? 'duplicate report' : done ? 'filled' : 'partial';
    if (cumulative) this.emitOrderEvent({ orderId, status, cumulativeFillQuantity: o.filled, averageFillPrice: o.averagePrice, fee, feeCurrency: 'USD', message, tradeId });
    // an exchange whose fill reports carry the quantity and no price (the venue publishes the price on another channel)
    else if (noPrice) this.emitOrderEvent({ orderId, status, fillQuantity: quantity, fee, feeCurrency: 'USD', message, tradeId });
    else this.emitOrderEvent({ orderId, status, fillPrice: price, fillQuantity: quantity, fee, feeCurrency: 'USD', message, tradeId });
    if (!repeat) this.emitAccountChanged('USD', this.cash);
  }
}
