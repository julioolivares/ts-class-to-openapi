import { test, describe } from 'node:test'
import assert from 'node:assert'
import { transform } from '../../src/index.js'
import type { TransformerOptions } from '../../src/index.js'
import { classNamed, compilersStartedBy, runInProject } from '../helpers.js'
import {
  GivenBox,
  GivenOrder,
  GivenPage,
  GivenPageChild,
  GivenPair,
  GivenUser,
} from '../entities/given-argument-classes.js'

type Class = new (...args: any[]) => object

const STRING = { type: 'string' }
const NUMBER = { type: 'number', format: 'integer' }
const ANY = { type: 'object', additionalProperties: true }

const objectWith = (
  properties: Record<string, object>,
  required = Object.keys(properties)
): Record<string, any> => ({ type: 'object', properties, required })
const arrayOf = (items: object): object => ({ type: 'array', items })
const nullable = (schema: Record<string, any>): object => ({
  ...schema,
  type: [schema.type, 'null'],
})

const USER = objectWith({ id: NUMBER, password: STRING })
const USER_OUTPUT = objectWith({ id: NUMBER })
const ORDER = objectWith({ total: NUMBER })
const pageOf = (item: Record<string, any>, items = item): object =>
  objectWith({ rows: arrayOf(items), first: nullable(item), last: item }, [
    'rows',
    'first',
  ])

const toJson = (value: unknown): any => JSON.parse(JSON.stringify(value))

const schemaOf = (cls: Class, options: TransformerOptions): any =>
  toJson(transform(cls, options).schema)

describe('Option typeArguments', () => {
  test('should give each call its own type arguments', () => {
    const cases = [
      [GivenUser, pageOf(USER)],
      [GivenOrder, pageOf(ORDER)],
      [String, pageOf(STRING)],
      [Number, pageOf(NUMBER, { type: 'number' })],
      [Boolean, pageOf({ type: 'boolean' })],
      [Date, pageOf({ type: 'string', format: 'date-time' }, STRING)],
      [GivenUser, pageOf(USER)],
    ] as const
    for (const [cls, expected] of cases) {
      const result = transform(GivenPage, { typeArguments: [cls] })
      assert.strictEqual(result.name, 'GivenPage')
      assert.deepStrictEqual(toJson(result.schema), expected, cls.name)
    }
  })

  test('should use the defaults of the parameters that are missing', () => {
    // It mentions the parameter before it
    assert.deepStrictEqual(
      schemaOf(GivenPair, { typeArguments: [GivenUser] }),
      objectWith({ a: USER, b: arrayOf(USER) })
    )
    assert.deepStrictEqual(
      schemaOf(GivenPair, { typeArguments: [GivenUser, GivenOrder] }),
      objectWith({ a: USER, b: ORDER })
    )
    assert.deepStrictEqual(
      schemaOf(GivenBox, { typeArguments: [] }),
      objectWith({ content: ORDER })
    )
  })

  test('should reach the classes that the class inherits and contains', () => {
    const box = objectWith({ content: USER })
    assert.deepStrictEqual(
      schemaOf(GivenPageChild, { typeArguments: [GivenUser] }),
      objectWith(
        { rows: arrayOf(box), first: nullable(box), last: box, own: USER },
        ['rows', 'first', 'own']
      )
    )
    // A generic class without its own arguments has its defaults
    assert.deepStrictEqual(
      schemaOf(GivenPage, { typeArguments: [GivenBox] }),
      pageOf(objectWith({ content: ORDER }))
    )
  })

  test('should not mix the results of different options, in any order', () => {
    const sourceOptions: any = {
      isExternal: false,
      filePath: 'given-argument-classes',
    }
    const calls: [TransformerOptions, object][] = [
      [{ typeArguments: [GivenUser] }, USER],
      [{ typeArguments: [GivenUser], direction: 'output' }, USER_OUTPUT],
      [{ typeArguments: [GivenOrder], direction: 'output' }, ORDER],
      [{ typeArguments: [GivenUser], direction: 'input' }, USER],
      [{ typeArguments: [GivenOrder], sourceOptions }, ORDER],
      [
        { typeArguments: [GivenUser], direction: 'output', sourceOptions },
        USER_OUTPUT,
      ],
    ]
    for (const order of [calls, [...calls].reverse()]) {
      const cls = classNamed('GivenPage')
      for (const [options, item] of [...order, ...order]) {
        assert.deepStrictEqual(schemaOf(cls, options), pageOf(item))
      }
    }
  })

  test('should return a new object in every call', () => {
    const options = { typeArguments: [GivenUser] }
    const first = transform(GivenPage, options)
    first.schema.properties.rows = null
    const second = transform(GivenPage, options)
    second.schema.properties.rows = null

    assert.notStrictEqual(first.schema, second.schema)
    assert.deepStrictEqual(schemaOf(GivenPage, options), pageOf(USER))
  })

  test('should tell apart the arguments with the same name', () => {
    const [schemas] = runInProject(
      {
        'tsconfig.json': '{}',
        'a.ts': 'export class Item { a: string }',
        'b.ts': 'export class Item { b: number }',
        'box.ts': 'export class Box<T> { content: T }',
      },
      `const a = class Item { get a() {} }
       const b = class Item { get b() {} }
       class Box {}
       print([a, b, a].map(cls => Object.keys(
         transform(Box, { typeArguments: [cls] }).schema.properties.content.properties
       )))`
    )
    assert.deepStrictEqual(schemas, [['a'], ['b'], ['a']])
  })

  test('should use any object for a class that nobody declares', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const options = { typeArguments: [classNamed('GivenByNobody')] }

    for (const calls of [1, 2]) {
      assert.deepStrictEqual(schemaOf(GivenBox, options).properties, {
        content: ANY,
      })
      assert.strictEqual(warn.mock.callCount(), calls)
      assert.deepStrictEqual(warn.mock.calls.at(-1)!.arguments, [
        'Class GivenByNobody not found in any source file.',
      ])
    }
  })

  test('should use any object for Date in a project that has no libraries', () => {
    const [schema] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "noLib": true } }',
        'page.ts': 'export class Page<T> { row: T }',
      },
      'print(transform(class Page {}, { typeArguments: [Date] }).schema)'
    )

    assert.deepStrictEqual(schema.properties, {
      row: { type: 'object', additionalProperties: true },
    })
  })

  test('should reject what is not a list of classes before doing anything', () => {
    const started = compilersStartedBy(() => {
      const sparse = [, GivenUser]
      for (const typeArguments of [null, GivenUser, 'a', {}, ['a'], sparse]) {
        assert.throws(
          () => transform(GivenPage, { typeArguments } as any),
          (error: unknown) =>
            error instanceof TypeError &&
            /typeArguments.*array of classes/.test(error.message)
        )
      }
    })
    assert.strictEqual(started.length, 0)
  })

  test('should reject the ones that the class does not need', () => {
    const cases = [
      [GivenUser, [GivenOrder], /GivenUser has no type parameters/],
      [GivenUser, [], /GivenUser has no type parameters/],
      [GivenBox, [GivenUser, GivenOrder], /GivenBox has 1 type parameter\(s\)/],
      [GivenPair, [], /type parameter A of GivenPair/],
    ] as const
    // The second time, nothing was remembered
    for (const [cls, typeArguments, message] of [...cases, ...cases]) {
      assert.throws(
        () => transform(cls as Class, { typeArguments }),
        (error: unknown) =>
          error instanceof TypeError && message.test(error.message)
      )
    }
  })
})

