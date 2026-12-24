/**
 * quantlean — QuantConnect LEAN for Node.js.
 *
 * The LEAN API is global inside strategies: a project's tsconfig.json lists "quantlean/types/globals" in "types" (the file is
 * generated from the LEAN assemblies). This module is the package root (`import { LeanBrokerage } from 'quantlean'`): the live
 * trading surface of `quantlean/live` and the package version.
 */
/// <reference path="./types/globals.d.ts" />
export * from './types/live';
export declare const name: 'quantlean';
export declare const version: string;
