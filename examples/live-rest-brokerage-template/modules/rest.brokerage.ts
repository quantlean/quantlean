// Template of an exchange adapter over a REST API (no websocket). Adapt the four `api*` helpers and the endpoint paths to
// the exchange: the structure (settings, testnet endpoints, order life cycle through emitOrderEvent, polling for fills,
// reconciliation) is what every LeanBrokerage needs. The request signing follows the common "HMAC-SHA256 of the query
// string with the secret, key in a header" scheme (Binance-style); change `sign()` for another scheme.
//
// Run: quantlean live deploy . --brokerage "REST Exchange" --rest-api-key KEY --rest-api-secret SECRET --testnet --data-provider-live <module>
// Settings also come from env (REST_API_KEY, REST_API_SECRET) or lean.json ("rest-exchange-rest-api-key", ...).
import { createHmac } from 'node:crypto';
import { LeanBrokerage } from 'quantlean/live';
import type { OrderSnapshot, HoldingSnapshot, CashAmountInput, OrderStatusName } from 'quantlean/types/live';

interface ExchangeOrder { orderId: string; status: string; executedQty: string; avgPrice?: string; cummulativeQuoteQty?: string; side: 'BUY' | 'SELL'; symbol: string; origQty: string; price?: string }

export default class RestBrokerage extends LeanBrokerage {
  static brokerageName = 'REST Exchange';
  static options = [
    { name: 'rest-api-key', env: 'REST_API_KEY', secret: true, help: 'API key of the exchange account' },
    { name: 'rest-api-secret', env: 'REST_API_SECRET', secret: true, help: 'API secret used to sign requests' },
    { name: 'rest-poll-ms', env: 'REST_POLL_MS', default: '2000', help: 'How often open orders are polled for fills (ms)' },
    { name: 'rest-recv-window', env: 'REST_RECV_WINDOW', default: '5000', help: 'Signature validity window (ms)' },
  ];
  static brokerageModel = 'Binance';   // fee/fill rules LEAN applies to the algorithm (QuantConnect.Brokerages.BrokerageName)
  static accountType = 'Cash' as const;
  static providesData = false;         // no stream here: deploy with --data-provider-live (e.g. the Binance polling adapter of ../paper-binance-vision)
  static providesHistory = false;
  static reconcileOnReconnect = true;
  static killSwitch = 'cancel-orders' as const;
  static testnet = true;
  static endpoints = {
    live: { rest: 'https://api.example-exchange.com' },
    testnet: { rest: 'https://testnet.example-exchange.com' },
  };

  accountBaseCurrency = 'USDT';
  private connected = false;
  private timer: NodeJS.Timeout | null = null;
  /** LEAN order id → exchange order id of the orders we still watch */
  private readonly open = new Map<number, { exchangeId: string; symbol: string; filled: number }>();

