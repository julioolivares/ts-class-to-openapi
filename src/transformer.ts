import { resolve } from 'node:path'
import { ProjectHost } from './compiler/index.js'
import type { TimeLimits } from './compiler/index.js'
import { SchemaBuilder } from './schema-builder.js'
import type { BuiltSchema } from './schema-builder.js'
import type { Direction, SchemaType, TransformerOptions } from './types.js'

/** Taken when the module is loaded, so a later `chdir` does not change it. */
const DEFAULT_TS_CONFIG_PATH = resolve(process.cwd(), 'tsconfig.json')

/** What `transform` returns. */
interface TransformResult {
  name: string
  schema: SchemaType
  schemas?: Record<string, SchemaType>
}

/**
 * What is already known about a runtime class in one direction. It holds no
 * compiler data, so repeated calls work without a running compiler.
 */
interface ClassResults {
  /**
   * The object that every repeated call for a non generic class receives, by the
   * file that declares it and its name.
   */
  readonly shared: Map<string, TransformResult>
  /** How to answer again, by everything else that the call says. */
  readonly answers: Map<string, () => TransformResult>
}

/**
 * Copies some schemas. Not `structuredClone`: test runners that isolate modules
 * would get objects of another realm, which strict comparisons tell apart.
 */
function copySchema<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copySchema) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, copySchema(item)])
  ) as T
}

/** What a class that nobody declares may be: any object. */
const createUnknownResult = (name: string): TransformResult => ({
  name,
  schema: {
    type: 'object',
    required: [],
    properties: {},
    additionalProperties: true,
  },
})

/** @throws If the direction is not a valid one, whatever its type says. */
function checkDirection(direction: Direction | undefined): void {
  if (
    direction !== undefined &&
    direction !== 'input' &&
    direction !== 'output'
  ) {
    throw new TypeError(
      `Invalid direction: ${String(direction)}. It has to be 'input' or 'output'`
    )
  }
}

/** @throws If the type arguments are not classes, whatever their type says. */
function checkTypeArguments(classes: readonly Function[] | undefined): void {
  if (classes === undefined) return
  // Unlike `every`, a copy does not skip the elements that are missing
  if (
    !Array.isArray(classes) ||
    ![...classes].every(cls => typeof cls === 'function')
  ) {
    throw new TypeError(
      'Invalid typeArguments: it has to be an array of classes'
    )
  }
}

const warnNotFound = (className: string): void =>
  console.warn(`Class ${className} not found in any source file.`)

/**
 * Answers the calls to `transform` for one project, and remembers the answers so
 * that each class is only described once in each direction.
 */
class SchemaTransformer {
  private static instance: SchemaTransformer | undefined

  private readonly project: ProjectHost<SchemaBuilder>

  private readonly classResults = new WeakMap<
    Function,
    Map<Direction | undefined, ClassResults>
  >()

  /** Tells apart the classes with the same name in the option `typeArguments`. */
  private readonly classIds = new WeakMap<Function, number>()

  private nextClassId = 0

  /** Remembered here because a project may be closed and loaded again. */
  private readonly ambiguousClasses = new Set<string>()

  /** @param limits Only tests need values other than the default ones. */
  constructor(
    tsConfigPath: string = DEFAULT_TS_CONFIG_PATH,
    options: TransformerOptions = {},
    limits: Partial<TimeLimits> = {}
  ) {
    this.project = new ProjectHost({
      tsConfigPath: tsConfigPath || 'tsconfig.json',
      createView: project => new SchemaBuilder(project, this.ambiguousClasses),
      autoCleanup: options.autoCleanup ?? true,
      limits,
    })
  }

  /** The one of the application, created with the options of the first call. */
  public static getInstance(
    tsConfigPath?: string,
    options?: TransformerOptions
  ): SchemaTransformer {
    SchemaTransformer.instance ??= new SchemaTransformer(tsConfigPath, options)
    return SchemaTransformer.instance
  }

  /** The schema of a class, or any object with a warning if nobody declares it. */
  public transform(
    cls: Function,
    sourceOptions?: {
      packageName: string
      filePath?: string
    },
    direction?: Direction,
    typeArguments?: readonly Function[]
  ): TransformResult {
    const filePath = sourceOptions?.filePath || ''
    const ids = typeArguments?.map(argument => this.getClassId(argument))
    const source = JSON.stringify([cls.name, filePath, ids])

    const answer = this.classResults
      .get(cls)
      ?.get(direction)
      ?.answers.get(source)
    if (answer) return answer()

    const result = this.project.catalog.mayDeclare(cls.name, filePath)
      ? this.project.use(builder =>
          this.describe(
            builder,
            cls,
            filePath,
            source,
            direction,
            typeArguments
          )
        )
      : undefined
    if (result) return result

    warnNotFound(cls.name)
    return createUnknownResult(cls.name)
  }

  /**
   * Describes a class that is declared, and remembers how to answer again.
   * @param source The key of the answer.
   */
  private describe(
    builder: SchemaBuilder,
    cls: Function,
    filePath: string,
    source: string,
    direction: Direction | undefined,
    classes: readonly Function[] | undefined
  ): TransformResult | undefined {
    const { name } = cls
    const classNode = builder.findClass(cls, filePath)
    if (!classNode) return undefined

    const { typeArguments, notFound } = classes
      ? builder.readTypeArguments(classNode, classes)
      : { typeArguments: builder.findTypeArguments(classNode), notFound: [] }
    const byDirection = this.classResults.get(cls) ?? new Map()
    const results: ClassResults = byDirection.get(direction) ?? {
      shared: new Map(),
      answers: new Map(),
    }
    const remember = (answer: () => TransformResult): void => {
      results.answers.set(source, answer)
      byDirection.set(direction, results)
      this.classResults.set(cls, byDirection)
    }

    // Generic classes have always returned a new object on every call
    if (typeArguments.size > 0) {
      const built = builder.buildSchema(classNode, typeArguments, direction)
      const pristine: BuiltSchema = copySchema(built)
      notFound.forEach(warnNotFound)
      remember(() => {
        notFound.forEach(warnNotFound)
        return { name, ...copySchema(pristine) }
      })
      return { name, ...built }
    }

    // The rest return the same object from the second call on, as long as it is
    // the same declaration, and the first call returns another one with the same
    // schema
    const declaration = `${classNode.getSourceFile().fileName}#${name}`
    const known = results.shared.get(declaration)
    const shared = known ?? {
      name,
      ...builder.buildSchema(classNode, typeArguments, direction),
    }
    results.shared.set(declaration, shared)
    remember(() => shared)
    return known ?? { ...shared }
  }

  private getClassId(cls: Function): number {
    let id = this.classIds.get(cls)
    if (id === undefined) {
      id = this.nextClassId++
      this.classIds.set(cls, id)
    }
    return id
  }
}

// What the applications call: it describes a class with the instance that all of
// them share. Not a doc comment, because it would be part of the published types.
function transform<T>(
  cls: new (...args: any[]) => T,
  options?: TransformerOptions
): {
  name: string
  schema: SchemaType
  /**
   * The classes inside the schema that contain themselves, by the name that the
   * references use. Only there if the schema needs any.
   */
  schemas?: Record<string, SchemaType>
} {
  const { direction, sourceOptions, typeArguments } = options ?? {}
  checkDirection(direction)
  checkTypeArguments(typeArguments)

  // Use the singleton instance instead of creating a temporary one
  const transformer = SchemaTransformer.getInstance(undefined, options)

  return transformer.transform(cls, sourceOptions, direction, typeArguments)
}

export { SchemaTransformer, transform }
