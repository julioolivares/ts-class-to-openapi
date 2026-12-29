/** Decides which class declares the validators that a property keeps. */
import type * as ts from './compiler/index.js'
import { conditionDecorators, ruleDecorators } from './decorators.js'
import type { DecoratorInfo, PropertyInfo, SchemaProperty } from './types.js'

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
  classNode: ts.ClassLikeDeclaration,
  infos: readonly PropertyInfo[]
): Pick<SchemaProperty, 'decorators'> {
  const [nearest] = infos
  if (infos.length === 1) {
    return { decorators: nearest!.decorators }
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
    // The ones of a single class stay as they are, in their order
    decorators:
      used.size === 1
        ? level!.decorators
        : [
            ...rules.flatMap(({ decorators }) => decorators.filter(isRule)),
            ...conditions.flatMap(({ decorators }) =>
              decorators.filter(isCondition)
            ),
          ],
  }
}

export { mergeValidators }
