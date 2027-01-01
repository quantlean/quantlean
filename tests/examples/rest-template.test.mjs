/**
 * The REST brokerage template (examples/live-rest-brokerage-template/modules/rest.brokerage.ts) is what a user copies for a
 * venue with an order endpoint that reports what has filled so far and the average price of it. Its fill reports must hand the
 * engine those two numbers as they are (cumulativeFillQuantity, averageFillPrice): the engine prices the increment from the
 * change of the average, so parts filled at different prices land at their own prices. Until round 113 the template reported
 * the increment at the running average, which booked every part at the wrong price.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { ClientLoader } from '../../lib/loader/client-loader.mjs';
import { pickBrokerageClass } from '../../lib/live/brokerage.mjs';
import { LIVE_ALIASES } from '../../lib/live/exports.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = path.join(repoRoot, 'examples', 'live-rest-brokerage-template', 'modules', 'rest.brokerage.ts');

function load() {
  const loader = new ClientLoader({ projectDir: path.dirname(path.dirname(file)), workspaceDir: repoRoot, library: {}, aliases: { ...LIVE_ALIASES } });
  const Cls = pickBrokerageClass(loader.loadFile(file), file);
  const brokerage = new Cls({ 'rest-api-key': 'k', 'rest-api-secret': 's' });
  const events = [];
  brokerage.transport = { emit: (kind, payload) => events.push({ kind, payload }), log: () => {} };
  return { brokerage, events };
}

describe('REST brokerage template (round 113)', () => {
  test('a fill in two parts at two prices is reported as the cumulative quantity and the average price of the order endpoint, not as an increment at the average', () => {
    const { brokerage, events } = load();
    brokerage.open.set(7, { exchangeId: 'x-1', symbol: 'BTCUSDT', filled: 0 });
    // 0.4 filled at 100, then the rest (0.6) at 110: the endpoint says executedQty 0.4 / avg 100, then 1.0 / avg 106
    brokerage.reportFill(7, { orderId: 'x-1', status: 'PARTIALLY_FILLED', executedQty: '0.4', avgPrice: '100', side: 'BUY', symbol: 'BTCUSDT', origQty: '1' });
    brokerage.reportFill(7, { orderId: 'x-1', status: 'PARTIALLY_FILLED', executedQty: '0.4', avgPrice: '100', side: 'BUY', symbol: 'BTCUSDT', origQty: '1' }); // the poll sees no change
    brokerage.reportFill(7, { orderId: 'x-1', status: 'FILLED', executedQty: '1', avgPrice: '106', side: 'BUY', symbol: 'BTCUSDT', origQty: '1' });
    expect(events.map((e) => e.kind)).toEqual(['orderEvent', 'orderEvent']);
    const [first, second] = events.map((e) => e.payload);
    expect(first).toMatchObject({ orderId: 7, status: 'PartiallyFilled', cumulativeFillQuantity: 0.4, averageFillPrice: 100, feeCurrency: 'USDT' });
    expect(first.fillQuantity).toBeUndefined();
    expect(first.fillPrice).toBeUndefined();
    expect(first.fee).toBeCloseTo(0.4 * 100 * 0.001, 12);
    expect(second).toMatchObject({ orderId: 7, status: 'Filled', cumulativeFillQuantity: 1, averageFillPrice: 106 });
    expect(second.fee).toBeCloseTo(0.6 * 106 * 0.001, 12); // the fee estimate is on the part that filled
    // the engine derives the second part's price from the averages: (106 · 1 − 100 · 0.4) / 0.6 = 110
    expect((second.averageFillPrice * second.cumulativeFillQuantity - first.averageFillPrice * first.cumulativeFillQuantity) / 0.6).toBeCloseTo(110, 9);
    expect(brokerage.open.has(7)).toBe(false); // done
  });

  test('a sell is reported with a negative cumulative quantity; without avgPrice the average comes from the quote quantity', () => {
    const { brokerage, events } = load();
    brokerage.open.set(8, { exchangeId: 'x-2', symbol: 'BTCUSDT', filled: 0 });
    brokerage.reportFill(8, { orderId: 'x-2', status: 'FILLED', executedQty: '2', cummulativeQuoteQty: '210', side: 'SELL', symbol: 'BTCUSDT', origQty: '2' });
    expect(events[0].payload).toMatchObject({ orderId: 8, status: 'Filled', cumulativeFillQuantity: -2, averageFillPrice: 105 });
  });
});
