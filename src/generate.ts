import { relative, resolve, dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ProjectHost } from './compiler/index.js'
import type * as ts from './compiler/index.js'
import { createFileMatcher } from './file-patterns.js'
import { SchemaBuilder } from './schema-builder.js'
import type { Direction, SchemaType } from './types.js'

interface GenerateOptions {
  /** Files, folders or globs, relative to `cwd`. */
  readonly patterns: readonly string[]
  readonly cwd: string
  /** Relative to `cwd`. */
  readonly tsConfigPath: string
  readonly direction?: Direction | undefined
}

interface GeneratedSchemas {
  /** What goes in `components.schemas`, sorted by name. */
  readonly schemas: Record<string, SchemaType>
  /** Generic classes that mean nothing without their type arguments. */
  readonly skipped: readonly string[]
}

/** Something that the user has to fix. */
class GenerateError extends Error {}

/**
 * Describes every class that some files declare. It only reads the code: unlike
 * `transform`, it never needs the classes to exist, so nothing is executed.
 * @throws {GenerateError}
 */
function generateSchemas(options: GenerateOptions): GeneratedSchemas {
  const tsConfigPath = resolve(options.cwd, options.tsConfigPath)
  const host = new ProjectHost({
    tsConfigPath,
    cwd: dirname(tsConfigPath),
    createView: project => new SchemaBuilder(project, new Set()),
    autoCleanup: false,
  })
  try {
    return host.use(builder => describeClasses(builder, options))
  } finally {
    host.close()
  }
}

function describeClasses(
  builder: SchemaBuilder,
  { patterns, cwd, tsConfigPath, direction }: GenerateOptions
): GeneratedSchemas {
  const classes = new Map<string, ts.ClassDeclaration>()
  const skipped = new Set<string>()
  const getPath = (node: ts.ClassDeclaration): string =>
    relative(cwd, node.getSourceFile().fileName)

  for (const pattern of patterns) {
    const found = builder.findClassesIn(createFileMatcher(pattern, cwd))
    if (found.length === 0) {
      throw new GenerateError(
        `No classes found in "${pattern}". Check the path, and that ` +
          `${tsConfigPath} includes those files`
      )
    }
    for (const node of found) {
      const name = node.name!.text
      const other = classes.get(name)
      if (node.typeParameters?.some(({ defaultType }) => !defaultType)) {
        skipped.add(name)
      } else if (other && other !== node) {
        throw new GenerateError(
          `Two classes are named ${name}: ${getPath(other)} and ` +
            `${getPath(node)}. Rename one of them`
        )
      } else {
        classes.set(name, node)
      }
    }
  }

  const schemas = new Map<string, SchemaType>()
  const add = (name: string, schema: SchemaType): void => {
    // As it will be written, without the keys that are undefined
    const written: SchemaType = JSON.parse(JSON.stringify(schema))
    const other = schemas.get(name)
    if (other && !isDeepStrictEqual(other, written)) {
      throw new GenerateError(
        `Two different schemas are named ${name}. Rename one of the classes`
      )
    }
    schemas.set(name, written)
  }
  for (const [name, node] of classes) {
    const built = builder.buildSchema(
      node,
      builder.findTypeArguments(node),
      direction
    )
    add(name, built.schema)
    // The references need them, also if no pattern includes their files
    for (const [other, schema] of Object.entries(built.schemas ?? {})) {
      add(other, schema)
    }
  }

  const sorted = [...schemas].sort(([a], [b]) => (a < b ? -1 : 1))
  return { schemas: Object.fromEntries(sorted), skipped: [...skipped] }
}

export { GenerateError, generateSchemas }
