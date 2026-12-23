import * as ts from './compiler/index.js'
import { isNullish } from './type-nodes.js'

/** Reads the values of the enums, and of the objects that are used as one. */
class EnumReader {
  private readonly enumValues = new Map<ts.Symbol, (string | number)[]>()

  constructor(private readonly checker: ts.CachedChecker) {}

  /** Whether the code of a type is an enum, or an enum and `null`. */
  isEnum(node: ts.TypeNode): boolean {
    if (ts.isParenthesizedTypeNode(node)) return this.isEnum(node.type)
    if (ts.isUnionTypeNode(node)) {
      const types = node.types.filter(type => !isNullish(type))
      return types.length === 1 && this.isEnum(types[0]!)
    }
    return (
      ts.isTypeReferenceNode(node) &&
      !!(this.checker.getTypeAtLocation(node).flags & ts.TypeFlags.EnumLike)
    )
  }

  /** The constant values of an enum, in declaration order. */
  getEnumValues(enumSymbol: ts.Symbol): (string | number)[] {
    let values = this.enumValues.get(enumSymbol)

    if (!values) {
      const members: ts.EnumMember[] = []
      for (const member of enumSymbol.getExports().values()) {
        const declaration = member.valueDeclaration?.resolve()
        if (declaration && ts.isEnumMember(declaration)) {
          members.push(declaration)
        }
      }
      values = this.checker
        .getConstantValues(members)
        .filter(value => value !== undefined)
      this.enumValues.set(enumSymbol, values)
    }

    // The array ends up in the schema handed to the caller, so never share it
    return [...values]
  }

  /** The values of an expression: an enum or, if it is not one, an object. */
  getValuesOfExpression(expression: ts.Node): (string | number)[] {
    const type = this.checker.getTypeAtLocation(expression)

    // The symbol of an enum exports its members
    const symbol = type.getSymbol()
    const values = symbol ? this.getEnumValues(symbol) : []

    // `const UserType = { ADMIN: 'admin', USER: 'user' }`
    return values.length > 0 ? values : this.getObjectValues(type)
  }

  /** The texts and the numbers that an object has, in its order. */
  private getObjectValues(type: ts.Type): (string | number)[] {
    const names = this.getPropertyNames(type)
    // Without a declaration there is no value to show. That is the case of the
    // properties made by a mapped type, like the ones of `Object.freeze`, and
    // of the ones that every array has.
    const properties = type
      .getProperties()
      .flatMap(symbol => {
        const valueDeclaration = symbol.valueDeclaration?.resolve()
        return valueDeclaration ? { symbol, valueDeclaration } : []
      })
      .sort(
        (a, b) => names.indexOf(a.symbol.name) - names.indexOf(b.symbol.name)
      )
    const types = this.checker.getTypesOfSymbols(properties)

    return properties.flatMap(
      ({ valueDeclaration }, index) =>
        getPropertyValue(types[index]!, valueDeclaration) ?? []
    )
  }

  /**
   * Names of the properties of a type, in the order that TypeScript 6 gave them.
   *
   * It only matters for objects with a spread: TypeScript 7 sorts them by the
   * position of their declarations, but before that each part of the object went
   * in front of the parts written above it.
   */
  private getPropertyNames(type: ts.Type): string[] {
    const properties = type.getProperties()
    const literal = type.getSymbol()?.valueDeclaration?.resolve()
    if (
      !literal ||
      !ts.isObjectLiteralExpression(literal) ||
      !literal.properties.some(ts.isSpreadAssignment)
    ) {
      return properties.map(({ name }) => name)
    }

    const nameByDeclaration = new Map(
      properties.map(({ name, valueDeclaration }) => [
        valueDeclaration?.resolve() as ts.Node | undefined,
        name,
      ])
    )
    let names: string[] = []
    let sinceSpread: string[] = []
    const add = (part: string[]): void => {
      names = [...new Set([...part, ...names])]
    }
    for (const node of literal.properties) {
      if (ts.isSpreadAssignment(node)) {
        add(sinceSpread)
        sinceSpread = []
        add(
          this.getPropertyNames(this.checker.getTypeAtLocation(node.expression))
        )
      } else {
        // The ones without a name here are replaced by a spread below them
        const name = nameByDeclaration.get(node)
        if (name !== undefined) sinceSpread.push(name)
      }
    }
    add(sinceSpread)
    return names
  }
}

/** The value of a property according to its type or, without it, to its code. */
function getPropertyValue(
  type: ts.Type,
  declaration: ts.Node
): string | number | undefined {
  if (type.isStringLiteralType() || type.isNumberLiteralType()) {
    return type.value
  }
  // Without `as const`, the type is only `string` or `number`
  if (!ts.isPropertyAssignment(declaration)) return undefined
  const { initializer } = declaration
  if (ts.isStringLiteral(initializer)) return initializer.text
  return ts.isNumericLiteral(initializer) ? Number(initializer.text) : undefined
}

export { EnumReader }
