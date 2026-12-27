// a helper module next to the strategy: Node built-ins and the module's own location
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function readLevels(dir: string): Map<string, number> {
  const text = fs.readFileSync(path.join(dir, 'levels.csv'), 'utf8');
  const map = new Map<string, number>();
  for (const line of text.trim().split('\n').slice(1)) { const [d, l] = line.split(','); map.set(d, Number(l)); }
  return map;
}

export function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

export const helperDir = __dirname;
export const helperUrl = import.meta.url;
