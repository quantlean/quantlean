/**
 * leanjs — QuantConnect LEAN engine for Node.js.
 *
 * This is a placeholder release that reserves the package name.
 * The real API (QCAlgorithm, Slice, Resolution, LeanBrokerage, CLI) is
 * under construction: https://github.com/qc-lean/leanjs
 */

export const name = 'leanjs';
export const version = '0.0.1';
export const status = 'placeholder';
export const repository = 'https://github.com/qc-lean/leanjs';

/**
 * Returns a short notice about the current state of the package.
 * @returns {string}
 */
export function about() {
  return `${name}@${version} is a placeholder. The LEAN-on-Node.js runtime is under construction: ${repository}`;
}

export default { name, version, status, repository, about };