  // ---- connection -------------------------------------------------------------------------------------------------
  async connect(): Promise<void> {
    if (!this.settings['rest-api-key'] || !this.settings['rest-api-secret']) throw new Error('REST Exchange: --rest-api-key and --rest-api-secret are required');
    await this.apiGet('/api/v3/ping', {}, false);
    this.connected = true;
    this.log(`connected to ${this.endpoint.rest} (${this.isTestnet ? 'testnet' : 'LIVE'})`);
    this.timer = setInterval(() => void this.pollOpenOrders(), Number(this.settings['rest-poll-ms'] ?? 2000));
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  isConnected(): boolean { return this.connected; }

  // ---- account ----------------------------------------------------------------------------------------------------
  async getCashBalance(): Promise<CashAmountInput[]> {
    const account = await this.apiGet('/api/v3/account');
    return (account.balances as Array<{ asset: string; free: string; locked: string }>).map((b) => ({ currency: b.asset, amount: Number(b.free) + Number(b.locked) })).filter((c) => c.amount > 0);
  }

  async getAccountHoldings(): Promise<HoldingSnapshot[]> {
    return []; // spot balances are cash in LEAN's model (the cash book); a margin/derivatives venue would return positions here
  }

  async getOpenOrders(): Promise<OrderSnapshot[]> {
    const orders = (await this.apiGet('/api/v3/openOrders')) as ExchangeOrder[];
    return orders.map((o): OrderSnapshot => ({
      id: 0, time: Date.now(), brokerIds: [String(o.orderId)], symbol: { value: o.symbol, securityType: 'Crypto', market: 'binance' },
      type: o.price && Number(o.price) > 0 ? 'Limit' : 'Market', quantity: (o.side === 'BUY' ? 1 : -1) * Number(o.origQty), limitPrice: Number(o.price) || undefined, status: 'Submitted',
    }));
  }

  // ---- orders -----------------------------------------------------------------------------------------------------
  async placeOrder(order: OrderSnapshot): Promise<boolean> {
    const params: Record<string, string> = {
      symbol: order.symbol.value, side: order.quantity > 0 ? 'BUY' : 'SELL', quantity: String(Math.abs(order.quantity)),
      type: order.type === 'Limit' ? 'LIMIT' : order.type === 'StopMarket' ? 'STOP_LOSS' : 'MARKET', newClientOrderId: `lean-${order.id}`,
    };
    if (order.type === 'Limit') { params.price = String(order.limitPrice); params.timeInForce = 'GTC'; }
    if (order.type === 'StopMarket') params.stopPrice = String(order.stopPrice);
    const placed = (await this.apiPost('/api/v3/order', params)) as ExchangeOrder;
    this.open.set(order.id, { exchangeId: placed.orderId, symbol: order.symbol.value, filled: 0 });
    this.emitOrderEvent({ orderId: order.id, status: 'Submitted', brokerIds: [placed.orderId] });
    if (placed.status === 'FILLED') this.reportFill(order.id, placed);
    return true;
  }

  /**
   * The exchange's view of an order: what this instance placed, else what the snapshot carries (`brokerIds`, `symbol`), so that
   * a fresh instance running the kill switch (the engine died with its transport) can cancel orders it never placed
   */
  private exchangeOrder(order: OrderSnapshot): { exchangeId: string; symbol: string; filled: number } | undefined {
    const watched = this.open.get(order.id);
    if (watched) return watched;
    const exchangeId = order.brokerIds?.[0];
    return exchangeId ? { exchangeId, symbol: order.symbol.value, filled: Number(order.filledQuantity ?? 0) } : undefined;
  }

  async updateOrder(order: OrderSnapshot): Promise<boolean> {
    // most REST venues have no amend: cancel and replace (keep LEAN's order id, publish the new exchange id)
    const watched = this.exchangeOrder(order);
    if (!watched) return false;
    await this.apiDelete('/api/v3/order', { symbol: watched.symbol, orderId: watched.exchangeId });
    const replaced = (await this.apiPost('/api/v3/order', { symbol: watched.symbol, side: order.quantity > 0 ? 'BUY' : 'SELL', type: 'LIMIT', timeInForce: 'GTC', quantity: String(Math.abs(order.quantity)), price: String(order.limitPrice) })) as ExchangeOrder;
    watched.exchangeId = replaced.orderId;
    this.open.set(order.id, watched);
    this.emitOrderIdChanged(order.id, [replaced.orderId]);
    this.emitOrderEvent({ orderId: order.id, status: 'UpdateSubmitted' });
    return true;
  }

  async cancelOrder(order: OrderSnapshot): Promise<boolean> {
    const watched = this.exchangeOrder(order);
    if (!watched) return false;
    await this.apiDelete('/api/v3/order', { symbol: watched.symbol, orderId: watched.exchangeId });
    this.open.delete(order.id);
    this.emitOrderEvent({ orderId: order.id, status: 'Canceled' });
    return true;
  }

  /** fills arrive by polling the orders we placed (a websocket user stream would push them instead) */
  private async pollOpenOrders(): Promise<void> {
    for (const [leanId, watched] of this.open) {
      try {
        const o = (await this.apiGet('/api/v3/order', { symbol: watched.symbol, orderId: watched.exchangeId })) as ExchangeOrder;
        if (o.status === 'FILLED' || o.status === 'PARTIALLY_FILLED') this.reportFill(leanId, o);
        if (o.status === 'CANCELED' || o.status === 'REJECTED' || o.status === 'EXPIRED') { this.open.delete(leanId); this.emitOrderEvent({ orderId: leanId, status: o.status === 'CANCELED' ? 'Canceled' : 'Invalid', message: o.status }); }
      } catch (e: any) {
        this.emitMessage('Warning', 'poll', `order ${watched.exchangeId}: ${e?.message ?? e}`);
      }
    }
  }

  private reportFill(leanId: number, o: ExchangeOrder): void {
    const watched = this.open.get(leanId);
    if (!watched) return;
    const executed = Number(o.executedQty);
    const delta = executed - watched.filled;
    if (delta <= 0) return;
    watched.filled = executed;
    // the order endpoint gives what has filled so far and the average price of it, not the price of the latest part: report
    // them as they are (cumulativeFillQuantity, averageFillPrice) and the engine applies the increment over what LEAN has
    // credited, priced from the change of the average, so parts filled at different prices land at their own prices. Reporting
    // the increment at the average price (what this template did until round 113) booked every part at the running average
    const average = Number(o.avgPrice ?? (Number(o.cummulativeQuoteQty) / executed));
    const done = o.status === 'FILLED';
    this.emitOrderEvent({ orderId: leanId, status: done ? 'Filled' : 'PartiallyFilled', cumulativeFillQuantity: (o.side === 'BUY' ? 1 : -1) * executed, averageFillPrice: average, fee: Math.abs(delta * average) * 0.001, feeCurrency: 'USDT' });
    if (done) this.open.delete(leanId);
  }

  // ---- REST helpers (adapt to the exchange) ------------------------------------------------------------------------
  private sign(params: Record<string, string>): string {
    const query = new URLSearchParams({ ...params, timestamp: String(Date.now()), recvWindow: this.settings['rest-recv-window'] ?? '5000' }).toString();
    const signature = createHmac('sha256', this.settings['rest-api-secret']).update(query).digest('hex');
    return `${query}&signature=${signature}`;
  }

  private async request(method: string, path: string, params: Record<string, string>, signed: boolean): Promise<any> {
    const query = signed ? this.sign(params) : new URLSearchParams(params).toString();
    const url = `${this.endpoint.rest}${path}${query ? `?${query}` : ''}`;
    const response = await fetch(url, { method, headers: { 'X-MBX-APIKEY': this.settings['rest-api-key'] ?? '' } });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} → HTTP ${response.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }

  private apiGet(path: string, params: Record<string, string> = {}, signed = true) { return this.request('GET', path, params, signed); }
  private apiPost(path: string, params: Record<string, string>) { return this.request('POST', path, params, true); }
  private apiDelete(path: string, params: Record<string, string>) { return this.request('DELETE', path, params, true); }
}
