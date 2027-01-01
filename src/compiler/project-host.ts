import diagnostics from 'node:diagnostics_channel'
import timers from 'node:timers'
import {
  CompilerLostError,
  CompilerProcess,
  CompilerStartError,
} from './process.js'
import { loadProject, readProjectConfig } from './project.js'
import type { Project, ProjectConfig } from './project.js'
import type { SourceCatalog } from './sources.js'

/** Taken now so that fake timers installed later by tests do not replace them. */
const { setTimeout, clearTimeout } = timers

/**
 * Compilers that all the copies of this module keep running in one process. The
 * ones without `autoCleanup` do not count, and are never closed for this.
 */
const MAX_OPEN_PROJECTS = 2

/**
 * Tells the other copies of this module in the process that a project was
 * opened. There can be many: the ESM and CommonJS builds, or one per test file
 * when the test runner resets the modules. Named channels are shared by all of
 * them, unlike globals and module state.
 */
const projectOpened = diagnostics.channel('ts-class-to-openapi:project-opened')

/** In milliseconds. */
interface TimeLimits {
  /** How long to wait before ending a compiler that nobody needs. */
  readonly idle: number
  /** How long the compiler may take to answer one request. */
  readonly request: number
  /** How long to remember that the compiler could not be started. */
  readonly startRetry: number
}

const DEFAULT_LIMITS: TimeLimits = {
  idle: 60_000,
  request: 120_000,
  startRetry: 30_000,
}

interface ProjectHostOptions<View> {
  readonly tsConfigPath: string
  /** Folder that the tsconfig is relative to, the working one by default. */
  readonly cwd?: string
  /** Builds what `use` hands out, once per loaded project. */
  readonly createView: (project: Project) => View
  /**
   * Whether the host may end the compiler on its own: the first time that nobody
   * uses it, and when the other copies of this module open newer projects.
   */
  readonly autoCleanup: boolean
  /** Only tests need values other than the default ones. */
  readonly limits?: Partial<TimeLimits>
}

/** Shared by every host: they would all fail to start for the same reason. */
let startFailure: CompilerStartError | undefined

/**
 * Keeps one project open for as long as it is being used.
 *
 * The compiler is a separate process that takes hundreds of megabytes and that
 * can end at any time, so it is started on demand, ended when it is idle, and
 * replaced when it is lost. Everything that belongs to a compiler (nodes, types,
 * symbols and whatever is derived from them) lives in the view, which is
 * replaced as a whole together with it.
 *
 * Opening a big project blocks the application for seconds. Most of them need
 * all their classes at the start and never again, but if one comes back after
 * the compiler was ended for being idle, it will not be ended for that again.
 */
class ProjectHost<View> {
  private readonly cwd: string
  private readonly limits: TimeLimits
  /** Read only once, like the files of a program that never changes. */
  private config: ProjectConfig | undefined
  private opened: { compiler: CompilerProcess; view: View } | undefined
  private idleTimer: NodeJS.Timeout | undefined
  private newerProjects = 0
  /** False if the option is disabled, or once it has been done. */
  private willCloseWhenIdle: boolean
  /** Classes of the last project. It is still valid when the host is closed. */
  catalog!: SourceCatalog

  /** @throws If the project cannot be loaded. */
  constructor(private readonly options: ProjectHostOptions<View>) {
    this.cwd = options.cwd ?? process.cwd()
    this.limits = { ...DEFAULT_LIMITS, ...options.limits }
    this.willCloseWhenIdle = options.autoCleanup
    this.use(() => {})
  }

  /**
   * Runs `work` with an open project. If the compiler is lost (for example,
   * killed for lack of memory) it runs again with a new one, but only once.
   */
  use<Result>(work: (view: View) => Result): Result {
    try {
      return work(this.open())
    } catch (error) {
      if (!(error instanceof CompilerLostError)) throw error
      this.close()
      return work(this.open())
    }
  }

  /** Ends the compiler, if there is one. The next `use` starts another one. */
  readonly close = (): void => {
    projectOpened.unsubscribe(this.onProjectOpened)
    clearTimeout(this.idleTimer)
    this.idleTimer = undefined
    this.opened?.compiler.close()
    this.opened = undefined
  }

  /** The view of the open project, which it opens if there is none. */
  private open(): View {
    if (this.opened?.compiler.isOpen) {
      this.idleTimer?.refresh()
      return this.opened.view
    }
    this.close()

    const compiler = this.startCompiler()
    let view: View
    try {
      this.config ??= readProjectConfig(
        compiler.api,
        this.options.tsConfigPath,
        this.cwd
      )
      const project = loadProject(compiler.api, this.config)
      view = this.options.createView(project)
      this.catalog = project.sources.catalog
    } catch (error) {
      compiler.close()
      throw error
    }

    this.opened = { compiler, view }
    if (this.options.autoCleanup) this.limitOpenProjects()
    if (this.willCloseWhenIdle) this.scheduleClose()
    return view
  }

  /** Starts a compiler, unless it has just failed to start. */
  private startCompiler(): CompilerProcess {
    if (startFailure) throw startFailure
    try {
      return new CompilerProcess(this.cwd, this.limits.request)
    } catch (error) {
      if (error instanceof CompilerStartError) {
        startFailure = error
        setTimeout(() => {
          startFailure = undefined
        }, this.limits.startRetry).unref()
      }
      throw error
    }
  }

  /** Ends the compiler once if nobody uses it, see the class. */
  private scheduleClose(): void {
    this.idleTimer = setTimeout(() => {
      this.close()
      this.willCloseWhenIdle = false
    }, this.limits.idle)
    this.idleTimer.unref()
  }

  /** Closes the project when the other copies have opened enough newer ones. */
  private limitOpenProjects(): void {
    projectOpened.publish(undefined)
    this.newerProjects = 0
    projectOpened.subscribe(this.onProjectOpened)
  }

  private readonly onProjectOpened = (): void => {
    this.newerProjects++
    if (this.newerProjects >= MAX_OPEN_PROJECTS) this.close()
  }
}

export { ProjectHost, type TimeLimits }
