// Port of Algorithm.Python/TrainingExampleAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TrainingExampleAlgorithm.cs.
import * as py from '../_prelude/py';

/** Example algorithm showing how to use QCAlgorithm.train method */
export class TrainingExampleAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 14);
    this.addEquity("SPY", Resolution.Daily);
    // Set TrainingMethod to be executed immediately
    this.train(this.trainingMethod.bind(this));
    // Set TrainingMethod to be executed at 8:00 am every Sunday
    this.train(this.dateRules.every(DayOfWeek.Sunday), this.timeRules.at(8, 0), this.trainingMethod.bind(this));
  }

  trainingMethod() {
    this.log(`Start training at ${py.str(this.time)}`);
    // Use the historical data to train the machine learning model
    const history = this.history(["SPY"], 200, Resolution.Daily);
    // ML code:
  }
}
