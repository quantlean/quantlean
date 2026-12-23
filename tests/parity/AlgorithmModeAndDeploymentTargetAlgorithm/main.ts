// Port of Algorithm.Python/AlgorithmModeAndDeploymentTargetAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AlgorithmModeAndDeploymentTargetAlgorithm.cs.

export class AlgorithmModeAndDeploymentTargetAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    // translate commented code from c# to python
    this.debug(`Algorithm Mode: ${this.algorithmMode}. Is Live Mode: ${this.liveMode}. Deployment Target: ${this.deploymentTarget}.`);
    if (this.algorithmMode !== AlgorithmMode.Backtesting) {
      throw Object.assign(new Error(`Algorithm mode is not backtesting. Actual: ${this.algorithmMode}`), { name: "AssertionError" });
    }
    if (this.liveMode) {
      throw Object.assign(new Error("Algorithm should not be live"), { name: "AssertionError" });
    }
    if (this.deploymentTarget !== DeploymentTarget.LocalPlatform) {
      throw Object.assign(new Error(`Algorithm deployment target is not local. Actual${this.deploymentTarget}`), { name: "AssertionError" });
    }
    // For a live deployment these checks should pass:
    // if self.algorithm_mode != AlgorithmMode.LIVE: raise AssertionError("Algorithm mode is not live")
    // if not self.live_mode: raise AssertionError("Algorithm should be live")
    // For a cloud deployment these checks should pass:
    // if self.deployment_target != DeploymentTarget.CLOUD_PLATFORM: raise AssertionError("Algorithm deployment target is not cloud")
    this.quit();
  }
}
