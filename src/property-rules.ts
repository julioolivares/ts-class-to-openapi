import * as ts from './compiler/index.js'
import { isNothing } from './constant-reader.js'
import type { ConstantReader } from './constant-reader.js'
import { constants } from './transformer.fixtures.js'
import type {
  DecoratorInfo,
  Direction,
  PropertyInfo,
  SchemaProperty,
} from './types.js'

const { transformerDecorators, conditionDecorators, ruleDecorators } = constants

/** The options of an `@Expose()` or an `@Exclude()`. */
interface Exposure {
  readonly name?: string | undefined
  /** The only direction it is for, if it is not for both. */
  readonly direction?: Direction | undefined
  readonly hasGroups?: boolean
  readonly hasVersions?: boolean
}

/** What has some decorators: a property, or a class if there is no name. */
export type Decorated = Pick<PropertyInfo, 'owner' | 'decorators'> & {
  readonly name?: string
}

/** Says that some options of a decorator cannot be read. */
export type OptionsWarning = (
  place: Decorated,
  decorator: DecoratorInfo,
  options: readonly string[]
) => void

/** The rule of an `@Expose()`, and the property that has it. */
interface ExposedName {
  readonly name: string
  readonly rule: Exposure
}

/** The keys that a property reads from the input. */
interface InputKeys {
  /** With several ones, the value only arrives if all of them are sent. */
  readonly keys: readonly string[]
  /** The options of each call decide which ones work. */
  readonly areConditional: boolean
}

interface Candidate {
  readonly property: SchemaProperty
  readonly hasGroups: boolean
}

const isGetter = ({ declaration }: PropertyInfo): boolean =>
  ts.isGetAccessorDeclaration(declaration)

/** The first one that is written replaces the rest, because it runs the last. */
const findDecorator = (
  { decorators }: Decorated,
  name: string
): DecoratorInfo | undefined =>
  decorators.find(decorator => decorator.name === name)

/**
 * Decides which properties a class has, with which name and which decorators,
 * from everything that the class and its parents declare. It does the same as
 * class-transformer 0.5 with its default options, and class-validator 0.15.
 */
export class PropertyRules {
  constructor(
    private readonly constants: ConstantReader,
    private readonly warn: OptionsWarning
  ) {}

  /**
   * @param classInfo The class, with its own decorators.
   * @param declared The members of the class after the ones of its parents.
   * @param direction Without it, only the rules for both directions count.
   */
  select(
    classInfo: Decorated,
    declared: readonly PropertyInfo[],
    direction: Direction | undefined
  ): SchemaProperty[] {
    const byName = groupByName(declared)
    // Almost no class has these decorators, and without them this is enough
    if (![classInfo, ...declared].some(hasExposure)) {
      const fields = findNearest(declared, info => !isGetter(info))
      return [...fields.values()].map(info =>
        createProperty(classInfo.owner, info, byName)
      )
    }

    const applies = (rule: Exposure): boolean =>
      !rule.direction || rule.direction === direction
    const hasClassRule = (name: string): boolean => {
      const rule = this.readExposure(classInfo, name)
      // On a class, class-transformer ignores the direction of the rule
      return !!rule && (!!direction || applies(rule))
    }
    const onlyExposed =
      hasClassRule(transformerDecorators.Exclude) &&
      !hasClassRule(transformerDecorators.Expose)

    const byClass = groupByClass(classInfo.owner, declared)
    const exposed = this.readExposed(byClass)
    const exposures = new Map<string, Exposure[]>()
    const excluded = new Set<string>()
    for (const [name, infos] of byName) {
      const rules = this.readExposures(infos, transformerDecorators.Expose)
      if (rules.length > 0) exposures.set(name, rules)
      if (
        this.readExposures(infos, transformerDecorators.Exclude).some(applies)
      ) {
        excluded.add(name)
      }
    }

    const findInputKeys =
      direction === 'input'
        ? this.createInputKeys(
            exposed,
            exposures,
            excluded,
            onlyExposed,
            applies
          )
        : undefined

    const candidates: Candidate[] = []
    for (const [name, info] of findNearest(
      declared,
      info => !isGetter(info) || exposures.has(info.name)
    )) {
      const all = exposures.get(name) ?? []
      const applied = all.filter(applies)
      const isExposed = applied.length > 0
      if (isGetter(info) && (!isExposed || findInputKeys)) continue
      if (!isExposed && onlyExposed && !findInputKeys) continue

      // class-transformer takes the options from the nearest `@Expose()`, also
      // the name for the output when it is only for the input
      const options = direction ? all[0] : applied[0]
      const { keys, areConditional } = findInputKeys?.(name) ?? {
        keys: excluded.has(name) ? [] : [options?.name || name],
        areConditional: false,
      }

      // Without a direction, the one that is only for one of them also says that
      // the property may not be there
      const conditions = [options, all[0]]
      const hasGroups = conditions.some(rule => rule?.hasGroups)
      const hasVersions = conditions.some(rule => rule?.hasVersions)
      // The input may accept a property that it excludes, but nobody expects it
      const isExpected = isExposed || !excluded.has(name)
      const canBeRequired =
        isExpected && !hasGroups && !hasVersions && !areConditional
      for (const key of keys) {
        candidates.push({
          property: createProperty(classInfo.owner, info, byName, {
            key,
            canBeRequired,
          }),
          hasGroups,
        })
      }
    }
    return removeRepeatedKeys(candidates, () => [
      ...(onlyExposed ? [] : findWrittenFields(byClass)),
      ...exposed.filter(({ rule }) => applies(rule)).map(({ name }) => name),
    ])
  }

