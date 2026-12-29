import type { ChildProcess } from 'node:child_process'
import diagnostics from 'node:diagnostics_channel'
import { existsSync, readFileSync } from 'node:fs'
// Not `{ createRequire }`: applications that bundle this library as ESM usually
// add a line that declares that same name
import nodeModule from 'node:module'
import { dirname, join } from 'node:path'
import { version } from 'typescript'
import { API } from 'typescript/sync'
import { Watchdog } from './watchdog.js'

/** Defined only by the build that includes the TypeScript client (CommonJS). */
declare const __CLIENT_IS_BUNDLED__: boolean | undefined

const CLIENT_IS_BUNDLED = typeof __CLIENT_IS_BUNDLED__ !== 'undefined'

/** The parts of the TypeScript client that are not in its public typings. */
interface Channel {
  readonly child?: ChildProcess
  requestSync(method: string, payload: string): string
  requestBinarySync(method: string, payload: Uint8Array): Uint8Array
}
interface Client {
  readonly channel: Channel
  close(): void
}

const getMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** The compiler could not be started, so trying again at once will not help. */
class CompilerStartError extends Error {
  constructor(cause: unknown) {
    super(
      `[ts-class-to-openapi] The TypeScript compiler could not be started: ${getMessage(cause)}`,
      { cause }
    )
  }
}

/** The compiler ended, or stopped making sense, while it was being used. */
class CompilerLostError extends Error {
  constructor(cause: unknown) {
    super(
      `[ts-class-to-openapi] The TypeScript compiler stopped working: ${getMessage(cause)}`,
      { cause }
    )
  }
}

/**
 * A running TypeScript compiler.
 *
 * All the requests made through `api` are supervised: they have a time limit,
 * and they throw `CompilerLostError` if the process is not there to answer.
 */
class CompilerProcess {
  readonly api: API
  private readonly client: Client
  private readonly watchdog: Watchdog | undefined
  private readonly ping: () => boolean
  private isClosed = false

  /**
   * @param requestTimeLimit Milliseconds a single request may take.
   * @throws {CompilerStartError}
   */
  constructor(cwd: string, requestTimeLimit: number) {
    try {
      this.api = startClient(cwd)
    } catch (error) {
      throw new CompilerStartError(error)
    }

    this.client = (this.api as unknown as { client: Client }).client
    const { channel } = this.client
    const { child } = channel

    if (child?.pid) this.watchdog = new Watchdog(child.pid, requestTimeLimit)
    // If the process ends on its own, stop using its file descriptors at once:
    // on POSIX Node closes them and may hand them out again for something else.
    child?.once('exit', this.close)
    process.once('exit', this.close)

    const { requestSync, requestBinarySync } = channel
    this.ping = () => requestSync.call(channel, 'echo', 'ping') === 'ping'
    channel.requestSync = (method, payload) =>
      this.request(() => requestSync.call(channel, method, payload))
    channel.requestBinarySync = (method, payload) =>
      this.request(() => requestBinarySync.call(channel, method, payload))

    // On POSIX a process that could not start is only noticed when it is used
    if (!this.isResponding()) {
      this.close()
      throw new CompilerStartError('it ended before answering any request')
    }
  }

  /** False once it is closed or its process is known to have ended. */
  get isOpen(): boolean {
    return !this.isClosed
  }

  /** Ends the process. Never throws and can be called repeatedly. */
  readonly close = (): void => {
    if (this.isClosed) return
    this.isClosed = true
    process.off('exit', this.close)
    this.watchdog?.stop()
    try {
      // Not api.close(): it says goodbye first, which throws if nobody listens
      this.client.close()
    } catch {
      // The process is gone, which is what was asked for
    }
  }

  /** Sends a request. If it fails, finds out if the compiler was lost. */
  private request<T>(send: () => T): T {
    if (this.isClosed) throw new CompilerLostError('it is closed')
    try {
      return this.watch(send)
    } catch (error) {
      // The compiler also answers with errors, and it is fine after those
      if (this.isResponding()) throw error
      this.close()
      throw new CompilerLostError(error)
    }
  }

  private isResponding(): boolean {
    try {
      return this.watch(this.ping)
    } catch {
      return false
    }
  }

