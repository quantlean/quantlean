// Port of Algorithm.Python/CustomSecurityInitializerAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomSecurityInitializerAlgorithm.cs. py2ts: manual
import * as py from '../_prelude/py';

export class CustomSecurityInitializerAlgorithm extends QCAlgorithm {
  initialize() {
    this.setBrokerageModel(BrokerageName.InteractiveBrokersBrokerage);
    const funcSecuritySeeder = new FuncSecuritySeeder((security: Security) => this.customSeedFunction(security) as BaseData);
    this.setSecurityInitializer(new CustomSecurityInitializer(this.brokerageModel, funcSecuritySeeder, DataNormalizationMode.Raw));
    this.setStartDate(2013, 10, 1);
    this.setEndDate(2013, 11, 1);
    this.addEquity("SPY", Resolution.Hour);
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }

  customSeedFunction(security: Security): BaseData | null {
    const resolution = Resolution.Hour;
    // The Python version reshapes a pandas frame; without pandas we take the last bar of the history request,
    // which is what the frame's last row is.
    const bars = this.history(TradeBar, security.symbol, 1, resolution).toArray();
    if (bars.length === 0) {
      return null;
    }
    const lastBar = bars[bars.length - 1];
    return new TradeBar(lastBar.time, security.symbol, lastBar.open, lastBar.high, lastBar.low, lastBar.close, lastBar.volume, Extensions.toTimeSpan(resolution));
  }
}

/**
 * Our custom initializer that will set the data normalization mode.
 * We sub-class the BrokerageModelSecurityInitializer so we can also
 * take advantage of the default model/leverage setting behaviors
 */
export class CustomSecurityInitializer extends BrokerageModelSecurityInitializer {
  declare dataNormalizationMode: any;

  /**
   * Initializes a new instance of the CustomSecurityInitializer class with the specified normalization mode
   * brokerage_model -- The brokerage model used to get fill/fee/slippage/settlement models
   * security_seeder -- The security seeder to be used
   * data_normalization_mode -- The desired data normalization mode
   */
  constructor(brokerageModel: IBrokerageModel, securitySeeder: ISecuritySeeder, dataNormalizationMode: DataNormalizationMode) {
    super(brokerageModel, securitySeeder);
    this.dataNormalizationMode = dataNormalizationMode;
  }

  /**
   * Initializes the specified security by setting up the models
   * security -- The security to be initialized
   * seed_security -- True to seed the security, false otherwise
   */
  initialize(security: Security) {
    // first call the default implementation
    super.initialize(security);
    // now apply our data normalization mode
    security.setDataNormalizationMode(this.dataNormalizationMode);
  }
}