  /**
   * Finds the keys that end in a property when class-transformer reads a value.
   * An exposed property is always written with the value of its new name, so its
   * old one only works if the new one belongs to another property. That one may
   * then be written from several keys, and the ones that are not sent erase it.
   */
  private createInputKeys(
    exposed: readonly ExposedName[],
    exposures: ReadonlyMap<string, readonly Exposure[]>,
    excluded: ReadonlySet<string>,
    onlyExposed: boolean,
    applies: (rule: Exposure) => boolean
  ): (name: string) => InputKeys {
    const propertyByNewName = findNewNames(exposed)
    const getProperty = (key: string): string =>
      propertyByNewName.get(key) ?? key
    // It looks for the groups and the versions with the key, which may be the
    // name of another property
    const getRule = (key: string): Exposure | undefined =>
      exposures.get(key)?.[0]

    const exposedKeys = new Map<string, Set<string>>()
    for (const { name, rule } of exposed) {
      if (!applies(rule)) continue
      const key = getRule(name)?.name || name
      // The same happens with the excluded names
      if (excluded.has(key)) continue
      const property = getProperty(key)
      const keys = exposedKeys.get(property)
      if (keys) keys.add(key)
      else exposedKeys.set(property, new Set([key]))
    }

    return name => {
      const always = [...(exposedKeys.get(name) ?? [])]
      // It accepts the new names of the rules for the output too
      const others = onlyExposed
        ? []
        : [name, ...(exposures.get(name) ?? []).map(rule => rule.name)].filter(
            (key): key is string =>
              !!key && !excluded.has(key) && getProperty(key) === name
          )
      const findKeys = (accepts: (key: string) => boolean): string[] => {
        const keys = always.filter(accepts)
        // Without the keys of the value, the order is fixed and the last one wins
        if (onlyExposed) return keys.slice(-1)
        return keys.length > 0 ? keys : others.filter(accepts).slice(0, 1)
      }
      // Without the option `groups`, the keys with groups are not read
      const withoutGroups = findKeys(key => !getRule(key)?.hasGroups)
      const keys =
        withoutGroups.length > 0 ? withoutGroups : findKeys(() => true)
      return {
        keys,
        areConditional: [...always, ...keys].some(key => {
          const rule = getRule(key)
          return !!rule?.hasGroups || !!rule?.hasVersions
        }),
      }
    }
  }

  /** Every `@Expose()` of a property, in the order of class-transformer. */
  private readExposed({ parents, own }: MembersByClass): ExposedName[] {
    return [...[...parents].reverse(), own].flatMap(members =>
      members.flatMap(info => {
        const rule = this.readExposure(info, transformerDecorators.Expose)
        return rule ? { name: info.name, rule } : []
      })
    )
  }

  private readExposures(
    infos: readonly PropertyInfo[],
    name: string
  ): Exposure[] {
    return infos.flatMap(info => this.readExposure(info, name) ?? [])
  }

  private readExposure(
    info: Decorated,
    decoratorName: string
  ): Exposure | undefined {
    const decorator = findDecorator(info, decoratorName)
    if (!decorator) return undefined
    const [options] = decorator.arguments
    if (!options || isNothing(options)) return {}

    const unreadable: string[] = []
    const find = (option: string): ts.Node | undefined => {
      const node = this.constants.findOption(options, option)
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
        // Their values do not matter, except for an empty list
        hasGroups: !!groups && this.constants.readList(groups)?.length !== 0,
        hasVersions: versions.some(node => node),
      }
    }
    if (unreadable.length > 0) this.warn(info, decorator, unreadable)
    return exposure
  }
}

const hasExposure = ({ decorators }: Decorated): boolean =>
  decorators.some(
    ({ name }) =>
      name === transformerDecorators.Expose ||
      name === transformerDecorators.Exclude
  )

/** Every declaration of each name, the nearest one first. */
function groupByName(
  declared: readonly PropertyInfo[]
): Map<string, readonly PropertyInfo[]> {
  const byName = new Map<string, PropertyInfo[]>()
  for (const info of declared) {
    const others = byName.get(info.name)
    if (others) others.unshift(info)
    else byName.set(info.name, [info])
  }
  return byName
}

/**
 * The public properties, by name. One that a subclass declares again replaces
 * the one of its parent.
 */
const findNearest = (
  declared: readonly PropertyInfo[],
  isIncluded: (info: PropertyInfo) => boolean
): Map<string, PropertyInfo> =>
  new Map(
    declared
      .filter(info => !info.isHidden && isIncluded(info))
      .map(info => [info.name, info])
  )

