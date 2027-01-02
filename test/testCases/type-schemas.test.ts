import { test, describe } from 'node:test'
import assert from 'node:assert'
import { runInProject } from '../helpers.js'
import { schemaOf } from '../schema-of.js'
import {
  ArrayTypes,
  BinaryTypes,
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
      envelope: {
        ...objectWith({ data: item }, ['data']),
        type: ['object', 'null'],
      },
    })
    assert.deepStrictEqual(strict, loose)
  })

  test('should keep the null of a type argument without strictNullChecks', () => {
    const code = `
      class Item { id: number }
      class Wrap<T> { data: T }
      class WithDefault<T = Item | null> { data: T }
      class NextDefault<A, B = A | null> { data: B }
      type Maybe<T> = T | null
      type WrapOfMaybe<T> = Wrap<T | null>
      interface Box<T> { data: T }
      type Inline<T> = { data: T }
      interface Outer<A> {
        only: Wrap<A>
        maybe: Wrap<A | null>
        list: Wrap<A>[]
        byName: { [key: string]: A }
      }
      class Generic<T> { outer: Outer<T>; box: Box<T | null> }
      export class Arguments {
        wrap: Wrap<string | null>
        byDefault: WithDefault
        nextDefault: NextDefault<string>
        alias: WrapOfMaybe<string>
        maybe: Maybe<WrapOfMaybe<string>>
        box: Box<string | null>
        inline: Inline<string | null>
        outer: Outer<string>
        nullableOuter: Outer<string | null>
        generic: Generic<Item>
      }`
    const [loose, strict] = [false, true].map(
      strict =>
        runInProject(
          {
            'tsconfig.json': JSON.stringify({ compilerOptions: { strict } }),
            'arguments.ts': code,
          },
          'print(transform(class Arguments {}).schema.properties)'
        )[0]
    )
    const item = objectWith({ id: NUMBER }, ['id'])
    const nullableItem = { ...item, type: ['object', 'null'] }
    const boxOf = (data: object): object => objectWith({ data }, ['data'])
    const outerOf = (only: object, maybe: object): object =>
      objectWith(
        {
          only: boxOf(only),
          maybe: boxOf(maybe),
          list: arrayOf(boxOf(only)),
          byName: recordOf(only),
        },
        ['only', 'maybe', 'list', 'byName']
      )

    assert.deepStrictEqual(loose, {
      wrap: boxOf(nullable),
      byDefault: boxOf(nullableItem),
      nextDefault: boxOf(nullable),
      alias: boxOf(nullable),
      maybe: { ...boxOf(nullable), type: ['object', 'null'] },
      box: boxOf(nullable),
      inline: boxOf(nullable),
      outer: outerOf(STRING, nullable),
      nullableOuter: outerOf(nullable, nullable),
      generic: objectWith(
        { outer: outerOf(item, nullableItem), box: boxOf(nullableItem) },
        ['outer', 'box']
      ),
    })
    assert.deepStrictEqual(strict, loose)
  })
})

