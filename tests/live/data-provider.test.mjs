/**
 * The subscription bookkeeping of a data provider (round 105): one subscription of the engine is one entry, and two
 * streams of a symbol that differ only in being internal are told apart.
 */
import { describe, test, expect } from 'vitest';
import { LeanDataProvider } from '../../lib/live/data-provider.mjs';

describe('LeanDataProvider subscriptions', () => {
  const id = 'SPY R735QTJ8XC9X';
  const config = (over) => ({ id, value: 'SPY', resolution: 'Minute', tickType: 'Trade', dataType: 'TradeBar', ...over });

  test('an internal feed next to a user subscription of the same shape: removing one keeps the other', () => {
    const provider = new LeanDataProvider();
    provider.subscribe(config({ isInternalFeed: false }));
    provider.subscribe(config({ isInternalFeed: true }));
    expect(provider.subscriptions.get(id)).toHaveLength(2);
    provider.unsubscribe(config({ isInternalFeed: true }));
    const left = provider.subscriptions.get(id);
    expect(left).toHaveLength(1);
    expect(left[0].isInternalFeed).toBe(false);
    provider.unsubscribe(config({ isInternalFeed: false }));
    expect(provider.subscriptions.has(id)).toBe(false);
  });

  test('without the flag one entry of the shape goes per unsubscribe, never all of them', () => {
    const provider = new LeanDataProvider();
    provider.subscribe(config());
    provider.subscribe(config());
    provider.unsubscribe(config());
    expect(provider.subscriptions.get(id)).toHaveLength(1);
  });

  test('a different shape of the same symbol is untouched', () => {
    const provider = new LeanDataProvider();
    provider.subscribe(config());
    provider.subscribe(config({ tickType: 'Quote', dataType: 'QuoteBar' }));
    provider.unsubscribe(config());
    expect(provider.subscriptions.get(id).map((c) => c.tickType)).toEqual(['Quote']);
  });
});
