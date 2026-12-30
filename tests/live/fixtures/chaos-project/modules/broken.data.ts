// A data provider whose initialize() fails (round 105): the deployment must end with its error, and the kill switch must
// not run, since the engine never connected to the brokerage and placed nothing.
import { LeanDataProvider } from 'quantlean/live';
import type { LiveEngine } from 'quantlean/types/live';

export default class BrokenDataProvider extends LeanDataProvider {
  initialize(engine: LiveEngine): void {
    super.initialize(engine);
    throw new Error('the data folder of the broken provider is gone');
  }

  start(): void {}
}
