/**
 * Makes `require('<name>')` from any CommonJS consumer (the strategy's dependencies in node_modules included) return the
 * given object instead of loading the package again: the CLI owns the single runtime instance.
 * Same technique as @backtest-kit/cli: a synthetic entry in Module._cache plus a Module._resolveFilename hook.
 */
import Module from 'node:module';

const overrides = new Map();
let hooked = false;

export function overrideModule(name, exportsValue) {
  const key = `qc-lean-override:${name}`;
  const mod = new Module(key, null);
  mod.filename = key;
  mod.loaded = true;
  mod.exports = exportsValue;
  Module._cache[key] = mod;
  overrides.set(name, key);
  if (!hooked) {
    hooked = true;
    const original = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
      const direct = overrides.get(request);
      if (direct) return direct;
      return original.call(this, request, ...rest);
    };
  }
}

export function isOverridden(name) {
  return overrides.has(name);
}
