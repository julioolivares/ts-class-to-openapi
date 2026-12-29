import { test, describe } from 'node:test'
import assert from 'node:assert'
import { transform } from '../../src/index.js'
import { runInProject } from '../helpers.js'
import { schemaOf } from '../schema-of.js'
import * as classes from '../entities/generic-property-classes.js'
import {
  HasGrowing,
  HasOuter,
  HasOwnWrapper,
  HasSwapped,
  HasTree,
  HasWrappers,
  InnerOrder,
  NotOfTheProject,
  OuterOfUser,
  Outer,
} from '../entities/generic-property-classes.js'

const STRING = { type: 'string' }
const NUMBER = { type: 'number', format: 'integer' }
const BOOLEAN = { type: 'boolean' }
const GENERIC = { type: 'object', properties: {}, additionalProperties: true }

const arrayOf = (items: object): object => ({ type: 'array', items })
const objectWith = (
  properties: Record<string, object>,
  required = Object.keys(properties)
): Record<string, any> => ({ type: 'object', properties, required })
const wrapperOf = (data: object): Record<string, any> => objectWith({ data })

const nullable = (schema: Record<string, any>): Record<string, any> => ({
  ...schema,
  type: [schema.type, 'null'],
})
const recordOf = (additionalProperties: object): object => ({
  type: 'object',
  properties: {},
  additionalProperties,
})

const USER = objectWith({ id: NUMBER, name: STRING })
const ORDER = objectWith({ total: NUMBER })

describe('Generic types of the project in a property', () => {
  test('should have their own schema, with their type arguments', () => {
    const wrapper = wrapperOf(USER)
    const { properties, required } = schemaOf(HasWrappers)

    assert.deepStrictEqual(properties, {
      one: wrapper,
      list: arrayOf(wrapper),
      array: arrayOf(wrapper),
      text: wrapperOf(STRING),
      ofList: wrapperOf(arrayOf(USER)),
      couple: objectWith({ first: USER, second: STRING }, ['first']),
      withDefault: objectWith({ first: USER, second: ORDER }, ['first']),
      optional: wrapper,
      nullable: { ...wrapper, type: ['object', 'null'] },
      twice: wrapperOf(wrapper),
      holder: objectWith({ value: USER, list: arrayOf(USER) }),
      listing: objectWith({ rows: arrayOf(USER), wrapped: wrapper }),
      renamed: wrapper,
      rows: arrayOf(USER),
      inferred: wrapper,
    })
    assert.deepStrictEqual(
      required,
      Object.keys(properties).filter(name => name !== 'optional')
    )
    assert.deepStrictEqual(
      properties.one,
      schemaOf(HasOwnWrapper).properties.one
    )
  })

  test('should give their arguments to the ones inside', () => {
    const outerOf = (item: object): object =>
      objectWith(
        { inner: wrapperOf(item), inners: arrayOf(wrapperOf(arrayOf(item))) },
        ['inner']
      )

    assert.deepStrictEqual(schemaOf(OuterOfUser), outerOf(USER))
    assert.deepStrictEqual(schemaOf(HasOuter).properties.outer, outerOf(ORDER))
    assert.deepStrictEqual(
      JSON.parse(
        JSON.stringify(transform(Outer, { typeArguments: [InnerOrder] }).schema)
      ),
      outerOf(ORDER)
    )
  })

  test('should be a reference inside themselves', () => {
    const tree = { $ref: '#/components/schemas/TreeOfString' }
    assert.deepStrictEqual(schemaOf(HasTree).properties.tree, tree)
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(transform(HasTree).schemas)),
      { TreeOfString: objectWith({ value: STRING, children: arrayOf(tree) }) }
    )

    // `Swapped<string, boolean>` has a `Swapped<boolean, string>`
    const { schema, schemas } = transform(HasSwapped)
    const refTo = (name: string): object => ({
      $ref: `#/components/schemas/${name}`,
    })
    const [first, second] = [
      'SwappedOfStringAndBoolean',
      'SwappedOfBooleanAndString',
    ] as const
    assert.deepStrictEqual(schema.properties['start'], {
      ...refTo(first),
      description: undefined,
    })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(schemas)), {
      [first]: objectWith({ a: STRING, other: refTo(second) }, ['a']),
      [second]: objectWith({ a: BOOLEAN, other: refTo(first) }, ['a']),
    })
  })

  test('should stop after a few levels if they never repeat', () => {
    let next: object = GENERIC
    for (const value of [arrayOf(arrayOf(STRING)), arrayOf(STRING), STRING]) {
      next = objectWith({ value, next }, ['value'])
    }
    assert.deepStrictEqual(schemaOf(HasGrowing).properties.start, next)
  })

  test('should limit the ones that refer to each other', () => {
    const names = ['A', 'B', 'C', 'D', 'E']
    const classes = names.map(
      name => `class ${name}<T> {
        value: T
        ${names.map(other => `to${other}?: ${other}<T[]>`).join('\n')}
      }`
    )
    const [size, warnings] = runInProject(
      {
        'tsconfig.json': '{}',
        'graph.ts': `${classes.join('\n')}
          export class Graph { start: A<string> }`,
      },
      `const warnings = []
       console.warn = text => warnings.push(text)
       print(JSON.stringify(transform(class Graph {}).schema).length)
       print(warnings)`
    )
    assert.ok(size < 5_000_000)
    assert.strictEqual(warnings.length, 1)
    assert.match(warnings[0], /more than 2000 nested generic classes/)
  })
})