const createProperty = (
  classNode: ts.ClassDeclaration,
  info: PropertyInfo,
  byName: ReadonlyMap<string, readonly PropertyInfo[]>,
  exposure: Pick<SchemaProperty, 'key' | 'canBeRequired'> = {
    key: info.name,
    canBeRequired: true,
  }
): SchemaProperty => ({
  ...info,
  ...mergeValidators(classNode, byName.get(info.name)!),
  ...exposure,
})

/** The members that each class declares. */
interface MembersByClass {
  /** The ones of the parents, from the farthest one. */
  readonly parents: readonly (readonly PropertyInfo[])[]
  readonly own: readonly PropertyInfo[]
}

function groupByClass(
  classNode: ts.ClassDeclaration,
  declared: readonly PropertyInfo[]
): MembersByClass {
  const byOwner = new Map<ts.ClassDeclaration, PropertyInfo[]>()
  for (const info of declared) {
    const members = byOwner.get(info.owner)
    if (members) members.push(info)
    else byOwner.set(info.owner, [info])
  }
  const own = byOwner.get(classNode) ?? []
  byOwner.delete(classNode)
  return { parents: [...byOwner.values()], own }
}

/**
 * The property that receives each new name in the input. class-transformer takes
 * the first one that it finds, and does not check the direction.
 */
function findNewNames(exposed: readonly ExposedName[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const { name, rule } of exposed) {
    if (rule.name && !names.has(rule.name)) names.set(rule.name, name)
  }
  return names
}

/** The fields of an object, in the order in which its constructors set them. */
const findWrittenFields = ({ parents, own }: MembersByClass): string[] =>
  [...parents, own].flatMap(members => {
    const isParameter = ({ declaration }: PropertyInfo): boolean =>
      ts.isParameterDeclaration(declaration)
    const fields = members.filter(info => !isGetter(info))
    return [
      ...fields.filter(isParameter),
      ...fields.filter(info => !isParameter(info)),
    ].map(({ name }) => name)
  })

/**
 * Two properties may be written with the same key. The last one replaces the
 * rest, except that without the option `groups` the ones with groups are not
 * written.
 * @param getWritten The names of the properties in the order of class-transformer.
 */
function removeRepeatedKeys(
  candidates: readonly Candidate[],
  getWritten: () => readonly string[]
): SchemaProperty[] {
  const keys = new Set(candidates.map(({ property }) => property.key))
  if (keys.size === candidates.length) {
    return candidates.map(({ property }) => property)
  }

  const written = getWritten()
  const getOrder = ({ property }: Candidate): number =>
    written.indexOf(property.name)
  const byKey = new Map<string, Candidate>()
  for (const candidate of [...candidates].sort(
    (a, b) => getOrder(a) - getOrder(b)
  )) {
    const { key } = candidate.property
    const other = byKey.get(key)
    if (!other || other.hasGroups || !candidate.hasGroups) {
      byKey.set(key, candidate)
    }
  }
  return candidates
    .filter(candidate => byKey.get(candidate.property.key) === candidate)
    .map(({ property }) => property)
}

const isRule = ({ name }: DecoratorInfo): boolean => ruleDecorators.has(name)

const isCondition = ({ name }: DecoratorInfo): boolean =>
  conditionDecorators.has(name)

/**
 * The decorators of class-validator that check a property. The rules of a class
 * replace all the ones of its parents, and without any it keeps the ones of
 * every parent. `@IsOptional()` is not a rule: the same applies to it, apart.
 * @param infos The declarations of the property, the nearest one first.
 */
function mergeValidators(
  classNode: ts.ClassDeclaration,
  infos: readonly PropertyInfo[]
): Pick<SchemaProperty, 'decorators' | 'hasSeveralParents'> {
  const [nearest] = infos
  if (infos.length === 1) {
    return { decorators: nearest!.decorators, hasSeveralParents: false }
  }

  const levels = infos.filter(
    // A static property may have the same name in the same class
    ({ owner }, index) => infos[index - 1]?.owner !== owner
  )
  const own = levels.find(({ owner }) => owner === classNode)
  const parents = levels.filter(level => level !== own).reverse()
  const getLevels = (
    isKind: (decorator: DecoratorInfo) => boolean
  ): readonly PropertyInfo[] =>
    (own?.decorators.some(isKind) ? [own] : parents).filter(({ decorators }) =>
      decorators.some(isKind)
    )

  const rules = getLevels(isRule)
  const conditions = getLevels(isCondition)
  const used = new Set([...rules, ...conditions])
  const [level] = used
  return {
    // Together, their order matters. A condition of another class does not
    // depend on the order: without a value, no rule is checked.
    decorators:
      used.size === 1
        ? level!.decorators
        : [
            ...rules.flatMap(({ decorators }) => decorators.filter(isRule)),
            ...conditions.flatMap(({ decorators }) =>
              decorators.filter(isCondition)
            ),
          ],
    hasSeveralParents: rules.length > 1,
  }
}
