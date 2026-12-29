import { jsPrimitives } from './primitives.js'

/** A JSON Schema that is being built. */
type Schema = Record<string, any>

/** What the values of an `enum` may be, apart from `null`. */
type LiteralValue = string | number | boolean

/** What is known about any type that the library does not describe. */
const createGenericObject = (): Schema => ({
  type: 'object',
  properties: {},
  additionalProperties: true,
})

const REFERENCE_PREFIX = '#/components/schemas/'

/** Refers to a class by its name in the document of the client. */
const createReference = (name: string): Schema => ({
  $ref: `${REFERENCE_PREFIX}${name}`,
})

const createNull = (): Schema => ({ type: jsPrimitives.null.value })

/** Schema of a type that TypeScript or the platform define, by its name. */
function createPrimitive(name: string): Schema {
  switch (name.toLowerCase()) {
    case 'number':
      return {
        type: jsPrimitives.Number.value,
        format: jsPrimitives.Number.format,
      }
    case 'bigint':
      return {
        type: jsPrimitives.BigInt.value,
        format: jsPrimitives.BigInt.format,
      }
    case 'date':
      return { type: jsPrimitives.Date.value, format: jsPrimitives.Date.format }
    case 'buffer':
    case 'uint8array':
    case 'file':
    case 'uploadfile':
    case 'uploadfiledto':
      return {
        type: jsPrimitives.UploadFile.value,
        format: jsPrimitives.UploadFile.format,
      }
    case 'array':
      return { type: jsPrimitives.Array.value }
    case 'boolean':
      return { type: jsPrimitives.Boolean.value }
    case 'object':
    case 'unknown':
    case 'any':
      return { type: jsPrimitives.Object.value, additionalProperties: true }
    default:
      return { type: jsPrimitives.String.value }
  }
}

const unwrapSingle = <T>(values: T[]): T | T[] =>
  values.length === 1 ? values[0]! : values

const typesOf = (schema: Schema): string[] => [schema.type ?? []].flat()

const isNull = (schema: Schema): boolean =>
  schema.type === jsPrimitives.null.value

const hasOnly = (schema: Schema, ...keys: string[]): boolean =>
  Object.keys(schema).every(
    key => keys.includes(key) || schema[key] === undefined
  )

/** A type with nothing else to say about it, except for its format. */
const isPlain = (schema: Schema): boolean =>
  typeof schema.type === 'string' && hasOnly(schema, 'type', 'format')

const isPlainNumber = (schema: Schema): boolean =>
  isPlain(schema) &&
  schema.type === jsPrimitives.Number.value &&
  schema.format === jsPrimitives.Number.format

const isListOfValues = (schema: Schema): boolean =>
  Array.isArray(schema.enum) && hasOnly(schema, 'type', 'enum')

/** Only these values, with the types that they have. */
function createEnum(values: readonly LiteralValue[]): Schema {
  const types = [...new Set(values.map(value => typeof value as string))]
  return { type: unwrapSingle(types), enum: [...values] }
}

/** An enum with texts and numbers has always had the type of the texts. */
const createEnumOfType = (values: (string | number)[]): Schema => ({
  type: values.every(value => typeof value === 'number') ? 'number' : 'string',
  enum: values,
})

/**
 * An object whose keys are not known.
 * @param values Schema of every value, or `true` if they can be anything.
 */
const createDictionary = (values: Schema | true): Schema => ({
  type: 'object',
  properties: {},
  additionalProperties: values,
})

/**
 * Whether the schema already accepts the value. A format other than the one of
 * every number is a restriction, so it does not.
 */
const accepts = (schema: Schema, value: LiteralValue): boolean =>
  isPlain(schema) &&
  schema.type === typeof value &&
  (!schema.format || isPlainNumber(schema))

