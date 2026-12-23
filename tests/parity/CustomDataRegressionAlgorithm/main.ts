// Port of Algorithm.Python/CustomDataRegressionAlgorithm.py: a custom data type written in TypeScript (JsData ≈ PythonData)
export class CustomDataRegressionAlgorithm extends QCAlgorithm {
  private warmedUpChecked = false;

  initialize(): void {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 1, 10);
    this.setCash(100000);

    const resolution = this.liveMode ? Resolution.Second : Resolution.Daily;
    this.addData(Bitcoin, 'BTC', resolution);

    const seeder = new FuncSecuritySeeder((security: Security) => this.getLastKnownPrices(security));
    this.setSecurityInitializer((security: Security) => { seeder.seedSecurity(security); });
  }

  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      const btc = data.get('BTC') as Bitcoin;
      if (btc.close !== 0) {
        this.order('BTC', this.portfolio.marginRemaining / Math.abs(btc.close + 1));
      }
    }
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    changes.filterCustomSecurities = false;
    for (const added of changes.addedSecurities) {
      if (added.symbol.value === 'BTC') this.warmedUpChecked = true;
      if (!added.hasData) throw new Error(`Security ${added.symbol} was not warmed up!`);
    }
  }

  onEndOfAlgorithm(): void {
    if (!this.warmedUpChecked) throw new Error('Security was not warmed up!');
  }
}

/** Custom data type: Bitcoin data from Nasdaq Data Link (BITFINEX) */
class Bitcoin extends JsData {
  // dynamic properties: stored in the DynamicData storage of the managed object (they survive Clone / fill forward)
  declare open: number;
  declare high: number;
  declare low: number;
  declare mid: number;
  declare close: number;
  declare bid: number;
  declare ask: number;
  declare volumeBTC: number;
  declare weightedPrice: number;

  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    if (isLiveMode) {
      return new SubscriptionDataSource('https://www.bitstamp.net/api/ticker/', SubscriptionTransportMedium.Rest);
    }
    const subscription = new SubscriptionDataSource('https://www.quantconnect.com/api/v2/proxy/nasdaq/api/v3/datatables/QDL/BITFINEX.csv?code=BTCUSD&api_key=WyAazVXnq7ATy_fefTqm');
    subscription.sort = true;
    return subscription;
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    const coin = new Bitcoin();
    coin.symbol = config.symbol;

    if (isLiveMode) {
      try {
        const live = JSON.parse(line);
        const value = Number(live.last);
        if (value === 0) return coin;
        coin.time = new Date();
        coin.value = value;
        coin.open = Number(live.open);
        coin.high = Number(live.high);
        coin.low = Number(live.low);
        coin.close = Number(live.last);
        coin.ask = Number(live.ask);
        coin.bid = Number(live.bid);
        coin.volumeBTC = Number(live.volume);
        coin.weightedPrice = Number(live.vwap);
        return coin;
      } catch {
        return coin;
      }
    }

    // Example line: BTCUSD,2024-10-08,63248.0,61940.0,62246.5,62245.0,62246.0,62247.0,477.91102114
    if (!(line.trim() && /\d/.test(line[7]))) return coin;
    try {
      const data = line.split(',');
      const [y, m, d] = data[1].split('-').map(Number);
      coin.time = new Date(Date.UTC(y, m - 1, d));
      coin.endTime = new Date(coin.time.getTime() + 24 * 60 * 60 * 1000);
      coin.value = Number(data[5]);
      coin.high = Number(data[2]);
      coin.low = Number(data[3]);
      coin.mid = Number(data[4]);
      coin.close = Number(data[5]);
      coin.bid = Number(data[6]);
      coin.ask = Number(data[7]);
      coin.volumeBTC = Number(data[8]);
      return coin;
    } catch {
      return coin;
    }
  }
}
