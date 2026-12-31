/**
 * Unit tests of the brokerage plumbing without the engine: the SyncBridge round trip between threads and the default
 * kill switch of LeanBrokerage.
 */
import { Worker } from 'node:worker_threads';
import { describe, test, expect } from 'vitest';
import { createBrokerChannel, SyncClient } from '../../lib/live/sync-bridge.mjs';
import { LeanBrokerage, describeBrokerage } from '../../lib/live/brokerage.mjs';

describe('SyncBridge', () => {
  test('a blocking call gets the async answer of the other thread, errors and timeouts propagate', async () => {
    const channel = createBrokerChannel();
    const worker = new Worker(`
      import { workerData } from 'node:worker_threads';
      import { serveSyncRequests } from ${JSON.stringify(new URL('../../lib/live/sync-bridge.mjs', import.meta.url).href)};
      serveSyncRequests(workerData, async (method, args) => {
        if (method === 'echo') { await new Promise((r) => setTimeout(r, 20)); return { got: args }; }
        if (method === 'fail') throw new Error('boom');
        if (method === 'slow') await new Promise((r) => setTimeout(r, 500));
        return null;
      });
    `, { eval: true, workerData: channel.transport, transferList: [channel.transport.eventPort, channel.transport.syncPort] });
    try {
      const client = new SyncClient(channel.engine);
      expect(client.call('echo', { a: 1 })).toEqual({ got: { a: 1 } });
      expect(() => client.call('fail', null)).toThrow(/boom/);
      expect(() => client.call('slow', null, 50)).toThrow(/did not answer 'slow' within/);
      // the late answer of the timed out call is skipped by the next call
      await new Promise((r) => setTimeout(r, 600));
      expect(client.call('echo', 2)).toEqual({ got: 2 });
    } finally {
      await worker.terminate();
    }
  });
});

describe('LeanBrokerage', () => {
  class Fake extends LeanBrokerage {
    static brokerageName = 'Fake';
    static killSwitch = 'liquidate';
    cancelled = [];
    placed = [];
    async getOpenOrders() { return [{ id: 7, brokerIds: ['x'], symbol: { value: 'SPY' }, type: 'Limit', quantity: 1, status: 'Submitted', time: 0 }]; }
    async cancelOrder(order) { this.cancelled.push(order.id); return true; }
    async getAccountHoldings() { return [{ symbol: { value: 'SPY', id: 'SPY R735QTJ8XC9X', securityType: 'Equity' }, quantity: 3, averagePrice: 100 }]; }
    async placeOrder(order) { this.placed.push(order); return true; }
  }

  test('describeBrokerage reads the statics', () => {
    expect(describeBrokerage(Fake)).toMatchObject({ brokerageName: 'Fake', providesData: true, providesHistory: false, killSwitch: 'liquidate', reconcileOnReconnect: false });
  });

  test('the default kill switch cancels open orders and liquidates holdings when configured', async () => {
    const b = new Fake({});
    await b.killSwitch();
    expect(b.cancelled).toEqual([7]);
    expect(b.placed).toHaveLength(1);
    expect(b.placed[0]).toMatchObject({ type: 'Market', quantity: -3, direction: 'Sell', tag: 'kill switch' });
  });

  test('round 110: a cancellation the exchange refuses is an error line naming the order, and the count says what the kill switch did', async () => {
    class Refusing extends Fake {
      static killSwitch = 'liquidate';
      async cancelOrder(order) { this.cancelled.push(order.id); return false; } // an instance that did not place the order and looks for it in its own memory
      async placeOrder(order) { this.placed.push(order); return false; }
    }
    const lines = [];
    const b = new Refusing({});
    b.transport = { emit() {}, log: (level, message) => lines.push(`${level}: ${message}`) };
    await b.killSwitch();
    expect(b.cancelled).toEqual([7]);
    expect(lines).toContainEqual(expect.stringMatching(/^Error: Fake: kill switch: the cancellation of order 7 \(x, SPY\) was refused \(cancelOrder returned false\); an instance that did not place the order must find it by its brokerIds$/));
    expect(lines).toContainEqual('Error: Fake: kill switch: 0 of 1 open order(s) cancelled');
    expect(lines).toContainEqual(expect.stringMatching(/^Error: Fake: kill switch: the liquidation of 3 SPY was refused/));
    expect(lines).toContainEqual('Error: Fake: kill switch: 0 of 1 position(s) liquidated');
    // the happy path is a trace, not an error
    const ok = new Fake({});
    const quiet = [];
    ok.transport = { emit() {}, log: (level, message) => quiet.push(`${level}: ${message}`) };
    await ok.killSwitch();
    expect(quiet).toEqual(['Trace: Fake: kill switch: 1 of 1 open order(s) cancelled', 'Trace: Fake: kill switch: 1 of 1 position(s) liquidated']);
  });

  test('emit before the transport is attached is an error', () => {
    expect(() => new Fake({}).emitOrderEvent({ orderId: 1, status: 'Filled' })).toThrow(/not attached/);
  });
});
