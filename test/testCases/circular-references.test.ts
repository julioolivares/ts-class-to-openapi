import { describe, test } from 'node:test'
import assert from 'node:assert'
import { transform } from '../../src/index.js'
import type { TransformerOptions } from '../../src/index.js'
import { classNamed, runInProject } from '../helpers.js'

type Result = ReturnType<typeof transform>

const PREFIX = '#/components/schemas/'
const ref = (name: string): object => ({ $ref: `${PREFIX}${name}` })

/** Without the keys that are undefined. */
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value))

const objectWith = (properties: object): object => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
})

const STRING = { type: 'string' }
const NUMBER = { type: 'number', format: 'integer' }

/** Replaces the references with what they refer to, some levels deep. */
function expand(value: any, result: Result, levels: number): unknown {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) {
    return value.map(item => expand(item, result, levels))
  }
  if (levels === 0) return '...'
  if (typeof value.$ref === 'string') {
    const target = value.$ref.slice(PREFIX.length)
    const found =
      target === result.name ? result.schema : result.schemas?.[target]
    assert.ok(found, `Nothing returned ${target}`)
    return expand(found, result, levels)
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      expand(item, result, levels - 1),
    ])
  )
}

const FILES: Record<string, string> = {
  'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
  'other.ts': 'export class Node { other: number; next: Node }',
  'models.ts': `
    import { Exclude } from 'class-transformer'
    import { Node as OtherNode } from './other.js'
    class User { id: number; orders: Order[] }
    class Order { total: number; user: User }
    class Node { value: string; next: Node }
    class Shop { main: Node }
    class Shops { shop: Shop; mains: Node[] }
    class SameNames { one: Node; other: OtherNode }
    class Tree<T> { value: T; children: Tree<T>[] }
    enum Role { Admin = 'admin' }
    class Trees {
      texts: Tree<string>
      lists: Tree<string[]>
      nullable: Tree<string | null>
      roles: Tree<Role>
      pairs: Tree<Tree<Node>>
    }
    class Holder { tree: Tree<Holder> }
    class Post {
      id: string
      @Exclude({ toPlainOnly: true }) secret: string
      next: Post
    }
    class Blog { post: Post }`,
}

const describeAll = (
  names: string[],
  options = '{}',
  files = FILES
): Result[] =>
  runInProject(
    files,
    `for (const name of ${JSON.stringify(names)}) {
       print(transform({ [name]: class {} }[name], ${options}))
     }`
  )

const STRICT = '{ "compilerOptions": { "strict": true } }'