describe('Generic types that the project does not declare', () => {
  test('should have the schema of their argument', () => {
    const { properties } = schemaOf(NotOfTheProject)
    for (const [name, schema] of Object.entries(properties)) {
      assert.deepStrictEqual(schema, USER, name)
    }
  })

  test('should do the same with the ones of a package or a .d.ts file', () => {
    const [properties] = runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "module": "nodenext", "strict": true } }',
        'node_modules/orm/package.json':
          '{ "name": "orm", "version": "1.0.0", "types": "index.d.ts" }',
        'node_modules/orm/index.d.ts':
          'export declare class Collection<T> { items: T[]; owner: string }',
        'local.d.ts': 'export declare class Local<T> { items: T[] }',
        'models.ts': `
          import type { Collection } from 'orm'
          import type { Local } from './local.js'
          type Renamed<T> = Collection<T>
          class User { id: number }
          export class Uses {
            one: Collection<User>
            list: Collection<User>[]
            local: Local<User>
            renamed: Renamed<User>
          }`,
      },
      'print(transform(class Uses {}).schema.properties)'
    )
    const user = objectWith({ id: NUMBER })
    assert.deepStrictEqual(properties, {
      one: user,
      list: arrayOf(user),
      local: user,
      renamed: user,
    })
  })
})

describe('Aliases of the project over types of TypeScript', () => {
  test('should have the schema of their argument', () => {
    const { properties } = schemaOf(classes.AliasesOfLibraryTypes)
    for (const [name, schema] of Object.entries(properties)) {
      assert.deepStrictEqual(schema, USER, name)
    }
  })

  test('should describe the values of a Record in any order', () => {
    assert.deepStrictEqual(schemaOf(classes.AliasesOfRecord).properties, {
      users: recordOf(USER),
      list: arrayOf(recordOf(USER)),
      groups: objectWith({ a: arrayOf(USER) }),
    })
  })
})

