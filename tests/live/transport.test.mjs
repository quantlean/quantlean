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
  async placeOrder() { return true; }
  async getOrder(order) { return order.id === 2 ? null : { ...order, status: 'Filled', filledQuantity: order.quantity, averageFillPrice: 10 }; }
  get heartbeatTimeoutMs() { return Number(this.settings['heartbeat'] ?? 0); }
  async ping() { if (this.settings['hung-ping']) await new Promise(() => {}); return true; }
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
});
