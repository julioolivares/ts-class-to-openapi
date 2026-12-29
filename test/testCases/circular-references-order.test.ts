import { describe, test } from 'node:test'
import assert from 'node:assert'
import type { transform } from '../../src/index.js'
import { runInProject } from '../helpers.js'

type Result = ReturnType<typeof transform>

const ref = (name: string): object => ({ $ref: `#/components/schemas/${name}` })

const objectWith = (properties: object): object => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
})

const STRING = { type: 'string' }
const NUMBER = { type: 'number', format: 'integer' }

/** Classes that decorators, directions and the types of a package connect. */
const CONNECTED_FILES: Record<string, string> = {
  'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
  'node_modules/pkg/package.json':
    '{ "name": "pkg", "version": "1.0.0", "types": "index.d.ts" }',
  'node_modules/pkg/index.d.ts': `
    export declare class Pkg<T> { items: T[]; total: number }
    export declare class Ring<T> { value: T; link: Link<T> }
    export declare class Link<T> { ring: Ring<T>; text: string }
    export declare class Grow<T> { value: T; next: Grow<T[]> | null }
    export declare class Wide<T> { value: T; inner: Inner<T> }
    export declare class Inner<T> { wide: Wide<Pkg<string>> | null }`,
  'models.ts': `
    import { Exclude } from 'class-transformer'
    import { IsArray, IsString, IsUUID } from 'class-validator'
    import { Grow, Inner, Pkg, Ring, Wide } from 'pkg'

    class Book { title: string; tags = new Pkg<Tag>() }
    class Tag { name: string; book: Book }
    class Library { books = new Pkg<Book>() }
    class Loan { book: Book }

    class Leaf { id: string }
    class Loop { self: Loop; leaves: Pkg<Leaf> | null }
    class Loops { all: Pkg<Loop> | null; one: Loop }
    class Left { right: Pkg<Right> | null }
    class Right { left: Pkg<Left> | null }

    class Start { id: string; grow: Grow<Start> | null }
    class Later { grow: Grow<Start[][]> | null }
    class First { wide: Wide<First> | null }
    class Second { inner: Inner<First> | null }

    class Owner { id: string; @IsUUID() pet: Pet; @IsArray() pets: Pet }
    class Pet { id: string; owner: Owner }
    class Clinic { owner: Owner }
    class Badge { id: string; @IsString() holder: Member }
    class Member { badge: Badge; friend: Member }
    class Office { badge: Badge; member: Member }

    class RingFirst { ring: Ring<string>; other: Ring<string> | null }
    class RingLast { other: Ring<string> | null; ring: Ring<string> }

    class Raw<T> { link: RawLink<T>; ring: Ring<T> }
    class RawLink<T> { raw: Raw<T> }

    class Parent { id: string; @Exclude({ toPlainOnly: true }) child: Child }
    class Child { id: string; parent: Parent }
    class Family { parent: Parent }`,
}

type Job = readonly [name: string, direction?: 'input' | 'output']

const TRANSFORMER_URL = new URL('../../src/transformer.ts', import.meta.url)
  .href

/**
 * Describes each list of classes in its order. Each list starts from nothing,
 * with a transformer of its own, but all of them are in the same process, because
 * starting one for each list takes much longer.
 */
const describeInOrders = (orders: readonly (readonly Job[])[]): Result[][] =>
  runInProject(
    CONNECTED_FILES,
    `const { SchemaTransformer } = await import(${JSON.stringify(TRANSFORMER_URL)})
     for (const jobs of ${JSON.stringify(orders)}) {
       const transformer = new SchemaTransformer()
       print(jobs.map(([name, direction]) =>
         transformer.transform({ [name]: class {} }[name], undefined, direction)
       ))
     }`
  )

/**
 * The results of each class on its own, after checking that they are the same
 * ones in any order.
 */
function describeInAnyOrder(jobs: readonly Job[]): Result[] {
  const orders = [jobs, [...jobs].reverse(), [...jobs.slice(1), jobs[0]!]]
  const results = describeInOrders([...jobs.map(job => [job]), ...orders])
  const own = results.slice(0, jobs.length).map(([result]) => result!)
  assert.strictEqual(results.length, jobs.length + orders.length)
  for (const [index, order] of orders.entries()) {
    const expected = order.map(job => own[jobs.indexOf(job)])
    assert.deepStrictEqual(results[jobs.length + index], expected)
  }
  return own
}

