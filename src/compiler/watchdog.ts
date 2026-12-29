import { Worker } from 'node:worker_threads'

/**
 * Runs in its own thread. The counter is odd while a request is waiting for its
 * answer, so an odd value that does not change for the whole time limit means
 * that the compiler is stuck. The rest of the time the thread sleeps.
 */
const WATCHDOG_THREAD = `
const { pid, counter, timeLimit } = require('node:worker_threads').workerData
for (;;) {
  const seen = Atomics.load(counter, 0)
  const isWaiting = (seen & 1) === 1
  const result = Atomics.wait(counter, 0, seen, isWaiting ? timeLimit : Infinity)
  if (result === 'timed-out' && Atomics.load(counter, 0) === seen) {
    try { process.kill(pid, 'SIGKILL') } catch {}
    break
  }
}`

/**
 * Ends a compiler that stops answering.
 *
 * Requests block the thread that makes them and have no time limit, so only
 * another thread can act. Ending the process makes the request fail, and that
 * unblocks the caller.
 */
class Watchdog {
  private readonly counter = new Int32Array(new SharedArrayBuffer(4))
  private worker: Worker | undefined

  constructor(pid: number, timeLimit: number) {
    try {
      this.worker = new Worker(WATCHDOG_THREAD, {
        eval: true,
        workerData: { pid, counter: this.counter, timeLimit },
        // Do not load what the application preloads in its own threads
        env: {},
        execArgv: [],
      })
      this.worker.on('error', () => {})
      this.worker.unref()
    } catch {
      // Threads can be forbidden or exhausted. The compiler works without this.
    }
  }

  /** Runs a request, ending the compiler if it takes longer than the limit. */
  watch<T>(request: () => T): T {
    Atomics.add(this.counter, 0, 1)
    Atomics.notify(this.counter, 0)
    try {
      return request()
    } finally {
      Atomics.add(this.counter, 0, 1)
    }
  }

  /** Ends the thread. The compiler keeps running. */
  stop(): void {
    this.worker?.terminate().catch(() => {})
    this.worker = undefined
  }
}

export { Watchdog }
