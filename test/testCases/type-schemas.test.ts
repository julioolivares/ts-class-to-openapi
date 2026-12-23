import { test, describe } from 'node:test'
import assert from 'node:assert'
import { runInProject } from '../helpers.js'
import { schemaOf } from '../schema-of.js'
import {
  ArrayTypes,
  EnumMembers,
  GenericProperties,
  InferredGenerics,
  InferredTypes,
  LiteralAndUnionTypes,
  NestedGenerics,
  NullableTypes,
  ObjectTypes,
  RecordTypes,
  RecursiveTypes,
  SlotsOfTexts,
  SlotsOfUnion,
  SlotsOfUsers,
  UnknownTypes,
} from '../entities/type-classes.js'

const STRING = { type: 'string' }
const NUMBER = { type: 'number', format: 'integer' }
const BOOLEAN = { type: 'boolean' }
const GENERIC = { type: 'object', properties: {}, additionalProperties: true }
const SIZE = { type: 'string', enum: ['small', 'medium', 'large'] }

const arrayOf = (items: object): object => ({ type: 'array', items })
const objectWith = (properties: object, required: string[]): object => ({
  type: 'object',
  properties,
  required,
})
const recordOf = (additionalProperties: object | boolean): object => ({
  type: 'object',
  properties: {},
  additionalProperties,
})

const USER = objectWith({ id: NUMBER, name: STRING }, ['id', 'name'])
const NULLABLE_USER = { ...USER, type: ['object', 'null'] }
const POINT = objectWith(
  {
    x: { ...NUMBER, description: 'Distance to the left side' },
    y: NUMBER,
    label: { type: ['string', 'null'] },
  },
  ['x', 'label']
)

describe('Properties without a type annotation', () => {
  test('should have the inferred type', () => {
    const { properties } = schemaOf(InferredTypes)
    // The checker does not keep the order of the values of a union
    properties.size.enum.sort()

    assert.deepStrictEqual(properties, {
      text: STRING,
      flag: BOOLEAN,
      date: { type: 'string', format: 'date-time' },
      constant: { type: 'string', enum: ['fixed'] },
      tags: arrayOf(STRING),
      nums: arrayOf({ type: 'number' }),
      user: USER,
      users: arrayOf(USER),
      options: objectWith({ page: NUMBER, sort: STRING }, ['page', 'sort']),
      size: { type: 'string', enum: ['large', 'medium', 'small'] },
      color: { type: 'string', enum: ['red', 'blue'] },
      pages: GENERIC,
    })
  })
})

