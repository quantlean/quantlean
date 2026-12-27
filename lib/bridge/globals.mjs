/**
 * Puts the LEAN API into globalThis (what `from AlgorithmImports import *` gives Python algorithms) and builds the `Lean`
 * namespace object with the same names. Types are materialized lazily: the getter creates the proxy class on first use.
 */

// namespaces in priority order for short-name collisions (first wins)
export const NAMESPACE_PRIORITY = [
  'QuantConnect',
  'QuantConnect.Algorithm',
  'QuantConnect.Data',
  'QuantConnect.Data.Market',
  'QuantConnect.Data.Consolidators',
  'QuantConnect.Data.UniverseSelection',
  'QuantConnect.Data.Fundamental',
  'QuantConnect.Data.Custom',
  'QuantConnect.Data.Custom.IconicTypes',
  'QuantConnect.Data.Auxiliary',
  'QuantConnect.Data.Shortable',
  'QuantConnect.Indicators',
  'QuantConnect.Indicators.CandlestickPatterns',
  'QuantConnect.Orders',
  'QuantConnect.Orders.Fees',
  'QuantConnect.Orders.Fills',
  'QuantConnect.Orders.Slippage',
  'QuantConnect.Orders.OptionExercise',
  'QuantConnect.Orders.TimeInForces',
  'QuantConnect.Securities',
  'QuantConnect.Securities.Equity',
  'QuantConnect.Securities.Option',
  'QuantConnect.Securities.Future',
  'QuantConnect.Securities.Forex',
  'QuantConnect.Securities.Crypto',
  'QuantConnect.Securities.CryptoFuture',
  'QuantConnect.Securities.Cfd',
  'QuantConnect.Securities.Index',
  'QuantConnect.Securities.IndexOption',
  'QuantConnect.Securities.FutureOption',
  'QuantConnect.Securities.Positions',
  'QuantConnect.Securities.Volatility',
  'QuantConnect.Securities.Interfaces',
  'QuantConnect.Algorithm.Framework',
  'QuantConnect.Algorithm.Framework.Alphas',
  'QuantConnect.Algorithm.Framework.Alphas.Analysis',
  'QuantConnect.Algorithm.Framework.Portfolio',
  'QuantConnect.Algorithm.Framework.Portfolio.SignalExports',
  'QuantConnect.Algorithm.Framework.Execution',
  'QuantConnect.Algorithm.Framework.Risk',
  'QuantConnect.Algorithm.Framework.Selection',
  'QuantConnect.Algorithm.Selection',
  'QuantConnect.Scheduling',
  'QuantConnect.Brokerages',
  'QuantConnect.Benchmarks',
  'QuantConnect.Statistics',
  'QuantConnect.Notifications',
  'QuantConnect.Commands',
  'QuantConnect.Storage',
  'QuantConnect.Interfaces',
  'QuantConnect.Util',
  'QuantConnect.Exceptions',
  'QuantConnect.Parameters',
  'QuantConnect.Packets',
  'QuantConnect.Configuration',
  'QuantConnect.Logging',
  'QuantConnect.Python',
  'QuantConnect.Research',
  'QuantConnect.Node.Wrappers',
];

// loaded assemblies whose types stay reachable only through Lean.type(fullName)
export const HIDDEN_NAMESPACES = ['QuantConnect.Algorithm.CSharp', 'QuantConnect.ToolBox', 'QuantConnect.Node.Bridge', 'QuantConnect.Node.Providers', 'QuantConnect.Node.Live', 'QuantConnect.Node.Tooling', 'QuantConnect.Node.Testing', 'QuantConnect.Node.Wrappers', 'QuantConnect.Python'];

// BCL types algorithms use directly
export const SYSTEM_TYPES = ['System.TimeSpan', 'System.DateTime', 'System.Guid', 'System.Math', 'System.DayOfWeek', 'System.Decimal', 'System.Drawing.Color'];

export const EXCLUDED_NAMES = new Set(['Symbol', 'Object', 'Date', 'Math', 'Error', 'Map', 'Set', 'Array', 'String', 'Number', 'Boolean', 'Function', 'Promise', 'JSON', 'Reflect', 'Proxy', 'RegExp', 'Buffer', 'process', 'console', 'globalThis']);

/**
 * @param {import('./index.mjs').createBridge extends (...a: any) => infer R ? R : never} bridge
 * @param {{ target?: object, exclude?: Set<string> }} [options]
 * @returns {{ Lean: Record<string, any>, names: string[] }}
 */
export function installGlobals(bridge, options = {}) {
  const target = options.target ?? globalThis;
  const exclude = options.exclude ?? EXCLUDED_NAMES;
  const catalog = bridge.typeCatalog();
  const priority = new Map(NAMESPACE_PRIORITY.map((ns, i) => [ns, i]));

  /** @type {Map<string, {fullName: string, id: number, rank: number}>} */
  const chosen = new Map();
  for (const entry of catalog) {
    if (entry.isGenericDefinition) continue;
    const dot = entry.fullName.lastIndexOf('.');
    const ns = entry.fullName.slice(0, dot);
    const name = entry.fullName.slice(dot + 1);
    if (!ns.startsWith('QuantConnect')) continue;
    if (HIDDEN_NAMESPACES.some((hidden) => ns === hidden || ns.startsWith(hidden + '.'))) continue;
    const rank = priority.get(ns) ?? 1000 + ns.length;
    const existing = chosen.get(name);
    if (!existing || rank < existing.rank) chosen.set(name, { fullName: entry.fullName, id: entry.id, rank });
  }
  for (const fullName of SYSTEM_TYPES) {
    const name = fullName.slice(fullName.lastIndexOf('.') + 1);
    if (chosen.has(name)) continue;
    const id = bridge.interop.ResolveType(fullName);
    if (id) chosen.set(name, { fullName, id, rank: -1 });
  }

  const Lean = {};
  const names = [];
  for (const [name, entry] of chosen) {
    const descriptor = { get: () => bridge.classFor(entry.id), enumerable: true, configurable: true };
    Object.defineProperty(Lean, name, descriptor);
    if (exclude.has(name)) continue;
    Object.defineProperty(target, name, descriptor);
    names.push(name);
  }
  // the managed Symbol clashes with the JS Symbol: expose it as QCSymbol in the globals (Lean.Symbol keeps the real name)
  if (chosen.has('Symbol')) {
    Object.defineProperty(target, 'QCSymbol', { get: () => bridge.classFor(chosen.get('Symbol').id), enumerable: true, configurable: true });
    Object.defineProperty(Lean, 'QCSymbol', { get: () => bridge.classFor(chosen.get('Symbol').id), enumerable: true, configurable: true });
  }
  Lean.type = (fullName) => bridge.classFor(bridge.resolveType(fullName));
  Lean.bridge = bridge;
  Object.defineProperty(target, 'Lean', { value: Lean, configurable: true, writable: true });
  return { Lean, names };
}
