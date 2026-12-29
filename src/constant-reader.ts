import * as ts from './compiler/index.js'
import type { LiteralValue } from './schemas.js'

/** Names can only refer to each other in a circle if the code is wrong. */
const MAX_DEPTH = 50

/**
 * Reads values from the source, without running any code. Everything that is
 * not a constant, or that cannot be read safely, is `undefined`.
 */
class ConstantReader {
  private depth = 0

  constructor(private readonly checker: ts.CachedChecker) {}

  /** A text, a number or a boolean. */
  read(node: ts.Node): LiteralValue | undefined {
    return this.limitDepth(() => {
      const literal = readLiteral(node)
      if (literal !== undefined) return literal
      if (ts.isArrayLiteralExpression(node) || isObjectOrPattern(node)) {
        return undefined
      }

      const type = this.checker.getTypeAtLocation(node)
      if (
        type.isStringLiteralType() ||
        type.isNumberLiteralType() ||
        type.isBooleanLiteralType()
      ) {
        return type.value
      }

      const target = this.follow(node)
      if (!target) return undefined
      return target === node ? this.calculate(node) : this.read(target)
    })
  }

  /**
   * The values of a list, without the elements that are `null` or `undefined`.
   * If any other element cannot be read, neither can the list.
   */
  readList(node: ts.Node): LiteralValue[] | undefined {
    return this.limitDepth(() => {
      const list = this.follow(node)
      if (!list || !ts.isArrayLiteralExpression(list)) return undefined

      const values: LiteralValue[] = []
      for (const element of list.elements) {
        if (isNothing(element)) continue
        const read = ts.isSpreadElement(element)
          ? this.readList(element.expression)
          : this.read(element)
        if (read === undefined) return undefined
        values.push(...[read].flat())
      }
      return values
    })
  }

  /** The source of a regular expression, or a text that is used as one. */
  readPattern(node: ts.Node): { source: string; flags?: string } | undefined {
    const target = this.follow(node)
    if (target && ts.isRegularExpressionLiteral(target)) {
      const end = target.text.lastIndexOf('/')
      return {
        source: target.text.slice(1, end),
        flags: target.text.slice(end + 1),
      }
    }
    const source = this.read(node)
    return typeof source === 'string' ? { source } : undefined
  }

  /** Whether an object is known to have the property with the value `true`. */
  isEnabled(node: ts.Node, property: string): boolean {
    const value = this.findPropertyValue(node, property)
    return !!value && this.read(value) === true
  }

  /**
   * What gives its value to a property of an expression, `null` if there is no
   * such property and `undefined` if it is not possible to know.
   */
  findPropertyValue(
    node: ts.Node,
    property: string
  ): ts.Node | null | undefined {
    const object = this.follow(node)
    return object && ts.isObjectLiteralExpression(object)
      ? this.findValueInObject(object, property)
      : undefined
  }

  /** Runs a step, unless there are too many ones inside each other. */
  private limitDepth<T>(run: () => T): T | undefined {
    if (this.depth >= MAX_DEPTH) return undefined
    this.depth++
    try {
      return run()
    } finally {
      this.depth--
    }
  }

  /** The result of an operation between constants. */
  private calculate(node: ts.Node): LiteralValue | undefined {
    if (ts.isPrefixUnaryExpression(node)) {
      const value = this.read(node.operand)
      if (typeof value !== 'number') return undefined
      if (node.operator === ts.SyntaxKind.MinusToken) return -value
      return node.operator === ts.SyntaxKind.PlusToken ? value : undefined
    }
    if (!ts.isBinaryExpression(node)) return undefined

    const calculation = CALCULATIONS.get(node.operatorToken.kind)
    const left = calculation && this.read(node.left)
    const right = left !== undefined && this.read(node.right)
    if (typeof left === 'string' && typeof right === 'string') {
      const isPlus = node.operatorToken.kind === ts.SyntaxKind.PlusToken
      return isPlus ? left + right : undefined
    }
    return typeof left === 'number' && typeof right === 'number'
      ? calculation!(left, right)
      : undefined
  }