describe('Types with null', () => {
  const nullable = { type: ['string', 'null'] }
  const reference = {
    anyOf: [{ $ref: '#/components/schemas/NullableTypes' }, { type: 'null' }],
  }

  test('should keep null and ignore undefined', () => {
    assert.deepStrictEqual(schemaOf(NullableTypes).properties, {
      text: nullable,
      textOrNothing: nullable,
      optional: nullable,
      notNull: STRING,
      date: { type: ['string', 'null'], format: 'date-time' },
      color: { type: ['string', 'null'], enum: ['red', 'blue', null] },
      size: { type: ['string', 'null'], enum: ['small', 'large', null] },
      list: { type: ['array', 'null'], items: STRING },
      listOfNullable: arrayOf(nullable),
      user: NULLABLE_USER,
      users: { type: ['array', 'null'], items: USER },
      self: reference,
      selves: arrayOf(reference),
      point: {
        type: ['object', 'null'],
        properties: { x: NUMBER },
        required: ['x'],
      },
      nothing: { type: 'null' },
    })
  })

  test('should not change what is required', () => {
    const { properties, required } = schemaOf(NullableTypes)
    assert.deepStrictEqual(
      required,
      Object.keys(properties).filter(name => name !== 'optional')
    )
  })

  test('should keep null without strictNullChecks', () => {
    const [properties] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": false } }',
        'loose.ts': `export class Loose {
          text: string | null
          list: (string | null)[]
        }`,
      },
      'print(transform(class Loose {}).schema.properties)'
    )
    assert.deepStrictEqual(properties, {
      text: nullable,
      list: arrayOf(nullable),
    })
  })

  test('should keep the null of an alias without strictNullChecks', () => {
    const code = `
      class Item { id: number }
      enum Color { RED = 'red' }
      type MaybeItem = Item | null
      type MaybeColor = Color | null
      type Maybe<T> = T | null
      interface Box<T> {
        value: T
        maybe: T | null
        alias: Maybe<T>
        list: (T | null)[]
        byName: Record<string, T | null>
        pair: [T | null, T]
      }
      type Flags = { [K in keyof Box<string>]: boolean }
      class Envelope<T> { data: T }
      export class Aliases {
        item: MaybeItem
        items: MaybeItem[]
        color: MaybeColor
        generic: Maybe<Item>
        box: Box<string>
        flags: Flags
        notNull: Item | undefined
        envelope: Envelope<Item> | null
      }`
    const [loose, strict] = [false, true].map(
      strict =>
        runInProject(
          {
            'tsconfig.json': JSON.stringify({ compilerOptions: { strict } }),
            'aliases.ts': code,
          },
          'print(transform(class Aliases {}).schema.properties)'
        )[0]
    )
    const item = objectWith({ id: NUMBER }, ['id'])
    const nullableItem = { ...item, type: ['object', 'null'] }

    assert.deepStrictEqual(loose, {
      item: nullableItem,
      items: arrayOf(nullableItem),
      color: { type: ['string', 'null'], enum: ['red', null] },
      generic: nullableItem,
      box: objectWith(
        {
          value: STRING,
          maybe: nullable,
          alias: nullable,
          list: arrayOf(nullable),
          byName: recordOf(nullable),
          pair: {
            type: 'array',
            prefixItems: [nullable, STRING],
            minItems: 2,
            maxItems: 2,
          },
        },
        ['value', 'maybe', 'alias', 'list', 'byName', 'pair']
      ),
      flags: objectWith(
        Object.fromEntries(
          ['value', 'maybe', 'alias', 'list', 'byName', 'pair'].map(name => [
            name,
            BOOLEAN,
          ])
        ),
        ['value', 'maybe', 'alias', 'list', 'byName', 'pair']
      ),
      notNull: item,
      // Its properties have always been any object without strictNullChecks
      envelope: {
        ...objectWith({ data: GENERIC }, ['data']),
        type: ['object', 'null'],
      },
    })
    // The rest does not depend on it
    assert.deepStrictEqual(strict, {
      ...loose,
      envelope: {
        ...objectWith({ data: item }, ['data']),
        type: ['object', 'null'],
      },
    })
  })
})

describe('Literals and unions', () => {
  test('should have all their types and values', () => {
    assert.deepStrictEqual(schemaOf(LiteralAndUnionTypes).properties, {
      literal: { type: 'string', enum: ['only'] },
      size: SIZE,
      numbers: { type: 'number', enum: [1, 2] },
      yes: { type: 'boolean', enum: [true] },
      mixed: { type: ['string', 'number'], enum: ['auto', 10] },
      textOrNumber: { type: ['string', 'number'], format: 'integer' },
      numberOrAuto: { anyOf: [NUMBER, { type: 'string', enum: ['auto'] }] },
      anyText: STRING,
      textOrUser: { anyOf: [STRING, USER] },
      textOrList: { anyOf: [STRING, arrayOf(STRING)] },
      nullableUnion: { type: ['string', 'number', 'null'], format: 'integer' },
      sizes: arrayOf(SIZE),
      nullableSizes: {
        type: ['array', 'null'],
        items: {
          type: ['string', 'null'],
          enum: ['small', 'medium', 'large', null],
        },
      },
      mixedList: arrayOf({ type: ['string', 'number'] }),
    })
  })
})

describe('Members of an enum', () => {
  test('should have their value, whatever their name is', () => {
    assert.deepStrictEqual(schemaOf(EnumMembers).properties, {
      one: { type: 'number', enum: [0] },
      several: { type: 'number', enum: [1, 2] },
      nullable: { type: ['number', 'null'], enum: [0, null] },
      list: arrayOf({ type: 'number', enum: [1] }),
      text: { type: 'string', enum: ['date'] },
    })
  })
})

