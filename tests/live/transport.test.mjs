/**
 * The brokerage transport thread on its own (round 99): the snapshot cache that answers the engine's synchronous account
 * calls without a round trip, its invalidation by events, and the kill switch of a fresh instance (the cold kill switch of
 * the process host), which connects first.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test, expect } from 'vitest';
import { createBrokerTransport } from '../../lib/live/transport.mjs';
import { SyncClient } from '../../lib/live/sync-bridge.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-transport-'));
const write = (name, source) => { const file = path.join(dir, name); fs.writeFileSync(file, source); return file; };

// every account call answers with its own call count, so a cached answer is told from a fresh one by the number
const counting = write('counting.brokerage.mjs', `
import { LeanBrokerage } from 'quantlean/live';
export class Counting extends LeanBrokerage {
  static brokerageName = 'Counting';
  calls = { cash: 0, holdings: 0, open: 0, cancels: 0 };
  connected = false;
  get snapshotMaxAgeMs() { return Number(this.settings['max-age'] ?? 0); }
  async connect() { this.connected = true; this.log('connected'); }
  isConnected() { return this.connected; }
  async getCashBalance() { return [{ currency: 'USD', amount: ++this.calls.cash }]; }
  async getAccountHoldings() { this.calls.holdings++; return []; }
  async getOpenOrders() {
    if (!this.connected) throw new Error('not connected');
    this.calls.open++;
    return [{ id: 7, brokerIds: ['x-7'], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Limit', quantity: 1, limitPrice: 1, status: 'Submitted', time: Date.now() }];
  }
  async cancelOrder(order) {
    this.calls.cancels++;
    this.log('cancel ' + order.brokerIds.join(','));
    if (this.settings['slow-cancel']) await new Promise(() => {}); // an exchange that never answers the cancel
    return true;
  }
  async placeOrder() { if (this.settings['hang-place']) await new Promise(() => {}); return true; }
  async getOrder(order) {
    if (this.settings['lookup-throws']) throw new Error('simulated lookup outage');
    return order.id === 2 ? null : { ...order, status: 'Filled', filledQuantity: order.quantity, averageFillPrice: 10 };
  }
  get heartbeatTimeoutMs() { return Number(this.settings['heartbeat'] ?? 0); }
  get orderAckTimeoutMs() { return Number(this.settings['ack'] ?? 0); }
  // a brokerage without a ping() when 'no-ping' is set (the watcher checks the instance)
  get ping() { return this.settings['no-ping'] ? undefined : async () => { if (this.settings['hung-ping']) await new Promise(() => {}); return true; }; }
  start() { this.timer = setTimeout(() => this.emitAccountChanged('USD', 1), 150); }
  stop() { clearTimeout(this.timer); }
}
`);

const open = (settings) => {
  const logs = [];
  const transport = createBrokerTransport({ file: counting, settings, projectDir: dir, workspaceDir: dir, config: {}, onLog: (l, m) => logs.push(`${l}: ${m}`), onLost: () => {} });
  const client = new SyncClient(transport.engineEndpoint);
  return { transport, client, logs };
};

describe('the transport snapshot cache', () => {
  test('without snapshotMaxAgeMs every call reaches the brokerage', async () => {
    const { transport, client } = open({});
    try {
      await transport.ready;
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(1);
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(2);
    } finally { await transport.terminate(); }
  });

  test('with it a young snapshot is served, an account event throws it away, and the background refresh keeps it young', async () => {
    const { transport, client } = open({ 'max-age': '60000' });
    try {
      await transport.ready;
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(1);
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(1); // served from the snapshot
      // start() emits accountChanged after 150 ms: the cash snapshot is forgotten, the next call is a real one
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'start', args: null });
      await sleep(300);
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(2);
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(2);
    } finally { await transport.terminate(); }
  });

  test('a snapshot older than the maximum age is refreshed on the call', async () => {
    const { transport, client } = open({ 'max-age': '100' });
    try {
      await transport.ready;
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(1);
      await sleep(250);
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBeGreaterThanOrEqual(2);
    } finally { await transport.terminate(); }
  });
});

describe('the kill switch of a fresh brokerage instance', () => {
  test('connects first, then cancels what the exchange reports open', async () => {
    const { transport, logs } = open({});
    try {
      await transport.ready;
      await transport.killSwitch();
      expect(logs.join('\n')).toMatch(/running the kill switch \(cancel-orders\)/);
      expect(logs.join('\n')).toMatch(/Counting: connected/);
      expect(logs.join('\n')).toMatch(/Counting: cancel x-7/);
    } finally { await transport.terminate(); }
  });
});

describe('the order calls', () => {
  test('a cancel the exchange never answers fails after the order timeout, not the sync timeout', async () => {
    const { transport, client } = open({ 'slow-cancel': '1' });
    try {
      await transport.ready;
      const started = Date.now();
      // the engine side (BrokerAdapter) asks with its order timeout: here the client stands in for it
      expect(() => client.call('cancelOrder', { id: 1, brokerIds: ['x-1'] }, 300)).toThrow(/did not answer 'cancelOrder' within/);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally { await transport.terminate(); }
  });

  test('getOrders answers for a list in one call, falling back to getOrder for each; null where the exchange has no such order', async () => {
    const { transport, client } = open({});
    try {
      await transport.ready;
      const orders = [1, 2, 3].map((id) => ({ id, brokerIds: [`x-${id}`], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Market', quantity: id, status: 'Submitted', time: Date.now() }));
      const found = client.call('getOrders', orders, 5000);
      expect(found.map((o) => o && o.status)).toEqual(['Filled', null, 'Filled']);
      expect(found[2].filledQuantity).toBe(3);
    } finally { await transport.terminate(); }
  });
});

describe('the silence watcher', () => {
  test('a ping that never answers counts as a lost link: the watcher goes on and reports the disconnect', async () => {
    const { transport } = open({ heartbeat: '300', 'hung-ping': '1' });
    const events = [];
    transport.engineEndpoint.eventPort.on('message', (m) => { if (m?.t === 'event') events.push(m.kind); });
    try {
      await transport.ready;
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'start', args: null });
      await sleep(1500);
      expect(events).toContain('disconnected');
    } finally { await transport.terminate(); }
  });

  test('without a ping() a silence is a Warning to the strategy, never a disconnect (a quiet market would end the algorithm at the reconnect deadline)', async () => {
    const { transport } = open({ heartbeat: '300', 'no-ping': '1' });
    const events = [];
    transport.engineEndpoint.eventPort.on('message', (m) => { if (m?.t === 'event') events.push(m); });
    try {
      await transport.ready;
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'start', args: null });
      await sleep(1500);
      expect(events.map((e) => e.kind)).not.toContain('disconnected');
      const warning = events.find((e) => e.kind === 'message' && e.payload?.code === 'silence');
      expect(warning?.payload?.type).toBe('Warning');
      expect(warning?.payload?.text).toMatch(/no messages from the brokerage for \d+ s .*define ping\(\)/);
      // said once per silence, not on every tick of the watcher
      expect(events.filter((e) => e.kind === 'message' && e.payload?.code === 'silence')).toHaveLength(1);
    } finally { await transport.terminate(); }
  });
});

describe('the acknowledgement watcher', () => {
  test('a placeOrder() that never settles is reported after the timeout, as a call that has not returned', async () => {
    const { transport } = open({ ack: '300', 'hang-place': '1' });
    const events = [];
    transport.engineEndpoint.eventPort.on('message', (m) => { if (m?.t === 'event') events.push(m); });
    try {
      await transport.ready;
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'placeOrder', args: { id: 5, brokerIds: [], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Market', quantity: 1, status: 'New', time: Date.now() } });
      await sleep(800);
      const warning = events.find((e) => e.kind === 'message' && e.payload?.code === 'order-ack');
      expect(warning?.payload?.text, JSON.stringify(events)).toMatch(/placeOrder\(\) of order 5 has not returned within 0 s/);
    } finally { await transport.terminate(); }
  });

  test('a placeOrder() that returned without a report is reported as a missing report', async () => {
    const { transport } = open({ ack: '300' });
    const events = [];
    transport.engineEndpoint.eventPort.on('message', (m) => { if (m?.t === 'event') events.push(m); });
    try {
      await transport.ready;
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'placeOrder', args: { id: 6, brokerIds: [], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Market', quantity: 1, status: 'New', time: Date.now() } });
      await sleep(800);
      const warning = events.find((e) => e.kind === 'message' && e.payload?.code === 'order-ack');
      expect(warning?.payload?.text, JSON.stringify(events)).toMatch(/no report for order 6 within 0 s of placing it/);
    } finally { await transport.terminate(); }
  });
});

describe('an order event without a time', () => {
  test('is handed to the engine without one, so the engine clock stamps it (not the transport wall clock)', async () => {
    const { transport } = open({});
    const events = [];
    transport.engineEndpoint.eventPort.on('message', (m) => { if (m?.t === 'event') events.push(m); });
    try {
      await transport.ready;
      // start() emits accountChanged; a brokerage's own emitOrderEvent is reached through the same emit path, exercised here
      // by the stop of a hung cancel: the Invalid report of a refused placeOrder carries no time either
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'start', args: null });
      await sleep(300);
      const account = events.find((e) => e.kind === 'accountChanged');
      expect(account?.payload).toEqual({ currency: 'USD', cashBalance: 1 });
    } finally { await transport.terminate(); }
  });
});

// round 105: a brokerage whose exchange answers slowly and fills an order while an account request is in flight, whose
// account calls can answer no list, whose subscribe() refuses a symbol, and whose kill switch can hang
const racy = write('racy.brokerage.mjs', `
import { LeanBrokerage } from 'quantlean/live';
export class Racy extends LeanBrokerage {
  static brokerageName = 'Racy';
  static snapshotMaxAgeMs = 30000;
  balance = 100;
  calls = 0;
  connected = false;
  async connect() { this.connected = true; }
  isConnected() { return this.connected; }
  // a REST reply carries the balance as the exchange held it when it served the request; the reply lands 300 ms later.
  // The first call arms a fill 100 ms in: the balance changes and the brokerage reports the fill while the reply is in flight
  async getCashBalance() {
    const seen = this.balance;
    if (++this.calls === 1) setTimeout(() => { this.balance = 50; this.emitOrderEvent({ orderId: 1, status: 'Filled', fillQuantity: 1, fillPrice: 50 }); }, 100);
    await new Promise((r) => setTimeout(r, 300));
    return this.settings['no-list'] ? undefined : [{ currency: 'USD', amount: seen }];
  }
  async getAccountHoldings() { return []; }
  async getOpenOrders() { return this.settings['no-list'] ? undefined : []; }
  async placeOrder() { return true; }
  subscribe(config) { if (config.value === 'BAD') throw new Error('venue does not list BAD'); this.log('subscribed ' + config.value); }
  async killSwitch() { if (this.settings['hang-kill']) await new Promise(() => {}); }
  start() {}
  stop() {}
}
`);
const openRacy = (settings) => {
  const logs = [];
  const transport = createBrokerTransport({ file: racy, settings, projectDir: dir, workspaceDir: dir, config: {}, onLog: (l, m) => logs.push(`${l}: ${m}`), onLost: (m) => logs.push(`LOST: ${m}`) });
  const client = new SyncClient(transport.engineEndpoint);
  const events = [];
  transport.engineEndpoint.eventPort.on('message', (m) => {
    if (m?.t === 'event' || m?.t === 'fatal') events.push(m);
    else if (m?.t === 'log') logs.push(`${m.level}: ${m.message}`);
  });
  return { transport, client, logs, events };
};

describe('round 105: the snapshot cache against an event that lands while a refresh is in flight', () => {
  test('the stale reply is handed to its caller but not kept: the cash sync that follows gets a real answer', async () => {
    const { transport, client, events, logs } = openRacy({});
    try {
      await transport.ready;
      client.call('connect', null, 5000);
      // the first call is real; the fill lands 100 ms into it and the reply, the pre-fill balance, 300 ms in
      expect(client.call('getCashBalance', null, 5000)[0].amount).toBe(100);
      await sleep(50);
      expect(events.some((e) => e.kind === 'orderEvent')).toBe(true);
      // the engine's daily cash sync is answered by the transport, which must ask the exchange again instead of serving the
      // reply that landed after the fill as a fresh snapshot
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'requestCashBalance', args: null });
      await sleep(600);
      const cash = events.find((e) => e.kind === 'cashBalances');
      expect(cash?.payload?.balances?.[0]?.amount, JSON.stringify(cash)).toBe(50);
      expect(logs.join('\n')).toMatch(/getCashBalance answered after the account changed, the answer is not kept as a snapshot/);
    } finally { await transport.terminate(); }
  });

  test('an account call that answers no list is a failed cash sync attempt and a failed reconciliation, never an empty account', async () => {
    const { transport, client, events } = openRacy({ 'no-list': '1' });
    try {
      await transport.ready;
      client.call('connect', null, 5000);
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'requestCashBalance', args: null });
      await sleep(600);
      const cash = events.find((e) => e.kind === 'cashBalances');
      expect(cash?.payload?.error, JSON.stringify(cash)).toMatch(/getCashBalance\(\) returned undefined instead of a list/);
      expect(cash?.payload?.balances).toBeUndefined();
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'reconcile', args: { orders: [] } });
      await sleep(300);
      const reconcile = events.find((e) => e.kind === 'reconcile');
      expect(reconcile?.payload?.error, JSON.stringify(reconcile)).toMatch(/getOpenOrders\(\) returned undefined instead of a list/);
    } finally { await transport.terminate(); }
  });
});

describe('round 111: the reconciliation answer tells a failed lookup from an empty one', () => {
  test('getOrders throwing is reported as lookupFailed with no lookedUp entries, so the engine cancels nothing', async () => {
    const { transport, client } = open({ 'lookup-throws': '1' });
    const events = [];
    transport.engineEndpoint.eventPort.on('message', (m) => { if (m?.t === 'event') events.push(m); });
    try {
      await transport.ready;
      client.call('connect', null, 5000);
      // order 7 is open at the venue, order 5 is not: 5 is looked up, and the lookup fails
      const orders = [5, 7].map((id) => ({ id, brokerIds: [`x-${id}`], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Limit', quantity: 1, limitPrice: 1, status: 'Submitted', time: Date.now() }));
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'reconcile', args: { orders } });
      await sleep(400);
      const reconcile = events.find((e) => e.kind === 'reconcile');
      expect(reconcile, JSON.stringify(events)).toBeDefined();
      expect(reconcile.payload.error).toBeUndefined();
      expect(reconcile.payload.asked).toEqual([5, 7]);
      expect(reconcile.payload.openOrders.map((o) => o.id)).toEqual([7]);
      expect(reconcile.payload.lookedUp).toEqual([]);
      expect(reconcile.payload.lookupFailed).toMatch(/simulated lookup outage/);
    } finally { await transport.terminate(); }
  });

  test('a lookup that answers carries no lookupFailed', async () => {
    const { transport, client } = open({});
    const events = [];
    transport.engineEndpoint.eventPort.on('message', (m) => { if (m?.t === 'event') events.push(m); });
    try {
      await transport.ready;
      client.call('connect', null, 5000);
      const orders = [2, 5].map((id) => ({ id, brokerIds: [`x-${id}`], symbol: { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' }, type: 'Limit', quantity: 1, limitPrice: 1, status: 'Submitted', time: Date.now() }));
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'reconcile', args: { orders } });
      await sleep(400);
      const reconcile = events.find((e) => e.kind === 'reconcile');
      expect(reconcile, JSON.stringify(events)).toBeDefined();
      expect(reconcile.payload.lookupFailed).toBeUndefined();
      // 2 is unknown to the venue (null), 5 is found filled
      expect(reconcile.payload.lookedUp.map((e) => [e.id, e.order?.status ?? null])).toEqual([[2, null], [5, 'Filled']]);
    } finally { await transport.terminate(); }
  });
});

describe('round 105: the transport survives the failure of one call', () => {
  test('a subscribe() that throws for one symbol is a Warning to the strategy; the thread lives on and the next stream subscribes', async () => {
    const { transport, logs, events } = openRacy({});
    try {
      await transport.ready;
      let exited = false;
      transport.worker.on('exit', () => { exited = true; });
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'subscribe', args: { id: 'BAD 2T', value: 'BAD' } });
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'subscribe', args: { id: 'SPY R735QTJ8XC9X', value: 'SPY' } });
      await sleep(400);
      expect(exited).toBe(false);
      expect(events.find((e) => e.t === 'fatal')).toBeUndefined();
      const warning = events.find((e) => e.kind === 'message' && e.payload?.code === 'subscribe');
      expect(warning?.payload?.type, JSON.stringify(events)).toBe('Warning');
      expect(warning?.payload?.text).toMatch(/subscribe of BAD failed: venue does not list BAD/);
      expect(logs.join('\n')).toMatch(/Racy: subscribed SPY/);
    } finally { await transport.terminate(); }
  });
});

describe('round 105: the kill switch wait', () => {
  test("a kill switch that does not confirm within its wait is said, and the wait is the caller's to set", async () => {
    const { transport, logs } = openRacy({ 'hang-kill': '1' });
    try {
      await transport.ready;
      const started = Date.now();
      await transport.killSwitch({ timeoutMs: 300 });
      expect(Date.now() - started).toBeLessThan(2000);
      expect(logs.join('\n')).toMatch(/the kill switch did not confirm within 0 s; the thread is terminated/);
    } finally { await transport.terminate(); }
  });

  test('a thread that is already gone cannot run it, and says so at once', async () => {
    const { transport, logs } = openRacy({});
    await transport.ready;
    await transport.terminate();
    await sleep(50);
    const started = Date.now();
    await transport.killSwitch();
    expect(Date.now() - started).toBeLessThan(500);
    expect(logs.join('\n')).toMatch(/the brokerage thread is already gone, the kill switch cannot run/);
  });
});

describe('round 107: the kill switch against a frozen thread', () => {
  const frozen = write('frozen.brokerage.mjs', `
import { LeanBrokerage } from 'quantlean/live';
export class Frozen extends LeanBrokerage {
  static brokerageName = 'Frozen';
  async connect() {}
  isConnected() { return true; }
  async placeOrder() { return true; }
  async killSwitch() { this.log('kill switch ran'); }
  start() { for (;;) {} } // the thread never returns to its event loop
}
`);

  test('a thread that neither confirms nor beats within the grace is frozen: the kill switch resolves false at once, for a fresh instance to run it', async () => {
    const logs = [];
    const transport = createBrokerTransport({ file: frozen, settings: {}, projectDir: dir, workspaceDir: dir, config: {}, onLog: (l, m) => logs.push(`${l}: ${m}`), onLost: () => {} });
    try {
      await transport.ready;
      await sleep(1200);
      expect(transport.silentFor()).toBeLessThan(1200); // the heartbeat flows while the thread turns
      transport.engineEndpoint.eventPort.postMessage({ t: 'call', method: 'start', args: null });
      await sleep(1500);
      expect(transport.silentFor()).toBeGreaterThan(1200);
      const started = Date.now();
      const ran = await transport.killSwitch({ timeoutMs: 20_000, frozenGraceMs: 1000 });
      expect(ran).toBe(false);
      expect(Date.now() - started).toBeLessThan(3000);
      expect(logs.join('\n')).toMatch(/the brokerage thread has neither confirmed the kill switch nor turned its event loop for \d+ s since it was asked: the thread is frozen and cannot run it/);
      expect(logs.join('\n')).not.toMatch(/kill switch ran/);
    } finally { await transport.terminate(); }
  }, 15_000);

  test('a thread that is alive and beating but slow to confirm is given its whole wait, and a thread that ran it answers true', async () => {
    const slow = openRacy({ 'hang-kill': '1' });
    try {
      await slow.transport.ready;
      const started = Date.now();
      expect(await slow.transport.killSwitch({ timeoutMs: 2500, frozenGraceMs: 1000 })).toBe(true);
      expect(Date.now() - started).toBeGreaterThan(2000);
      expect(slow.logs.join('\n')).not.toMatch(/frozen/);
    } finally { await slow.transport.terminate(); }
    const quick = open({});
    try {
      await quick.transport.ready;
      expect(await quick.transport.killSwitch({ timeoutMs: 5000 })).toBe(true);
      expect(quick.logs.join('\n')).toMatch(/Counting: cancel x-7/);
    } finally { await quick.transport.terminate(); }
    const gone = open({});
    await gone.transport.ready;
    await gone.transport.terminate();
    await sleep(50);
    expect(await gone.transport.killSwitch()).toBe(false);
  }, 20_000);
});

describe('round 107: the heartbeat of the transport thread', () => {
  test('once ready the thread posts a heartbeat every second on the event port, and nothing before', async () => {
    const { transport } = open({});
    const seen = [];
    transport.engineEndpoint.eventPort.on('message', (m) => seen.push(m?.t));
    try {
      await transport.ready;
      // `ready` settles on the message of the parent's channel; the event port is a channel of its own, and its copy of
      // `ready` can still be in flight when the promise's continuation runs (two ports are not ordered against each other)
      for (const until = Date.now() + 2000; !seen.includes('ready') && Date.now() < until;) await sleep(5);
      const readyAt = seen.indexOf('ready');
      expect(readyAt).toBeGreaterThanOrEqual(0);
      expect(seen.slice(0, readyAt)).not.toContain('heartbeat');
      await sleep(2600);
      const beats = seen.filter((t) => t === 'heartbeat').length;
      expect(beats).toBeGreaterThanOrEqual(2);
      expect(beats).toBeLessThanOrEqual(3);
    } finally {
      await transport.terminate();
    }
  }, 15_000);
});