/** Joins the values of the alternatives, and removes the ones that repeat. */
function simplify(alternatives: readonly Schema[]): Schema[] {
  // Almost always, and comparing big schemas is slow
  if (alternatives.length < 2) return [...alternatives]

  const seen = new Set<string>()
  const distinct = alternatives.filter(schema => {
    const key = JSON.stringify(schema)
    return !seen.has(key) && seen.add(key)
  })
  const lists = distinct.filter(isListOfValues)
  // An enum alone keeps its own type
  if (distinct.length === 1 || lists.length === 0) return distinct

  const others = distinct.filter(schema => !lists.includes(schema))
  let values = [...new Set<LiteralValue>(lists.flatMap(({ enum: e }) => e))]
  const isBoolean = values.includes(true) && values.includes(false)
  if (isBoolean) values = values.filter(value => typeof value !== 'boolean')
  values = values.filter(value => !others.some(other => accepts(other, value)))

  // Everything stays where it was written
  const result: Schema[] = []
  for (const schema of distinct) {
    if (schema !== lists[0]) {
      if (others.includes(schema)) result.push(schema)
      continue
    }
    if (values.length > 0) result.push(createEnum(values))
    const boolean = createPrimitive('boolean')
    if (isBoolean && !others.some(other => accepts(other, true))) {
      result.push(boolean)
    }
  }
  return result
}

/** A list of types is enough if nothing else would apply to several of them. */
function join(alternatives: Schema[]): Schema {
  const types = alternatives.map(({ type }) => type)
  const formats = alternatives.flatMap(({ format }) => format ?? [])
  if (
    alternatives.every(isPlain) &&
    new Set(types).size === types.length &&
    formats.length <= 1
  ) {
    return formats.length > 0
      ? { type: types, format: formats[0] }
      : { type: types }
  }
  return { anyOf: alternatives }
}

/** The same schema, but it also accepts `null`. */
function addNull(schema: Schema): Schema {
  if (schema.$ref) return { anyOf: [schema, createNull()] }
  if (schema.anyOf) return { anyOf: [...schema.anyOf, createNull()] }

  const nullable: Schema = {
    ...schema,
    type: [...typesOf(schema), jsPrimitives.null.value],
  }
  if (schema.enum) nullable.enum = [...schema.enum, null]
  return nullable
}

/** The schema of a union, `null` included, from the ones of its members. */
function combine(alternatives: readonly Schema[]): Schema {
  const others = simplify(alternatives.filter(schema => !isNull(schema)))
  const isNullable = alternatives.some(isNull)
  if (others.length === 0) {
    return isNullable ? createNull() : createGenericObject()
  }

  const schema = others.length === 1 ? others[0]! : join(others)
  return isNullable ? addNull(schema) : schema
}

const PRIMITIVE_TYPES: ReadonlySet<string> = new Set([
  jsPrimitives.String.value,
  jsPrimitives.Number.value,
  jsPrimitives.BigInt.value,
  jsPrimitives.Boolean.value,
])

const isPrimitive = (schema: Schema): boolean =>
  !schema.$ref && typesOf(schema).every(type => PRIMITIVE_TYPES.has(type))

/**
 * Leaves only the first type of the unions that have an object or an array, at
 * any level. A contract has to say which one it is, so `User | Order` is `User`
 * on purpose. `null` and the unions of primitives, like `string | number`, stay.
 *
 * It goes after the decorators, because they may say which one it is.
 */
function resolveUnions(schema: Schema): void {
  const alternatives: Schema[] = (schema.anyOf ?? []).filter(
    (item: Schema) => !isNull(item)
  )
  if (alternatives.length > 1 && !alternatives.every(isPrimitive)) {
    const [first] = alternatives
    const resolved = allowsNull(schema) ? addNull(first!) : first
    const { anyOf: _, ...rest } = schema
    // The description goes after the type, like in any other property
    for (const key in schema) delete schema[key]
    Object.assign(schema, resolved, rest)
  }
  getParts(schema).forEach(resolveUnions)
}

