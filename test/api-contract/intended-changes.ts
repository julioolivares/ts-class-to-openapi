/**
 * The only differences with the published 1.6.0 that are accepted.
 *
 * A schema that changes breaks the clients that compare or generate code from
 * it, so this list is for the changes that a version makes on purpose. It is as
 * narrow as possible: the exact object and the values before and after or, for
 * the few that repeat a lot, all the keys that have to change together. The
 * contract test also fails if one of them stops happening.
 */
import { ANY, MISSING } from './compare.js'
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
      type: ['string', 'array'],
      items: [MISSING, { type: 'string', format: '<undefined>' }],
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

const TEST_ENTITY =
  'classes.examples/entities/test.entity.ts#TestEntity.result.schema'
const USER_ENTITY = 'examples/entities/user.entity.ts#UserEntity.result.schema'

const binaries = [
  { path: `${TEST_ENTITY}.properties.avatar`, before: MISSING },
  { path: `${TEST_ENTITY}.properties.files.items`, before: '<undefined>' },
  ...['classes', 'byFilePath'].map(section => ({
    path: `${section}.${USER_ENTITY}.properties.pictures.items`,
    before: '<undefined>',
  })),
].map(({ path, before }): IntendedChange => ({
  item: '2.1.0: Buffer and Uint8Array',
  reason: 'The README always promised the format of binary data',
  path,
  keys: { format: [before, 'binary'] },
}))

const unreadableEnums: IntendedChange = {
  item: '2.1.0: @IsEnum()',
  reason: 'It omitted the enum without saying it, unlike @IsIn()',
  path: 'classes.test/entities/enum-object-classes.ts#ObjectsAsEnums',
  keys: {
    warnings: [
      [],
      ['tuple', 'frozen', 'copied'].map(
        name =>
          `[ts-class-to-openapi] ObjectsAsEnums.${name}: @IsEnum() has a ` +
          'value that is not a constant that can be read from the source, so ' +
          '"enum" is omitted'
      ),
    ],
  },
}

const TYPE_ARGUMENT = '2.1.0: type arguments with a repeated class name'

const PAGE_USER =
  'classes.test/entities/generic-args-classes.ts#PaginatedResponse' +
  '.result.schema.properties.rows.items'

const text = (limits: object): object => ({
  type: 'string',
  description: '<undefined>',
  ...limits,
})

/**
 * `generic-calls.mts` asks for the `UserEntity` of the examples. It had the one
 * of `generic-args-classes.ts`, which is the first class with that name.
 */
const pageOfUsers = (
  [
    {
      path: PAGE_USER,
      keys: {
        required: [
          ['id', 'name', 'email', 'createdAt'],
          [
            'id',
            'name',
            'lastName',
            'age',
            'email',
            'password',
            'pictures',
            'createdAt',
            'updatedAt',
            'role',
          ],
        ],
      },
    },
    {
      path: `${PAGE_USER}.properties`,
      keys: {
        lastName: [MISSING, text({ minLength: 2, maxLength: 65 })],
        age: [
          MISSING,
          {
            type: 'integer',
            format: 'int32',
            description: '<undefined>',
            exclusiveMinimum: 0,
            minimum: 1,
            maximum: 130,
          },
        ],
        password: [MISSING, text({ minLength: 8, maxLength: 60 })],
        pictures: [
          MISSING,
          {
            type: 'array',
            items: { type: 'string', format: 'binary' },
            description: '<undefined>',
            minItems: 1,
          },
        ],
        updatedAt: [
          MISSING,
          {
            type: 'string',
            format: 'date-time',
            description: '<undefined>',
          },
        ],
        role: [
          MISSING,
          {
            type: 'object',
            properties: {
              id: {
                type: 'integer',
                format: 'int32',
                description: '<undefined>',
                exclusiveMinimum: 0,
              },
              name: text({ minLength: 1, maxLength: 65 }),
            },
            required: ['id', 'name'],
            description: '<undefined>',
          },
        ],
      },
    },
    {
      path: `${PAGE_USER}.properties.id`,
      keys: {
        type: ['number', 'integer'],
        format: ['integer', 'int32'],
        exclusiveMinimum: [MISSING, 0],
        minimum: [MISSING, 1],
      },
    },
    {
      path: `${PAGE_USER}.properties.name`,
      keys: { minLength: [MISSING, 2], maxLength: [MISSING, 65] },
    },
    {
      path: `${PAGE_USER}.properties.email`,
      keys: { format: [MISSING, 'email'] },
    },
  ] satisfies Pick<IntendedChange, 'path' | 'keys'>[]
).map((change): IntendedChange => ({
  ...change,
  item: TYPE_ARGUMENT,
  reason: 'Entity is the UserEntity that the code of the call imports',
}))

