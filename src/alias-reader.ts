import * as ts from './compiler/index.js'
import { NO_TYPE_ARGUMENTS } from './type-arguments.js'
import type { TypeArgumentReader, TypeArguments } from './type-arguments.js'
import {
  getArrayElement,
  getReferenceName,
  getWrappedType,
  hasNoValue,
  isNullish,
} from './type-nodes.js'

/** The code of a type, and what the type parameters that it mentions mean. */
interface ScopedCode {
  readonly node: ts.TypeNode
  /** Without them, nobody has looked for what they mean. */
  readonly typeArguments: TypeArguments | undefined
}

/** What the code says below the type aliases and the `null` of a type. */
interface AliasedCode {
  /** There is none if it is a union of several types. */
  readonly code?: ScopedCode
  /** The same one or, in a union of several types, the first that is written. */
  readonly first?: ScopedCode | undefined
  readonly isNullable: boolean
}

/** Follows the names of the types to what they refer to. */
class AliasReader {
  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly typeArguments: TypeArgumentReader
  ) {}

  /** The symbol that a name means, wherever it is imported from. */
  resolveName(node: ts.TypeReferenceNode): ts.Symbol | undefined {
    const symbol = this.checker.getSymbolAtLocation(node.typeName)
    return symbol && this.checker.resolveAlias(symbol)
  }

  /**
   * Also follows the type parameters to the code of their type arguments.
   * @param isFollowed Whether to look at what is below a type alias.
   * @param aliases The ones that contain this type.
   */
  readCode(
    code: ScopedCode,
    isFollowed = (alias: ts.Symbol): boolean => !ts.isExternal(alias),
    aliases: readonly ts.Symbol[] = []
  ): AliasedCode {
    const { node, typeArguments } = code
    const readPart = (part: ts.TypeNode): AliasedCode =>
      this.readCode({ node: part, typeArguments }, isFollowed, aliases)

    const wrapped = getWrappedType(node)
    if (wrapped) return readPart(wrapped)
    if (isNullish(node)) return { isNullable: !hasNoValue(node) }

    if (ts.isUnionTypeNode(node)) {
      const parts = node.types.map(readPart)
      const isNullable = parts.some(part => part.isNullable)
      const others = parts.filter((_, index) => !isNullish(node.types[index]!))
      return others.length === 1
        ? { ...others[0], isNullable }
        : { first: others[0]?.first, isNullable }
    }

    const itself: AliasedCode = { code, first: code, isNullable: false }
    if (!ts.isTypeReferenceNode(node)) return itself
    const { typeName } = node
    const argument = ts.isIdentifier(typeName)
      ? typeArguments?.get(typeName.text)
      : undefined
    if (argument) {
      const { meaning, typeArguments } = argument
      return 'node' in meaning
        ? this.readCode(
            { node: meaning.node, typeArguments },
            isFollowed,
            aliases
          )
        : itself
    }
    const symbol = this.resolveName(node)
    const alias =
      symbol && isFollowed(symbol) && !aliases.includes(symbol)
        ? ts.findTypeAlias(symbol)
        : undefined
    return symbol && alias
      ? this.readCode(
          {
            node: alias.type,
            typeArguments:
              typeArguments &&
              this.typeArguments.read(alias, node.typeArguments, typeArguments),
          },
          isFollowed,
          [...aliases, symbol]
        )
      : itself
  }

  /**
   * Whether a type with type arguments is a class, an interface or an alias that
   * the project declares. The aliases that only combine types of somebody else
   * over their parameter, like `type Loaded<T> = Promise<T>`, do not count.
   */
  isProjectGeneric(node: ts.TypeNode): boolean {
    if (!ts.isTypeReferenceNode(node) || !node.typeArguments?.length) {
      return false
    }
    const type = this.checker.getTypeAtLocation(node)
    if (type.flags & ts.TypeFlags.Any) return false
    // Almost always enough, and it does not ask for anything else
    const symbol = type.getSymbol()
    if (symbol?.name === getReferenceName(node) && ts.isFromProject(symbol)) {
      return true
    }
    const name = this.resolveName(node)
    return !!name && ts.isFromProject(name) && !this.isLibraryTypeOver(node)
  }

  /**
   * Whether a type only has library types around a type parameter, below the
   * aliases of the project: `Partial<Omit<T, 'id'>>`, `Promise<T[]>` or
   * `T & { at: Date }`.
   * @param visited The code that it has already looked at, because an alias may
   * have itself, or the same one many times.
   */
  private isLibraryTypeOver(
    node: ts.TypeNode,
    visited = new Set<ts.TypeNode>()
  ): boolean {
    const code = this.readCode(
      { node, typeArguments: NO_TYPE_ARGUMENTS },
      ts.isFromProject
    ).code?.node
    if (!code || visited.has(code)) return false
    visited.add(code)
    if (ts.isIntersectionTypeNode(code)) {
      return code.types.some(
        part =>
          this.isTypeParameter(part) || this.isLibraryTypeOver(part, visited)
      )
    }
    if (!ts.isTypeReferenceNode(code) || getArrayElement(code)) return false

    const name = code.typeArguments && this.resolveName(code)
    // A `Record` is described as it is, whoever writes it
    if (!name || ts.isFromProject(name)) return false
    if (name.name === 'Record' && ts.isFromDefaultLibrary(name)) return false
    return code.typeArguments!.some(argument => {
      const inner = this.removeArrays(argument)
      return (
        this.isTypeParameter(inner) || this.isLibraryTypeOver(inner, visited)
      )
    })
  }

  /** `T` for `T[][]` and `T[] | null`. */
  private removeArrays(node: ts.TypeNode): ts.TypeNode {
    const { code } = this.readCode(
      { node, typeArguments: undefined },
      () => false
    )
    const type = code?.node ?? node
    const element = getArrayElement(type)
    return element ? this.removeArrays(element) : type
  }

  private isTypeParameter(node: ts.TypeNode): boolean {
    return !!(
      ts.isTypeReferenceNode(node) &&
      this.checker.getTypeAtLocation(node).flags & ts.TypeFlags.TypeParameter
    )
  }
}

export { AliasReader, type AliasedCode, type ScopedCode }
