/** Finds which keys of the input class-transformer reads for each property. */
import type {
  ExposedProperty,
  Exposure,
  ExposureRules,
} from './exposure-reader.js'

/** The keys that a property reads from the input. */
interface InputKeys {
  /** With several ones, the value only arrives if all of them are sent. */
  readonly keys: readonly string[]
  /** The options of each call decide which ones work. */
  readonly areConditional: boolean
}

/**
 * Finds the keys that end in a property when class-transformer reads a value.
 * An exposed property is always written with the value of its new name, so its
 * old one only works if the new one belongs to another property. That one may
 * then be written from several keys, and the ones that are not sent erase it.
 * @returns A function that receives the name of the property.
 */
function createInputKeyFinder(
  rules: ExposureRules
): (name: string) => InputKeys {
  const { hasOnlyExposed, exposures, excluded } = rules
  const propertyByNewName = findNewNames(rules.exposed)
  const getProperty = (key: string): string => propertyByNewName.get(key) ?? key
  // It looks for the groups and the versions with the key, which may be the
  // name of another property
  const getRule = (key: string): Exposure | undefined => exposures.get(key)?.[0]
  const exposedKeys = findExposedKeys(rules, getProperty, getRule)

  return name => {
    const always = [...(exposedKeys.get(name) ?? [])]
    // It accepts the new names of the rules for the output too
    const others = hasOnlyExposed
      ? []
      : [name, ...(exposures.get(name) ?? []).map(rule => rule.name)].filter(
          (key): key is string =>
            !!key && !excluded.has(key) && getProperty(key) === name
        )
    const findKeys = (accepts: (key: string) => boolean): string[] => {
      const keys = always.filter(accepts)
      // Without the keys of the value, the order is fixed and the last one wins
      if (hasOnlyExposed) return keys.slice(-1)
      return keys.length > 0 ? keys : others.filter(accepts).slice(0, 1)
    }
    // Without the option `groups`, the keys with groups are not read
    const withoutGroups = findKeys(key => !getRule(key)?.hasGroups)
    const keys = withoutGroups.length > 0 ? withoutGroups : findKeys(() => true)
    return {
      keys,
      areConditional: [...always, ...keys].some(key => {
        const rule = getRule(key)
        return !!rule?.hasGroups || !!rule?.hasVersions
      }),
    }
  }
}

/** The keys that are read because of an `@Expose()`, by property. */
function findExposedKeys(
  { exposed, excluded, applies }: ExposureRules,
  getProperty: (key: string) => string,
  getRule: (key: string) => Exposure | undefined
): Map<string, Set<string>> {
  const exposedKeys = new Map<string, Set<string>>()
  for (const { name, rule } of exposed) {
    if (!applies(rule)) continue
    const key = getRule(name)?.name || name
    // class-transformer looks for the excluded names with the key too, and not
    // with the name of the property
    if (excluded.has(key)) continue
    const property = getProperty(key)
    const keys = exposedKeys.get(property)
    if (keys) keys.add(key)
    else exposedKeys.set(property, new Set([key]))
  }
  return exposedKeys
}

/**
 * The property that receives each new name in the input. class-transformer takes
 * the first one that it finds, and does not check the direction.
 */
function findNewNames(
  exposed: readonly ExposedProperty[]
): Map<string, string> {
  const names = new Map<string, string>()
  for (const { name, rule } of exposed) {
    if (rule.name && !names.has(rule.name)) names.set(rule.name, name)
  }
  return names
}

export { createInputKeyFinder, type InputKeys }