const CIRCULAR_REFERENCE = '2.1.0: circular references'

const refTo = (name: string): string => `#/components/schemas/${name}`

/** The class that each property described, by its place in the reference. */
const COPIES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'classes.test/entities/circular-reference-classes.ts#ClassA': {
    'properties.nextRef': 'ClassB',
  },
  'classes.test/entities/circular-reference-classes.ts#ClassB': {
    'properties.nextRef': 'ClassC',
  },
  'classes.test/entities/circular-reference-classes.ts#ClassC': {
    'properties.nextRef': 'ClassA',
  },
  'classes.test/entities/circular-reference-classes.ts#DeepNestedProperClasses':
    {
      'properties.level1': 'Level1',
    },
  'classes.test/entities/circular-reference-classes.ts#Level1': {
    'properties.level2': 'Level2',
  },
  'classes.test/entities/circular-reference-classes.ts#Level2': {
    'properties.level3': 'Level3',
  },
  'classes.test/entities/circular-reference-classes.ts#Level3': {
    'properties.refToRoot': 'DeepNestedProperClasses',
  },
  'classes.test/entities/circular-reference-classes.ts#NestedMetadata': {
    'properties.createdBy': 'SelfReferenceNestedClass',
    'properties.modifiedBy': 'SelfReferenceNestedClass',
  },
  'classes.test/entities/circular-reference-classes.ts#NodeClass': {
    'properties.nodeData': 'NodeDataClass',
  },
  'classes.test/entities/circular-reference-classes.ts#NodeDataClass': {
    'properties.parentNode': 'NodeClass',
  },
  'classes.test/entities/circular-reference-classes.ts#SelfReferenceNestedClass':
    {
      'properties.metadata': 'NestedMetadata',
    },
  'classes.test/entities/complex-circular-dependencies.ts#Category': {
    'properties.posts.items': 'Post',
  },
  'classes.test/entities/complex-circular-dependencies.ts#Comment': {
    'properties.author': 'User',
    'properties.post': 'Post',
  },
  'classes.test/entities/complex-circular-dependencies.ts#Group': {
    'properties.members.items': 'User',
    'properties.admin': 'User',
  },
  'classes.test/entities/complex-circular-dependencies.ts#Post': {
    'properties.author': 'User',
    'properties.comments.items': 'Comment',
    'properties.categories.items': 'Category',
  },
  'classes.test/entities/complex-circular-dependencies.ts#Profile': {
    'properties.user': 'User',
  },
  'classes.test/entities/complex-circular-dependencies.ts#User': {
    'properties.posts.items': 'Post',
    'properties.comments.items': 'Comment',
    'properties.profile': 'Profile',
    'properties.primaryGroup': 'Group',
  },
  'classes.test/entities/evaluation/baePaginatedResponse-classes.ts#paginatedModule#UserReference':
    {
      'properties.rows.items': 'UserReference',
    },
  'classes.test/entities/schema-validation-classes.ts#CircularA': {
    'properties.b': 'CircularB',
  },
  'classes.test/entities/schema-validation-classes.ts#CircularB': {
    'properties.a': 'CircularA',
  },
  'classes.test/entities/schema-validation-classes.ts#Level1': {
    'properties.level2': 'Level2',
  },
  'byFilePath.test/entities/circular-reference-classes.ts#Level1': {
    'properties.level2': 'Level2',
  },
  'byFilePath.test/entities/generic-circular-classes.ts#SelfReferencingGenericClass':
    {
      'properties.value': 'SelfReferencingGenericClass',
    },
}

