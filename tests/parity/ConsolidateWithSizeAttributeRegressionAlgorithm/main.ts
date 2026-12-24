// Port of Algorithm.Python/ConsolidateWithSizeAttributeRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConsolidateWithSizeAttributeRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ConsolidateWithSizeAttributeRegressionAlgorithm extends QCAlgorithm {
  declare consolidators: any;
  declare smaIndicators: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.addEquity("SPY", Resolution.Minute);
    this.smaIndicators = [new SimpleMovingAverage("RenkoBarSMA", 10), new SimpleMovingAverage("VolumeRenkoBarSMA", 10), new SimpleMovingAverage("RangeBarSMA", 10), new SimpleMovingAverage("TradeBarSMA", 10), new SimpleMovingAverage("QuoteBarSMA", 10), new SimpleMovingAverage("BaseDataSMA", 10)];
    this.consolidators = [this.consolidate(RenkoBar, "SPY", 0.1, null!, (bar: any) => this.updateWithRenkoBar(bar, 0)), this.consolidate(VolumeRenkoBar, "SPY", 10000, null!, (bar: any) => this.updateWithVolumeRenkoBar(bar, 1)), this.consolidate(RangeBar, "SPY", 12, null!, (bar: any) => this.updateWithRangeBar(bar, 2)), this.consolidate(TradeBar, "SPY", 10, null!, (bar: any) => this.updateWithTradeBar(bar, 3)), this.consolidate(QuoteBar, "SPY", 10, null!, (bar: any) => this.updateWithQuoteBar(bar, 4)), this.consolidate(BaseData, "SPY", 10, null!, (bar: any) => this.updateWithBaseData(bar, 5))];
  }

  updateWithBaseData(baseData: any, position: any) {
    py.getItem(this.smaIndicators, position).update(baseData.endTime, baseData.value);
    if (baseData.constructor !== TradeBar) {
      throw Object.assign(new Error(`The type of the bar should be Trade, but was ${baseData.constructor}`), { name: "AssertionError" });
    }
  }

  updateWithTradeBar(tradeBar: any, position: any) {
    py.getItem(this.smaIndicators, position).update(tradeBar.endTime, tradeBar.high);
    if (tradeBar.constructor !== TradeBar) {
      throw Object.assign(new Error(`The type of the bar should be Trade, but was ${tradeBar.constructor}`), { name: "AssertionError" });
    }
  }

  updateWithQuoteBar(quoteBar: any, position: any) {
    py.getItem(this.smaIndicators, position).update(quoteBar.endTime, quoteBar.high);
    if (quoteBar.constructor !== QuoteBar) {
      throw Object.assign(new Error(`The type of the bar should be Quote, but was ${quoteBar.constructor}`), { name: "AssertionError" });
    }
  }

  updateWithRenkoBar(renkoBar: any, position: any) {
    py.getItem(this.smaIndicators, position).update(renkoBar.endTime, renkoBar.high);
    if (renkoBar.constructor !== RenkoBar) {
      throw Object.assign(new Error(`The type of the bar should be Renko, but was ${renkoBar.constructor}`), { name: "AssertionError" });
    }
  }

  updateWithVolumeRenkoBar(volumeRenkoBar: any, position: any) {
    py.getItem(this.smaIndicators, position).update(volumeRenkoBar.endTime, volumeRenkoBar.high);
    if (volumeRenkoBar.constructor !== VolumeRenkoBar) {
      throw Object.assign(new Error(`The type of the bar should be VolumeRenko, but was ${volumeRenkoBar.constructor}`), { name: "AssertionError" });
    }
  }

  updateWithRangeBar(rangeBar: any, position: any) {
    py.getItem(this.smaIndicators, position).update(rangeBar.endTime, rangeBar.high);
    if (rangeBar.constructor !== RangeBar) {
      throw Object.assign(new Error(`The type of the bar should be Range, but was ${rangeBar.constructor}`), { name: "AssertionError" });
    }
  }

  onEndOfAlgorithm() {
    let consolidator: any;
    for (const sma of this.smaIndicators) {
      if (sma.samples === 0) {
        throw Object.assign(new Error(`The indicator ${sma.name} did not receive any updates. This indicates the associated consolidator was not triggered.`), { name: "AssertionError" });
      }
      if (!sma.isReady) {
        throw Object.assign(new Error(`The indicator ${sma.name} is not ready. It received only ${sma.samples} samples, but requires at least ${sma.period} to be ready.`), { name: "AssertionError" });
      }
    }
    const expectedConsolidatorTypes = [RenkoConsolidator, VolumeRenkoConsolidator, RangeConsolidator, TradeBarConsolidator, QuoteBarConsolidator, BaseDataConsolidator] as any[];
    for (let i = 0; i < py.len(this.consolidators); i++) {
      consolidator = this.consolidators[i];
      if (consolidator.constructor !== expectedConsolidatorTypes[i]) {
        throw Object.assign(new Error(`Expected consolidator type ${expectedConsolidatorTypes[i]} but received ${consolidator.constructor}`), { name: "AssertionError" });
      }
    }
  }
}
