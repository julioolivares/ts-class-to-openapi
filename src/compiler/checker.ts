import { SymbolFlags } from 'typescript/sync'
import type {
  API,
  Checker,
  IndexInfo,
  Symbol,
  Type,
  TypeReference,
} from 'typescript/sync'
import type { EnumMember, Node } from 'typescript/ast'

/** What an object type has. */
interface ObjectMembers {
  readonly properties: readonly Symbol[]
  readonly indexInfos: readonly IndexInfo[]
  /** Whether it can be called, or created with `new`. */
  readonly isCallable: boolean
}

/**
 * The part of the type checker the library uses.
 *
 * Every checker call is a synchronous round trip to the compiler process and
 * the client does not remember the answers. The program never changes while the
 * project is open, so each question is asked only once, unless its method says
 * something else. This also keeps the compiler from growing when the same
 * classes are requested again and again.
 */
class CachedChecker {
  private readonly types = new Map<Node, Type>()
  private readonly symbols = new Map<Node, Symbol | undefined>()
  private readonly aliasedSymbols = new Map<Symbol, Symbol>()
  private readonly symbolTypes = new Map<Symbol, Type>()
  private readonly propertyTypes = new Map<Symbol, Type>()
  private readonly typeNames = new Map<Type, string>()
  private readonly typeArguments = new Map<Type, readonly Type[]>()
  private readonly members = new Map<Type, ObjectMembers>()
  private recordSymbol: Symbol | undefined | null = null

  constructor(
    private readonly api: API,
    private readonly checker: Checker,
    /** Without it, `User | null` and `User` are the same type. */
    readonly strictNullChecks: boolean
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

  /** Loads the symbols of many names in the same way, in one round trip. */
  prefetchSymbols(nodes: readonly Node[]): void {
    const missing = [...new Set(nodes)].filter(node => !this.symbols.has(node))
    if (missing.length < 2) return

    try {
      const symbols = this.checker.getSymbolAtLocation(missing)
      missing.forEach((node, index) => this.symbols.set(node, symbols[index]))
    } catch {
      // Requested on demand
    }
  }

  /** The type of an expression, a declaration or the code of a type. */
  getTypeAtLocation(node: Node): Type {
    let type = this.types.get(node)
    if (!type) {
      type = this.checker.getTypeAtLocation(node)
      this.types.set(node, type)
    }
    return type
  }

  /** What a name refers to, which may be the alias made by an import. */
  getSymbolAtLocation(node: Node): Symbol | undefined {
    if (!this.symbols.has(node)) {
      this.symbols.set(node, this.checker.getSymbolAtLocation(node))
    }
    return this.symbols.get(node)
  }

  /** What an import refers to, or the same symbol if it is not an import. */
  resolveAlias(symbol: Symbol): Symbol {
    if (!(symbol.flags & SymbolFlags.Alias)) return symbol
    let aliased = this.aliasedSymbols.get(symbol)
    if (!aliased) {
      aliased = this.checker.getAliasedSymbol(symbol)
      this.aliasedSymbols.set(symbol, aliased)
    }
    return aliased
  }

  /** How TypeScript writes a type in its messages. */
  typeToString(type: Type): string {
    let name = this.typeNames.get(type)
    if (name === undefined) {
      name = this.checker.typeToString(type)
      this.typeNames.set(type, name)
    }
    return name
  }

  /** What an instance of a generic type gives to each of its parameters. */
  getTypeArguments(type: TypeReference): readonly Type[] {
    let args = this.typeArguments.get(type)
    if (!args) {
      args = this.checker.getTypeArguments(type)
      this.typeArguments.set(type, args)
    }
    return args
  }

  /** Everything needed to describe an object type, in one round trip. */
  getMembers(type: Type): ObjectMembers {
    let members = this.members.get(type)
    if (!members) {
      const [properties, indexInfos, calls, constructors] = this.api.batch(
        type.getProperties.gen(),
        type.getIndexInfos.gen(),
        type.getCallSignatures.gen(),
        type.getConstructSignatures.gen()
      )
      const isCallable = calls.length > 0 || constructors.length > 0
      members = { properties, indexInfos, isCallable }
      this.members.set(type, members)
    }
    return members
  }

  /** Whether an object type was made by the `Record` of TypeScript. */
  isRecord(type: Type): boolean {
    if (this.recordSymbol === null) {
      const alias = this.checker.resolveName('Record', SymbolFlags.TypeAlias)
      this.recordSymbol =
        alias && this.checker.getDeclaredTypeOfSymbol(alias).getSymbol()
    }
    return !!this.recordSymbol && type.getSymbol() === this.recordSymbol
  }

  getAnyType(): Type {
    return this.checker.getAnyType()
  }

  getStringType(): Type {
    return this.checker.getStringType()
  }

  getNumberType(): Type {
    return this.checker.getNumberType()
  }

  getBooleanType(): Type {
    return this.checker.getBooleanType()
  }

  /** Any type if the libraries of the project do not have dates. */
  getDateType(): Type {
    const symbol = this.checker.resolveName('Date', SymbolFlags.Interface)
    return symbol
      ? this.checker.getDeclaredTypeOfSymbol(symbol)
      : this.getAnyType()
  }

  /** The variable that `{ name }` takes its value from. It is not remembered. */
  getShorthandValueSymbol(node: Node): Symbol | undefined {
    return this.checker.getShorthandAssignmentValueSymbol(node)
  }

  /** Types of properties, with the type arguments of the object they are in. */
  getTypesOfProperties(symbols: readonly Symbol[]): Type[] {
    const missing = symbols.filter(symbol => !this.propertyTypes.has(symbol))
    if (missing.length > 0) {
      this.checker
        .getTypeOfSymbol(missing)
        .forEach((type, index) => this.propertyTypes.set(missing[index]!, type))
    }
    return symbols.map(symbol => this.propertyTypes.get(symbol)!)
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

  /** Values of the enum members. They are not remembered: ask once per enum. */
  getConstantValues(
    members: readonly EnumMember[]
  ): readonly (string | number | undefined)[] {
    return this.api.batch(
      ...members.map(member => this.checker.getConstantValue.gen(member))
    )
  }
}

export { CachedChecker }