describe('Properties that are only a type parameter', () => {
  const slotOf = (schema: object): object =>
    objectWith(
      {
        only: schema,
        list: arrayOf(schema),
        optional: schema,
        optionalList: arrayOf(schema),
      },
      ['only', 'list']
    )
  const users = arrayOf(USER)

  test('should mean what their argument says', () => {
    const holder = objectWith({ value: STRING, list: arrayOf(STRING) })
    const cases: [cls: new () => object, argument: object][] = [
      [classes.SlotOfUser, USER],
      [classes.SlotOfUsers, users],
      [classes.SlotOfArray, users],
      [classes.SlotOfReadonly, users],
      [classes.SlotOfTexts, arrayOf(STRING)],
      [classes.SlotOfMatrix, arrayOf(users)],
      [classes.SlotOfLevels, users],
      [classes.SlotOfPartLevels, users],
      [classes.SlotOfNullable, nullable(USER)],
      [classes.SlotOfUnion, USER],
      [classes.SlotOfInterface, holder],
      [classes.SlotOfEnum, { ...STRING, enum: ['red'] }],
      [classes.SlotOfLiterals, { ...STRING, enum: ['x', 'y'] }],
      [classes.SlotOfInline, objectWith({ a: STRING })],
      // The same as when they are written in a property next to `null`
      [classes.SlotOfPromise, GENERIC],
      [classes.SlotOfPartial, GENERIC],
    ]
    for (const [cls, argument] of cases) {
      assert.deepStrictEqual(schemaOf(cls), slotOf(argument), cls.name)
    }
  })

  test('should use the defaults that nobody replaces', () => {
    assert.deepStrictEqual(
      schemaOf(classes.SlotOfDefault),
      objectWith({ first: USER, second: users })
    )
    assert.deepStrictEqual(
      schemaOf(classes.SlotOfOwnDefault),
      objectWith({ only: users })
    )
  })

  test('should mean the same in the calls to transform', () => {
    const results = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
        'models.ts': `
          declare function transform(cls: unknown): void
          class User { id: number }
          class OfList<T> { data: T; list: T[] }
          class OfNullable<T> { data: T; list: T[] }
          class WithDefault<A, B = A[]> { data: A; list: B }
          transform(OfList<User[]>)
          transform(OfNullable<User | null>)
          transform(WithDefault<User>)`,
      },
      `for (const cls of [class OfList {}, class OfNullable {}, class WithDefault {}]) {
         print(transform(cls).schema)
       }`
    )
    const user = objectWith({ id: NUMBER })
    assert.deepStrictEqual(results, [
      objectWith({ data: arrayOf(user), list: arrayOf(arrayOf(user)) }),
      objectWith({ data: nullable(user), list: arrayOf(nullable(user)) }),
      objectWith({ data: user, list: arrayOf(user) }),
    ])
  })

  test('should be the class that the code refers to', () => {
    const [renamed, repeated] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "module": "nodenext" } }',
        'a.ts': 'export class Item { first: string }',
        'b.ts': 'export class Item { second: number }',
        'c.ts': `
          import { Item } from './b.js'
          import { Item as Other } from './b.js'
          class Slot<T> { data: T }
          export class Renamed extends Slot<Other> {}
          export class Repeated extends Slot<Item> {}`,
      },
      `for (const cls of [class Renamed {}, class Repeated {}]) {
         print(transform(cls).schema.properties.data)
       }`
    )
    assert.deepStrictEqual(renamed, objectWith({ second: NUMBER }))
    assert.deepStrictEqual(repeated, renamed)
  })

  test('should only work out other types from it in an interface', () => {
    const body = `{
      id: T['id']
      key: keyof T
      copy: { [K in keyof T]: T[K] }
      either: T extends User ? string : number
    }`
    const [properties] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
        'models.ts': `
          class User { id: number; name: string }
          class InClass<T extends User> ${body}
          interface InInterface<T extends User> ${body}
          export class Uses {
            inClass: InClass<User>
            inInterface: InInterface<User>
          }`,
      },
      'print(transform(class Uses {}).schema.properties)'
    )
    // The README says it
    assert.deepStrictEqual(properties, {
      inClass: objectWith({
        id: GENERIC,
        key: GENERIC,
        copy: objectWith({ id: GENERIC, name: GENERIC }),
        either: GENERIC,
      }),
      inInterface: objectWith({
        id: NUMBER,
        key: { ...STRING, enum: ['id', 'name'] },
        copy: objectWith({ id: NUMBER, name: STRING }),
        either: STRING,
      }),
    })
  })
})

/** The types of an ORM, which the project cannot describe. */
const ORM = {
  'node_modules/orm/package.json':
    '{ "name": "orm", "version": "1.0.0", "types": "index.d.ts" }',
  'node_modules/orm/index.d.ts': `
    export declare class Collection<T> { items: T[]; owner: string }
    export type Unwrap<T> = T extends { inner: infer I } ? I : never
    export type Prop<T, K extends keyof T> = T[K]`,
}

