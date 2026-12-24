// A strategy spread over several TypeScript files. The loader resolves imports like Node + TypeScript: with the .ts/.js
// extension or none, folder barrels (index.ts), .tsx, JSON, the workspace `shared/` folder, CommonJS and ESM modules, and
// and the LEAN API as globals (typed by quantlean/types/globals). Environment variables come from .env (workspace, then project).
import { SignalEngine } from './signals';                                   // signals/index.ts (barrel)
import { formatMoney } from './util/format.ts';                             // explicit .ts extension
import { Dashboard } from './ui/Dashboard.tsx';                             // a .tsx file (JSX renders to a string here)
import settings from './settings.json';                                     // JSON
import { version } from 'shared/meta';                                      // workspace folder next to lean.json
import { tag } from './legacy/tagger.cjs';                                  // CommonJS
import { banner } from './legacy/banner.mjs';                               // ESM

export class MultiFile extends QCAlgorithm {
  private spy!: QCSymbol;
  private engine = new SignalEngine(settings.fastPeriod, settings.slowPeriod);

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity(settings.ticker, Resolution.Minute).symbol;
    this.debug(banner(`${tag('multi-file')} v${version} env=${process.env.STRATEGY_MODE ?? 'unset'} secret=${process.env.API_SECRET ? 'loaded' : 'missing'}`));
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar) return;
    const signal = this.engine.update(bar.close);
    if (signal === 'buy' && !this.portfolio.invested) this.setHoldings(this.spy, 1);
    else if (signal === 'sell' && this.portfolio.invested) this.liquidate(this.spy);
  }

  onEndOfAlgorithm(): void {
    this.debug(Dashboard({ equity: formatMoney(this.portfolio.totalPortfolioValue), orders: this.transactions.ordersCount }));
  }
}