const copiedClasses = Object.entries(COPIES).flatMap(([place, copies]) =>
  Object.entries(copies).map(([path, name]): IntendedChange => ({
    item: CIRCULAR_REFERENCE,
    reason: 'It refers to a class that contains itself, instead of copying it',
    path: `${place}.result.schema.${path}`,
    keys: {
      type: ['object', MISSING],
      properties: [ANY, MISSING],
      required: [ANY, MISSING],
      $ref: [MISSING, refTo(name)],
    },
  }))
)

/** `circular-references.test.ts` checks what is inside `schemas`. */
const referencedClasses = [
  'classes.test/entities/circular-reference-classes.ts#ClassA',
  'classes.test/entities/circular-reference-classes.ts#ClassB',
  'classes.test/entities/circular-reference-classes.ts#ClassC',
  'classes.test/entities/circular-reference-classes.ts#DeepNestedProperClasses',
  'classes.test/entities/circular-reference-classes.ts#Level1',
  'classes.test/entities/circular-reference-classes.ts#Level2',
  'classes.test/entities/circular-reference-classes.ts#Level3',
  'classes.test/entities/circular-reference-classes.ts#NestedMetadata',
  'classes.test/entities/circular-reference-classes.ts#NodeClass',
  'classes.test/entities/circular-reference-classes.ts#NodeDataClass',
  'classes.test/entities/circular-reference-classes.ts#SelfReferenceNestedClass',
  'classes.test/entities/circular-reference-classes.ts#SelfReferencingGenericClass',
  'classes.test/entities/complex-circular-dependencies.ts#Category',
  'classes.test/entities/complex-circular-dependencies.ts#Comment',
  'classes.test/entities/complex-circular-dependencies.ts#Group',
  'classes.test/entities/complex-circular-dependencies.ts#Post',
  'classes.test/entities/complex-circular-dependencies.ts#Profile',
  'classes.test/entities/complex-circular-dependencies.ts#User',
  'classes.test/entities/generic-circular-classes.ts#SelfReferencingGenericClass',
  'classes.test/entities/schema-validation-classes.ts#CircularA',
  'classes.test/entities/schema-validation-classes.ts#CircularB',
  'classes.test/entities/schema-validation-classes.ts#Level1',
  'byFilePath.test/entities/generic-circular-classes.ts#GenericContainer',
  'byFilePath.test/entities/circular-reference-classes.ts#Level1',
  'byFilePath.test/entities/circular-reference-classes.ts#SelfReferencingGenericClass',
  'byFilePath.test/entities/generic-circular-classes.ts#SelfReferencingGenericClass',
].map((place): IntendedChange => ({
  item: CIRCULAR_REFERENCE,
  reason: 'It refers to classes that nothing returned',
  path: `${place}.result`,
  keys: { schemas: [MISSING, ANY] },
}))

/** `related`, which a parent class declares, by the place of the subclass. */
const inheritedReferences = (
  [
    [
      'classes.test/entities/circular-reference-classes.ts#SelfReferencingGenericClass',
      'SelfReferencingGenericClass',
      'GenericContainer',
    ],
    [
      'classes.test/entities/generic-circular-classes.ts#SelfReferencingGenericClass',
      'SelfReferencingGenericClass',
      'GenericContainer',
    ],
    [
      'byFilePath.test/entities/generic-circular-classes.ts#GenericContainer',
      'GenericContainer',
      'BaseContainerOfT',
    ],
    [
      'byFilePath.test/entities/circular-reference-classes.ts#SelfReferencingGenericClass',
      'SelfReferencingGenericClass',
      'GenericContainer',
    ],
    [
      'byFilePath.test/entities/generic-circular-classes.ts#SelfReferencingGenericClass',
      'SelfReferencingGenericClass',
      'BaseContainerOfSelfReferencingGenericClass',
    ],
  ] as const
).map(([place, before, now]): IntendedChange => ({
  item: CIRCULAR_REFERENCE,
  reason: 'It has the type that the parent declares, not the subclass',
  path: `${place}.result.schema.properties.related`,
  keys: { $ref: [refTo(before), refTo(now)] },
}))

export const intendedChanges: readonly IntendedChange[] = [
  isNumber,
  isPositive,
  ...isPositiveWithMin,
  ...matches,
  ...unions,
  ...objects,
  ...redeclared,
  ...binaries,
  unreadableEnums,
  ...pageOfUsers,
  ...copiedClasses,
  ...referencedClasses,
  ...inheritedReferences,
]