describe('Generic types of a package as an alias or an argument', () => {
  test('should have the schema of their argument, whatever they resolve to', () => {
    for (const strict of [true, false]) {
      const [properties] = runInProject(
        {
          ...ORM,
          'tsconfig.json': JSON.stringify({
            compilerOptions: { module: 'nodenext', strict },
          }),
          'models.ts': `
            import type { Prop, Unwrap } from 'orm'
            class Inner { deep: string }
            class Boxed { inner: Inner; k: number }
            export class Uses {
              one: Unwrap<Boxed>
              list: Unwrap<Boxed>[]
              property: Prop<Boxed, 'inner'>
            }`,
        },
        'print(transform(class Uses {}).schema.properties)'
      )
      const boxed = objectWith({
        inner: objectWith({ deep: STRING }),
        k: NUMBER,
      })
      assert.deepStrictEqual(properties, {
        one: boxed,
        list: arrayOf(boxed),
        property: boxed,
      })
    }
  })

  test('should be any object if the property is only the parameter', () => {
    const results = runInProject(
      {
        ...ORM,
        'tsconfig.json': '{ "compilerOptions": { "module": "nodenext" } }',
        'models.ts': `
          import type { Collection } from 'orm'
          class User { id: number }
          class Slot<T> { data: T; list: T[] }
          export class OfCollection extends Slot<Collection<User>> {}
          export class OfCollections extends Slot<Collection<User>[]> {}`,
      },
      `for (const cls of [class OfCollection {}, class OfCollections {}]) {
         print(transform(cls).schema.properties)
       }`
    )
    assert.deepStrictEqual(results, [
      { data: GENERIC, list: arrayOf(GENERIC) },
      { data: arrayOf(GENERIC), list: arrayOf(arrayOf(GENERIC)) },
    ])
  })

  test('should be the primitive that an alias of a package resolves to', () => {
    const results = runInProject(
      {
        ...ORM,
        'tsconfig.json': '{ "compilerOptions": { "module": "nodenext" } }',
        'models.ts': `
          import type { Prop } from 'orm'
          class User { id: number; name: string }
          class Slot<T> { data: T; list: T[] }
          class Middle<A> extends Slot<A> {}
          export class OfNumber extends Slot<Prop<User, 'id'>> {}
          export class OfText extends Middle<Prop<User, 'name'>> {}`,
      },
      `for (const cls of [class OfNumber {}, class OfText {}]) {
         print(transform(cls).schema.properties)
       }`
    )
    assert.deepStrictEqual(results, [
      { data: NUMBER, list: arrayOf({ type: 'number' }) },
      { data: STRING, list: arrayOf(STRING) },
    ])
  })
})

