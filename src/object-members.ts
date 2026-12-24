/** Finds which properties of an object type are part of its JSON. */
import * as ts from './compiler/index.js'

const PROPERTY_FLAGS =
  ts.SymbolFlags.Property |
  ts.SymbolFlags.GetAccessor |
  ts.SymbolFlags.SetAccessor

/** Properties made by a mapped type may have no declaration. */
interface ObjectMember {
  readonly symbol: ts.Symbol
  readonly node: ts.Node | undefined
}

interface VisibleMembers {
  readonly members: readonly ObjectMember[]
  /** Whether a package declares other ones, which are not described. */
  readonly hasExternal: boolean
}

function isVisible(symbol: ts.Symbol, node: ts.Node | undefined): boolean {
  // Names that are a symbol, like `[Symbol.iterator]`, or private, like `#id`
  if (/^__[@#]/.test(symbol.escapedName)) return false
  if (!node) return true
  const { kind, modifiers } = node as ts.PropertyDeclaration
  return (
    (kind as ts.SyntaxKind) !== ts.SyntaxKind.MethodSignature &&
    (kind as ts.SyntaxKind) !== ts.SyntaxKind.MethodDeclaration &&
    !ts.isHidden(modifiers)
  )
}

/** The ones that are part of the JSON of an object, with their declaration. */
function findVisibleMembers(symbols: readonly ts.Symbol[]): VisibleMembers {
  const properties = symbols.filter(({ flags }) => flags & PROPERTY_FLAGS)
  const known = properties.filter(property => !ts.isExternal(property))
  return {
    members: known.flatMap(symbol => {
      const node = symbol.valueDeclaration?.resolve()
      return isVisible(symbol, node) ? { symbol, node } : []
    }),
    hasExternal: known.length < properties.length,
  }
}

export { findVisibleMembers, type ObjectMember }
