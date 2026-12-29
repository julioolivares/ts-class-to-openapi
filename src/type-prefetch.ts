/** Asks for everything that some types need at once instead of one by one. */
import * as ts from './compiler/index.js'
import { isPrimitiveName } from './primitives.js'
import {
  getLiteralValue,
  getReferenceName,
  getWrappedType,
  isNullish,
  KEYWORD_TYPE_NAMES,
} from './type-nodes.js'
import type { TypeSource } from './type-nodes.js'

/** The parts of a type whose meaning is not in its code. */
function findUnknownTypes(node: ts.TypeNode): ts.TypeNode[] {
  if (KEYWORD_TYPE_NAMES.has(node.kind) || isNullish(node)) return []
  if (ts.isLiteralTypeNode(node) && getLiteralValue(node) !== undefined) {
    return []
  }
  const wrapped = getWrappedType(node)
  if (wrapped) return findUnknownTypes(wrapped)
  if (ts.isUnionTypeNode(node)) return node.types.flatMap(findUnknownTypes)
  if (ts.isTupleTypeNode(node)) return node.elements.flatMap(findUnknownTypes)
  if (ts.isArrayTypeNode(node)) return findUnknownTypes(node.elementType)

  if (ts.isTypeReferenceNode(node)) {
    return [node, ...(node.typeArguments ?? []).flatMap(findUnknownTypes)]
  }
  if (ts.isTypeLiteralNode(node)) {
    const types = node.members.flatMap(member =>
      ts.isPropertySignatureDeclaration(member) && member.type
        ? findUnknownTypes(member.type)
        : []
    )
    return [node, ...types]
  }
  return [node]
}

/**
 * Whether the name of a type matters: it may be an alias, or belong to a
 * package. Classes and enums are described in the same way wherever they are.
 */
function dependsOnDeclaration(
  checker: ts.CachedChecker,
  node: ts.TypeReferenceNode
): boolean {
  if (isPrimitiveName(getReferenceName(node))) return false
  // The alias of any type may add a `null` that only its code has
  if (!checker.strictNullChecks) return true
  const type = checker.getTypeAtLocation(node)
  const { Any, EnumLike, TypeParameter } = ts.TypeFlags
  if (type.flags & (Any | EnumLike | TypeParameter)) return false
  const symbol = type.getSymbol()
  return !symbol || !ts.hasClassDeclaration(symbol)
}

/**
 * Leaves in the checker the answers that describing these types will need.
 * @param expressions Others whose type is needed as well.
 */
function prefetchTypes(
  checker: ts.CachedChecker,
  sources: readonly TypeSource[],
  expressions: readonly ts.Node[] = []
): void {
  const nodes = [
    ...expressions,
    ...sources.flatMap(({ node, type }) =>
      type ? findUnknownTypes(type) : node
    ),
  ]
  checker.prefetchTypes(nodes)
  checker.prefetchSymbols(
    nodes
      .filter(ts.isTypeReferenceNode)
      .filter(node => dependsOnDeclaration(checker, node))
      .map(({ typeName }) => typeName)
  )
}

export { prefetchTypes }
