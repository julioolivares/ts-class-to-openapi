import type * as ts from './compiler/index.js'
import { isNothing } from './constant-reader.js'
import type { ConstantReader } from './constant-reader.js'
import type { DecoratorWarnings } from './decorator-warnings.js'
import { transformerDecorators } from './decorators.js'
import type {
  Decorated,
  DecoratorInfo,
  Direction,
  PropertyInfo,
} from './types.js'

/** The options of an `@Expose()` or an `@Exclude()`. */
interface Exposure {
  /** The new name of the property. */
  readonly name?: string | undefined
  /** The only direction it is for, if it is not for both. */
  readonly direction?: Direction | undefined
  readonly hasGroups?: boolean
  readonly hasVersions?: boolean
}

/** A property with an `@Expose()`, and what the decorator says. */
interface ExposedProperty {
  /** The one in the class, not the new one that the rule may give it. */
  readonly name: string
  readonly rule: Exposure
}

/** What the decorators of a class and its properties say, in one direction. */
interface ExposureRules {
  /** Whether the class excludes the properties without an `@Expose()`. */
  readonly hasOnlyExposed: boolean
  /** Every `@Expose()`, in the order of class-transformer. */
  readonly exposed: readonly ExposedProperty[]
  /** The same ones by the name of the property, the nearest one first. */
  readonly exposures: ReadonlyMap<string, readonly Exposure[]>
  /** The properties with an `@Exclude()` for this direction. */
  readonly excluded: ReadonlySet<string>
  /** Whether a rule is for this direction. */
  readonly applies: (rule: Exposure) => boolean
}

/** Reads what the decorators of class-transformer say. */
class ExposureReader {
  constructor(
    private readonly constants: ConstantReader,
    private readonly warnings: DecoratorWarnings
  ) {}

  /**
   * @param classInfo The class, with its own decorators.
   * @param byName The declarations of each property, the nearest one first.
   * @param declared All of them, in the order of class-transformer.
   * @param direction Without it, only the rules for both directions count.
   */
  readRules(
    classInfo: Decorated,
    byName: ReadonlyMap<string, readonly PropertyInfo[]>,
    declared: readonly PropertyInfo[],
    direction: Direction | undefined
  ): ExposureRules {
    const { Exclude, Expose } = transformerDecorators
    const applies = (rule: Exposure): boolean =>
      !rule.direction || rule.direction === direction
    const hasClassRule = (decoratorName: string): boolean => {
      const rule = this.read(classInfo, decoratorName)
      // On a class, class-transformer ignores the direction of the rule
      return !!rule && (!!direction || applies(rule))
    }
    const hasOnlyExposed = hasClassRule(Exclude) && !hasClassRule(Expose)

    const exposed = declared.flatMap(info => {
      const rule = this.read(info, Expose)
      return rule ? { name: info.name, rule } : []
    })
    const exposures = new Map<string, Exposure[]>()
    const excluded = new Set<string>()
    for (const [name, infos] of byName) {
      const rules = this.readAll(infos, Expose)
      if (rules.length > 0) exposures.set(name, rules)
      if (this.readAll(infos, Exclude).some(applies)) excluded.add(name)
    }
    return { hasOnlyExposed, exposed, exposures, excluded, applies }
  }

  private readAll(
    infos: readonly PropertyInfo[],
    decoratorName: string
  ): Exposure[] {
    return infos.flatMap(info => this.read(info, decoratorName) ?? [])
  }

  /** The options of a decorator, with a warning if some cannot be read. */
  private read(info: Decorated, decoratorName: string): Exposure | undefined {
    const decorator = findDecorator(info, decoratorName)
    if (!decorator) return undefined
    const [options] = decorator.arguments
    if (!options || isNothing(options)) return {}

    const unreadable: string[] = []
    const find = (option: string): ts.Node | undefined => {
      const node = this.constants.findPropertyValue(options, option)
      if (node === undefined) unreadable.push(option)
      return node && !isNothing(node) ? node : undefined
    }
    const read = (option: string, type: 'string' | 'boolean'): unknown => {
      const node = find(option)
      const value = node && this.constants.read(node)
      if (node && typeof value !== type) {
        unreadable.push(option)
        return undefined
      }
      return value
    }

    const toClassOnly = read('toClassOnly', 'boolean')
    const toPlainOnly = read('toPlainOnly', 'boolean')
    let exposure: Exposure = {
      direction:
        !!toClassOnly === !!toPlainOnly
          ? undefined
          : toClassOnly
            ? 'input'
            : 'output',
    }
    // The rest are options of `@Expose()`, and mean nothing on a class
    if (decoratorName === transformerDecorators.Expose && info.name) {
      const name = read('name', 'string') as string | undefined
      const groups = find('groups')
      const versions = [find('since'), find('until')]
      exposure = {
        ...exposure,
        name,
        // Only whether they have a value matters, and whether a list is empty.
        // `find` ignores the ones that it cannot follow, as in `{ groups }`.
        hasGroups: !!groups && this.constants.readList(groups)?.length !== 0,
        hasVersions: versions.some(node => node),
      }
    }
    if (unreadable.length > 0) {
      this.warnings.warnUnreadableOptions(info, decorator, unreadable)
    }
    return exposure
  }
}

/** The first one that is written replaces the rest, because it runs the last. */
const findDecorator = (
  { decorators }: Decorated,
  name: string
): DecoratorInfo | undefined =>
  decorators.find(decorator => decorator.name === name)

/** Whether class-transformer has something to say about a class or a property. */
const hasExposure = ({ decorators }: Decorated): boolean =>
  decorators.some(
    ({ name }) =>
      name === transformerDecorators.Expose ||
      name === transformerDecorators.Exclude
  )

export {
  ExposureReader,
  hasExposure,
  type ExposedProperty,
  type Exposure,
  type ExposureRules,
}
