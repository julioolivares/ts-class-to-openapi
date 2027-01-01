#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import packageJson from '../package.json' with { type: 'json' }
import { GenerateError, generateSchemas } from './generate.js'
import type { SchemaType } from './types.js'

const HELP = `Generate OpenAPI schemas from TypeScript classes

Usage
  $ ts-class-to-openapi [files...] [options]

  [files] are files, folders or globs. Without them, it reads all of --path

Options
  -p, --path <path>       Folder to read whole (default: src)
  -o, --output <path>     A .json file, or a folder to write one file per class
                          (default: openapi-schemas.json)
  -c, --config <path>     Path of the tsconfig (default: tsconfig.json)
  -d, --direction <side>  input or output, for @Expose() and @Exclude()
  -h, --help              Show this message
  -v, --version           Show the version

Examples
  $ ts-class-to-openapi
  $ ts-class-to-openapi -p src/dto -c tsconfig.build.json
  $ ts-class-to-openapi "src/**/*.dto.ts" -o docs/schemas.json
  $ ts-class-to-openapi src/dto src/entities -o docs/schemas
`

const readArguments = () =>
  parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o', default: 'openapi-schemas.json' },
      path: { type: 'string', short: 'p' },
      config: { type: 'string', short: 'c', default: 'tsconfig.json' },
      direction: { type: 'string', short: 'd' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })

function run(): void {
  const { values, positionals } = readArguments()
  const { output, path, config, direction } = values

  if (values.help) return console.log(HELP)
  if (values.version) return console.log(packageJson.version)
  if (
    direction !== undefined &&
    direction !== 'input' &&
    direction !== 'output'
  ) {
    throw new GenerateError('--direction has to be input or output')
  }
  if (!output || /\.ya?ml$/i.test(output)) {
    throw new GenerateError('--output has to be a .json file or a folder')
  }
  if (!existsSync(config)) {
    throw new GenerateError(`${config} does not exist. Use --config`)
  }

  const patterns = [...positionals]
  if (path !== undefined) patterns.push(findFolder(path))
  else if (patterns.length === 0) patterns.push('src')

  const start = performance.now()
  const { schemas, skipped } = generateSchemas({
    patterns,
    cwd: process.cwd(),
    tsConfigPath: config,
    direction,
  })
  for (const name of skipped) {
    console.warn(
      `- ${name} skipped: it is generic. Use a subclass, like ` +
        `"class User${name} extends ${name}<User> {}"`
    )
  }
  const count = Object.keys(schemas).length
  if (count === 0) throw new GenerateError('There is nothing to generate')

  write(output, schemas)
  const time = Math.round(performance.now() - start)
  console.log(
    `✔ ${count} schema${count > 1 ? 's' : ''} → ${output} (${time}ms)`
  )
}

/** Many people write `/src` for the `src` of the project. */
const findFolder = (path: string): string =>
  path.startsWith('/') && !existsSync(path) && existsSync(`.${path}`)
    ? `.${path}`
    : path

/** Writes a single file, or one for each schema if the path is a folder. */
function write(output: string, schemas: Record<string, SchemaType>): void {
  const path = resolve(output)
  const writeJson = (file: string, value: unknown): void =>
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

  if (path.toLowerCase().endsWith('.json')) {
    mkdirSync(dirname(path), { recursive: true })
    writeJson(path, { components: { schemas } })
    return
  }
  checkFileNames(Object.keys(schemas))
  mkdirSync(path, { recursive: true })
  for (const [name, schema] of Object.entries(schemas)) {
    writeJson(join(path, `${name}.json`), schema)
  }
}

/** @throws If two files are the same one where the case does not count. */
function checkFileNames(names: readonly string[]): void {
  const known = new Map<string, string>()
  for (const name of names) {
    const other = known.get(name.toLowerCase())
    if (other) {
      throw new GenerateError(
        `${other}.json and ${name}.json are the same file on Windows and ` +
          'macOS. Rename one of the classes, or use a .json file in --output'
      )
    }
    known.set(name.toLowerCase(), name)
  }
}

try {
  run()
} catch (error) {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
