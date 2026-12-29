import { resolve } from 'node:path'
import { ModuleResolutionKind } from 'typescript/sync'
import type { API, CompilerOptions } from 'typescript/sync'
import { CachedChecker } from './checker.js'
import { SourceIndex } from './sources.js'

/** What a tsconfig file says, already resolved. It does not need a compiler. */
interface ProjectConfig {
  readonly cwd: string
  readonly rootFiles: string[]
  readonly compilerOptions: CompilerOptions
}

/** A program loaded by a running compiler. */
interface Project {
  readonly checker: CachedChecker
  readonly sources: SourceIndex
}

const isAbsolutePath = (path: string): boolean =>
  /^(?:[a-z]:)?[\\/]/i.test(path)

/**
 * TypeScript 7 removed some options and ignores them without an error, so the
 * projects that still have them would silently get unresolved types. This
 * expresses them through the options that remain.
 */
const replaceRemovedOptions = (options: CompilerOptions): CompilerOptions =>
  replaceNode10Resolution(replaceBaseUrlWithPaths(options))

/**
 * `moduleResolution: "node"`, also called "node10", is the same as "bundler" if
 * it does not look at the `exports` and `imports` of the packages.
 */
function replaceNode10Resolution(options: CompilerOptions): CompilerOptions {
  if (options.moduleResolution !== ModuleResolutionKind.Node10) return options
  return {
    ...options,
    moduleResolution: ModuleResolutionKind.Bundler,
    resolvePackageJsonExports: false,
    resolvePackageJsonImports: false,
    // With "bundler" it is enabled by default
    resolveJsonModule: options.resolveJsonModule ?? false,
  }
}

/**
 * `baseUrl` is part of the default NestJS tsconfig. The lookup order was: the
 * locations in `paths` or, if no pattern matches, `baseUrl`; then
 * `node_modules`.
 */
function replaceBaseUrlWithPaths(options: CompilerOptions): CompilerOptions {
  const { baseUrl, ...rest } = options as CompilerOptions & {
    baseUrl?: string
  }
  if (!baseUrl) return options

  const paths: Record<string, string[]> = {}
  for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
    paths[pattern] = targets.map(target =>
      isAbsolutePath(target) ? target : `${baseUrl}/${target}`
    )
  }
  paths['*'] ??= [`${baseUrl}/*`]

  return { ...rest, paths }
}

/**
 * Resolves a tsconfig file, with the options that a program needs to be asked
 * about its types and never writes anything.
 * @throws If the file cannot be read or parsed, after saying it in the console.
 */
function readProjectConfig(
  api: API,
  tsConfigPath: string,
  cwd: string
): ProjectConfig {
  const path = resolve(cwd, tsConfigPath)
  const { config, error } = api.readConfigFile(path)

  if (error) {
    // The compiler writes paths with forward slashes, also on Windows
    const text = error.text.replace(path.replaceAll('\\', '/'), () => path)
    const message = `Error reading tsconfig file: ${text}`
    console.log(message)
    throw new Error(message)
  }

  const json = (config ?? {}) as { compilerOptions?: Record<string, unknown> }
  json.compilerOptions = {
    ...json.compilerOptions,
    declaration: false,
    declarationMap: false,
    inlineSourceMap: true,
    sourceMap: false,
    skipLibCheck: true,
    skipDefaultLibCheck: true,
    noEmit: true,
    incremental: false,
  }

  const { options, fileNames } = api.parseJsonConfigFileContent(json, {
    configDirectory: cwd,
  })
  return {
    cwd,
    rootFiles: fileNames,
    compilerOptions: replaceRemovedOptions(options),
  }
}

/** Creates the program of a project in a running compiler. */
function loadProject(api: API, config: ProjectConfig): Project {
  const { rootFiles, compilerOptions } = config
  const snapshot = api.createSnapshot({
    createPrograms: [{ rootFiles, compilerOptions }],
  })
  const program = snapshot.operation.createdPrograms[0]
  const project = snapshot.getProject(program.id)
  if (!project) {
    throw new Error('[ts-class-to-openapi] The project could not be loaded')
  }

  return {
    checker: new CachedChecker(
      api,
      project.checker,
      // `strict` is enabled by default since TypeScript 6
      compilerOptions.strictNullChecks ?? compilerOptions.strict ?? true
    ),
    sources: new SourceIndex(program, config),
  }
}

export { loadProject, readProjectConfig, type Project, type ProjectConfig }
