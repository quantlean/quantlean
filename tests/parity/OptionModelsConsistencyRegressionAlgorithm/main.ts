// Port of Algorithm.Python/OptionModelsConsistencyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionModelsConsistencyRegressionAlgorithm.cs.

export class OptionModelsConsistencyRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    const security = this.initializeAlgorithm();
    this.setModels(security);
    // Using a custom security initializer derived from BrokerageModelSecurityInitializer
    // to check that the models are correctly set in the security even when the
    // security initializer is derived from said class in Python
    this.setSecurityInitializer(new CustomSecurityInitializer(this.brokerageModel, SecuritySeeder.Null));
    this.setBenchmark((x: any) => 0);
  }

  initializeAlgorithm() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    const equity = this.addEquity("GOOG", undefined, undefined, undefined, 4);
    const option = this.addOption(equity.symbol);
    option.setFilter((u: any) => u.strikes(-2, +2).expiration(0, 180));
    return option;
  }

  setModels(security: Security) {
    security.setFillModel(new CustomFillModel());
    security.setFeeModel(new CustomFeeModel());
    security.setBuyingPowerModel(new CustomBuyingPowerModel());
    security.setSlippageModel(new CustomSlippageModel());
    security.setVolatilityModel(new CustomVolatilityModel());
  }
}

export class CustomSecurityInitializer extends BrokerageModelSecurityInitializer {
  constructor(brokerageModel: IBrokerageModel, securitySeeder: ISecuritySeeder) {
    super(brokerageModel, securitySeeder);
  }
}

export class CustomFillModel extends FillModel {
}

export class CustomFeeModel extends FeeModel {
}

export class CustomBuyingPowerModel extends BuyingPowerModel {
}

export class CustomSlippageModel extends ConstantSlippageModel {
  constructor() {
    super(0);
  }
}

export class CustomVolatilityModel extends BaseVolatilityModel {
}