describe('Objects that are not classes', () => {
  test('should describe interfaces, aliases and inline objects', () => {
    const inline = objectWith({ a: STRING }, ['a'])

    assert.deepStrictEqual(schemaOf(ObjectTypes).properties, {
      point: POINT,
      box: objectWith({ corner: POINT, size: SIZE }, ['corner', 'size']),
      // The method is not a property
      extended: objectWith({ names: arrayOf(STRING), id: NUMBER }, [
        'names',
        'id',
      ]),
      owner: objectWith({ user: USER }, ['user']),
      inline: objectWith({ a: STRING, b: objectWith({ c: BOOLEAN }, ['c']) }, [
        'a',
      ]),
      points: arrayOf(POINT),
      inlines: arrayOf(inline),
    })
  })

  test('should describe the values of a Record', () => {
    assert.deepStrictEqual(schemaOf(RecordTypes).properties, {
      texts: recordOf(STRING),
      anything: recordOf(true),
      points: recordOf(POINT),
      lists: recordOf(arrayOf(STRING)),
      users: recordOf(NULLABLE_USER),
      known: objectWith({ a: NUMBER, b: NUMBER }, ['a', 'b']),
      bySize: objectWith({ small: BOOLEAN, medium: BOOLEAN, large: BOOLEAN }, [
        'small',
        'medium',
        'large',
      ]),
      byColor: objectWith({ red: STRING, blue: STRING }, ['red', 'blue']),
      indexed: recordOf(SIZE),
      list: arrayOf(recordOf(STRING)),
    })
  })

  test('should end a type that contains itself with any object', () => {
    assert.deepStrictEqual(schemaOf(RecursiveTypes).properties, {
      node: objectWith(
        {
          name: STRING,
          parent: { ...GENERIC, type: ['object', 'null'] },
          children: arrayOf(GENERIC),
          byName: recordOf(GENERIC),
        },
        ['name', 'parent', 'children', 'byName']
      ),
      json: { anyOf: [STRING, NUMBER, arrayOf(GENERIC), recordOf(GENERIC)] },
    })
  })

  test('should limit interfaces that refer to each other', () => {
    const names = Array.from({ length: 12 }, (_, index) => `Part${index}`)
    const properties = names.map(name => `to${name}: ${name}`).join('; ')
    const [size, warnings] = runInProject(
      {
        'tsconfig.json': '{}',
        'graph.ts': `
          ${names.map(name => `interface ${name} { ${properties} }`).join('\n')}
          export class Graph { start: Part0 }`,
      },
      `const warnings = []
       console.warn = text => warnings.push(text)
       print(JSON.stringify(transform(class Graph {}).schema).length)
       print(warnings)`
    )
    assert.ok(size < 5_000_000)
    assert.strictEqual(warnings.length, 1)
    assert.match(warnings[0], /Graph: it has more than 2000 nested objects/)
  })

  test('should not expand the types of libraries', () => {
    const { nullableMap, maps, ...others } = schemaOf(UnknownTypes).properties
    for (const [name, schema] of Object.entries(others)) {
      assert.deepStrictEqual(schema, GENERIC, name)
    }
    assert.deepStrictEqual(nullableMap, {
      ...GENERIC,
      type: ['object', 'null'],
    })
    assert.deepStrictEqual(maps, arrayOf(GENERIC))
  })

  test('should not expand the types of node_modules', () => {
    const [properties] = runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "module": "nodenext", "strict": true } }',
        'node_modules/framework/package.json':
          '{ "name": "framework", "version": "1.0.0", "types": "index.d.ts" }',
        'node_modules/framework/index.d.ts': `
          export interface Request { url: string }
          export type Options = { a: string }`,
        'uses-framework.ts': `
          import type { Options, Request } from 'framework'
          export class UsesFramework {
            request: Request
            requests: Request[]
            options: Options | null
          }`,
      },
      'print(transform(class UsesFramework {}).schema.properties)'
    )
    assert.deepStrictEqual(properties, {
      request: GENERIC,
      requests: arrayOf(GENERIC),
      options: { ...GENERIC, type: ['object', 'null'] },
    })
  })
})