/** The names of the classes that a schema refers to, at any level. */
const findReferences = (schema: Schema): string[] => [
  ...(schema.$ref ? [schema.$ref.slice(REFERENCE_PREFIX.length)] : []),
  ...getParts(schema).flatMap(findReferences),
]

/** The schemas that are directly inside another one. */
const getParts = (schema: Schema): Schema[] =>
  [
    schema.anyOf,
    schema.items,
    schema.prefixItems,
    schema.additionalProperties,
    Object.values(schema.properties ?? {}),
  ]
    .flat()
    .filter(part => part && typeof part === 'object')

/**
 * The schema of an array. Its items have never had the format of the numbers,
 * the dates and the big integers.
 */
function createArray(alternatives: readonly Schema[]): Schema {
  const [item, ...others] = alternatives
  if (item && others.length === 0 && !item.enum && !item.properties) {
    if (hasOnly(item, 'type', 'format', 'additionalProperties')) {
      const { type, format, ...rest } = item
      const isFile = format === jsPrimitives.UploadFile.format
      return {
        type: jsPrimitives.Array.value,
        items: { type, format: isFile ? format : undefined, ...rest },
      }
    }
  }
  return { type: jsPrimitives.Array.value, items: combineItems(alternatives) }
}

/** The same as `combine`, but the numbers have no format. */
const combineItems = (alternatives: readonly Schema[]): Schema =>
  combine(
    alternatives.map(schema =>
      isPlainNumber(schema) ? { type: schema.type } : schema
    )
  )

/** The schemas that an element of a tuple may have, and if it has to be there. */
interface TupleElement {
  readonly alternatives: Schema[]
  readonly isOptional: boolean
  readonly isRest: boolean
}

/** The schema of an array whose elements have a type for each position. */
function createTuple(elements: readonly TupleElement[]): Schema {
  const rest = elements.findIndex(({ isRest }) => isRest)
  const fixed = rest === -1 ? elements : elements.slice(0, rest)
  const schema: Schema = { type: 'array' }
  if (fixed.length > 0) {
    schema.prefixItems = fixed.map(({ alternatives }) => combine(alternatives))
  }
  if (rest !== -1) {
    // The elements after the rest have no fixed position
    schema.items = combineItems(
      elements.slice(rest).flatMap(({ alternatives }) => alternatives)
    )
  }
  schema.minItems = elements.filter(
    ({ isOptional, isRest }) => !isOptional && !isRest
  ).length
  if (rest === -1) schema.maxItems = elements.length
  return schema
}

const isArray = (schema: Schema): boolean =>
  typesOf(schema).includes(jsPrimitives.Array.value) &&
  !!(schema.items || schema.prefixItems)

const allowsNull = (schema: Schema): boolean =>
  typesOf(schema).includes(jsPrimitives.null.value) ||
  !!schema.anyOf?.some(isNull)

/**
 * The schemas that a decorator of the elements applies to: the ones inside the
 * arrays, however deep they are, or the schema itself if it may be another thing.
 */
function getElementSchemas(schema: Schema): Schema[] {
  const alternatives: Schema[] = (schema.anyOf ?? []).filter(
    (item: Schema) => !isNull(item)
  )
  if (alternatives.length > 0 && alternatives.every(isArray)) {
    return alternatives.flatMap(getElementSchemas)
  }
  if (!isArray(schema)) return [schema]
  return [...(schema.prefixItems ?? []), schema.items ?? []]
    .flat()
    .flatMap(getElementSchemas)
}

/**
 * The same for a decorator with `each: true`. In a union, class-validator checks
 * the elements of the arrays and also the values that are not an array.
 */
function getSchemasOfEach(schema: Schema): Schema[] {
  const alternatives: Schema[] = schema.anyOf ?? []
  return alternatives.some(isArray)
    ? alternatives.filter(item => !isNull(item)).flatMap(getElementSchemas)
    : getElementSchemas(schema)
}

