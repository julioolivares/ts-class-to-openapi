import type { DecoratorReader } from './decorator-reader.js'
import { validatorDecorators } from './decorators.js'
import type { EnumReader } from './enum-reader.js'
import {
  getElementSchemas,
  getSchemasOfEach,
  joinEqual,
  narrow,
  setEnum,
  setType,
  setValues,
} from './schemas.js'
import type { LiteralValue, Schema } from './schemas.js'
import type { DecoratorInfo, SchemaProperty } from './types.js'

/** What a value is according to a decorator, whatever its type is. */
const TYPES_BY_DECORATOR: ReadonlyMap<
  string,
  { readonly type: string; readonly format?: string }
> = new Map(
  [
    validatorDecorators.IsString,
    validatorDecorators.IsBoolean,
    validatorDecorators.IsInt,
    validatorDecorators.IsNumber,
    validatorDecorators.IsDate,
    validatorDecorators.IsDateString,
    validatorDecorators.IsUrl,
    validatorDecorators.IsUUID,
  ].map(decorator => [decorator.name, decorator])
)

/** Changes the schema of a property as its class-validator decorators say. */
class ValidationRules {
  constructor(
    private readonly reader: DecoratorReader,
    private readonly enums: EnumReader
  ) {}

  /** Applies the decorators in the order in which they are written. */
  apply(property: SchemaProperty, schema: Schema): void {
    for (const decorator of property.decorators) {
      this.applyDecorator(property, decorator, schema)
    }
    joinEqual(schema)
  }

  private applyDecorator(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    switch (decorator.name) {
      case validatorDecorators.IsArray.name:
        setType(schema, validatorDecorators.IsArray.type)
        break
      case validatorDecorators.ArrayNotEmpty.name:
        setLimits(schema, { minItems: 1 })
        break
      case validatorDecorators.IsEmail.name:
        this.applyEmail(decorator, schema)
        break
      case validatorDecorators.IsEnum.name:
        this.applyEnum(property, decorator, schema)
        break
      case validatorDecorators.IsIn.name:
        this.applyAllowedValues(property, decorator, schema)
        break
      case validatorDecorators.IsNotIn.name:
        this.applyForbiddenValues(property, decorator, schema)
        break
      default:
        this.applyType(property, decorator, schema)
        this.applyLimits(property, decorator, schema)
    }
  }

  private applyType(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    const required = TYPES_BY_DECORATOR.get(decorator.name)
    if (!required) return
    // Another decorator already asks for something stricter
    const { IsInt, IsNumber } = validatorDecorators
    if (
      decorator.name === IsNumber.name &&
      property.decorators.some(({ name }) => name === IsInt.name)
    ) {
      return
    }
    for (const target of this.getValueSchemas(decorator, schema)) {
      setType(target, required.type, required.format)
    }
  }

  private applyEmail(decorator: DecoratorInfo, schema: Schema): void {
    const { type, format } = validatorDecorators.IsEmail
    for (const target of this.getValueSchemas(decorator, schema)) {
      narrow(target, type)
      target.format = format
    }
  }

  private applyEnum(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    const values = this.getCommonValues(property, decorator)
    if (!values?.length) return
    // The values of an enum type were already there. The position of a key is
    // part of what the clients receive.
    const { typeNode } = property
    if (!typeNode || !this.enums.isEnum(typeNode)) delete schema.enum
    for (const target of this.getValueSchemas(decorator, schema)) {
      setEnum(target, values)
    }
  }

  private applyAllowedValues(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    const values = this.getCommonValues(property, decorator)
    if (!values?.length) return
    for (const target of this.getValueSchemas(decorator, schema)) {
      setValues(target, values)
    }
  }

  private applyForbiddenValues(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    const values = this.reader.readForbiddenValues(property, decorator)
    if (!values?.length) return
    for (const target of this.getValueSchemas(decorator, schema)) {
      const others: LiteralValue[] = target.not?.enum ?? []
      target.not = { enum: [...new Set([...others, ...values])] }
    }
  }

  /** Unlike the rest, a limit means the items of an array only with `each`. */
  private applyLimits(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    const limits = this.readLimits(property, decorator)
    const keywords = Object.keys(limits)
    if (keywords.length === 0) return

    const isListLimit = keywords.some(keyword => keyword.endsWith('Items'))
    const targets =
      !isListLimit && this.reader.isForEach(decorator)
        ? getSchemasOfEach(schema)
        : [schema]
    for (const target of targets) {
      if (limits.pattern !== undefined && target.pattern !== undefined) {
        // Every pattern has to match
        target.allOf = [...(target.allOf ?? []), { ...limits }]
      } else {
        setLimits(target, limits)
      }
    }
  }

  private readLimits(
    property: SchemaProperty,
    decorator: DecoratorInfo
  ): Schema {
    switch (decorator.name) {
      case validatorDecorators.IsPositive.name:
        return { exclusiveMinimum: 0 }
      case validatorDecorators.Matches.name: {
        const pattern = this.reader.readPattern(property, decorator)
        return pattern === undefined ? {} : { pattern }
      }
      default:
        return this.reader.readNumbers(property, decorator)
    }
  }

  /** Where a decorator that says what a value is applies: its items, in an array. */
  private getValueSchemas(decorator: DecoratorInfo, schema: Schema): Schema[] {
    return schema.anyOf && this.reader.isForEach(decorator)
      ? getSchemasOfEach(schema)
      : getElementSchemas(schema)
  }

  /**
   * The values that `@IsIn()` or `@IsEnum()` allows, without the ones that
   * another of these decorators does not allow.
   */
  private getCommonValues(
    property: SchemaProperty,
    decorator: DecoratorInfo
  ): LiteralValue[] | undefined {
    const values = this.reader.readAllowedValues(property, decorator)
    if (!values) return undefined

    const lists = property.decorators
      .filter(other => other !== decorator && hasAllowedValues(other))
      .flatMap(other => {
        const list = this.reader.readAllowedValues(property, other)
        return list?.length ? [new Set(list)] : []
      })
    const common = values.filter(value => lists.every(list => list.has(value)))
    // Rules that contradict each other accept nothing, and an empty `enum` is
    // not valid for many tools
    return common.length > 0 ? common : values
  }
}

const hasAllowedValues = ({ name }: DecoratorInfo): boolean =>
  name === validatorDecorators.IsIn.name ||
  name === validatorDecorators.IsEnum.name

/**
 * Sets the limits of a rule, except for the ones of the target that are stricter:
 * class-validator checks every rule, whatever their order is.
 */
function setLimits(target: Schema, limits: Schema): void {
  for (const [keyword, value] of Object.entries(limits)) {
    const other = target[keyword]
    const isMaximum = keyword.startsWith('max')
    target[keyword] =
      typeof value === 'number' && typeof other === 'number'
        ? Math[isMaximum ? 'min' : 'max'](value, other)
        : value
  }
}

/**
 * Whether a property is always there. The decorators replace the `?` of the
 * code. Without a value, `@IsOptional()` skips every rule in any order.
 */
function isRequired({
  canBeRequired,
  isOptional,
  decorators,
}: SchemaProperty): boolean {
  const { ArrayNotEmpty, IsNotEmpty, IsOptional } = validatorDecorators
  const has = (rule: { readonly name: string }): boolean =>
    decorators.some(({ name }) => name === rule.name)
  return (
    canBeRequired &&
    !has(IsOptional) &&
    (!isOptional || has(ArrayNotEmpty) || has(IsNotEmpty))
  )
}

export { isRequired, ValidationRules }
