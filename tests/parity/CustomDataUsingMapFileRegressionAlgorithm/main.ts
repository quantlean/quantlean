// Port of Algorithm.Python/CustomDataUsingMapFileRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataUsingMapFileRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataUsingMapFileRegressionAlgorithm extends QCAlgorithm {
  declare _symbol: any;
  declare executionMapping: any;
  declare foxa: any;
  declare initialMapping: any;

  initialize() {
    this.setStartDate(2013, 6, 27);
    this.setEndDate(2013, 7, 2);
    this.initialMapping = false;
    this.executionMapping = false;
    this.foxa = QCSymbol.create("FOXA", SecurityType.Equity, Market.USA);
    this._symbol = this.addData(CustomDataUsingMapping, this.foxa).symbol;
    for (const config of this.subscriptionManager.subscriptionDataConfigService.getSubscriptionDataConfigs(this._symbol)) {
      if (config.resolution !== Resolution.Minute) {
        throw Object.assign(new Error("Expected resolution to be set to Minute"), { name: "ValueError" });
      }
    }
  }

  onData(slice: Slice) {
    let mappingEvent: any;
    const date = py.dateOf(this.time);
    if (py.truthy(slice.symbolChangedEvents.containsKey(this._symbol))) {
      mappingEvent = py.getItem(slice.symbolChangedEvents, this._symbol);
      this.log(py.format("{0} - Ticker changed from: {1} to {2}", py.str(this.time), mappingEvent.oldSymbol, mappingEvent.newSymbol));
      if (py.eq(date, py.dateOf(py.datetime(2013, 6, 27)))) {
        if ((!py.eq(mappingEvent.newSymbol, "NWSA") || !py.eq(mappingEvent.oldSymbol, "FOXA"))) {
          throw Object.assign(new Error("Unexpected mapping event mapping_event"), { name: "AssertionError" });
        }
        this.initialMapping = true;
      }
      if (py.eq(date, py.dateOf(py.datetime(2013, 6, 29)))) {
        if ((!py.eq(mappingEvent.newSymbol, "FOXA") || !py.eq(mappingEvent.oldSymbol, "NWSA"))) {
          throw Object.assign(new Error("Unexpected mapping event mapping_event"), { name: "AssertionError" });
        }
        this.setHoldings(this._symbol, 1);
        this.executionMapping = true;
      }
    }
  }

  onEndOfAlgorithm() {
    if (this.initialMapping) {
      throw Object.assign(new Error("The ticker generated the initial rename event"), { name: "AssertionError" });
    }
    if (!this.executionMapping) {
      throw Object.assign(new Error("The ticker did not rename throughout the course of its life even though it should have"), { name: "AssertionError" });
    }
  }
}

/**
 * Test example custom data showing how to enable the use of mapping.
 * Implemented as a wrapper of existing NWSA->FOXA equity
 */
export class CustomDataUsingMapping extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: any, date: any, isLiveMode: any) {
    return new TradeBar().getSource(new SubscriptionDataConfig(config, CustomDataUsingMapping, QCSymbol.create(config.mappedSymbol, SecurityType.Equity, config.market)), date, isLiveMode);
  }

  reader(config: any, line: any, date: any, isLiveMode: any) {
    return TradeBar.parseEquity(config, line, date);
  }

  /** True indicates mapping should be done */
  requiresMapping() {
    return true;
  }

  /** Indicates that the data set is expected to be sparse */
  isSparseData() {
    return true;
  }

  /** Gets the default resolution for this data and security type */
  defaultResolution() {
    return Resolution.Minute;
  }

  /** Gets the supported resolution for this data and security type */
  supportedResolutions() {
    return [Resolution.Minute];
  }
}
