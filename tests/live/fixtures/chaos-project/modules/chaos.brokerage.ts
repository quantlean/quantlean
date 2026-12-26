// A simulated exchange that misbehaves on purpose (tests/live/chaos.test.mjs). Random walk ticks every 100 ms on the real clock,
// REST-like latency on orders. What goes wrong is chosen by the tag of the order and by QC_CHAOS_SCENARIO:
//   order tags: partial (three partial fills), duplicate (every event sent twice), reject-sync (placeOrder returns false),
//               reject-async (Submitted, then Invalid from the exchange), throw (placeOrder throws), out-of-order (Filled before
//               Submitted), late-fill (a limit order: the cancel is confirmed, then the exchange reports it filled anyway),
//               vanish (a limit order that is gone from the exchange after a disconnect), unknown (a fill for an order id LEAN
//               never placed is emitted along with the real one), plain (nothing special)
//   QC_CHAOS_SCENARIO: disconnect:<at ms>:<for ms> (with a foreign open order appearing meanwhile), flap:<at ms>:<count>,
//               reconcile-throws:<at ms>:<for ms> (getOpenOrders fails on reconnect), crash:<at ms> (an uncaught exception in
//               the brokerage thread), silent:<at ms> (the exchange stops sending ticks without a disconnect)
//   QC_CHAOS_DURATION_MS stops the deployment.
import { LeanBrokerage } from 'quantlean/live';
import type { LiveSubscription, OrderSnapshot, HoldingSnapshot, CashAmountInput, SymbolSnapshot } from 'quantlean/types/live';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface ChaosOrder { snapshot: OrderSnapshot; brokerId: string; open: boolean; filled: number }

export default class ChaosBrokerage extends LeanBrokerage {
  static brokerageName = 'Chaos Exchange';
  static options = [{ name: 'chaos-latency-ms', env: 'CHAOS_LATENCY_MS', default: '30', help: 'Simulated REST latency in ms' }];
  static reconcileOnReconnect = true;

  accountBaseCurrency = 'USD';
  private connected = false;
  private price = 50_000;
  private cash = 100_000;
  private positions = new Map<string, { symbol: SymbolSnapshot; quantity: number; averagePrice: number }>();
  private orders = new Map<number, ChaosOrder>();
  private foreign: OrderSnapshot | null = null;
  private nextBrokerId = 1;
  private ticker: NodeJS.Timeout | null = null;
  private timers: NodeJS.Timeout[] = [];
  private paused = false;
  private silent = false;
  private openOrdersThrow = false;

  private get latency(): number { return Number(this.settings['chaos-latency-ms'] ?? 30); }

  async connect(): Promise<void> {
    await delay(this.latency);
    this.connected = true;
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
    return [...this.positions.values()].filter((p) => p.quantity !== 0).map((p) => ({ symbol: p.symbol, quantity: p.quantity, averagePrice: p.averagePrice, marketPrice: this.price, currency: 'USD' }));
  }

  async getOpenOrders(): Promise<OrderSnapshot[]> {
    await delay(this.latency);
    if (this.openOrdersThrow) throw new Error('simulated getOpenOrders outage');
    const open = [...this.orders.values()].filter((o) => o.open).map((o) => ({ ...o.snapshot, brokerIds: [o.brokerId], status: 'Submitted' as const }));
    if (this.foreign) open.push(this.foreign);
    return open;
  }

