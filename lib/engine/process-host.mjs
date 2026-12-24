/**
 * Child process entry (child_process.fork): same job as worker.mjs, reporting over IPC. Used when the engine must run in
 * its own process, e.g. `quantlean backtest --debug inspector` (the inspector of a worker thread is not reachable from
 * the outside; a forked process started with --inspect-brk is). The job description comes as argv[2] (JSON).
 */
import { runJob } from './job.mjs';

const job = JSON.parse(process.argv[2]);
await runJob(job, (m) => process.send(m), (handler) => process.on('message', handler));
await new Promise((r) => setTimeout(r, 50)); // let the last IPC message flush
process.exit(0);
