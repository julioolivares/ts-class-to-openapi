import * as ts from './compiler/index.js'
import { hasExposure } from './exposure-reader.js'
import type { ExposureReader, ExposureRules } from './exposure-reader.js'
import { createInputKeyFinder } from './input-keys.js'
import type { InputKeys } from './input-keys.js'
import type {
  Decorated,
  Direction,
  PropertyInfo,
  SchemaProperty,
} from './types.js'
import { mergeValidators } from './validator-inheritance.js'

/** A property that is written with a key, unless another one replaces it. */
interface Candidate {
  readonly property: SchemaProperty
  readonly hasGroups: boolean
}

/** With which keys a property is written, none if it is not part of the schema. */
interface WrittenKeys {
  readonly keys: readonly string[]
  readonly canBeRequired: boolean
  readonly hasGroups: boolean
}

/**
 * Decides which properties a class has, with which name and which decorators,
 * from everything that the class and its parents declare. It does the same as
 * class-transformer 0.5 with its default options, and class-validator 0.15.
 */
class PropertyRules {
  constructor(private readonly exposures: ExposureReader) {}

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
    const { owner } = classInfo
    const byName = groupByName(declared)
    // Almost no class has these decorators, and without them this is enough
    if (![classInfo, ...declared].some(hasExposure)) {
      const fields = findNearest(declared, info => !isGetter(info))
      return [...fields.values()].map(info =>
        createProperty(owner, info, byName)
      )
    }

    const byClass = groupByClass(owner, declared)
    const rules = this.exposures.readRules(
      classInfo,
      byName,
      [...[...byClass.parents].reverse(), byClass.own].flat(),
      direction
    )
    const findInputKeys =
      direction === 'input' ? createInputKeyFinder(rules) : undefined
    const members = findNearest(
      declared,
      info => !isGetter(info) || rules.exposures.has(info.name)
    )
    const candidates = [...members.values()].flatMap(info => {
      const { keys, canBeRequired, hasGroups } = findWrittenKeys(
        info,
        rules,
        direction,
        findInputKeys
      )
      return keys.map((key): Candidate => ({
        property: createProperty(owner, info, byName, { key, canBeRequired }),
        hasGroups,
      }))
    })

    return removeRepeatedKeys(candidates, () => [
      ...(rules.hasOnlyExposed ? [] : findWrittenFields(byClass)),
      ...rules.exposed
        .filter(({ rule }) => rules.applies(rule))
        .map(({ name }) => name),
    ])
  }
}

const isGetter = ({ declaration }: PropertyInfo): boolean =>
  ts.isGetAccessorDeclaration(declaration)

/**
 * Decides if a property is part of the schema, and with which keys.
 * @param findInputKeys Only for the input, where the keys are other ones.
 */
function findWrittenKeys(
  info: PropertyInfo,
  { hasOnlyExposed, exposures, excluded, applies }: ExposureRules,
  direction: Direction | undefined,
  findInputKeys: ((name: string) => InputKeys) | undefined
): WrittenKeys {
  const { name } = info
  const all = exposures.get(name) ?? []
  const applied = all.filter(applies)
  const isExposed = applied.length > 0
  const isLeftOut = isGetter(info)
    ? !isExposed || !!findInputKeys
    : !isExposed && hasOnlyExposed && !findInputKeys
  if (isLeftOut) return { keys: [], canBeRequired: false, hasGroups: false }

  // class-transformer takes the options from the nearest `@Expose()`, also the
  // name for the output when it is only for the input
  const options = direction ? all[0] : applied[0]
  const { keys, areConditional } = findInputKeys?.(name) ?? {
    keys: excluded.has(name) ? [] : [options?.name || name],
    areConditional: false,
  }

  // Without a direction, the one that is only for one of them also says that the
  // property may not be there
  const conditions = [options, all[0]]
  const hasGroups = conditions.some(rule => rule?.hasGroups)
  const hasVersions = conditions.some(rule => rule?.hasVersions)
  // The input may accept a property that it excludes, but nobody expects it
  const isExpected = isExposed || !excluded.has(name)
  return {
    keys,
    canBeRequired: isExpected && !hasGroups && !hasVersions && !areConditional,
    hasGroups,
  }
}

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
  classNode: ts.ClassLikeDeclaration,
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
  classNode: ts.ClassLikeDeclaration,
  declared: readonly PropertyInfo[]
): MembersByClass {
  const byOwner = new Map<ts.ClassLikeDeclaration, PropertyInfo[]>()
  for (const info of declared) {
    const members = byOwner.get(info.owner)
    if (members) members.push(info)
    else byOwner.set(info.owner, [info])
  }
  const own = byOwner.get(classNode) ?? []
  byOwner.delete(classNode)
  return { parents: [...byOwner.values()], own }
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

export { PropertyRules }
