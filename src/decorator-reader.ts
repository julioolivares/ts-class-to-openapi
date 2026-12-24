import * as ts from './compiler/index.js'
import { isNothing } from './constant-reader.js'
import type { ConstantReader } from './constant-reader.js'
import type { DecoratorWarnings } from './decorator-warnings.js'
import { validatorDecorators } from './decorators.js'
import type { EnumReader } from './enum-reader.js'
import type { LiteralValue } from './schemas.js'
import type { DecoratorInfo, PropertyInfo } from './types.js'

/** Keywords that take the value of an argument, in the order of the arguments. */
const KEYWORDS_BY_DECORATOR: ReadonlyMap<string, readonly string[]> = new Map([
  [validatorDecorators.Min.name, ['minimum']],
  [validatorDecorators.Max.name, ['maximum']],
  [validatorDecorators.MinLength.name, ['minLength']],
  [validatorDecorators.MaxLength.name, ['maxLength']],
  [validatorDecorators.Length.name, ['minLength', 'maxLength']],
  [validatorDecorators.ArrayMinSize.name, ['minItems']],
  [validatorDecorators.ArrayMaxSize.name, ['maxItems']],
])

/**
 * Flags that do not change which texts a regular expression accepts. With `v`,
 * the brackets have another syntax, as in `[a-z--b]`.
 */
const HARMLESS_FLAGS = /^[dgu]*$/

/**
 * Reads the arguments of the decorators of class-validator. The values that
 * cannot be known from the source are omitted with a warning.
 */
class DecoratorReader {
  constructor(
    private readonly constants: ConstantReader,
    private readonly enums: EnumReader,
    private readonly warnings: DecoratorWarnings
  ) {}

  /** Whether the options of a decorator have `each: true`. */
  isForEach({ arguments: args }: DecoratorInfo): boolean {
    const options = args.at(-1)
    return !!options && this.constants.isEnabled(options, 'each')
  }

  /** The numbers of a decorator, by the keyword that they are for. */
  readNumbers(
    property: PropertyInfo,
    decorator: DecoratorInfo
  ): Record<string, number> {
    const keywords = KEYWORDS_BY_DECORATOR.get(decorator.name) ?? []
    const numbers: Record<string, number> = {}
    const unreadable: string[] = []

    keywords.forEach((keyword, index) => {
      const argument = decorator.arguments[index]
      // Without a value, as in `@Length(1, undefined, { each: true })`
      if (
        !argument ||
        isNothing(argument) ||
        ts.isObjectLiteralExpression(argument)
      ) {
        return
      }
      const value = this.constants.read(argument)
      if (typeof value === 'number' && Number.isFinite(value)) {
        numbers[keyword] = value
      } else {
        unreadable.push(keyword)
      }
    })

    if (unreadable.length > 0) {
      this.warnings.warnUnreadableValue(property, decorator, unreadable)
    }
    return numbers
  }

  /** The values that an `@IsIn()` or an `@IsEnum()` allows. */
  readAllowedValues(
    property: PropertyInfo,
    decorator: DecoratorInfo
  ): LiteralValue[] | undefined {
    const [argument] = decorator.arguments
    if (!argument) return undefined
    if (
      decorator.name === validatorDecorators.IsIn.name ||
      ts.isArrayLiteralExpression(argument)
    ) {
      return this.readList(property, decorator, 'enum')
    }
    const values = this.enums.getValuesOfExpression(argument)
    if (values.length > 0) return values
    this.warnings.warnUnreadableValue(property, decorator, ['enum'])
    return undefined
  }

  /** The values that an `@IsNotIn()` forbids. */
  readForbiddenValues(
    property: PropertyInfo,
    decorator: DecoratorInfo
  ): LiteralValue[] | undefined {
    return this.readList(property, decorator, 'not')
  }

  /** The source of a regular expression, if JSON Schema means the same by it. */
  readPattern(
    property: PropertyInfo,
    decorator: DecoratorInfo
  ): string | undefined {
    const [argument, modifiers] = decorator.arguments
    if (!argument) return undefined
    const pattern = this.constants.readPattern(argument)
    if (!pattern) {
      this.warnings.warnUnreadableValue(property, decorator, ['pattern'])
      return undefined
    }

    // `@Matches('^a', 'i')`. A regular expression ignores these modifiers.
    const hasModifiers =
      pattern.flags === undefined &&
      modifiers &&
      !isNothing(modifiers) &&
      !ts.isObjectLiteralExpression(modifiers)
    const value = hasModifiers
      ? this.constants.read(modifiers)
      : (pattern.flags ?? '')
    const flags = typeof value === 'string' ? value : undefined
    if (flags !== undefined && HARMLESS_FLAGS.test(flags)) return pattern.source

    this.warnings.warnUnsupportedFlags(property, decorator, flags)
    return undefined
  }

  /** @param keyword The one of the schema that needs the list. */
  private readList(
    property: PropertyInfo,
    decorator: DecoratorInfo,
    keyword: string
  ): LiteralValue[] | undefined {
    const [argument] = decorator.arguments
    if (!argument) return undefined
    const values = this.constants.readList(argument)
    if (!values) {
      this.warnings.warnUnreadableValue(property, decorator, [keyword])
    }
    return values
  }
}

/** The arguments of a decorator that only the checker can understand. */
function findArgumentsWithType(decorator: DecoratorInfo): ts.Node[] {
  const { name, arguments: args } = decorator
  const count =
    name === validatorDecorators.IsEnum.name
      ? 1
      : (KEYWORDS_BY_DECORATOR.get(name)?.length ?? 0)
  return args
    .slice(0, count)
    .filter(
      node =>
        !ts.isNumericLiteral(node) &&
        !ts.isArrayLiteralExpression(node) &&
        !ts.isObjectLiteralExpression(node)
    )
}

export { DecoratorReader, findArgumentsWithType }