  /** Limits the time of a request, unless there is no watchdog. */
  private watch<T>(send: () => T): T {
    return this.watchdog ? this.watchdog.watch(send) : send()
  }
}

/**
 * Starts the TypeScript client and, with it, the compiler process.
 *
 * The client does not expect that the process could fail to start:
 * - It leaves the 'error' event without a listener, which would end the
 *   application later even if it handled our error.
 * - It kills a process that has no pid. On POSIX that is pid 0, which means the
 *   whole process group: the application and whatever started it.
 * - On Windows it blocks for several seconds waiting for an exit code that
 *   cannot arrive, because the event loop is blocked too.
 */
function startClient(cwd: string): API {
  let child: ChildProcess | undefined
  const onSpawn = (message: unknown): void => {
    const started = (message as { process: ChildProcess }).process
    const { kill } = started
    started.on('error', () => {})
    started.kill = signal =>
      started.pid !== undefined && kill.call(started, signal)
    Object.defineProperty(started, 'exitCode', {
      configurable: true,
      enumerable: true,
      get: () => (isRunning(started.pid) ? null : -1),
    })
    child = started
  }
  const exitListeners = process.listeners('exit')

  diagnostics.subscribe('child_process', onSpawn)
  try {
    if (!CLIENT_IS_BUNDLED) {
      try {
        return new API({ cwd })
      } catch (error) {
        // Only if it did not find the compiler, which is what happens when the
        // application is bundled. It also refuses to run one that belongs to
        // another user, and that must be respected.
        if (child || getMessage(error).startsWith('Refusing')) throw error
      }
    }
    const tsserverPath = findCompiler()
    return new API({
      cwd,
      tsserverPath,
      useCaseSensitiveFileNames: !existsSync(swapCase(tsserverPath)),
    })
  } finally {
    diagnostics.unsubscribe('child_process', onSpawn)
    if (child) {
      Object.defineProperty(child, 'exitCode', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: null,
      })
    }
    // The client never removes its own listener. When it is bundled there is
    // one client per copy of this module, so they would pile up in processes
    // that load it many times. CompilerProcess already does the same job.
    if (CLIENT_IS_BUNDLED) {
      process
        .listeners('exit')
        .filter(listener => !exitListeners.includes(listener))
        .forEach(listener => process.off('exit', listener))
    }
  }
}

/** Whether the system still has a process with this id. */
function isRunning(pid: number | undefined): boolean {
  if (pid === undefined) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Path of the installed compiler. The client only finds it by itself when it is
 * loaded from its own package.
 *
 * This code is not in its package either when an application is bundled, and it
 * may not even know where it is, so it also looks from the application. There
 * can be other versions of TypeScript, which the client would not understand.
 */
function findCompiler(): string {
  const { platform, arch } = process
  const name = `@typescript/typescript-${platform}-${arch}`
  const places = [
    import.meta.url,
    join(process.cwd(), 'index.js'),
    process.argv[1],
  ]
  const routes = [
    ['typescript/package.json'],
    ['ts-class-to-openapi', 'typescript/package.json'],
    [],
  ]

  for (const place of places) {
    for (const route of routes) {
      const manifest = follow(place, [...route, `${name}/package.json`])
      if (!manifest || readVersion(manifest) !== version) continue

      const file = platform === 'win32' ? 'tsc.exe' : 'tsc'
      const path = join(dirname(manifest), 'lib', file)
      // Windows needs this prefix to run a program with a long path
      return platform === 'win32' && path.length >= 248
        ? `\\\\?\\${path}`
        : path
    }
  }
  throw new Error(
    `${name}@${version} is not installed. It is an optional dependency of 'typescript': install the dependencies in this platform and do not omit the optional ones`
  )
}

/** Resolves a module from a place, the next one from there, and so on. */
function follow(
  place: string | undefined,
  route: readonly string[]
): string | undefined {
  try {
    return route.reduce<string>(
      (from, name) => nodeModule.createRequire(from).resolve(name),
      place!
    )
  } catch {
    return undefined
  }
}

const readVersion = (manifest: string): unknown =>
  JSON.parse(readFileSync(manifest, 'utf8')).version

/** Another name for the same file, if the file system ignores the case. */
const swapCase = (text: string): string =>
  text.replace(/\w/g, char =>
    char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase()
  )

export { CompilerLostError, CompilerProcess, CompilerStartError }
