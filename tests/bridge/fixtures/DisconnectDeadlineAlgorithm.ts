// The disconnect deadlines of the live message handler (NodeBrokerageMessageHandler), computed here on the manual live clock:
// a disconnect while the exchange is open gives the brokerage `initialDelay` to come back; one while it is closed gives it
// until `openThreshold` before the next market open. A reconnect clears the deadline; a deadline reached while still
// disconnected ends the algorithm ("Still disconnected, goodbye", as LEAN's DefaultBrokerageMessageHandler does on its timer).
import * as fs from 'node:fs';

export class DisconnectDeadlineAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Minute);
    const Clock = (Lean as any).type('QuantConnect.Node.Live.LiveClock');
    const Handler = (Lean as any).type('QuantConnect.Node.Live.NodeBrokerageMessageHandler');
    const lines: string[] = [];
    const iso = (d: Date | null) => (d ? d.toISOString() : 'none');
    let closed: any;
    try {
      // Monday 2013-10-07 21:00 New York (01:00 UTC on the 8th): the exchange is closed until 09:30 the next morning
      Clock.setManualTime(new Date(Date.UTC(2013, 9, 8, 1, 0)));
      closed = new Handler(this, TimeSpan.fromMinutes(15), TimeSpan.fromMinutes(5));
      closed.handleMessage(BrokerageMessageEvent.disconnected('link lost'));
      lines.push(`closed deadline=${iso(closed.reconnectDeadlineUtc)}`);

      // Monday 11:00 New York (15:00 UTC): open, fifteen minutes to come back
      Clock.setManualTime(new Date(Date.UTC(2013, 9, 7, 15, 0)));
      const open = new Handler(this, TimeSpan.fromMinutes(15), TimeSpan.fromMinutes(5));
      open.handleMessage(BrokerageMessageEvent.disconnected('link lost'));
      lines.push(`open deadline=${iso(open.reconnectDeadlineUtc)}`);
      open.checkDeadlines(new Date(Date.UTC(2013, 9, 7, 15, 14)));
      lines.push(`open before the deadline: runtimeError=${this.runTimeError != null}`);
      open.handleMessage(BrokerageMessageEvent.reconnected('link restored'));
      lines.push(`open after reconnect deadline=${iso(open.reconnectDeadlineUtc)}`);
      open.checkDeadlines(new Date(Date.UTC(2013, 9, 7, 15, 16)));
      lines.push(`open after reconnect past the old deadline: runtimeError=${this.runTimeError != null}`);
      fs.writeFileSync(process.env.QC_DEADLINE_OUT!, lines.join('\n'));
      // the closed one never came back: the deadline ends the algorithm
      closed.checkDeadlines(new Date(Date.UTC(2013, 9, 8, 13, 25)));
    } finally {
      Clock.useRealTime();
    }
  }
}
