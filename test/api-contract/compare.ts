import type { ApiDescription } from './describe.js'

/** In place of the value of a key that is not there. */
export const MISSING = '<missing>'

/**
 * In place of a value that is too long to repeat. The reference never changes,
 * so it is safe for a value before. For one now, another test has to check it.
 */
export const ANY = '<any>'

/** A key that changed, with its value in the reference and its value now. */
export type KeyChange = readonly [before: unknown, now: unknown]

/** What changed in one object, by key. */
export interface ObjectChange {
  readonly path: string
  readonly keys: ReadonlyMap<string, KeyChange>
}

/**
 * A difference with the reference that was made on purpose. All its keys have
 * to change together, in the same object and with exactly these values.
 */
export interface IntendedChange {
  /** What was asked for, and in which version. */
  readonly item: string
  readonly reason: string
  /** The object that changes. Without it, any object. */
  readonly path?: string
  readonly keys: Readonly<Record<string, KeyChange>>
}

export interface Comparison {
  /** Differences that nobody declared. */
  readonly undeclared: ObjectChange[]
  /** Declared differences that do not happen. */
  readonly unused: IntendedChange[]
}

/** Not the name of a property: it says that the same keys changed places. */
const ORDER = '<order of the keys>'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isEqual = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

/** Whether it is worth looking inside two values, or they changed as a whole. */
const canCompareKeys = (before: unknown, now: unknown): boolean =>
  isObject(before) &&
  isObject(now) &&
  (Array.isArray(before) || Array.isArray(now)
    ? Array.isArray(before) &&
      Array.isArray(now) &&
      before.length === now.length
    : true)

/** Lists every object that is different, also in the order of its keys. */
function findChanges(
  before: Record<string, unknown>,
  now: Record<string, unknown>,
  path: string
): ObjectChange[] {
  const keys = new Map<string, KeyChange>()
  const inside: ObjectChange[] = []

  for (const [key, value] of Object.entries(before)) {
    if (!(key in now)) {
      keys.set(key, [value, MISSING])
    } else if (canCompareKeys(value, now[key])) {
      inside.push(
        ...findChanges(
          value as Record<string, unknown>,
          now[key] as Record<string, unknown>,
          `${path}.${key}`
        )
      )
    } else if (!Object.is(value, now[key])) {
      keys.set(key, [value, now[key]])
    }
  }
  for (const [key, value] of Object.entries(now)) {
    if (!(key in before)) keys.set(key, [MISSING, value])
  }

  const orderBefore = Object.keys(before).filter(key => key in now)
  const orderNow = Object.keys(now).filter(key => key in before)
  if (!isEqual(orderBefore, orderNow)) keys.set(ORDER, [orderBefore, orderNow])

  return keys.size > 0 ? [{ path, keys }, ...inside] : inside
}

const isChange = (
  declared: KeyChange,
  actual: KeyChange | undefined
): boolean =>
  actual !== undefined &&
  declared.every(
    (value, index) => value === ANY || isEqual(value, actual[index])
  )

const isPartOf = (
  { path, keys }: IntendedChange,
  { path: actualPath, keys: actual }: ObjectChange
): boolean =>
  (path === undefined || path === actualPath) &&
  Object.entries(keys).every(([key, change]) =>
    isChange(change, actual.get(key))
  )

/** Compares the schemas, and takes away the changes that were intended. */
export function compare(
  before: ApiDescription['classes'],
  now: ApiDescription['classes'],
  intended: readonly IntendedChange[] = [],
  section = ''
): Comparison {
  const used = new Set<IntendedChange>()
  const undeclared = Object.entries(before)
    .flatMap(([name, description]) =>
      // Classes added after the reference are not part of the contract
      findChanges(
        { [name]: description },
        name in now ? { [name]: now[name] } : {},
        section
      )
    )
    .flatMap(change => {
      const keys = new Map(change.keys)
      for (const declared of intended) {
        if (!isPartOf(declared, { path: change.path, keys })) continue
        used.add(declared)
        Object.keys(declared.keys).forEach(key => keys.delete(key))
      }
      return keys.size > 0 ? [{ path: change.path, keys }] : []
    })
  return { undeclared, unused: intended.filter(item => !used.has(item)) }
}

/** The changes, as text for a person. */
export const showChanges = (changes: readonly ObjectChange[]): string =>
  changes
    .flatMap(({ path, keys }) =>
      [...keys].map(
        ([key, [before, now]]) =>
          `${path}.${key}: was ${JSON.stringify(before)}, ` +
          `is ${JSON.stringify(now)}`
      )
    )
    .slice(0, 25)
    .join('\n')
