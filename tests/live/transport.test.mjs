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
  async cancelOrder(order) { this.calls.cancels++; this.log('cancel ' + order.brokerIds.join(',')); return true; }
  async placeOrder() { return true; }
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
