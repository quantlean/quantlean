// Port of Algorithm.Python/DynamicSecurityDataRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/DynamicSecurityDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class DynamicSecurityDataRegressionAlgorithm extends QCAlgorithm {
  declare _equity: any;

  initialize() {
    this.setStartDate(2015, 10, 22);
    this.setEndDate(2015, 10, 30);
    const ticker = "GOOGL";
    this._equity = this.addEquity(ticker, Resolution.Daily);
    const customLinkedEquity = this.addData(LinkedData, ticker, Resolution.Daily);
    const firstLinkedData = new LinkedData();
    firstLinkedData.count = 100;
    firstLinkedData.symbol = customLinkedEquity.symbol;
    firstLinkedData.endTime = this.startDate;
    const secondLinkedData = new LinkedData();
    secondLinkedData.count = 100;
    secondLinkedData.symbol = customLinkedEquity.symbol;
    secondLinkedData.endTime = this.startDate;
    // Adding linked data manually to cache for example purposes, since
    // LinkedData is a type used for testing and doesn't point to any real data.
    const customLinkedEquityType = py.list(customLinkedEquity.subscriptions)[0].type;
    const customLinkedData = [];
    customLinkedData.push(firstLinkedData);
    customLinkedData.push(secondLinkedData);
    this._equity.cache.addDataList(customLinkedData, customLinkedEquityType, false);
  }

  onData(data: Slice) {
    const customLinkedData = this._equity.data.get(LinkedData);
    this.log(`${py.str(this.time)}: LinkedData: ${customLinkedData}`);
    // 2. Get the list of data points of a particular type for the most recent time step:
    // 2.a Using the generic method, GetAll(T): => IReadOnlyList<T>
    const customLinkedDataList = this._equity.data.getAll(LinkedData);
    this.log(`${py.str(this.time)}: LinkedData: ${py.len(customLinkedDataList)}`);
    if (!this.portfolio.invested) {
      this.buy(this._equity.symbol, 10);
    }
  }
}