describe('Circular references in any order of the calls', () => {
  test('should refer to the classes that contain themselves through a package', () => {
    const [book, tag, library, loan] = describeInAnyOrder([
      ['Book'],
      ['Tag'],
      ['Library'],
      ['Loan'],
    ]) as [Result, Result, Result, Result]
    const pageOf = (name: string): object =>
      objectWith({ items: { type: 'array', items: ref(name) }, total: NUMBER })
    const schemas = {
      Book: objectWith({ title: STRING, tags: ref('PkgOfTag') }),
      PkgOfTag: pageOf('Tag'),
      Tag: objectWith({ name: STRING, book: ref('Book') }),
    }
    assert.deepStrictEqual(library, {
      name: 'Library',
      schema: objectWith({ books: pageOf('Book') }),
      schemas,
    })
    assert.deepStrictEqual(loan.schemas, schemas)
    assert.deepStrictEqual({ ...book.schemas, Book: book.schema }, schemas)
    assert.deepStrictEqual({ ...tag.schemas, Tag: tag.schema }, schemas)

    // The same class of a package is between two that are not generic
    const [left] = describeInAnyOrder([['Left'], ['Right']]) as [Result]
    assert.deepStrictEqual(Object.keys(left.schemas ?? {}).sort(), [
      'PkgOfLeft',
      'PkgOfRight',
      'Right',
    ])
  })

  test('should not lose what is inside a class of a package', () => {
    const [loop, loops] = describeInAnyOrder([['Loop'], ['Loops']]) as [
      Result,
      Result,
    ]
    const leaf = objectWith({ id: STRING })
    assert.deepStrictEqual(loop.schema.properties['leaves'], {
      ...objectWith({ items: { type: 'array', items: leaf }, total: NUMBER }),
      type: ['object', 'null'],
    })
    assert.deepStrictEqual(loops.schemas, { Loop: loop.schema })
  })

  test('should stop the classes of a package that grow without an end', () => {
    const [start, later] = describeInAnyOrder([['Start'], ['Later']]) as [
      Result,
      Result,
    ]
    for (const { schemas } of [start, later]) {
      assert.ok(Object.keys(schemas ?? {}).length < 6)
    }
    // Bigger arguments that are always the same end by themselves
    const [first, second] = describeInAnyOrder([['First'], ['Second']]) as [
      Result,
      Result,
    ]
    const wide = ref('WideOfPkgOfString')
    const inner = objectWith({ wide: { anyOf: [wide, { type: 'null' }] } })
    assert.deepStrictEqual(first.schemas?.['InnerOfPkgOfString'], inner)
    assert.deepStrictEqual(second.schemas?.['InnerOfPkgOfString'], inner)
  })

  test('should forget the properties of a class if it is another type', () => {
    const [owner, , clinic] = describeInAnyOrder([
      ['Owner'],
      ['Pet'],
      ['Clinic'],
    ]) as [Result, Result, Result]
    const schema = objectWith({
      id: STRING,
      pet: { type: 'string', format: 'uuid' },
      pets: { type: 'array' },
    })
    assert.deepStrictEqual(owner, { name: 'Owner', schema })
    assert.deepStrictEqual(clinic.schema, objectWith({ owner: schema }))

    // Outside the schema of `Member` there may be a `Badge`, or not
    const [badge, member, office] = describeInAnyOrder([
      ['Badge'],
      ['Member'],
      ['Office'],
    ]) as [Result, Result, Result]
    const badgeSchema = objectWith({ id: STRING, holder: STRING })
    const memberSchema = objectWith({
      badge: badgeSchema,
      friend: ref('Member'),
    })
    assert.deepStrictEqual(badge, { name: 'Badge', schema: badgeSchema })
    assert.deepStrictEqual(member, { name: 'Member', schema: memberSchema })
    assert.deepStrictEqual(office, {
      name: 'Office',
      schema: objectWith({ badge: badgeSchema, member: ref('Member') }),
      schemas: { Member: memberSchema },
    })
  })

  test('should have only one schema for a class of a package', () => {
    const results = describeInAnyOrder([['RingFirst'], ['RingLast']])
    for (const { schemas } of results) {
      assert.deepStrictEqual(schemas, {
        RingOfString: objectWith({ value: STRING, link: ref('LinkOfString') }),
        LinkOfString: objectWith({ ring: ref('RingOfString'), text: STRING }),
      })
    }
  })

  test('should accept type parameters that nobody gives a meaning', () => {
    const [raw] = describeInAnyOrder([['Raw'], ['RawLink']]) as [Result]
    assert.deepStrictEqual(raw, {
      name: 'Raw',
      schema: objectWith({ link: ref('RawLinkOfT'), ring: ref('RingOfT') }),
      schemas: {
        RawLinkOfT: objectWith({ raw: ref('Raw') }),
        RingOfT: objectWith({
          value: { type: 'object', properties: {}, additionalProperties: true },
          link: ref('LinkOfT'),
        }),
        LinkOfT: objectWith({ ring: ref('RingOfT'), text: STRING }),
      },
    })
  })

  test('should know which classes are circular in each direction', () => {
    const [output, input, both] = describeInAnyOrder([
      ['Family', 'output'],
      ['Family', 'input'],
      ['Family'],
      ['Parent', 'output'],
      ['Child', 'input'],
      ['Child', 'output'],
    ]) as [Result, Result, Result]
    assert.deepStrictEqual(output, {
      name: 'Family',
      schema: objectWith({ parent: objectWith({ id: STRING }) }),
    })
    for (const result of [input, both]) {
      assert.deepStrictEqual(result, {
        name: 'Family',
        schema: objectWith({ parent: ref('Parent') }),
        schemas: {
          Parent: objectWith({ id: STRING, child: ref('Child') }),
          Child: objectWith({ id: STRING, parent: ref('Parent') }),
        },
      })
    }
  })
})
