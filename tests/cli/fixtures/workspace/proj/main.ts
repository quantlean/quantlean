import { QCAlgorithm as Q } from 'quantlean';
import * as Lean from 'AlgorithmImports';
import { sharedName, twice } from 'shared';
import { shout } from 'shared/util/strings';
import helper, { counter } from './lib/helper';
import data from './data.json';
import { hello } from 'virtual-pkg';
import { a, seenB } from './cycle-a';
import { partialA } from './cycle-b';
import { view } from './view';
import ts from 'typescript';
import { basename } from 'node:path';
import { Widget as WidgetViaPaths } from '@widgets/index';
import { Widget } from './widgets';
import helperViaPaths from '@helper';
import { shout as shoutViaPaths } from '#shared/util/strings';

enum Mode { Fast = 1, Slow = 2 }
class Thing { constructor(public name: string, private readonly size = 3) {} describe() { return `${this.name}:${this.size}`; } }

export default class MyAlgo extends Q {
  initialize(): void {}
}

export const probe = {
  sharedName, twice: twice(21), shout: shout('x'), helper: helper(), counter, data, hello: hello(),
  mode: Mode.Slow, thing: new Thing('t').describe(), env: process.env.PROJ_VAR, ws: process.env.WS_VAR, shared: process.env.SHARED,
  meta: basename(import.meta.url), cycle: a + seenB(), partialA, view: view.tag, tsVersion: typeof ts.version, sameLibrary: Lean.QCAlgorithm === Q,
  file: basename(__filename),
  // tsconfig paths resolve to the same module instances as the other spellings
  paths: { sameWidget: WidgetViaPaths === Widget, sameHelper: helperViaPaths === helper, shout: shoutViaPaths('y') },
};
