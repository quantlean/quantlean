/**
 * leanjs — QuantConnect LEAN engine for Node.js.
 *
 * Placeholder type declarations. The real API surface (QCAlgorithm, Slice,
 * Resolution, Symbol, LeanBrokerage, ...) will be generated from the LEAN
 * assemblies in a later release.
 */

export declare const name: 'leanjs';
export declare const version: string;
export declare const status: 'placeholder';
export declare const repository: string;

/** Returns a short notice about the current state of the package. */
export declare function about(): string;

declare const _default: {
  name: typeof name;
  version: typeof version;
  status: typeof status;
  repository: typeof repository;
  about: typeof about;
};

export default _default;
