// Port of Algorithm.Python/ContingentComboOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ContingentComboOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ContingentComboOrderRegressionAlgorithm extends QCAlgorithm {
  declare _farExit: any;
  declare _farExitTickets: any;
  declare _marketableExit: any;
  declare _marketableExitTickets: any;
  declare _optionSymbol: any;
  declare _parent: any;
  declare _parentTickets: any;
  declare _step: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const equity = this.addEquity("GOOG", undefined, undefined, true, 4);
    const option = this.addOption(equity.symbol, undefined, undefined, true);
    this._optionSymbol = option.symbol;
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, 2).expiration(0, 180));
    this._parent = null;
    this._step = 0;
  }

  onData(slice: Slice) {
    let chain: any;
    let calls: any;
    let expiry: any;
    let callContracts: any;
    let legs: any;
    let currentPrice: any;
    let tickets: any;
    let links: any;
    if (this._parent == null) {
      chain = py.get(slice.optionChains, this._optionSymbol);
      if ((!py.truthy(this.isMarketOpen(this._optionSymbol)) || chain == null)) {
        return;
      }
      calls = py.list(chain).filter((contract: any) => contract.right === OptionRight.Call).map((contract: any) => contract);
      if (!py.truthy(calls)) {
        return;
      }
      expiry = py.min(py.gen(calls, (contract: any) => contract.expiry));
      callContracts = py.sorted(py.list(calls).filter((contract: any) => py.eq(contract.expiry, expiry)).map((contract: any) => contract), (contract: any) => contract.strike);
      if (py.len(callContracts) < 3) {
        return;
      }
      legs = [Leg.create(callContracts[0].symbol, 1), Leg.create(callContracts[1].symbol, -2), Leg.create(callContracts[2].symbol, 1)];
      currentPrice = py.sum(py.gen(legs, (leg: any) => (leg.quantity * py.getItem(this.securities, leg.symbol).close)));
      // selling the combo: the first one is too expensive so it won't fill, the second one is marketable
      this._farExit = this.orderFactory.comboLimitOrder(legs, -2, (currentPrice + 3), undefined, "Far exit");
      this._marketableExit = this.orderFactory.comboLimitOrder(legs, -2, (currentPrice - 1.5), undefined, "Marketable exit");
      this._parent = this.orderFactory.comboMarketOrder(legs, 2, undefined, "Parent");
      // the legs of a combo order are a single unit, they trigger together
      tickets = this.oneTriggersOtherOrder(this._parent, this.orderFactory.oneCancelsOther(py.add(this._farExit, this._marketableExit)));
      this._parentTickets = py.list(this._parent).map((leg: any) => this._ticket(leg));
      this._farExitTickets = py.list(this._farExit).map((leg: any) => this._ticket(leg));
      this._marketableExitTickets = py.list(this._marketableExit).map((leg: any) => this._ticket(leg));
      if ((py.len(tickets) !== 9 || !py.eq(py.list(tickets).map((x: any) => x.orderId), py.list(py.add(py.add(this._parentTickets, this._farExitTickets), this._marketableExitTickets)).map((x: any) => x.orderId)) || py.any(py.gen(this._parent, (leg: any) => leg.contingency.count !== 9)) || py.any(py.gen(tickets, (x: any) => x.contingency.count !== 9)) || py.len(new Set(py.list(tickets).map((x: any) => x.submitRequest.groupOrderManager.id))) !== 3)) {
        throw new RegressionTestException("Unexpected order tickets");
      }
      // the combo market order filled, all its legs, so the exits were triggered
      if ((py.any(py.gen(this._parentTickets, (x: any) => x.status !== OrderStatus.Filled)) || py.any(py.gen(py.add(this._farExitTickets, this._marketableExitTickets), (x: any) => (x.contingency.isWaitingForTrigger || x.status !== OrderStatus.Submitted))))) {
        throw new RegressionTestException("Expected the parent combo order to be filled and the exits to be triggered");
      }
      // each leg holds the contingencies of its combo order
      if (py.any(py.gen(this._parentTickets, (x: any) => (py.len(x.contingency.links) !== 1 || py.getItem(x.contingency.links, 0).role !== ContingencyRole.Parent)))) {
        throw new RegressionTestException("Unexpected contingencies");
      }
      for (const ticket of py.add(this._farExitTickets, this._marketableExitTickets)) {
        links = ticket.contingency.links;
        if ((py.len(links) !== 2 || py.sum(py.gen(links, (link: any) => 1, (link: any) => ((link.role === ContingencyRole.Child && link.triggered)))) !== 1 || py.sum(py.gen(links, (link: any) => 1, (link: any) => ((link.role == null && link.type === ContingencyType.OneCancelsOther)))) !== 1)) {
          throw new RegressionTestException("Unexpected contingencies");
        }
      }
      return;
    }
    this._step += 1;
    if (this._step === 2) {
      if ((py.any(py.gen(this._marketableExitTickets, (x: any) => x.status !== OrderStatus.Filled)) || py.any(py.gen(this._farExitTickets, (x: any) => x.status !== OrderStatus.Canceled)))) {
        throw new RegressionTestException("Expected the marketable exit to be filled and the far exit to be canceled");
      }
      if ((this.portfolio.invested || py.len(this.transactions.getOpenOrders()) !== 0)) {
        throw new RegressionTestException("Expected no position nor open orders");
      }
    }
  }

  _ticket(request: SubmitOrderRequest) {
    return this.transactions.getOrderTicket(request.orderId);
  }

  onEndOfAlgorithm() {
    if (this._step < 2) {
      throw new RegressionTestException("Expected the contingent combo orders to be submitted and asserted");
    }
  }
}
