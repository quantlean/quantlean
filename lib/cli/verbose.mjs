/**
 * `--verbose` of the commands that only work with files (init, create-project, delete-project, library, logs, report,
 * object-store, config): lean-cli's `logger.debug` — one `Debug: …` line per step on stdout, saying which files were
 * read and written and why a decision was taken; nothing without the flag. The engine commands (backtest, live, optimize,
 * research, data) have their own verbose output: the engine log plus step lines (docs/09-live.md).
 */
export function debugLogger(options, stdout) {
  if (!options?.verbose) return () => {};
  return (message) => { stdout.write(`Debug: ${message}\n`); };
}

export const verboseOption = { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging: a line per step (files read and written, decisions taken)' };