describe('Unions with an object', () => {
  const MODELS = `
    class User { id: number }
    class Order { total: number }
    type Maybe<T> = T | null
    type Or<A, B> = A | B
    class Holder<T> { value: T | Order }
    interface Shape<T> {
      value: Order | T
      list: (T | Order)[]
      page: Holder<T | string>
      flag: boolean | string | T
    }
    class Loop { next: Loop | User | null; other: User | Loop | null }
    const IsArray = (): any => () => {}
    const IsString = (): any => () => {}
    export class Uses {
      user: User | Order
      order: Order | User
      nullable: null | Order | User
      text: string | User
      literals: 'a' | 'b' | User
      primitives: number | string | null
      list: (Order | User)[]
      record: Record<string, Order | User>
      inline: { value: Order | User }
      @IsArray() isList: string | string[]
      @IsString() isText: User | string
      alias: Or<User, string>
      otherAlias: Or<Order, User>
      maybe: Maybe<Order | User>
      holder: Holder<User>
      shape: Shape<User>
      loop: Loop
    }`

  for (const strict of [true, false]) {
    test(`should only have the first type, strict: ${strict}`, () => {
      const [{ schema, schemas }] = runInProject(
        {
          'tsconfig.json': JSON.stringify({ compilerOptions: { strict } }),
          'models.ts': MODELS,
        },
        'print(transform(class Uses {}))'
      )
      const user = objectWith({ id: NUMBER }, ['id'])
      const order = objectWith({ total: NUMBER }, ['total'])
      const valueOf = (value: object): object =>
        objectWith({ value }, ['value'])
      const shape = {
        value: order,
        list: arrayOf(user),
        page: valueOf(user),
        flag: { type: 'boolean' },
      }
      const reference = { $ref: '#/components/schemas/Loop' }
      const nullable = (schema: object): object => ({
        ...schema,
        type: ['object', 'null'],
      })

      assert.deepStrictEqual(schema.properties, {
        user,
        order,
        nullable: nullable(order),
        text: STRING,
        literals: { type: 'string', enum: ['a', 'b'] },
        primitives: { type: ['number', 'string', 'null'], format: 'integer' },
        list: arrayOf(order),
        record: recordOf(order),
        inline: valueOf(order),
        isList: arrayOf(STRING),
        isText: STRING,
        alias: user,
        otherAlias: order,
        maybe: nullable(order),
        holder: valueOf(user),
        shape: objectWith(shape, Object.keys(shape)),
        loop: reference,
      })
      assert.deepStrictEqual(schemas, {
        Loop: objectWith(
          {
            next: { anyOf: [reference, { type: 'null' }] },
            other: nullable(user),
          },
          ['next', 'other']
        ),
      })
    })
  }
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
      textOrUser: STRING,
      textOrList: STRING,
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

describe('Binary types', () => {
  test('should have their format at every place', () => {
    const binary = { type: 'string', format: 'binary' }
    const nullable = { type: ['string', 'null'], format: 'binary' }

    assert.deepStrictEqual(schemaOf(BinaryTypes).properties, {
      buffer: binary,
      bytes: binary,
      ofArrayBuffer: binary,
      buffers: arrayOf(binary),
      bytesArray: arrayOf(binary),
      nullable,
      nullableList: { type: ['array', 'null'], items: binary },
      optional: binary,
      file: binary,
    })
  })
})

describe('Types that few classes have', () => {
  /** In a project of their own, because TypeScript does not accept them all. */
  const describeTypes = (code: string): Record<string, object> =>
    runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "strict": true, "types": [], "target": "esnext" } }',
        'sample.ts': `${code}
          export class User { id: number; name: string }`,
      },
      'print(transform(class Sample {}).schema.properties)'
    )[0]

  test('should describe bigint', () => {
    const BIGINT = { type: 'integer', format: 'int64' }

    assert.deepStrictEqual(
      describeTypes(`export class Sample {
        id: bigint
        boxed: BigInt
        literal: 10n
        inferred = 10n
        nullable: bigint | null
        list: bigint[]
        items = [10n]
      }`),
      {
        id: BIGINT,
        boxed: BIGINT,
        literal: BIGINT,
        inferred: BIGINT,
        nullable: { ...BIGINT, type: ['integer', 'null'] },
        list: arrayOf({ type: 'integer' }),
        items: arrayOf({ type: 'integer' }),
      }
    )
  })

  test('should describe the ones that TypeScript works out', () => {
    assert.deepStrictEqual(
      describeTypes(`
        enum Color { Red = 'red', Blue = 'blue' }
        const LIST = ['a']
        export class Sample {
          member: User['name']
          key: keyof User
          value: typeof LIST
          template: \`user-\${string}\`
          unique: unique symbol
          enumerated: (Color)
          negative: -5
          no: false
          nothing: null
        }`),
      {
        member: STRING,
        key: { type: 'string', enum: ['id', 'name'] },
        value: arrayOf(STRING),
        template: STRING,
        unique: STRING,
        enumerated: { type: 'string', enum: ['red', 'blue'] },
        negative: { type: 'number', enum: [-5] },
        no: { type: 'boolean', enum: [false] },
        nothing: { type: 'null' },
      }
    )
  })

  test('should accept anything if there is nothing to say', () => {
    const { anything, list, ...others } = describeTypes(`
      export class Sample {
        anything: object
        list: Array
        call: () => void
        missing: Missing
        impossible: never
        empty: {}
        none: undefined
      }`)

    const ANY = { type: 'object', additionalProperties: true }
    assert.deepStrictEqual([anything, list], [ANY, ANY])
    for (const schema of Object.values(others)) {
      assert.deepStrictEqual(schema, GENERIC)
    }
  })

  test('should describe the classes of a namespace', () => {
    const { one, several, tree } = describeTypes(`
      import * as models from './sample'
      class Tree<T> { value: T; children: Tree<T>[] }
      export class Sample {
        one: models.User
        several: models.User[]
        tree: Tree<models.User>
      }`)

    assert.deepStrictEqual(one, USER)
    assert.deepStrictEqual(several, arrayOf(USER))
    assert.deepStrictEqual(tree, { $ref: '#/components/schemas/TreeOfUser' })
  })

  test('should only expand the aliases that the project defines', () => {
    const { lists, ...others } = describeTypes(`
      type Dated<T> = Partial<T> & { at: Date }
      type Both<T> = Partial<T> & Promise<T>
      type Texts<T> = Promise<(T | string)[]>
      export class Sample {
        lists: Both<User>[]
        dated: Dated<User> | null
        texts: Texts<User>
        missing: Missing<User>
      }`) as Record<string, any>

    assert.deepStrictEqual(lists, arrayOf(USER))
    for (const { properties, additionalProperties } of Object.values(others)) {
      assert.deepStrictEqual([properties, additionalProperties], [{}, true])
    }
  })

  test('should not have the names that are a symbol', () => {
    const { named } = describeTypes(`
      interface Named { [Symbol.toStringTag]: string; id: number; run(): void }
      export class Sample { named: Named }`)

    assert.deepStrictEqual(named, objectWith({ id: NUMBER }, ['id']))
  })

  test('should accept any text next to the known ones', () => {
    const { size, spread, all } = describeTypes(`
      type Pair = [number, boolean]
      export class Sample {
        size: 'small' | (string & {})
        spread: [string, ...Pair]
        all: any | string | null
      }`) as any

    assert.strictEqual(size.type, 'string')
    assert.strictEqual(spread.prefixItems.length, 3)
    assert.deepStrictEqual(all, {
      type: ['object', 'null'],
      additionalProperties: true,
    })
  })

  test('should refer to a circular class of nothing', () => {
    const { tree, empty } = describeTypes(`
      class Tree<T> { value: T; children: Tree<T>[] }
      export class Sample { tree: Tree<null>; empty: Tree<null | undefined> }`)

    const PREFIX = '#/components/schemas'
    assert.deepStrictEqual(tree, { $ref: `${PREFIX}/TreeOfNull` })
    assert.deepStrictEqual(empty, { $ref: `${PREFIX}/TreeOfNullOrUndefined` })
  })

  test('should have the text of its comment', () => {
    const properties = describeTypes(`
      export class Sample {
        /** @deprecated */ tagged: string
        /** */ blank: string
        /** See {@link User#name} or {@link https://a.b the page} */ linked: string
        /** Nothing in {@link} */ empty: string
      }`) as Record<string, any>

    assert.deepStrictEqual(properties.tagged, STRING)
    assert.deepStrictEqual(properties.blank, STRING)
    assert.strictEqual(
      properties.linked.description,
      'See {@link User#name} or {@link https://a.b the page}'
    )
    assert.match(properties.empty.description, /^Nothing in \{@link/)
  })

  test('should end a class that grows with an alias', () => {
    const { one, two } = describeTypes(`
      type Box<T> = { value: T }
      class Grow<T> { value: T; next: Grow<Box<T>> | null }
      export class Sample { one: Grow<string>; two: Grow<Box<User>> }`) as any

    assert.deepStrictEqual(one.properties.value, STRING)
    assert.deepStrictEqual(two.properties.value.properties.value, USER)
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
      json: STRING,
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
      only: users,
      onlyList: arrayOf(users),
      optional: users,
      nullable: nullable(users),
      orNothing: users,
      orNumber: users,
      byName: recordOf(users),
      pair: pairOf(users, NUMBER),
      matrix: arrayOf(arrayOf(users)),
      inline: objectWith({ value: users }, ['value']),
      envelope: nullable(envelopeOf(users)),
    })

    assert.deepStrictEqual(schemaOf(SlotsOfTexts).properties, {
      only: texts,
      onlyList: arrayOf(texts),
      optional: texts,
      nullable: nullable(texts),
      orNothing: texts,
      orNumber: texts,
      byName: recordOf(texts),
      pair: pairOf(texts, NUMBER),
      matrix: arrayOf(arrayOf(texts)),
      inline: objectWith({ value: texts }, ['value']),
      envelope: nullable(envelopeOf(texts)),
    })
  })

  test('should keep a union that is the type argument', () => {
    const text = nullable(STRING)
    const { only, onlyList, optional, byName, orNothing, pair } =
      schemaOf(SlotsOfUnion).properties
    assert.deepStrictEqual(only, text)
    assert.deepStrictEqual(onlyList, arrayOf(text))
    assert.deepStrictEqual(optional, text)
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

  test('should be their argument only if they are not of the project', () => {
    assert.deepStrictEqual(schemaOf(GenericProperties).properties, {
      omitted: USER,
      partials: arrayOf(USER),
      partialArray: { type: 'object' },
      users: USER,
      envelope: envelopeOf(USER),
      envelopes: arrayOf(envelopeOf(USER)),
      envelopeArray: arrayOf(envelopeOf(USER)),
      ofText: envelopeOf(STRING),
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
      picked: GENERIC,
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
      nested: nullable(envelopeOf(envelopeOf(STRING))),
    })
  })
})
