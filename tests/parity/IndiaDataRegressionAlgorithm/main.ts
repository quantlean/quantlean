// Port of Algorithm.Python/IndiaDataRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndiaDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template framework algorithm uses framework components to define the algorithm. */
export class IndiaDataRegressionAlgorithm extends QCAlgorithm {
  declare _executionMapping: any;
  declare _initialMapping: any;
  declare _mappingSymbol: any;
  declare _receivedOccurredEvent: any;
  declare _receivedWarningEvent: any;
  declare _splitAndDividendSymbol: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setAccountCurrency("INR");
    this.setStartDate(2004, 5, 20);
    this.setEndDate(2016, 7, 26);
    this._mappingSymbol = this.addEquity("3MINDIA", Resolution.Daily, Market.India).symbol;
    this._splitAndDividendSymbol = this.addEquity("CCCL", Resolution.Daily, Market.India).symbol;
    this._receivedWarningEvent = false;
    this._receivedOccurredEvent = false;
    this._initialMapping = false;
    this._executionMapping = false;
    this.debug(py.add("numpy test >>> print numpy.pi: ", py.str(py.np.pi)));
  }

  onDividends(dividends: Dividends) {
    let dividend: any;
    if (py.truthy(dividends.containsKey(this._splitAndDividendSymbol))) {
      dividend = py.getItem(dividends, this._splitAndDividendSymbol);
      if (((py.year(this.time) === 2010 && py.month(this.time) === 6 && py.day(this.time) === 15) && (dividend.price !== 0.5 || dividend.referencePrice !== 88.8 || dividend.distribution !== 0.5))) {
        throw Object.assign(new Error("Did not receive expected dividend values"), { name: "AssertionError" });
      }
    }
  }

  onSplits(splits: Splits) {
    let split: any;
    if (py.truthy(splits.containsKey(this._splitAndDividendSymbol))) {
      split = py.getItem(splits, this._splitAndDividendSymbol);
      if (split.type === SplitType.Warning) {
        this._receivedWarningEvent = true;
      } else if (split.type === SplitType.SplitOccurred) {
        this._receivedOccurredEvent = true;
        if ((split.price !== 421.0 || split.referencePrice !== 421.0 || split.splitFactor !== 0.2)) {
          throw Object.assign(new Error("Did not receive expected price values"), { name: "AssertionError" });
        }
      }
    }
  }

  onSymbolChangedEvents(symbolsChanged: SymbolChangedEvents) {
    let mappingEvent: any;
    if (py.truthy(symbolsChanged.containsKey(this._mappingSymbol))) {
      mappingEvent = py.list(symbolsChanged).filter((x: any) => x.key.securityType === 1).map((x: any) => x.value)[0];
      if ((py.year(this.time) === 1999 && py.month(this.time) === 1 && py.day(this.time) === 1)) {
        this._initialMapping = true;
      } else if ((py.year(this.time) === 2004 && py.month(this.time) === 6 && py.day(this.time) === 15)) {
        if ((py.eq(mappingEvent.newSymbol, "3MINDIA") && py.eq(mappingEvent.oldSymbol, "BIRLA3M"))) {
          this._executionMapping = true;
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (this._initialMapping) {
      throw Object.assign(new Error("The ticker generated the initial rename event"), { name: "AssertionError" });
    }
    if (!this._executionMapping) {
      throw Object.assign(new Error("The ticker did not rename throughout the course of its life even though it should have"), { name: "AssertionError" });
    }
    if (!this._receivedOccurredEvent) {
      throw Object.assign(new Error("Did not receive expected split event"), { name: "AssertionError" });
    }
    if (!this._receivedWarningEvent) {
      throw Object.assign(new Error("Did not receive expected split warning event"), { name: "AssertionError" });
    }
  }
}