describe('Generic types that contain themselves without an end', () => {
  /** Without its limits, the library would never return. */
  const TIMEOUT = 30_000
  const user = objectWith({ id: NUMBER })
  const describeUses = (code: string, strict: boolean): Record<string, any> =>
    runInProject(
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { strict } }),
        'models.ts': `class User { id: number }\n${code}`,
      },
      `const { schema, schemas } = transform(class Uses {})
       print({ properties: schema.properties, schemas })`,
      TIMEOUT
    )[0]
  const describeAll = (code: string, strict: boolean): Record<string, any> =>
    describeUses(code, strict)['properties']

  test('should end with unions and intersections of their parameter', () => {
    const { properties, schemas } = describeUses(
      `
      class OrNull<T> { value: T; next?: OrNull<T | null> }
      class OrNothing<T> { value: T; next?: OrNothing<T | undefined> }
      class OrText<T> { value: T; next?: OrText<T | string> }
      class And<T> { value: T; next?: And<T & { a: 1 }> }
      class Either<A, B> { value: A; next?: Either<A | B, B> }
      class Swapped<A, B> { value: A; next?: Swapped<B | A, A | B> }
      type Maybe<T> = T | null
      class ByAlias<T> { value: T; next?: ByAlias<Maybe<T>> }
      export class Uses {
        orNull: OrNull<User>
        orNothing: OrNothing<User>
        orText: OrText<User>
        and: And<User>
        either: Either<User, string>
        swapped: Swapped<User, string>
        byAlias: ByAlias<User>
      }`,
      true
    )
    // Once the union has everything, it is always the same type
    const last: Record<string, [name: string, value: object]> = {
      orNull: ['OrNullOfUserOrNull', nullable(user)],
      orNothing: ['OrNothingOfUserOrUndefined', user],
      orText: ['OrTextOfStringOrUser', user],
      and: ['AndOfA1AndUser', GENERIC],
      either: ['EitherOfStringOrUserAndString', user],
      swapped: ['SwappedOfStringOrUserAndStringOrUser', STRING],
      byAlias: ['ByAliasOfUserOrNull', nullable(user)],
    }
    for (const [property, [name, value]] of Object.entries(last)) {
      const next = { $ref: `#/components/schemas/${name}` }
      assert.deepStrictEqual(
        properties[property],
        objectWith({ value: user, next }, ['value'])
      )
      assert.deepStrictEqual(
        schemas[name],
        objectWith({ value, next }, ['value'])
      )
    }
    assert.strictEqual(Object.keys(schemas).length, Object.keys(last).length)
  })

  test('should end in a subclass and with the option', () => {
    const [subclass, option] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
        'models.ts': `
          export class Chain<T> { value: T; next?: Chain<T | null> }
          export class TextChain extends Chain<string> {}`,
      },
      `print(transform(class TextChain {}))
       print(transform(class Chain {}, { typeArguments: [String] }))`,
      TIMEOUT
    )
    const next = { $ref: '#/components/schemas/ChainOfStringOrNull' }
    const text = {
      schema: objectWith({ value: STRING, next }, ['value']),
      schemas: {
        ChainOfStringOrNull: objectWith({ value: nullable(STRING), next }, [
          'value',
        ]),
      },
    }
    assert.deepStrictEqual(subclass, { name: 'TextChain', ...text })
    assert.deepStrictEqual(option, { name: 'Chain', ...text })
  })

  test('should end as soon as an interface means the same as its container', () => {
    const { ofUser, ofText } = describeAll(
      `
      interface Pair<A, B> { first: A; next?: Pair<B, A> }
      class Holder<T> { pair: Pair<T, User> }
      export class Uses { ofUser: Holder<User>; ofText: Holder<string> }`,
      true
    )
    const pairOf = (first: object, next: object): object =>
      objectWith({ first, next }, ['first'])

    assert.deepStrictEqual(ofUser.properties.pair, pairOf(user, GENERIC))
    assert.deepStrictEqual(
      ofText.properties.pair,
      pairOf(STRING, pairOf(user, GENERIC))
    )
  })

  test('should keep a union that is directly inside the same one', () => {
    const { properties, schemas } = describeUses(
      `
      type Maybe<T> = T | null
      type Or<A, B> = A | B
      class Box<T> { value: Maybe<T> }
      class Child extends Box<Maybe<User>> {}
      class WithDefault<T = User | null> { value: Maybe<T> }
      interface Outer<T> { box: Box<T> }
      class Lists<T> { list: Maybe<T>[]; record: Record<string, Maybe<T>> }
      class OrUsers<T> { value: Or<T, User[]> }
      class Chain<T> { value: Maybe<T>; next?: Chain<Maybe<T>> }
      interface Link<T> { value: Maybe<T>; next?: Link<Maybe<T>> }
      export class Uses {
        text: Box<Maybe<string>>
        literals: Box<Maybe<'a' | 'b'>>
        child: Child
        byDefault: WithDefault
        outer: Outer<string | null>
        lists: Lists<Maybe<User>>
        orUsers: OrUsers<User[]>
        chain: Chain<User>
        link: Link<User>
      }`,
      true
    )
    const maybeUser = nullable(user)
    const valueOf = (value: object): object => objectWith({ value })

    assert.deepStrictEqual(properties.text, valueOf(nullable(STRING)))
    const { value } = properties.literals.properties
    assert.deepStrictEqual([...value.enum].sort(), ['a', 'b', null])
    assert.deepStrictEqual(properties.child, valueOf(maybeUser))
    assert.deepStrictEqual(properties.byDefault, valueOf(maybeUser))
    assert.deepStrictEqual(
      properties.outer.properties.box,
      valueOf(nullable(STRING))
    )
    assert.deepStrictEqual(properties.lists.properties, {
      list: arrayOf(maybeUser),
      record: {
        type: 'object',
        properties: {},
        additionalProperties: maybeUser,
      },
    })
    assert.deepStrictEqual(properties.orUsers, valueOf(arrayOf(user)))
    assert.deepStrictEqual(properties.chain.properties.value, maybeUser)
    assert.deepStrictEqual(
      schemas.ChainOfUserOrNull.properties.value,
      maybeUser
    )
    assert.deepStrictEqual(properties.link.properties.value, maybeUser)
  })

  test('should be any value if the argument is unknown', () => {
    const { generic, written } = describeAll(
      `
      class Holder<T> { record: Record<string, T> }
      class Outer<T> extends Holder<T> {}
      class Written { record: Record<string, unknown> }
      export class Uses { generic: Outer<unknown>; written: Written }`,
      true
    )
    assert.deepStrictEqual(generic, written)
    assert.strictEqual(generic.properties.record.additionalProperties, true)
  })

  test('should not cut types that do not contain themselves', () => {
    const many = Array.from({ length: 205 }, (_, index) => `Big${index}`)
    const { deep, big } = describeAll(
      `
      ${many.map(name => `interface ${name} { ${name}: 1 }`).join('\n')}
      type Big = ${many.join(' | ')}
      interface Deep<T> { value: { item: T }[][][][] }
      class Box<T> { value: T }
      class Holder<T> { box: Box<[Big, T[]]>; item: T }
      export class Uses { deep: Deep<User>; big: Holder<Holder<User>> }`,
      true
    )
    assert.deepStrictEqual(
      deep.properties.value,
      arrayOf(arrayOf(arrayOf(arrayOf(objectWith({ item: user })))))
    )
    // Its key only has some of the types, but it is not the box around it
    const outer = big.properties.box.properties.value.prefixItems[1]
    const inner = outer.items.properties.box.properties.value.prefixItems[1]
    assert.deepStrictEqual(inner, arrayOf(user))
  })

  test('should look once at an alias that others repeat', () => {
    const levels = Array.from(
      { length: 30 },
      (_, index) => `type A${index + 1}<T> = Map<A${index}<T>, A${index}<T>>`
    )
    const { value } = describeAll(
      `type A0<T> = Map<string, number>
      ${levels.join('\n')}
      export class Uses { value: A30<User> }`,
      true
    )
    assert.strictEqual(value.type, 'object')
  })

  const ALIASES = `
    type Deep<T> = T | Deep<T>[]
    type Json<T> = T | Json<T>[] | { [key: string]: Json<T> }
    type Linked<T> = [T, Linked<T>] | null
    type Growing<T> = T | Growing<T[]>[]
    type Wide<T> = T | [Wide<T[]>, Wide<[T]>, Wide<{ a: T }>, Wide<() => T>]
    class Wrap<T> { data: Deep<T> }
    export class Uses {
      deep: Deep<User>
      deepText: Deep<string>
      nullable: Deep<User> | null
      json: Json<User>
      linked: Linked<User>
      wrapped: Wrap<User>
      growing: Growing<User>
      wide: Wide<User>
    }`

  for (const strict of [true, false]) {
    test(`should end with recursive aliases, strict: ${strict}`, () => {
      const properties = describeAll(ALIASES, strict)
      const { deep, deepText, json, linked, wrapped } = properties

      assert.deepStrictEqual(deep, user)
      assert.deepStrictEqual(deepText, STRING)
      assert.deepStrictEqual(properties.nullable, nullable(user))
      assert.deepStrictEqual(wrapped.properties.data, user)
      assert.deepStrictEqual(json, user)
      assert.deepStrictEqual(linked.type, ['array', 'null'])
      assert.deepStrictEqual(linked.prefixItems[0], user)
      assert.ok(JSON.stringify(properties).length < 100_000)
    })
  }
})
