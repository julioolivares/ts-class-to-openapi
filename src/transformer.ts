import { ProjectHost } from './compiler/index.js'
import type { TimeLimits } from './compiler/index.js'
import { SchemaBuilder } from './schema-builder.js'
import { constants } from './transformer.fixtures.js'
import type { Direction, SchemaType, TransformerOptions } from './types.js'

interface TransformResult {
  name: string
  schema: SchemaType
}

/**
 * What is already known about a runtime class in one direction. It holds no compiler data, so
 * repeated calls work without a running compiler.
 */
interface ClassResults {
  /** The object that every repeated call for a non generic class receives. */
  shared?: TransformResult
  /** How to answer again, by class name and `sourceOptions.filePath`. */
  readonly answers: Map<string, () => TransformResult>
}

/**
 * Copies a schema. Not `structuredClone`: test runners that isolate modules
 * would get objects of another realm, which strict comparisons tell apart.
 */
function copySchema<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copySchema) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, copySchema(item)])
  ) as T
}

export class SchemaTransformer {
  private static instance: SchemaTransformer | undefined

  private readonly project: ProjectHost<SchemaBuilder>

  private readonly classResults = new WeakMap<
    Function,
    Map<Direction | undefined, ClassResults>
  >()

  /** @param limits Only tests need values other than the default ones. */
  constructor(
    tsConfigPath: string = constants.TS_CONFIG_DEFAULT_PATH,
    options: TransformerOptions = {},
    limits: Partial<TimeLimits> = {}
  ) {
    this.project = new ProjectHost({
      tsConfigPath: tsConfigPath || 'tsconfig.json',
      createView: project => new SchemaBuilder(project),
      closeWhenIdle: options.autoCleanup ?? true,
      limits,
    })
  }

  public static getInstance(
    tsConfigPath?: string,
    options?: TransformerOptions
  ): SchemaTransformer {
    SchemaTransformer.instance ??= new SchemaTransformer(tsConfigPath, options)
    return SchemaTransformer.instance
  }

  public transform(
    cls: Function,
    sourceOptions?: {
      packageName: string
      filePath?: string
    },
    direction?: Direction
  ): TransformResult {
    const filePath = sourceOptions?.filePath || ''
    const source = `${cls.name}\n${filePath}`

    const answer = this.classResults
      .get(cls)
      ?.get(direction)
      ?.answers.get(source)
    if (answer) return answer()

    return this.project.catalog.mayDeclare(cls.name, filePath)
      ? this.project.use(builder =>
          this.transformWith(builder, cls, filePath, source, direction)
        )
      : this.classNotFound(cls)
  }

  private transformWith(
    builder: SchemaBuilder,
    cls: Function,
    filePath: string,
    source: string,
    direction: Direction | undefined
  ): TransformResult {
    const { name } = cls
    const classNode = builder.findClass(cls, filePath)
    if (!classNode) return this.classNotFound(cls)

    const byDirection = this.classResults.get(cls) ?? new Map()
    const results: ClassResults = byDirection.get(direction) ?? {
      answers: new Map(),
    }
    const remember = (answer: () => TransformResult): void => {
      results.answers.set(source, answer)
      byDirection.set(direction, results)
      this.classResults.set(cls, byDirection)
    }
    const typeArguments = builder.getTypeArguments(name, classNode)

    // Generic classes have always returned a new object on every call
    if (typeArguments.size > 0) {
      const schema = builder.buildSchema(classNode, typeArguments, direction)
      const pristine = copySchema(schema)
      remember(() => ({ name, schema: copySchema(pristine) }))
      return { name, schema }
    }

    // The rest return the same object from the second call on, whatever the
    // file, and the first call returns another one with the same schema
    const isFirstCall = !results.shared
    const shared = (results.shared ??= {
      name,
      schema: builder.buildSchema(classNode, typeArguments, direction),
    })
    remember(() => shared)
    return isFirstCall ? { ...shared } : shared
  }

  private classNotFound(cls: Function): TransformResult {
    console.warn(`Class ${cls.name} not found in any source file.`)
    return {
      name: cls.name,
      schema: {
        type: 'object',
        required: [],
        properties: {},
        additionalProperties: true,
      },
    }
  }
}

export function transform<T>(
  cls: new (...args: any[]) => T,
  options?: TransformerOptions
): {
  name: string
  schema: SchemaType
} {
  const direction = options?.direction
  if (
    direction !== undefined &&
    direction !== 'input' &&
    direction !== 'output'
  ) {
    throw new TypeError(
      `Invalid direction: ${String(direction)}. It has to be 'input' or 'output'`
    )
  }

  // Use the singleton instance instead of creating a temporary one
  const transformer = SchemaTransformer.getInstance(undefined, options)

  return transformer.transform(cls, options?.sourceOptions, direction)
}
