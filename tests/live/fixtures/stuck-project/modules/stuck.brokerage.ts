// A brokerage whose getHistory() never settles: the engine thread parks in the call for live-brokerage-history-timeout. It
// leaves marker files in STUCK_MARK_DIR (`history-asked`, `stop-ran`, `kill-switch-ran`) for the test to read, since the
// engine thread cannot relay its log lines while it is parked.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { LeanBrokerage } from 'quantlean/live';

export default class StuckHistoryBrokerage extends LeanBrokerage {
  static brokerageName = 'Stuck History';
  static options = [
    { name: 'mark-dir', env: 'STUCK_MARK_DIR', default: os.tmpdir(), required: false, help: 'Folder for the marker files of the test' },
  ];
  static providesData = true;
  static providesHistory = true;
  static killSwitch = 'cancel-orders';
  connected = false;

  private mark(name: string): void {
    try { fs.writeFileSync(path.join(this.settings['mark-dir'] ?? os.tmpdir(), name), String(Date.now())); } catch { /* the test notices the missing marker */ }
  }

  async connect(): Promise<void> { this.connected = true; }
  isConnected(): boolean { return this.connected; }
  async placeOrder(): Promise<boolean> { return true; }
  async getOpenOrders(): Promise<[]> { this.mark('open-orders-asked'); return []; }

  async getHistory(): Promise<null> {
    this.mark('history-asked');
    await new Promise<void>(() => {}); // never answers
    return null;
  }

  async killSwitch(): Promise<void> { this.mark('kill-switch-ran'); }
  start(): void {}
  stop(): void { this.mark('stop-ran'); }
}