describe('Arrays and tuples', () => {
  test('should describe the elements of every level', () => {
    const tuple = (prefixItems: object[], minItems: number): object => ({
      type: 'array',
      prefixItems,
      minItems,
      maxItems: prefixItems.length,
    })

    assert.deepStrictEqual(schemaOf(ArrayTypes).properties, {
      matrix: arrayOf(arrayOf(STRING)),
      cube: arrayOf(arrayOf(arrayOf(BOOLEAN))),
      users: arrayOf(arrayOf(USER)),
      readonlyList: arrayOf(STRING),
      readonlyArray: arrayOf(POINT),
      pair: tuple([STRING, NUMBER], 2),
      named: tuple([STRING, SIZE], 1),
      rest: {
        type: 'array',
        prefixItems: [STRING],
        items: { type: 'number' },
        minItems: 1,
      },
      pairs: arrayOf(tuple([STRING, USER], 2)),
      readonlyPair: tuple([STRING, BOOLEAN], 2),
      nullablePair: { ...tuple([STRING, STRING], 2), type: ['array', 'null'] },
    })
  })
})

describe('Generic types', () => {
  const envelopeOf = (data: object): Record<string, any> =>
    objectWith({ data, ok: BOOLEAN }, ['data', 'ok'])
  const nullable = (schema: Record<string, any>): object => ({
    ...schema,
    type: [schema.type, 'null'],
  })
  const pairOf = (...prefixItems: object[]): object => ({
    type: 'array',
    prefixItems,
    minItems: 2,
    maxItems: 2,
  })

  test('should keep an array that is the type argument', () => {
    const users = arrayOf(USER)
    const texts = arrayOf(STRING)

    assert.deepStrictEqual(schemaOf(SlotsOfUsers).properties, {
      // These two have always been wrong, and clients may depend on them
      only: USER,
      onlyList: arrayOf(GENERIC),
      optional: users,
      nullable: nullable(users),
      orNothing: users,
      orNumber: { anyOf: [users, NUMBER] },
      byName: recordOf(users),
      pair: pairOf(users, NUMBER),
      matrix: arrayOf(arrayOf(users)),
      inline: objectWith({ value: users }, ['value']),
      envelope: nullable(envelopeOf(users)),
    })

    const { nullable: list, byName, pair } = schemaOf(SlotsOfTexts).properties
    assert.deepStrictEqual(list, nullable(texts))
    assert.deepStrictEqual(byName, recordOf(texts))
    assert.deepStrictEqual(pair, pairOf(texts, NUMBER))
  })

  test('should keep a union that is the type argument', () => {
    const text = nullable(STRING)
    const { byName, orNothing, pair } = schemaOf(SlotsOfUnion).properties
    assert.deepStrictEqual(byName, recordOf(text))
    assert.deepStrictEqual(orNothing, text)
    assert.deepStrictEqual(pair, pairOf(text, NUMBER))
  })

  test('should use the inferred type arguments', () => {
    assert.deepStrictEqual(schemaOf(InferredGenerics).properties, {
      users: envelopeOf(arrayOf(USER)),
      texts: envelopeOf(arrayOf(STRING)),
      nullable: envelopeOf(nullable(STRING)),
    })
  })

  test('should not change when they are the whole property', () => {
    assert.deepStrictEqual(schemaOf(GenericProperties).properties, {
      omitted: USER,
      partials: arrayOf(USER),
      partialArray: { type: 'object' },
      users: USER,
      envelope: USER,
      envelopes: arrayOf(USER),
      envelopeArray: arrayOf(envelopeOf(GENERIC)),
      ofText: envelopeOf(GENERIC),
      aliases: arrayOf(USER),
    })
  })

  test('should not be the class of their argument inside other types', () => {
    assert.deepStrictEqual(schemaOf(NestedGenerics).properties, {
      omitted: nullable(GENERIC),
      orNothing: GENERIC,
      partials: nullable(arrayOf(GENERIC)),
      readonlyPartials: arrayOf(GENERIC),
      matrix: arrayOf(arrayOf(GENERIC)),
      picked: { anyOf: [GENERIC, STRING] },
      byName: recordOf(GENERIC),
      pair: pairOf(GENERIC, GENERIC),
      inline: objectWith({ part: GENERIC, soon: GENERIC }, ['part', 'soon']),
      users: nullable(GENERIC),
      map: nullable(GENERIC),
      envelope: nullable(envelopeOf(USER)),
      ofText: envelopeOf(STRING),
      envelopes: objectWith({ list: arrayOf(envelopeOf(arrayOf(USER))) }, [
        'list',
      ]),
      nested: nullable(envelopeOf(GENERIC)),
    })
  })
})
