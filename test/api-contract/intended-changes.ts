/**
 * The only differences with the published 1.6.0 that are accepted.
 *
 * A schema that changes breaks the clients that compare or generate code from
 * it, so this list is for the changes that a version makes on purpose. It is as
 * narrow as possible: the exact object and the values before and after or, for
 * the few that repeat a lot, all the keys that have to change together. The
 * contract test also fails if one of them stops happening.
 */
import { MISSING } from './compare.js'
import type { IntendedChange } from './compare.js'

const DECORATED = 'classes.test/entities/decorated-classes.ts'
const EDGE_CASES =
  'classes.test/entities/edge-case-classes.ts#ComplexUnionClass.result.schema'
const UNIONS =
  'classes.test/entities/additional-test-classes.ts#UnionTypeClass.result.schema'
const CIRCULAR = 'byFilePath.test/entities/generic-circular-classes.ts'
const OBJECT_PROPERTY =
  'classes.test/entities/schema-validation-classes.ts#TypeMappingTest' +
  '.result.schema.properties.objectProp'

const isNumber: IntendedChange = {
  item: '2.1.0: @IsNumber()',
  reason: 'It accepts decimals, and the README always promised a double',
  keys: { type: ['integer', 'number'], format: ['integer', 'double'] },
}

const isPositive: IntendedChange = {
  item: '2.1.0: @IsPositive()',
  reason: 'Zero is not positive',
  keys: { minimum: [0, MISSING], exclusiveMinimum: [MISSING, 0] },
}

/** @Min() already replaced the minimum of @IsPositive(), and now both stay. */
const isPositiveWithMin = [
  'classes.examples/entities/user.entity.ts',
  'byFilePath.examples/entities/user.entity.ts',
].flatMap(file =>
  ['id', 'age'].map((name): IntendedChange => ({
    item: '2.1.0: @IsPositive()',
    reason: 'It no longer uses the same keyword as @Min()',
    path: `${file}#UserEntity.result.schema.properties.${name}`,
    keys: { exclusiveMinimum: [MISSING, 0] },
  }))
)

const matches = [
  `${DECORATED}#DecoratedAddress.result.schema`,
  `${DECORATED}#DecoratedUser.result.schema.properties.address`,
  `${DECORATED}#DecoratedTask.result.schema.properties.assignedTo` +
    '.properties.address',
].map((path): IntendedChange => ({
  item: '2.1.0: @Matches()',
  reason: 'The decorator was ignored',
  path: `${path}.properties.zipCode`,
  keys: { pattern: [MISSING, '^\\d{5}(-\\d{4})?$'] },
}))

const unions: IntendedChange[] = [
  {
    item: '2.1.0: unions',
    reason: 'string | number was only the first type',
    path: `${UNIONS}.properties.stringOrNumber`,
    keys: {
      type: ['string', ['string', 'number']],
      format: [MISSING, 'integer'],
    },
  },
  {
    item: '2.1.0: unions',
    reason: 'boolean | string was a string',
    path: `${UNIONS}.properties.optionalUnion`,
    keys: { type: ['string', ['boolean', 'string']] },
  },
  {
    item: '2.1.0: unions',
    reason: 'string | number | boolean was only the first type',
    path: `${EDGE_CASES}.properties.stringOrNumberOrBoolean`,
    keys: {
      type: ['string', ['string', 'number', 'boolean']],
      format: [MISSING, 'integer'],
    },
  },
  {
    item: '2.1.0: unions',
    reason: 'string[] | { key: string } was a string',
    path: `${EDGE_CASES}.properties.arrayOrObject`,
    keys: {
      type: ['string', MISSING],
      anyOf: [
        MISSING,
        [
          { type: 'array', items: { type: 'string', format: '<undefined>' } },
          {
            type: 'object',
            properties: { key: { type: 'string' } },
            required: ['key'],
          },
        ],
      ],
    },
  },
  {
    item: '2.1.0: unions and null',
    reason: 'Date | string | null was a string',
    path: `${EDGE_CASES}.properties.optionalUnion`,
    keys: {
      type: ['string', MISSING],
      anyOf: [
        MISSING,
        [
          { type: 'string', format: 'date-time' },
          { type: 'string' },
          { type: 'null' },
        ],
      ],
    },
  },
]

const objects: IntendedChange[] = [
  {
    item: '2.1.0: interfaces',
    reason: 'IMetadata was any object',
    path:
      'classes.test/entities/generic-circular-classes.ts#BaseContainer' +
      '.result.schema.properties.metadata.properties',
    keys: {
      createdAt: [MISSING, { type: 'string', format: 'date-time' }],
      updatedAt: [MISSING, { type: 'string', format: 'date-time' }],
      version: [MISSING, { type: 'number', format: 'integer' }],
    },
  },
  {
    item: '2.1.0: inline objects',
    reason: '{ key: string } was any object',
    path: OBJECT_PROPERTY,
    keys: {
      additionalProperties: [true, MISSING],
      required: [MISSING, ['key']],
    },
  },
  {
    item: '2.1.0: inline objects',
    reason: '{ key: string } was any object',
    path: `${OBJECT_PROPERTY}.properties`,
    keys: { key: [MISSING, { type: 'string' }] },
  },
]

const redeclared: IntendedChange[] = [
  {
    item: '2.1.0: redeclared properties',
    reason: 'value and metadata were required twice',
    path: `${CIRCULAR}#GenericContainer.result.schema`,
    keys: {
      required: [
        ['value', 'metadata', 'value', 'metadata'],
        ['value', 'metadata'],
      ],
    },
  },
  {
    item: '2.1.0: redeclared properties',
    reason: 'value and metadata were required twice',
    path: `${CIRCULAR}#SelfReferencingGenericClass.result.schema`,
    keys: {
      required: [
        ['value', 'metadata', 'value', 'metadata', 'id', 'name'],
        ['value', 'metadata', 'id', 'name'],
      ],
    },
  },
]

export const intendedChanges: readonly IntendedChange[] = [
  isNumber,
  isPositive,
  ...isPositiveWithMin,
  ...matches,
  ...unions,
  ...objects,
  ...redeclared,
]
