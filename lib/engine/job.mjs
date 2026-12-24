/**
 * Runs one engine job inside the current thread/process and reports through `post` (the worker's parentPort or the
 * child process IPC): {type:'log', level, message} | {type:'packet', packetType, json} | {type:'done', result} | {type:'error', message, stack}
 * Shared by worker.mjs (worker_threads, the default) and process-host.mjs (child process, used for --debug inspector).
 */
import fs from 'node:fs';
import path from 'node:path';
import { bootRuntime } from './boot.mjs';
import { bindJsAlgorithm } from './algorithm-loader.mjs';
import { LiveDriver } from '../live/driver.mjs';
import { BrokerAdapter } from '../live/broker-adapter.mjs';
import { createBrokerTransport } from '../live/transport.mjs';
import { runGenerateJob } from '../data/generate.mjs';
import { runDownloadJob } from '../data/download.mjs';
import { runImportJob } from '../data/import.mjs';

/**
 * @param {object} jobData
 * @param {string} jobData.runtimeDir
 * @param {string} jobData.configPath
 * @param {'backtest'|'regression-catalog'|'live'|'generate'|'download'|'import'} [jobData.job]
 * @param {object} [jobData.generate]  generate job: RandomDataGenerator settings (lib/data/generate.mjs)
 * @param {object} [jobData.download]  download job: provider module and request (lib/data/download.mjs)
 * @param {object} [jobData.import]    import job: dataset files and column options (lib/data/import.mjs)
 * @param {{entry: string, className?: string, projectDir?: string, workspaceDir?: string}} [jobData.algorithm]
 * @param {{dataProvider?: string, brokerage?: {file: string, settings?: object, endpoint?: object}}} [jobData.live]  live job: the data provider
 *        module (path or modules/<name>.data.ts) and/or the JavaScript brokerage (module file + settings; `endpoint` when the
 *        parent already created the transport thread)
 * @param {(m: object) => void} post            messages to the parent
 * @param {(handler: (m: object) => void) => void} [receive] messages from the parent ({type:'stop'} | {type:'command', json})
 */
export async function runJob({ runtimeDir, configPath, job = 'backtest', algorithm, live, generate, download, import: importJob }, post, receive) {
  process.setSourceMapsEnabled(true); // Babel inline source maps → original lines in stack traces
  let driver = null;
  let adapter = null;
  let ownTransport = null;
  try {
    const log = (level, message) => post({ type: 'log', level, message });
    const { exports, interop, bridge } = await bootRuntime(runtimeDir, {
      log,
      onPacket: (packetType, json) => (driver ? driver.onPacket(packetType, json) : post({ type: 'packet', packetType, json })),
      dataSubscribe: (json) => driver?.onSubscribe(JSON.parse(json)),
      dataUnsubscribe: (json) => driver?.onUnsubscribe(JSON.parse(json)),
      brokerInvoke: (method, json) => {
        if (!adapter) throw new Error('no JavaScript brokerage is attached to this live job');
        return adapter.invoke(method, json);
      },
    });
    exports.Init(configPath);
    if (process.env.QC_BRIDGE_TRACE === '1') interop.SetTrace(true);
    let result;
    if (job === 'backtest') {
      if (algorithm) await bindJsAlgorithm({ bridge, interop, ...algorithm });
      result = JSON.parse(exports.RunBacktest());
      if (algorithm) result.liveHandles = bridge.liveHandles();
    } else if (job === 'regression-catalog') result = JSON.parse(exports.RegressionCatalog());
    else if (job === 'live') {
      if (!algorithm) throw new Error('a live job needs a JS/TS algorithm');
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const outputDir = config['results-destination-folder'] ?? path.dirname(configPath);
      driver = new LiveDriver({
        exports, config, outputDir, log,
        onPacket: (packetType, json) => post({ type: 'packet', packetType, json }),
      });
      const { loader } = await bindJsAlgorithm({ bridge, interop, ...algorithm });
      const projectDir = algorithm.projectDir ?? path.dirname(path.resolve(algorithm.entry));
      if (live?.brokerage?.file) {
        let endpoint = live.brokerage.endpoint;
        if (!endpoint) {
          // no parent thread shares memory with this process: host the transport here
          ownTransport = createBrokerTransport({ file: live.brokerage.file, settings: live.brokerage.settings, projectDir, workspaceDir: algorithm.workspaceDir, config, onLog: log });
          endpoint = ownTransport.engineEndpoint;
        }
        adapter = new BrokerAdapter({ endpoint, syncTimeoutMs: Number(config['live-brokerage-sync-timeout'] ?? 60_000) });
        await adapter.ready;
        driver.useBrokerage(adapter);
      }
      if (live?.dataProvider) driver.loadProvider(loader, live.dataProvider, { projectDir, workspaceDir: algorithm.workspaceDir });
      receive?.((m) => {
        if (m?.type === 'stop') driver.requestStop(m.reason ?? 'parent');
        else if (m?.type === 'command') driver.enqueueCommand(m.json);
      });
      post({ type: 'started' });
      result = await driver.start();
    }
    else if (job === 'generate') result = runGenerateJob({ exports, generate });
    else if (job === 'download') {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      result = await runDownloadJob({ exports, config, log, download });
    }
    else if (job === 'import') result = await runImportJob({ exports, log, import: importJob });
    else throw new Error(`unknown job ${job}`);
    post({ type: 'done', result });
  } catch (e) {
    post({ type: 'error', message: e?.message ?? String(e), stack: e?.managed_stack ?? e?.stack ?? '' });
  } finally {
    if (ownTransport) await ownTransport.terminate().catch(() => {});
  }
}