const isNumeric = (type: unknown): boolean =>
  type === 'number' || type === 'integer'

/** Whether it may be of several types, apart from `null`. */
const isUnion = (schema: Schema): boolean =>
  !!schema.anyOf || typesOf(schema).filter(name => name !== 'null').length > 1

const withNull = (type: string, isNullable: boolean): string | string[] =>
  isNullable ? [type, jsPrimitives.null.value] : type

/**
 * Keeps only the part of a union that a decorator requires. The type of
 * anything else does not change, and `null` is never removed.
 */
function narrow(schema: Schema, type: string): void {
  if (!isUnion(schema)) return

  const isNullable = allowsNull(schema)
  const isSameType = (other: unknown): boolean =>
    other === type || (isNumeric(other) && isNumeric(type))

  if (schema.anyOf) {
    const candidates: Schema[] = schema.anyOf.filter((item: Schema) =>
      typesOf(item).some(isSameType)
    )
    // `Date | string` is any string
    const widest = candidates.find(item => hasOnly(item, 'type'))
    const hasSeveral = !widest && candidates.length > 1
    if (hasSeveral && type === jsPrimitives.Array.value) {
      schema.anyOf = isNullable ? [...candidates, createNull()] : candidates
      return
    }
    delete schema.anyOf
    // The type is all that several candidates have in common
    if (!hasSeveral) Object.assign(schema, widest ?? candidates[0])
  } else {
    // The format may belong to any of the types
    delete schema.format
    if (schema.enum) {
      schema.enum = schema.enum.filter(
        (value: unknown) => value === null || isSameType(typeof value)
      )
    }
  }
  schema.type = withNull(type, isNullable)
}

/**
 * Sets the type that a decorator requires, which is never an object, so nothing
 * remains of the one that the schema described. It never removes `null`.
 */
function setType(schema: Schema, type: string, format?: string): void {
  narrow(schema, type)
  // Each of the alternatives that remain already has the type
  if (schema.anyOf) return
  // The decorator decides, and nothing would be both things
  delete schema.$ref
  delete schema.properties
  delete schema.required
  delete schema.additionalProperties
  schema.type = withNull(type, allowsNull(schema))
  if (format) schema.format = format
}

/** Joins the alternatives that the decorators have made equal. */
function joinEqual(schema: Schema): void {
  if (!schema.anyOf) return
  const { anyOf, ...rest } = schema
  const alternatives = new Map<string, Schema>(
    anyOf.map((item: Schema) => [JSON.stringify(item), item])
  )
  if (alternatives.size === anyOf.length) return

  const joined = combine([...alternatives.values()])
  // Both may limit the same, like the size of a tuple
  const isRepeated = Object.keys(joined).some(key => key in rest)
  delete schema.anyOf
  Object.assign(
    schema,
    isRepeated ? { anyOf: [...alternatives.values()] } : joined
  )
}

/** Sets the values that a decorator allows. It never removes `null`. */
function setValues(schema: Schema, values: readonly LiteralValue[]): void {
  schema.enum = allowsNull(schema) ? [...values, null] : [...values]
}

/** Makes a schema only accept the values of an enum, with the type of them. */
function setEnum(schema: Schema, values: readonly LiteralValue[]): void {
  const [type, ...others] = new Set(values.map(value => typeof value))
  setType(schema, type && others.length === 0 ? type : 'string')
  setValues(schema, values)
}

export {
  combine,
  createArray,
  createDictionary,
  createEnum,
  createEnumOfType,
  createGenericObject,
  createPrimitive,
  createReference,
  createTuple,
  findReferences,
  getElementSchemas,
  getSchemasOfEach,
  joinEqual,
  narrow,
  resolveUnions,
  setEnum,
  setType,
  setValues,
  type LiteralValue,
  type Schema,
  type TupleElement,
}
