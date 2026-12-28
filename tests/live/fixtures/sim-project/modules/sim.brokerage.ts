// Simulated exchange brokerage (tests/live and the template of docs/10-brokerage.md): random walk ticks every 100 ms on the
// real clock, REST-like latency on orders, fills with a 0.1% fee, scripted disconnects (QC_SIM_SCENARIO=disconnect:<at ms>:<for ms|never>)
// and an automatic stop after QC_SIM_DURATION_MS. State the account already has when the algorithm deploys (a restart):
// QC_SIM_CASH=<usd>, QC_SIM_HOLDINGS=<ticker>:<quantity>:<averagePrice>[,...], QC_SIM_OPEN_ORDER=<ticker>:<quantity>:<limitPrice>.
import { LeanBrokerage } from 'quantlean/live';
import type { LiveSubscription, OrderSnapshot, HoldingSnapshot, CashAmountInput, SymbolSnapshot } from 'quantlean/types/live';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface SimOrder { snapshot: OrderSnapshot; brokerId: string; open: boolean }

export default class SimBrokerage extends LeanBrokerage {
  static brokerageName = 'Sim Exchange';
  static options = [
    { name: 'sim-latency-ms', env: 'SIM_LATENCY_MS', default: '40', help: 'Simulated REST latency in ms' },
    { name: 'sim-api-key', env: 'SIM_API_KEY', secret: true, default: 'demo', help: 'API key of the simulated exchange' },
  ];
  static reconcileOnReconnect = true;
  // `quantlean live deploy --testnet` (or SIM_EXCHANGE_TESTNET=true, "sim-exchange-testnet" in lean.json) → this.isTestnet / this.endpoint
  static testnet = true;
  static endpoints = {
    live: { rest: 'https://api.sim.exchange', ws: 'wss://stream.sim.exchange' },
    testnet: { rest: 'https://testnet.sim.exchange', ws: 'wss://testnet-stream.sim.exchange' },
  };

  accountBaseCurrency = 'USD';
  private connected = false;
  private price = 50_000;
  private cash = 100_000;
  private positions = new Map<string, { symbol: SymbolSnapshot; quantity: number; averagePrice: number }>();
  private orders = new Map<number, SimOrder>();
  private nextBrokerId = 1;
  private ticker: NodeJS.Timeout | null = null;
  private timers: NodeJS.Timeout[] = [];
  private paused = false;
  private startedAt = 0;

  private get latency(): number { return Number(this.settings['sim-latency-ms'] ?? 40); }

  private crypto(ticker: string): SymbolSnapshot { return { value: ticker, market: 'coinbase', securityType: 'Crypto' }; }

  async connect(): Promise<void> {
    if (this.settings['sim-api-key'] === 'bad') throw new Error('invalid API key');
    await delay(this.latency);
    this.connected = true;
    // the account as the exchange has it before this deployment
    if (process.env.QC_SIM_CASH) this.cash = Number(process.env.QC_SIM_CASH);
    for (const spec of (process.env.QC_SIM_HOLDINGS ?? '').split(',').filter(Boolean)) {
      const [ticker, quantity, averagePrice] = spec.split(':');
      this.positions.set(ticker, { symbol: this.crypto(ticker), quantity: Number(quantity), averagePrice: Number(averagePrice) });
    }
    const open = process.env.QC_SIM_OPEN_ORDER;
    if (open && this.orders.size === 0) {
      const [ticker, quantity, limitPrice] = open.split(':');
      const brokerId = `sim-${this.nextBrokerId++}`;
      // an order LEAN does not know (id 0): LEAN gives it an id of its own when it loads the open orders
      const snapshot: OrderSnapshot = { id: 0, brokerIds: [brokerId], symbol: this.crypto(ticker), type: 'Limit', quantity: Number(quantity), limitPrice: Number(limitPrice), status: 'Submitted', time: Date.now() - 60_000, tag: 'from the exchange' };
      this.orders.set(-1, { snapshot, brokerId, open: true });
    }
    this.log(`connected to ${this.endpoint.rest}${this.isTestnet ? ' (testnet)' : ' (live)'} with key ${this.settings['sim-api-key']?.length ?? 0} chars, latency ${this.latency} ms`);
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
    // the exchange quotes BTCUSD only; another coin is marked at its average price
    return [...this.positions.values()].filter((p) => p.quantity !== 0).map((p) => ({ symbol: p.symbol, quantity: p.quantity, averagePrice: p.averagePrice, marketPrice: p.symbol.value === 'BTCUSD' ? this.price : p.averagePrice, currency: 'USD' }));
  }