describe('Circular references', () => {
  test('should be a reference wherever the class is', () => {
    const [user, order] = describeAll(['User', 'Order'])
    const orders = { type: 'array', items: ref('Order') }
    const userSchema = objectWith({ id: NUMBER, orders })
    const orderSchema = objectWith({ total: NUMBER, user: ref('User') })
    assert.deepStrictEqual(user, {
      name: 'User',
      schema: userSchema,
      schemas: { Order: orderSchema },
    })
    assert.deepStrictEqual(order, {
      name: 'Order',
      schema: orderSchema,
      schemas: { User: userSchema },
    })
  })

  test('should still describe the other classes in their place', () => {
    const [node] = describeAll(
      ['Node'],
      `{ sourceOptions: { filePath: 'models.ts' } }`
    )
    const [shop, shops] = describeAll(['Shop', 'Shops'])
    const nodeSchema = objectWith({ value: STRING, next: ref('Node') })
    // There is nothing to add if it only refers to itself
    assert.deepStrictEqual(node, { name: 'Node', schema: nodeSchema })

    const schemas = { Node: nodeSchema }
    const main = objectWith({ main: ref('Node') })
    assert.deepStrictEqual(shop, { name: 'Shop', schema: main, schemas })
    assert.deepStrictEqual(shops, {
      name: 'Shops',
      schema: objectWith({
        shop: main,
        mains: { type: 'array', items: ref('Node') },
      }),
      schemas,
    })
  })

  test('should not depend on which class is described first', () => {
    const names = ['User', 'Order', 'Shops', 'Node', 'Trees', 'Holder', 'Shop']
    const results = describeAll(names)
    const reversed = describeAll([...names].reverse())
    assert.deepStrictEqual(reversed.reverse(), results)
  })

  test('should tell apart the classes with the same name', () => {
    const [{ schemas }] = describeAll(['SameNames']) as [Result]
    assert.deepStrictEqual(schemas, {
      Node: objectWith({ value: STRING, next: ref('Node') }),
      Node_2: objectWith({ other: NUMBER, next: ref('Node_2') }),
    })
  })

  test('should name the generic types after their type arguments', () => {
    const [trees, holder] = describeAll(['Trees', 'Holder']) as [Result, Result]
    const treeOf = (name: string, value: object): object =>
      objectWith({ value, children: { type: 'array', items: ref(name) } })
    assert.deepStrictEqual(trees.schemas, {
      TreeOfString: treeOf('TreeOfString', STRING),
      TreeOfStringArray: treeOf('TreeOfStringArray', {
        type: 'array',
        items: STRING,
      }),
      TreeOfStringOrNull: treeOf('TreeOfStringOrNull', {
        type: ['string', 'null'],
      }),
      TreeOfRole: treeOf('TreeOfRole', { type: 'string', enum: ['admin'] }),
      Node: objectWith({ value: STRING, next: ref('Node') }),
      TreeOfNode: treeOf('TreeOfNode', ref('Node')),
      TreeOfTreeOfNode: treeOf('TreeOfTreeOfNode', ref('TreeOfNode')),
    })
    assert.deepStrictEqual(holder.schemas, {
      TreeOfHolder: treeOf('TreeOfHolder', ref('Holder')),
    })
  })

  test('should apply the direction and the type arguments to them', () => {
    const [input] = describeAll(['Blog'], `{ direction: 'input' }`)
    const [output] = describeAll(['Blog'], `{ direction: 'output' }`)
    const next = ref('Post')
    assert.deepStrictEqual(input?.schemas, {
      Post: objectWith({ id: STRING, secret: STRING, next }),
    })
    assert.deepStrictEqual(output?.schemas, {
      Post: objectWith({ id: STRING, next }),
    })

    const results = runInProject(
      FILES,
      `class Tree {}
       class Shop {}
       const get = () => transform(Tree, { typeArguments: [Shop] })
       const first = get()
       print(first)
       first.schemas.Node.type = 'changed'
       print(get())`
    )
    assert.deepStrictEqual(Object.keys(results[0].schemas), ['Node'])
    assert.deepStrictEqual(results[1], results[0])
  })

  test('should accept type arguments that contain themselves', () => {
    const [trees] = describeAll(['Trees'], '{}', {
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      'models.ts': `
        type Json = string | boolean | null | Json[] | { [key: string]: Json }
        type Deep<T> = T | Deep<T>[]
        type Nested<T> = (T | Nested<T>)[]
        class Tree<T> { value: T; next: Tree<T> }
        class Trees {
          json: Tree<Json>
          deep: Tree<Deep<string>>
          nested: Tree<Nested<string>>
        }`,
    }) as [Result]
    const names = Object.keys(trees.schemas ?? {})
    assert.strictEqual(names.length, 3)
    assert.strictEqual(names[0], 'TreeOfJson')
    assert.deepStrictEqual(
      Object.values(trees.schema.properties),
      names.map(ref)
    )
  })

  test('should not mix a class without type arguments with its instances', () => {
    const [envelope, growing] = describeAll(['Envelope', 'Growing'], '{}', {
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      'models.ts': `
        class ErrorInfo { code: string }
        class Meta { lastError: Envelope<ErrorInfo> }
        class Envelope<T> { data: T; meta: Meta }
        class Growing<T> { value: T; other: Other<T> }
        class Other<T> { growing: Growing<T[]> }`,
    }) as [Result, Result]
    assert.deepStrictEqual(envelope.schema.properties['meta'], ref('Meta'))
    assert.deepStrictEqual(envelope.schemas, {
      Meta: objectWith({ lastError: ref('EnvelopeOfErrorInfo') }),
      EnvelopeOfErrorInfo: objectWith({
        data: objectWith({ code: STRING }),
        meta: ref('Meta'),
      }),
    })
    assert.ok(growing.schema)
  })

  test('should keep the type that a parent class declares', () => {
    const [director, page, container] = describeAll(
      ['Director', 'UserPage', 'TextContainer'],
      '{}',
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
        'models.ts': `
          class User { id: number }
          class Employee { name: string; manager: Employee }
          class Director extends Employee { budget: number }
          class Page<T> { row: T; next: Page<T> }
          class UserPage extends Page<User> { title: string }
          abstract class Base<T> { related: Base<T> }
          class Container<T> extends Base<T> { value: T }
          class TextContainer extends Container<string> {}`,
      }
    )
    const employee = objectWith({ name: STRING, manager: ref('Employee') })
    assert.deepStrictEqual(director, {
      name: 'Director',
      schema: objectWith({
        name: STRING,
        manager: ref('Employee'),
        budget: NUMBER,
      }),
      schemas: { Employee: employee },
    })

    const row = objectWith({ id: NUMBER })
    const next = ref('PageOfUser')
    assert.deepStrictEqual(page, {
      name: 'UserPage',
      schema: objectWith({ row, next, title: STRING }),
      schemas: { PageOfUser: objectWith({ row, next }) },
    })

    const related = ref('BaseOfString')
    assert.deepStrictEqual(container, {
      name: 'TextContainer',
      schema: objectWith({ related, value: STRING }),
      schemas: { BaseOfString: objectWith({ related }) },
    })
  })

  test('should not share a name if the schemas are different', () => {
    const models = `
      class User { id: number }
      class Order { total: number }
      class Tree<T> { value: T; next: Tree<T> }
      type Both = User | Order
      class Trees {
        users: Tree<User | Order>
        orders: Tree<Order | User>
        same: Tree<Both>
        text: Tree<string>
        nullable: Tree<string | null>
      }`
    for (const strict of [true, false]) {
      const [trees] = describeAll(['Trees'], '{}', {
        'tsconfig.json': `{ "compilerOptions": { "strict": ${strict} } }`,
        'models.ts': models,
      }) as [Result]
      const { properties } = trees.schema
      const valueOf = (name: string): unknown =>
        trees.schemas?.[properties[name].$ref.slice(PREFIX.length)]?.properties
          .value
      assert.deepStrictEqual(valueOf('users'), objectWith({ id: NUMBER }))
      assert.deepStrictEqual(valueOf('orders'), objectWith({ total: NUMBER }))
      assert.deepStrictEqual(valueOf('text'), STRING)
      assert.deepStrictEqual(valueOf('nullable'), { type: ['string', 'null'] })
      assert.deepStrictEqual(properties['same'], properties['users'])
      assert.strictEqual(Object.keys(trees.schemas ?? {}).length, 4)
    }
  })

  test('should accept any name of a class', () => {
    const long = 'L'.repeat(150)
    const [names] = describeAll(['Names'], '{}', {
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      'models.ts': `
        class toString { next: toString }
        class ${long} { next: ${long} }
        class Tree<T> { value: T; next: Tree<T> }
        class Names { a: toString; b: ${long}; c: Tree<'Ñandú feliz'> }`,
    }) as [Result]
    assert.deepStrictEqual(Object.keys(names.schemas ?? {}), [
      'toString',
      long,
      'TreeOfNanduFeliz',
    ])
  })

  test('should not be a reference if a decorator says something else', () => {
    const [user] = describeAll(['User'], '{}', {
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      'models.ts': `
        import { IsEnum, IsString, ValidateNested } from 'class-validator'
        enum Role { Admin = 'admin' }
        class User {
          @ValidateNested() user: User
          @IsString() text: User
          @IsEnum(Role) role: User
        }`,
    }) as [Result]
    assert.deepStrictEqual(user.schema.properties, {
      user: ref('User'),
      text: STRING,
      role: { type: 'string', enum: ['admin'] },
    })
  })

  test('should warn once about a schema that is too big', () => {
    const names = Array.from({ length: 2100 }, (_, index) => `k${index}`)
    const [uses, rec] = runInProject(
      {
        'tsconfig.json': STRICT,
        'models.ts': `
          interface Big { ${names.map(name => `${name}: { v: string }`).join('; ')} }
          class Rec { big: Big; next: Rec }
          class Leaf { big: Big }
          class Uses { leaf: Leaf }`,
      },
      `for (const cls of [class Uses {}, class Rec {}]) {
         const warnings = []
         console.warn = message => warnings.push(message)
         transform(cls)
         print(warnings)
       }`
    )
    assert.strictEqual(uses.length, 1)
    assert.strictEqual(rec.length, 1)
  })

  test('should describe many related classes only once', () => {
    const names = Array.from({ length: 40 }, (_, index) => `Entity${index}`)
    const [entity] = describeAll(['Entity0'], '{}', {
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      'models.ts': names
        .map(name => {
          const others = names.map(other => `to${other}: ${other}[]`)
          return `class ${name} { ${others.join('; ')} }`
        })
        .join('\n'),
    }) as [Result]
    assert.deepStrictEqual(Object.keys(entity.schemas ?? {}), names.slice(1))
    for (const { properties } of [
      entity.schema,
      ...Object.values(entity.schemas ?? {}),
    ]) {
      assert.deepStrictEqual(
        Object.values(properties),
        names.map(name => ({ type: 'array', items: ref(name) }))
      )
    }
  })

  test('should describe the same as each class on its own', () => {
    const names = ['User', 'Post', 'Comment', 'Category', 'Group', 'Profile']
    const options: TransformerOptions = {
      sourceOptions: {
        isExternal: true,
        packageName: '',
        filePath: 'complex-circular-dependencies',
      },
    }
    const results = new Map(
      names.map(name => [name, clean(transform(classNamed(name), options))])
    )
    const LEVELS = 11
    for (const result of results.values()) {
      assert.ok(result.schemas)
      for (const [name, schema] of Object.entries(result.schemas)) {
        const own = results.get(name)
        assert.ok(own, `${name} is not one of the classes`)
        assert.deepStrictEqual(
          expand(schema, result, LEVELS),
          expand(own.schema, own, LEVELS)
        )
      }
    }
  })
})
