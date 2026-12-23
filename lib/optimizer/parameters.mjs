/**
 * Optimization parameters: port of QuantConnect.Optimizer.Parameters (Common/Optimizer/Parameters).
 *
 * LEAN works in `decimal`; here the grid values are computed as min + i * step rounded to the decimals of min and step,
 * so "10 50 5" gives exactly 10, 15, ..., 50 and "0.1 0.5 0.1" gives 0.1, 0.2, ... without binary noise.
 */

export class OptimizationStepParameter {
  /**
   * @param {string} name
   * @param {number} min
   * @param {number} max
   * @param {number} [step]
   * @param {number} [minStep]
   */
  constructor(name, min, max, step, minStep) {
    if (!name) throw new Error('Optimization parameter name is not specified');
    if (!Number.isFinite(min) || !Number.isFinite(max)) throw new Error(`Optimization parameter '${name}': min and max must be numbers`);
    if (min > max) throw new Error(`Minimum value (${min}) should be less or equal than maximum (${max})`);
    this.name = name;
    this.min = min;
    this.max = max;
    this.step = null;
    this.minStep = null;
    if (step !== undefined && step !== null) {
      minStep ??= step;
      if (step <= 0) throw new Error(`Step value should be positive value; but was ${step}`);
      if (minStep <= 0) throw new Error(`MinStep value should be positive value; but was ${minStep}`);
      if (step < minStep) throw new Error('Step value should be great or equal than minStep');
      this.step = step;
      this.minStep = minStep;
    }
  }

  /** decimals to round the grid values to (those of min and step) */
  get scale() {
    return Math.max(decimals(this.min), decimals(this.step ?? 0), decimals(this.minStep ?? 0));
  }

  /** the grid values as strings (LEAN hands parameters to the algorithm as strings) */
  values() {
    if (this.step == null) throw new Error(`Optimization parameter '${this.name}' has no step`);
    const out = [];
    const scale = this.scale;
    for (let i = 0; ; i++) {
      const value = roundTo(this.min + i * this.step, scale);
      if (value > this.max + 10 ** -(scale + 6)) break;
      out.push(formatDecimal(value));
      if (out.length > 1_000_000) throw new Error(`Optimization parameter '${this.name}' has more than a million grid values`);
    }
    return out;
  }

  toJSON() {
    return { name: this.name, min: this.min, max: this.max, ...(this.step != null ? { step: this.step } : {}), ...(this.minStep != null ? { minStep: this.minStep } : {}) };
  }
}

export class StaticOptimizationParameter {
  constructor(name, value) {
    if (!name) throw new Error('Optimization parameter name is not specified');
    this.name = name;
    this.value = String(value);
  }

  values() {
    return [this.value];
  }

  toJSON() {
    return { name: this.name, value: this.value };
  }
}

/** A point of the search: id (1-based, in generation order) and name → value (strings) */
export class ParameterSet {
  /** @param {number} id @param {Record<string, string>} value */
  constructor(id, value) {
    this.id = id;
    this.value = value;
  }

  /** LEAN's ToString: "a:1,b:2" sorted by name */
  toString() {
    return Object.keys(this.value).sort().map((k) => `${k}:${this.value[k]}`).join(',');
  }

  toJSON() {
    return { id: this.id, value: this.value };
  }
}

/**
 * OptimizationParameterJsonConverter: {name|key, min, max, step?, minStep?|min-step?} → step parameter; {name, value} → static.
 * @param {object} json
 */
export function parseOptimizationParameter(json) {
  const name = json?.name ?? json?.key;
  if (!name) throw new Error('Optimization parameter name is not specified');
  if (json.min !== undefined && json.max !== undefined && json.min !== null && json.max !== null) {
    const minStep = json.minStep ?? json['min-step'];
    const step = json.step;
    if (step !== undefined && step !== null) return new OptimizationStepParameter(name, Number(json.min), Number(json.max), Number(step), minStep != null ? Number(minStep) : undefined);
    return new OptimizationStepParameter(name, Number(json.min), Number(json.max));
  }
  if (json.value !== undefined) return new StaticOptimizationParameter(name, json.value);
  throw new Error(`Optimization parameter '${name}' is not currently supported (expected min/max or value)`);
}

export function decimals(n) {
  if (!Number.isFinite(n)) return 0;
  const s = String(n);
  const e = s.indexOf('e-');
  if (e >= 0) return Number(s.slice(e + 2)) + (s.indexOf('.') >= 0 ? e - s.indexOf('.') - 1 : 0);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

export function roundTo(n, scale) {
  const f = 10 ** scale;
  return Math.round(n * f) / f;
}

/** shortest decimal string ("10", "0.5"), never exponent notation for the magnitudes used here */
export function formatDecimal(n) {
  if (Object.is(n, -0)) n = 0;
  const s = String(n);
  if (!s.includes('e')) return s;
  return n.toFixed(Math.max(0, Math.min(20, decimals(n)))).replace(/\.?0+$/, '');
}