  async getOpenOrders(): Promise<OrderSnapshot[]> {
    await delay(this.latency);
    return [...this.orders.values()].filter((o) => o.open).map((o) => ({ ...o.snapshot, brokerIds: [o.brokerId], status: 'Submitted' }));
  }

  async placeOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    if (order.tag === 'reject') return false;
    const brokerId = `sim-${this.nextBrokerId++}`;
    this.orders.set(order.id, { snapshot: order, brokerId, open: true });
    this.emitOrderEvent({ orderId: order.id, status: 'Submitted', brokerIds: [brokerId] });
    if (order.type === 'Market') this.timers.push(setTimeout(() => this.fill(order.id, this.price), this.latency));
    return true;
  }

  /** an order by LEAN id, or by the exchange's own id for one that was open before this deployment */
  private find(order: OrderSnapshot): SimOrder | undefined {
    return this.orders.get(order.id) ?? [...this.orders.values()].find((o) => order.brokerIds.includes(o.brokerId));
  }

  async updateOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    const existing = this.find(order);
    if (!existing?.open) return false;
    existing.snapshot = order;
    this.emitOrderEvent({ orderId: order.id, status: 'UpdateSubmitted', message: 'updated' });
    return true;
  }

  async cancelOrder(order: OrderSnapshot): Promise<boolean> {
    await delay(this.latency);
    const existing = this.find(order);
    if (!existing?.open) return false;
    existing.open = false;
    this.emitOrderEvent({ orderId: order.id, brokerIds: [existing.brokerId], status: 'Canceled', message: `canceled (brokerIds in the request: ${order.brokerIds.join('/') || 'none'})` });
    return true;
  }

  start(): void {
    this.startedAt = Date.now();
    this.ticker = setInterval(() => this.tick(), 100);
    const scenario = process.env.QC_SIM_SCENARIO ?? '';
    const m = /^disconnect:(\d+):(\d+|never)$/.exec(scenario);
    if (m) {
      this.timers.push(setTimeout(() => {
        this.paused = true;
        this.emitDisconnected('simulated link loss');
        if (m[2] !== 'never') {
          this.timers.push(setTimeout(() => {
            this.paused = false;
            // one of LEAN's open orders vanished while we were away: the reconciliation must cancel it in LEAN
            for (const o of this.orders.values()) if (o.open && o.snapshot.tag === 'vanish') o.open = false;
            this.emitReconnected('simulated link restored');
          }, Number(m[2])));
        }
      }, Number(m[1])));
    }
    const duration = Number(process.env.QC_SIM_DURATION_MS ?? 0);
    if (duration > 0) this.timers.push(setTimeout(() => this.engine?.stop(), duration));
  }

  stop(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private tick(): void {
    if (this.paused || !this.connected) return;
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
    for (const [orderId, o] of this.orders) {
      if (!o.open || o.snapshot.type !== 'Limit') continue;
      const limit = o.snapshot.limitPrice ?? 0;
      if ((o.snapshot.quantity > 0 && this.price <= limit) || (o.snapshot.quantity < 0 && this.price >= limit)) this.fill(orderId, limit);
    }
  }

  private fill(orderId: number, price: number): void {
    const o = this.orders.get(orderId);
    if (!o?.open) return;
    o.open = false;
    const quantity = o.snapshot.quantity;
    const fee = Math.round(Math.abs(quantity * price) * 0.001 * 100) / 100;
    this.cash -= quantity * price + fee;
    const key = o.snapshot.symbol.id ?? o.snapshot.symbol.value;
    const pos = this.positions.get(key) ?? { symbol: o.snapshot.symbol, quantity: 0, averagePrice: 0 };
    pos.averagePrice = pos.quantity + quantity !== 0 ? (pos.averagePrice * pos.quantity + price * quantity) / (pos.quantity + quantity) : 0;
    pos.quantity += quantity;
    this.positions.set(key, pos);
    this.emitOrderEvent({ orderId, status: 'Filled', fillPrice: price, fillQuantity: quantity, fee, feeCurrency: 'USD', message: 'filled' });
    this.emitAccountChanged('USD', this.cash);
  }
}
