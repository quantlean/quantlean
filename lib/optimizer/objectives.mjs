/**
 * Optimization objectives: port of QuantConnect.Optimizer.Objectives (Target, Constraint, Extremum).
 * Targets address the backtest result JSON (LEAN's <id>.json): "Statistics.Sharpe Ratio", "Drawdown" (→ Statistics.Drawdown),
 * "TotalPerformance.PortfolioStatistics.SharpeRatio"; keys are matched case-insensitively, values normalized like LEAN
 * (ToNormalizedDecimal: "12.5%" → 0.125, "$1,000" style currency strings have their symbols stripped).
 */

const TARGET_TEMPLATE = /^\['(.+)'\]$/;

/** Objective.Target setter + ctor: `['x']` segments unwrapped, a bare statistic name gets the Statistics. prefix */
export function normalizeTarget(target) {
  if (!target) throw new Error('Objective can not be null or empty');
  let objective = String(target).trim();
  if (!objective.includes('.')) objective = `Statistics.${objective}`;
  return objective.split('.').map((s) => (TARGET_TEMPLATE.test(s) ? s.match(TARGET_TEMPLATE)[1] : s)).join('.');
}

/** Target.GetTokenInJsonBacktest: case-insensitive path walk over the parsed backtest result; null when a key is missing */
export function getTokenInJsonBacktest(result, target) {
  const path = String(target).replace(/\[/g, '').replace(/\]/g, '').replace(/'/g, '').split('.');
  let node = result;
  for (const key of path) {
    if (node == null || typeof node !== 'object') return null;
    const found = Object.keys(node).find((k) => k.toLowerCase() === key.toLowerCase());
    if (found === undefined) return null;
    node = node[found];
  }
  return node === undefined ? null : node;
}

/** Extensions.ToNormalizedDecimal: trailing % divides by 100; thousands separators and currency symbols are dropped */
export function toNormalizedDecimal(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const trimmed = String(value ?? '').trim();
  const percent = trimmed.endsWith('%');
  const cleaned = trimmed.replace(/%$/, '').replace(/[,\s$€£¥]/g, '');
  const n = Number(cleaned);
  if (!Number.isFinite(n)) throw new Error(`'${value}' is not a number`);
  return percent ? n / 100 : n;
}

export const EXTREMUM = {
  max: (current, candidate) => candidate > current,
  min: (current, candidate) => candidate < current,
};

export class Target {
  /**
   * @param {string} target     statistic path ("Sharpe Ratio" → "Statistics.Sharpe Ratio")
   * @param {'max'|'min'} extremum
   * @param {number|null} [targetValue] when reached (equal or better) the optimization ends early
   */
  constructor(target, extremum, targetValue = null) {
    this.target = normalizeTarget(target);
    const ex = String(extremum ?? 'max').toLowerCase();
    if (!EXTREMUM[ex]) throw new Error(`Extremum must be 'max' or 'min', not '${extremum}'`);
    this.extremum = ex;
    this.targetValue = targetValue == null ? null : Number(targetValue);
    /** @type {number|null} best value seen so far */
    this.current = null;
  }

  better(current, candidate) {
    return EXTREMUM[this.extremum](current, candidate);
  }

  /** Target.MoveAhead: true when the result improves the current best */
  moveAhead(result) {
    if (result == null) throw new Error('Target.MoveAhead(): backtest result is null or empty');
    const token = getTokenInJsonBacktest(result, this.target);
    if (token == null || typeof token === 'object') return false;
    const computed = toNormalizedDecimal(token);
    if (this.current == null || this.better(this.current, computed)) {
      this.current = computed;
      return true;
    }
    return false;
  }

  /** Target.IsComplied: the target value was reached */
  isComplied() {
    return this.targetValue != null && this.current != null && (this.targetValue === this.current || this.better(this.targetValue, this.current));
  }

  toString() {
    return `Target: ${this.target} '${this.extremum}'${this.targetValue != null ? ` target value ${this.targetValue}` : ''}${this.current != null ? ` current ${this.current}` : ''}`;
  }

  toJSON() {
    return { target: this.target, extremum: this.extremum, ...(this.targetValue != null ? { 'target-value': this.targetValue } : {}) };
  }
}

export const OPERATORS = {
  equals: (a, b) => a === b,
  notEqual: (a, b) => a !== b,
  greater: (a, b) => a > b,
  greaterOrEqual: (a, b) => a >= b,
  less: (a, b) => a < b,
  lessOrEqual: (a, b) => a <= b,
};

const OPERATOR_SYMBOLS = { '==': 'equals', '=': 'equals', '!=': 'notEqual', '>': 'greater', '>=': 'greaterOrEqual', '<': 'less', '<=': 'lessOrEqual' };
const SYMBOL_OF = { equals: '==', notEqual: '!=', greater: '>', greaterOrEqual: '>=', less: '<', lessOrEqual: '<=' };

export function parseOperator(op) {
  const text = String(op ?? '').trim();
  if (OPERATOR_SYMBOLS[text]) return OPERATOR_SYMBOLS[text];
  const name = Object.keys(OPERATORS).find((k) => k.toLowerCase() === text.toLowerCase());
  if (!name) throw new Error(`Unknown comparison operator '${op}' (expected one of ${Object.keys(OPERATORS).join(', ')} or ==, !=, >, >=, <, <=)`);
  return name;
}

export class Constraint {
  /**
   * @param {string} target
   * @param {string} operator  less | lessOrEqual | greater | greaterOrEqual | equals | notEqual (or a symbol)
   * @param {number} targetValue
   */
  constructor(target, operator, targetValue) {
    this.target = normalizeTarget(target);
    this.operator = parseOperator(operator);
    if (targetValue == null || !Number.isFinite(Number(targetValue))) throw new Error(`Constraint '${target}' requires a numeric target value`);
    this.targetValue = Number(targetValue);
  }

  /** Constraint.IsMet: false when the statistic is missing */
  isMet(result) {
    if (result == null) throw new Error('Constraint.IsMet(): backtest result is null or empty');
    const token = getTokenInJsonBacktest(result, this.target);
    if (token == null || typeof token === 'object') return false;
    return OPERATORS[this.operator](toNormalizedDecimal(token), this.targetValue);
  }

  toString() {
    return `${this.target} '${this.operator}' ${this.targetValue}`;
  }

  /** lean-cli's display form: "Sharpe Ratio >= 0.5" */
  toDisplayString() {
    return `${this.target} ${SYMBOL_OF[this.operator]} ${this.targetValue}`;
  }

  toJSON() {
    return { target: this.target, operator: this.operator, 'target-value': this.targetValue };
  }

  /** lean-cli `--constraint "Sharpe Ratio >= 0.5"` (operator symbols or names) */
  static parse(text) {
    const m = String(text).trim().match(/^(.+?)\s*(==|!=|>=|<=|>|<|=|equals|notEqual|greaterOrEqual|greater|lessOrEqual|less)\s*(-?[\d.]+%?)$/i);
    if (!m) throw new Error(`Invalid constraint '${text}': expected "<statistic> <operator> <value>", e.g. "Sharpe Ratio >= 0.5"`);
    return new Constraint(m[1], m[2], toNormalizedDecimal(m[3]));
  }
}