  async placeOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    const tag = order.tag ?? '';
    if (tag === 'reject-sync') return false;
    if (tag === 'throw') throw new Error('simulated exchange error 503');
    const brokerId = `chaos-${this.nextBrokerId++}`;
    this.orders.set(order.id, { snapshot: order, brokerId, open: true, filled: 0 });
    const submitted = { orderId: order.id, status: 'Submitted' as const, brokerIds: [brokerId] };
    if (tag === 'out-of-order') {
      // the fill report overtakes the acknowledgement
      this.fill(order.id, this.price, order.quantity);
      this.emitOrderEvent(submitted);
      return true;
    }
    this.emitOrderEvent(submitted);
    if (tag === 'duplicate') this.emitOrderEvent(submitted);
    if (tag === 'reject-async') {
      this.timers.push(setTimeout(() => {
        const o = this.orders.get(order.id);
        if (o) o.open = false;
        this.emitOrderEvent({ orderId: order.id, status: 'Invalid', message: 'insufficient funds at the exchange' });
      }, this.latency));
      return true;
    }
    if (order.type !== 'Market') return true;
    if (tag === 'partial') {
      const parts = [0.3, 0.3, 0.4].map((f) => f * order.quantity);
      parts.forEach((q, i) => this.timers.push(setTimeout(() => this.fill(order.id, this.price, q), this.latency * (i + 1))));
      return true;
    }
    this.timers.push(setTimeout(() => {
      if (tag === 'unknown') this.emitOrderEvent({ orderId: 9999, status: 'Filled', fillPrice: this.price, fillQuantity: 1, message: 'fill for an order LEAN never placed' });
      this.fill(order.id, this.price, order.quantity);
      if (tag === 'duplicate') this.fill(order.id, this.price, order.quantity, true);
    }, this.latency));
    return true;
  }

  async updateOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    const existing = this.orders.get(order.id);
    if (!existing?.open) return false;
    existing.snapshot = order;
    this.emitOrderEvent({ orderId: order.id, status: 'UpdateSubmitted', message: 'updated' });
    return true;
  }

  async cancelOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    const existing = this.orders.get(order.id);
    if (!existing?.open) return false;
    existing.open = false;
    this.emitOrderEvent({ orderId: order.id, status: 'Canceled', message: 'canceled' });
    // LEAN rewrites the order's tag with the cancel request's tag: the scenario is in the tag the order was placed with
    if ((existing.snapshot.tag ?? '') === 'late-fill') {
      // the exchange had already matched it when the cancel arrived: a fill report follows the cancel confirmation
      this.timers.push(setTimeout(() => {
        existing.open = true;
        this.fill(order.id, existing.snapshot.limitPrice ?? this.price, existing.snapshot.quantity);
      }, this.latency * 2));
    }
    return true;
  }

  start(): void {
    this.ticker = setInterval(() => this.tick(), 100);
    const scenario = process.env.QC_CHAOS_SCENARIO ?? '';
    const [kind, a, b] = scenario.split(':');
    const at = Number(a ?? 0);
    const after = (ms: number, fn: () => void) => this.timers.push(setTimeout(fn, ms));
    if (kind === 'disconnect' || kind === 'reconcile-throws') {
      after(at, () => {
        this.paused = true;
        this.emitDisconnected('simulated link loss');
        after(Number(b), () => {
          this.paused = false;
          for (const o of this.orders.values()) if (o.open && o.snapshot.tag === 'vanish') o.open = false;
          if (kind === 'disconnect') {
            // an order placed outside LEAN while the link was down (another client of the same account)
            const first = [...this.orders.values()][0]?.snapshot;
            if (first) this.foreign = { ...first, id: 0, brokerIds: ['foreign-1'], tag: 'placed elsewhere', status: 'Submitted', type: 'Limit', limitPrice: 1, quantity: 0.25, absoluteQuantity: 0.25 };
          }
          this.openOrdersThrow = kind === 'reconcile-throws';
          this.emitReconnected('simulated link restored');
          after(500, () => { this.openOrdersThrow = false; });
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
    } else if (kind === 'silent') {
      after(at, () => { this.silent = true; });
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

  private fill(orderId: number, price: number, quantity: number, repeat = false): void {
    const o = this.orders.get(orderId);
    if (!o || (!o.open && !repeat)) return;
    if (!repeat) {
      o.filled += quantity;
      const fee = Math.round(Math.abs(quantity * price) * 0.001 * 100) / 100;
      this.cash -= quantity * price + fee;
      const key = o.snapshot.symbol.id ?? o.snapshot.symbol.value;
      const pos = this.positions.get(key) ?? { symbol: o.snapshot.symbol, quantity: 0, averagePrice: 0 };
      pos.averagePrice = pos.quantity + quantity !== 0 ? (pos.averagePrice * pos.quantity + price * quantity) / (pos.quantity + quantity) : 0;
      pos.quantity += quantity;
      this.positions.set(key, pos);
      if (Math.abs(o.filled - o.snapshot.quantity) < 1e-9) o.open = false;
    }
    const fee = Math.round(Math.abs(quantity * price) * 0.001 * 100) / 100;
    const done = Math.abs(o.filled - o.snapshot.quantity) < 1e-9;
    this.emitOrderEvent({ orderId, status: done ? 'Filled' : 'PartiallyFilled', fillPrice: price, fillQuantity: quantity, fee, feeCurrency: 'USD', message: repeat ? 'duplicate report' : done ? 'filled' : 'partial' });
    if (!repeat) this.emitAccountChanged('USD', this.cash);
  }
}
