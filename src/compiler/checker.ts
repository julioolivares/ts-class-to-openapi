import type { API, Checker, Symbol, Type, TypeReference } from 'typescript/sync'
import type { EnumMember, Node } from 'typescript/ast'

/**
 * The part of the type checker the library uses.
 *
 * Every checker call is a synchronous round trip to the compiler process and
 * the client does not remember the answers. The program never changes while the
 * project is open, so each question is asked only once. This also keeps the
 * compiler from growing when the same classes are requested again and again.
 */
export class CachedChecker {
  private readonly types = new Map<Node, Type>()
  private readonly symbols = new Map<Node, Symbol | undefined>()
  private readonly aliasedSymbols = new Map<Symbol, Symbol>()
  private readonly symbolTypes = new Map<Symbol, Type>()
  private readonly typeNames = new Map<Type, string>()
  private readonly typeArguments = new Map<Type, readonly Type[]>()

  constructor(
    private readonly api: API,
    private readonly checker: Checker
  ) {}

  /**
   * Loads the types of many nodes, and their symbols, in two round trips.
   *
   * This only makes later calls faster. A single node that the compiler cannot
   * answer would fail the whole batch, including nodes nobody asks about later,
   * so errors are ignored: whatever is missing is requested on demand.
   */
  prefetchTypes(nodes: readonly Node[]): void {
    const missing = [...new Set(nodes)].filter(node => !this.types.has(node))
    // A single node costs the same when it is requested on demand
    if (missing.length < 2) return

    try {
      const types = this.checker.getTypeAtLocation(missing)
      missing.forEach((node, index) => this.types.set(node, types[index]!))

      // The client does remember the symbol of a type. Below a few types a
      // batch costs more than what it saves.
      const distinct = [...new Set(types)]
      if (distinct.length > 3) {
        this.api.batch(...distinct.map(type => type.getSymbol.gen()))
      }
    } catch {
      // Requested on demand
    }
  }

  getTypeAtLocation(node: Node): Type {
    let type = this.types.get(node)
    if (!type) {
      type = this.checker.getTypeAtLocation(node)
      this.types.set(node, type)
    }
    return type
  }

  getSymbolAtLocation(node: Node): Symbol | undefined {
    if (!this.symbols.has(node)) {
      this.symbols.set(node, this.checker.getSymbolAtLocation(node))
    }
    return this.symbols.get(node)
  }

  getAliasedSymbol(symbol: Symbol): Symbol {
    let aliased = this.aliasedSymbols.get(symbol)
    if (!aliased) {
      aliased = this.checker.getAliasedSymbol(symbol)
      this.aliasedSymbols.set(symbol, aliased)
    }
    return aliased
  }

  typeToString(type: Type): string {
    let name = this.typeNames.get(type)
    if (name === undefined) {
      name = this.checker.typeToString(type)
      this.typeNames.set(type, name)
    }
    return name
  }

  getTypeArguments(type: TypeReference): readonly Type[] {
    let args = this.typeArguments.get(type)
    if (!args) {
      args = this.checker.getTypeArguments(type)
      this.typeArguments.set(type, args)
    }
    return args
  }

  /** Types of the symbols, as seen from their declaration. */
  getTypesOfSymbols(
    symbols: readonly { symbol: Symbol; valueDeclaration: Node }[]
  ): Type[] {
    const missing = symbols.filter(
      ({ symbol }) => !this.symbolTypes.has(symbol)
    )
    if (missing.length > 0) {
      this.api
        .batch(
          ...missing.map(({ symbol, valueDeclaration }) =>
            this.checker.getTypeOfSymbolAtLocation.gen(symbol, valueDeclaration)
          )
        )
        .forEach((type, index) =>
          this.symbolTypes.set(missing[index]!.symbol, type)
        )
    }
    return symbols.map(({ symbol }) => this.symbolTypes.get(symbol)!)
  }

  /** Values of the enum members, not remembered: ask once per enum. */
  getConstantValues(
    members: readonly EnumMember[]
  ): readonly (string | number | undefined)[] {
    return this.api.batch(
      ...members.map(member => this.checker.getConstantValue.gen(member))
    )
  }
}