  /** Replaces names with the expression that gives them their value. */
  private follow(node: ts.Node): ts.Node | undefined {
    return this.limitDepth(() => {
      if (
        ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        ts.isSatisfiesExpression(node) ||
        ts.isNonNullExpression(node) ||
        ts.isTypeAssertion(node)
      ) {
        return this.follow(node.expression)
      }
      if (ts.isIdentifier(node)) {
        return this.followSymbol(this.checker.getSymbolAtLocation(node))
      }
      if (ts.isCallExpression(node)) {
        const [argument] = node.arguments
        return argument && isObjectFreeze(node.expression)
          ? this.follow(argument)
          : undefined
      }

      const isDotted = ts.isPropertyAccessExpression(node)
      if (!isDotted && !ts.isElementAccessExpression(node)) return node

      const object = this.follow(node.expression)
      if (object && ts.isObjectLiteralExpression(object)) {
        const key = isDotted
          ? node.name.text
          : this.read(node.argumentExpression)
        const value =
          key === undefined
            ? undefined
            : this.findValueInObject(object, `${key}`)
        return value ? this.follow(value) : undefined
      }
      // `limits.MAX`, where `limits` is a module
      return isDotted && !object
        ? this.followSymbol(this.checker.getSymbolAtLocation(node.name))
        : undefined
    })
  }

  /** The value of a constant, if the symbol is one. */
  private followSymbol(symbol: ts.Symbol | undefined): ts.Node | undefined {
    if (!symbol) return undefined
    const { valueDeclaration } = this.checker.resolveAlias(symbol)
    if (valueDeclaration?.kind !== ts.SyntaxKind.VariableDeclaration) {
      return undefined
    }
    const variable = valueDeclaration.resolve()
    return variable &&
      ts.isVariableDeclaration(variable) &&
      variable.initializer &&
      variable.parent.flags & ts.NodeFlags.Const
      ? this.follow(variable.initializer)
      : undefined
  }

  /** What `findPropertyValue` returns, for an object literal. */
  private findValueInObject(
    object: ts.ObjectLiteralExpression,
    name: string
  ): ts.Node | null | undefined {
    // The last one replaces the ones before it
    for (const property of [...object.properties].reverse()) {
      if (ts.isSpreadAssignment(property)) {
        const spread = this.follow(property.expression)
        if (!spread || !ts.isObjectLiteralExpression(spread)) return undefined
        const value = this.findValueInObject(spread, name)
        if (value === null) continue
        return value
      }

      const { name: key } = property
      if (
        !ts.isIdentifier(key) &&
        !ts.isStringLiteral(key) &&
        !ts.isNumericLiteral(key)
      ) {
        // A name that is calculated could be this one
        return undefined
      }
      if (key.text !== name) continue
      if (ts.isPropertyAssignment(property)) return property.initializer
      if (!ts.isShorthandPropertyAssignment(property)) return undefined
      // `{ since }` is the same as `{ since: since }`, also if it is not known
      return (
        this.followSymbol(this.checker.getShorthandValueSymbol(property)) ?? key
      )
    }
    return null
  }
}

const CALCULATIONS: ReadonlyMap<
  ts.SyntaxKind,
  (left: number, right: number) => number
> = new Map([
  [ts.SyntaxKind.PlusToken, (left, right) => left + right],
  [ts.SyntaxKind.MinusToken, (left, right) => left - right],
  [ts.SyntaxKind.AsteriskToken, (left, right) => left * right],
  [ts.SyntaxKind.SlashToken, (left, right) => left / right],
  [ts.SyntaxKind.PercentToken, (left, right) => left % right],
  [ts.SyntaxKind.AsteriskAsteriskToken, (left, right) => left ** right],
])

/** The value of a text, a number or a boolean written there. */
function readLiteral(node: ts.Node): LiteralValue | undefined {
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  return undefined
}

const isObjectOrPattern = (node: ts.Node): boolean =>
  ts.isObjectLiteralExpression(node) || ts.isRegularExpressionLiteral(node)

const isObjectFreeze = (node: ts.Node): boolean =>
  ts.isPropertyAccessExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === 'Object' &&
  node.name.text === 'freeze'

/** Whether an expression is `null` or `undefined`. */
const isNothing = (node: ts.Node): boolean =>
  node.kind === ts.SyntaxKind.NullKeyword ||
  (ts.isIdentifier(node) && node.text === 'undefined')

export { ConstantReader, isNothing }
