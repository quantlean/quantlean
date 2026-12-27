// A strategy that reads its own files: a CSV next to the entry through __dirname and through import.meta.url, a helper
// module with Node built-ins (fs, path, crypto), process.cwd() against the project folder, the env, JSON of the project.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLevels, digest, helperDir, helperUrl } from './files-workbench/helpers.ts';

export class FilesWorkbench extends QCAlgorithm {
  private lines: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Hour);
    const byDirname = readLevels(path.join(__dirname, 'files-workbench'));
    const byMeta = readLevels(path.join(path.dirname(fileURLToPath(import.meta.url)), 'files-workbench'));
    this.lines.push(`levels dirname=${[...byDirname].map(([d, l]) => `${d}:${l}`).join(',')} meta=${[...byMeta].map(([d, l]) => `${d}:${l}`).join(',')}`);
    this.lines.push(`locations sameDir=${helperDir === path.join(__dirname, 'files-workbench')} helperUrlIsFile=${helperUrl.startsWith('file://')} helperUrlEndsWith=${helperUrl.endsWith('/files-workbench/helpers.ts')} filename=${path.basename(__filename)} metaFilename=${path.basename(fileURLToPath(import.meta.url))}`);
    this.lines.push(`digest=${digest('quantlean')} cwdIsDir=${fs.existsSync(process.cwd())} nodeVersion=${process.version.startsWith('v')} env=${typeof process.env.PATH}`);
    this.lines.push(`exists=${fs.existsSync(path.join(__dirname, 'files-workbench', 'levels.csv'))} missing=${fs.existsSync(path.join(__dirname, 'nope.csv'))}`);
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(l);
  }
}
