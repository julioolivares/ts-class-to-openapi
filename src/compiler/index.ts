/**
 * Single point of contact with the TypeScript compiler.
 *
 * TypeScript 7 replaced the in-process `ts.createProgram` API with a client
 * that talks to a native process. No other module depends on how the compiler
 * is hosted:
 * - `syntax`: the TypeScript API that describes code.
 * - `process` and `watchdog`: start, supervise and end the compiler.
 * - `project`: loads a tsconfig file.
 * - `project-host`: decides how long a project stays open.
 * - `sources`: finds classes by name without loading every file.
 * - `checker`: asks each question to the type checker only once.
 */
export * from './syntax.js'
export { CachedChecker } from './checker.js'
export { CompilerLostError, CompilerStartError } from './process.js'
export { ProjectHost } from './project-host.js'
export type { ProjectHostOptions, TimeLimits } from './project-host.js'
export type { Project } from './project.js'
export type { ClassMatch, IndexedFile, SourceIndex } from './sources.js'
