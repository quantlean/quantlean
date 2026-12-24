// Port of Algorithm.Python/CustomPortfolioOptimizerRegressionAlgorithm.py — py2ts: manual (np.array(returns).shape[1] is the column count
// of the double[,] LEAN passes to the optimizer). Expected statistics: Algorithm.CSharp/CustomPortfolioOptimizerRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { MeanVarianceOptimizationFrameworkAlgorithm } from '../MeanVarianceOptimizationFrameworkAlgorithm/main';

export class CustomPortfolioOptimizerRegressionAlgorithm extends MeanVarianceOptimizationFrameworkAlgorithm {
  initialize() {
    super.initialize();
    this.setPortfolioConstruction(new MeanVarianceOptimizationPortfolioConstructionModel(py.timedelta({ days: 1 }), PortfolioBias.LongShort, 1, 63, Resolution.Daily, 0.02, new CustomPortfolioOptimizer()));
  }
}

export class CustomPortfolioOptimizer {
  optimize(historicalReturns: any, expectedReturns: any, covariance: any) {
    const columns: number = typeof historicalReturns.getLength === 'function' ? historicalReturns.getLength(1) : py.list(historicalReturns[0]).length;
    return py.mul([0.5], columns);
  }
}
