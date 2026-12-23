// Port of Algorithm.Python/StableCoinsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/StableCoinsRegressionAlgorithm.cs.

export class StableCoinsRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2018, 5, 1);
    this.setEndDate(2018, 5, 2);
    this.setCash("USDT", 200000000);
    this.setBrokerageModel(BrokerageName.Binance, AccountType.Cash);
    this.addCrypto("BTCUSDT", Resolution.Hour, Market.Binance);
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("BTCUSDT", 1);
    }
  }
}
