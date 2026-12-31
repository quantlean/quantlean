/**
 * SyncBridge (PLAN §7.1): synchronous calls from the engine thread to the brokerage transport thread. LEAN's brokerage
 * contract has blocking members (GetCashBalance, GetAccountHoldings, GetOpenOrders, GetHistory, Connect, LookupSymbols) and
 * the wasm thread cannot await, so the engine posts the request on a dedicated MessagePort, parks in Atomics.wait on a
 * shared Int32 and reads the answer with receiveMessageOnPort once the transport notifies (the synckit pattern).
 */
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

/** the value the transport's owner writes into the shared signal when the transport thread is gone: every waiter wakes and fails at once */
export const TRANSPORT_DEAD = 2;

/** Creates the shared signal and the two ports (events/commands and synchronous requests) of a brokerage transport */
export function createBrokerChannel() {
  const events = new MessageChannel();
  const sync = new MessageChannel();
  const sab = new SharedArrayBuffer(8);
  return {
    engine: { eventPort: events.port1, syncPort: sync.port1, sab },
    transport: { eventPort: events.port2, syncPort: sync.port2, sab },
  };
}

/** Engine side: blocking request/response */
export class SyncClient {
  constructor({ syncPort, sab }) {
    this.port = syncPort;
    this.signal = new Int32Array(sab);
    this.sleeper = new Int32Array(new SharedArrayBuffer(4));
    this.nextId = 1;
  }

  /**
   * @param {string} method
   * @param {any} args          structured-cloneable payload
   * @param {number} timeoutMs
   */
  call(method, args, timeoutMs = 60_000) {
    const id = this.nextId++;
    const dead = () => Atomics.load(this.signal, 0) === TRANSPORT_DEAD;
    if (dead()) throw new Error(`the brokerage transport is gone: '${method}' cannot be answered`);
    // the signal is reset only from the answered state: a dead marker written between the check above and here must stay,
    // or the call would wait its whole timeout for a thread that is gone (round 105)
    if (Atomics.compareExchange(this.signal, 0, 1, 0) === TRANSPORT_DEAD) throw new Error(`the brokerage transport is gone: '${method}' cannot be answered`);
    this.port.postMessage({ id, method, args });
    const deadline = Date.now() + timeoutMs;
    // the host is told what the engine thread is parked on, so a watchdog can name it (lib/engine/backtest.mjs)
    const blocking = globalThis.__quantleanEngineBlocking;
    blocking?.begin(`brokerage.${method}`);
    try {
      const waited = Atomics.wait(this.signal, 0, 0, timeoutMs);
      if (dead()) throw new Error(`the brokerage transport is gone: '${method}' cannot be answered`);
      if (waited === 'timed-out') throw new Error(`the brokerage did not answer '${method}' within ${timeoutMs / 1000}s`);
      // the answer is in the port's queue (the transport posts before it notifies); stale answers of earlier timed out calls are
      // skipped; under load the wake-up can arrive before the message is visible on this side, so the port is polled until the deadline
      for (;;) {
        const entry = receiveMessageOnPort(this.port);
        if (!entry) {
          if (dead()) throw new Error(`the brokerage transport is gone: '${method}' cannot be answered`);
          if (Date.now() > deadline) throw new Error(`the brokerage signalled '${method}' without an answer`);
          Atomics.wait(this.sleeper, 0, 0, 1);
          continue;
        }
        const m = entry.message;
        if (m.id !== id) continue;
        if (!m.ok) throw new Error(m.error ?? `the brokerage failed '${method}'`);
        return m.value;
      }
    } finally {
      blocking?.end();
    }
  }
}

/** the transport's owner: wakes the engine thread parked in a call and makes every later call fail at once */
export function markTransportDead(sab) {
  const signal = new Int32Array(sab);
  Atomics.store(signal, 0, TRANSPORT_DEAD);
  Atomics.notify(signal, 0);
}

/** Transport side: answers requests with an async handler (method, args) => value */
export function serveSyncRequests({ syncPort, sab }, handler) {
  const signal = new Int32Array(sab);
  syncPort.on('message', async ({ id, method, args }) => {
    let reply;
    try {
      reply = { id, ok: true, value: (await handler(method, args)) ?? null };
    } catch (e) {
      reply = { id, ok: false, error: e?.stack ?? String(e) };
    }
    syncPort.postMessage(reply);
    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  });
}

/**
 * The period of the heartbeat the transport thread posts once it is ready (transport-worker.mjs), on the event port for the
 * engine's adapter and on the parent channel for the owner of the thread (transport.mjs): shared so that a silence is
 * judged against the period it is measured in.
 */
export const TRANSPORT_HEARTBEAT_MS = 1000;
