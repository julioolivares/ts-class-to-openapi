import * as ts from './compiler/index.js'
import type {
  ClassInstance,
  TypeArgument,
  TypeArguments,
} from './type-arguments.js'

/** Only for the generic classes: the rest have the name that they declare. */
const MAX_NAME_LENGTH = 100

/** How many types inside each other are part of a name. */
const MAX_NAME_LEVELS = 6

const EMPTY_PARTS = ['Null', 'Undefined']

/** Leaves `null` and `undefined` at the end. */
const compareEmpty = (a: string, b: string): number =>
  EMPTY_PARTS.indexOf(a) - EMPTY_PARTS.indexOf(b)

/** `userRole[]` as part of a name: `UserRole`. OpenAPI only accepts ASCII. */
const toNamePart = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .split(/[^A-Za-z0-9_]+/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')

const joinName = (name: string, parts: readonly string[]): string => {
  const known = parts.filter(part => part !== '')
  return known.length > 0 ? `${name}Of${known.join('And')}` : name
}

/** Gives names to generic classes that say what their type arguments are. */
class InstanceNames {
  constructor(private readonly checker: ts.CachedChecker) {}

  /** `PageOfUser` for `Page<User>`. Others may have the same name. */
  getName({ declaration, typeArguments }: ClassInstance): string {
    const name = declaration.name?.text ?? ''
    if (typeArguments.size === 0) return name
    const parts = [...typeArguments.values()].map(argument =>
      this.nameArgument(argument, [])
    )
    return joinName(name, parts).slice(0, MAX_NAME_LENGTH)
  }

  private nameArgument(
    { meaning, typeArguments }: TypeArgument,
    containers: readonly ts.Type[]
  ): string {
    const type =
      'node' in meaning
        ? this.checker.getTypeAtLocation(meaning.node)
        : meaning.type
    return this.nameType(type, typeArguments, containers)
  }

  /** @param containers The types that contain this one. */
  private nameType(
    type: ts.Type,
    typeArguments: TypeArguments,
    containers: readonly ts.Type[]
  ): string {
    const symbol = type.getSymbol()
    const alias = type.getAliasSymbol()
    if (type.flags & ts.TypeFlags.TypeParameter) {
      const argument = symbol && typeArguments.get(symbol.name)
      return argument && containers.length < MAX_NAME_LEVELS
        ? this.nameArgument(argument, [...containers, type])
        : toNamePart(symbol?.name ?? '')
    }
    // An alias may contain itself: `type Json = string | Json[]`
    const isRepeated =
      containers.includes(type) || containers.length >= MAX_NAME_LEVELS
    if (alias && (isRepeated || type.getAliasTypeArguments().length === 0)) {
      return toNamePart(alias.name)
    }
    if (isRepeated) return toNamePart(symbol?.name ?? '')

    const nameParts = (types: readonly ts.Type[]): string[] =>
      types.map(part =>
        this.nameType(part, typeArguments, [...containers, type])
      )
    if (symbol && type.isTypeReference() && !type.isTupleType()) {
      const parts = nameParts(this.checker.getTypeArguments(type))
      return symbol.name === 'Array' || symbol.name === 'ReadonlyArray'
        ? `${parts[0] ?? ''}Array`
        : joinName(toNamePart(symbol.name), parts)
    }
    // An enum and a boolean are unions too, but they have a name
    const isNamed = symbol || type.flags & ts.TypeFlags.Boolean
    if (!isNamed && (type.isUnionType() || type.isIntersectionType())) {
      // Their order depends on what the compiler has read before
      return [...new Set(nameParts(type.getTypes()))]
        .filter(part => part !== '')
        .sort((a, b) => compareEmpty(a, b) || (a < b ? -1 : 1))
        .join(type.isUnionType() ? 'Or' : 'And')
    }
    return toNamePart(this.checker.typeToString(type))
  }
}

export { InstanceNames }