/** Transforms the classes twice, and returns their properties and warnings. */
function transformAll(
  files: Record<string, string>,
  classes: string
): { results: any[]; warnings: string[] } {
  const [results, warnings] = runInProject(
    {
      'tsconfig.json':
        '{ "compilerOptions": { "strict": true, "module": "nodenext" } }',
      'library.ts':
        'export declare function transform(cls: unknown, options?: object): void',
      ...files,
    },
    `const warnings = []
     console.warn = text => warnings.push(text)
     const call = cls => transform(cls).schema.properties
     const classes = ${classes}
     classes.forEach(cls => transform(cls, { direction: 'input' }))
     print(classes.map(call))
     print(warnings)`
  )
  return { results, warnings }
}

const MODELS = `
  import { transform } from './library.js'
  export class User { id: number }
  export class Order { total: number }
  export class Page<T> { row: T }
  export class Loose<T = string> { row: T }
  export class Pair<A, B = string> { a: A; b: B }`

describe('Calls with other type arguments', () => {
  const user = objectWith({ id: NUMBER })
  const order = objectWith({ total: NUMBER })
  const transformPage = (calls: string, cls = 'Page') => {
    const { results, warnings } = transformAll(
      { 'models.ts': `${MODELS}\n${calls}` },
      `[class ${cls} {}]`
    )
    return { row: results[0].row ?? results[0].a, warnings }
  }

  test('should use the last one, and say it once', () => {
    const { row, warnings } = transformPage(`
      transform(Page<User>)
      transform(Page<Order>)`)

    assert.deepStrictEqual(row, order)
    assert.strictEqual(warnings.length, 1)
    assert.match(warnings[0]!, /Page: .*\(<User>, <Order>\).*Page<Order>/)
    assert.match(warnings[0]!, /typeArguments, or a subclass/)
  })

  test('should also say it if some have no type arguments', () => {
    const { row, warnings } = transformPage(`
      transform(Page<User>)
      transform(Page)`)

    assert.deepStrictEqual(row, user)
    assert.strictEqual(warnings.length, 1)
    assert.match(warnings[0]!, /\(<User>, none\)/)
  })

  test('should not say anything if there is no doubt', () => {
    const cases: [calls: string, row: object, cls?: string][] = [
      ['transform(Page<User>)', user],
      ['transform(); transform(Page<User>)', user],
      [
        `import { User as Same } from './models.js'
         transform(Page<Same>); transform(Page<User>)`,
        user,
      ],
      ['transform(Page<{ id: number }>); transform(Page<{ id: number }>)', ANY],
      ...[
        ['{ user: User }', '{ user: User; }'],
        ['{user:User}', '{ user: User }'],
        ['() => User', '() => User'],
        ['User & { x: Order }', 'User & { x: Order }'],
        ['{ page: Pair<User> }', '{ page: Pair<User> }'],
        ["{ [K in 'a']: User }", "{ [K in 'a']: User }"],
        ['{ list: readonly User[] }', '{ list: readonly User[] }'],
        ['{ value: typeof User }', '{ value: typeof User }'],
      ].map(([one, other]): [string, object] => [
        `transform(Page<${one}>); transform(Page<${other}>)`,
        ANY,
      ]),
      // The defaults of the class have always been chosen
      ['transform(Loose<User>); transform(Loose)', STRING, 'Loose'],
      ['transform(Pair<User>); transform(Pair<User, string>)', user, 'Pair'],
    ]
    for (const [calls, expected, cls] of cases) {
      const { row, warnings } = transformPage(calls, cls)
      assert.deepStrictEqual(warnings, [], calls)
      assert.strictEqual(row.type, (expected as any).type)
      if (expected !== ANY) assert.deepStrictEqual(row, expected, calls)
    }
  })

  test('should also say it if they are only written in the same way', () => {
    const cases = [
      ['{ user: User }', '{ user: Order }'],
      ["{ a: 'x y' }", "{ a: 'xy' }"],
      ['{ a: [1, 2] }', '{ a: [12] }'],
      ['{ a: keyof User[] }', '{ a: readonly User[] }'],
      ['{ a: string[] }', '{ a: [string] }'],
      ['{ a: typeof User }', '{ a: typeof Order }'],
    ]
    for (const [one, other] of cases) {
      const { warnings } = transformPage(
        `transform(Page<${one}>); transform(Page<${other}>)`
      )
      assert.strictEqual(warnings.length, 1, one)
    }

    const callWith = (file: string): string => `
      import { transform } from './library.js'
      import { Page } from './models.js'
      import { Item } from './${file}.js'
      transform(Page<{ item: Item }>)`
    const { warnings } = transformAll(
      {
        'models.ts': MODELS,
        'a.ts': 'export class Item { a: string }',
        'b.ts': 'export class Item { b: string }',
        'calls-a.ts': callWith('a'),
        'calls-b.ts': callWith('b'),
      },
      '[class Page {}]'
    )
    assert.strictEqual(warnings.length, 1)
  })

  test('should not say it again when the compiler starts again', () => {
    const transformerUrl = new URL('../../src/transformer.ts', import.meta.url)
    const [warnings, starts] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "module": "nodenext" } }',
        'library.ts': 'export declare function transform(cls: unknown): void',
        'models.ts': `${MODELS}
          transform(Page<User>)
          transform(Page<Order>)`,
      },
      `const { SchemaTransformer } = await import(${JSON.stringify(transformerUrl.href)})
       const { subscribe } = await import('node:diagnostics_channel')
       let starts = 0
       subscribe('child_process', () => starts++)
       const warnings = []
       console.warn = text => warnings.push(text)
       const transformer = new SchemaTransformer(undefined, {}, { idle: 30 })
       const Page = class Page {}
       for (const direction of [undefined, 'input', 'output']) {
         transformer.transform(Page, undefined, direction)
         await new Promise(resolve => setTimeout(resolve, 300))
       }
       print(warnings)
       print(starts)`
    )
    // Otherwise it was the same compiler
    assert.ok(starts > 1)
    assert.strictEqual(warnings.length, 1)
  })

  test('should not count the calls that have the option', () => {
    const { row, warnings } = transformPage(`
      const typeArguments = [Order]
      const options = { typeArguments }
      declare function createOptions(): { typeArguments: unknown[] }
      transform(Page<User>, { direction: 'input' })
      transform(Page<Order>, { typeArguments: [Order] })
      transform(Page<Order>, { typeArguments })
      transform(Page<Order>, options)
      transform(Page, createOptions())`)

    assert.deepStrictEqual(row, user)
    assert.deepStrictEqual(warnings, [])
  })

  test('should not give them to another class with the same name', () => {
    const { results, warnings } = transformAll(
      {
        'a.ts': 'export class Box<T> { a: T }',
        'b.ts': 'export class Box<T> { b: T }',
        'c.ts': 'export class Box<T> { c: T }',
        'calls-a.ts': `import { transform } from './library.js'
          import { Box } from './a.js'
          transform(Box<string>)`,
        'calls-b.ts': `import * as library from './library.js'
          import * as models from './b.js'
          library.transform(models.Box<number>)`,
      },
      '[class Box { get a() {} }, class Box { get b() {} }, class Box { get c() {} }]'
    )

    assert.deepStrictEqual(results, [
      { a: STRING },
      { b: NUMBER },
      { c: { type: 'object', properties: {}, additionalProperties: true } },
    ])
    assert.deepStrictEqual(warnings, [])
  })
})
