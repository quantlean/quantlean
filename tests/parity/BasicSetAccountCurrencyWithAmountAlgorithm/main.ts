// Port of Algorithm.Python/BasicSetAccountCurrencyWithAmountAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicSetAccountCurrencyWithAmountAlgorithm.cs.
import { BasicSetAccountCurrencyAlgorithm } from '../BasicSetAccountCurrencyAlgorithm/main';

export class BasicSetAccountCurrencyWithAmountAlgorithm extends BasicSetAccountCurrencyAlgorithm {
  setAccountCurrencyAndAmount() {
    this.setAccountCurrency("EUR", 200000);
  }
}
