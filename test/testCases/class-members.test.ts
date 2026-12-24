import { test, describe } from 'node:test'
import assert from 'node:assert'
import { runInProject } from '../helpers.js'
import { schemaOf } from '../schema-of.js'
import {
  MemberOverride,
  MemberOverrideAgain,
  ParameterProperties,
  ParameterPropertiesChild,
} from '../entities/type-classes.js'
import * as classValidator from 'class-validator'
import * as constants from '../../src/decorators.js'
import {
  ValidatedChild,
  ValidatedGrandchild,
  ValidatedLists,
  ValidatedListsChild,
  ValidatedListsParent,
  ValidatedOther,
} from '../entities/exposure-classes.js'
import { RuleBase, RuleOverride } from '../entities/validation-rule-classes.js'

describe('Properties redeclared in a subclass', () => {
  test('should replace the ones of the parent, in the same position', () => {
    const { properties, required } = schemaOf(MemberOverride)

    assert.deepStrictEqual(Object.entries(properties), [
      ['id', { type: 'number', format: 'integer' }],
      ['status', { type: 'string', enum: ['open', 'closed'] }],
      ['note', { type: 'object', additionalProperties: true }],
      ['extra', { type: 'string' }],
      ['own', { type: 'boolean' }],
    ])
    // `extra` was optional in the parent
    assert.deepStrictEqual(required, ['id', 'status', 'note', 'extra', 'own'])
  })

  test('should use the last declaration of several levels', () => {
    const { properties, required } = schemaOf(MemberOverrideAgain)

    assert.deepStrictEqual(properties.status.enum, ['open'])
    assert.strictEqual(new Set(required).size, required.length)
  })

  test('should only replace the same kind of decorators', () => {
    assert.deepStrictEqual(schemaOf(RuleBase), {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 5 },
        amount: { type: 'number', format: 'integer', minimum: 1 },
      },
      required: ['amount'],
    })
    assert.deepStrictEqual(schemaOf(RuleOverride), {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 9 },
        amount: { type: 'number', format: 'integer', minimum: 1 },
      },
    })
  })

  test('should keep the rules of the parent without other ones', () => {
    const { properties, required } = schemaOf(ValidatedChild)

    assert.deepStrictEqual(properties, {
      email: { type: 'string', format: 'email', maxLength: 50 },
      mobile: { type: 'string', minLength: 3 },
      note: { type: 'string', minLength: 5 },
      amount: { type: 'number', format: 'integer', minimum: 1, maximum: 10 },
      title: { type: 'string' },
      short: { type: 'string', minLength: 2 },
      secret: { type: 'string', minLength: 8 },
    })
    assert.deepStrictEqual(required, ['email', 'mobile', 'short', 'secret'])
  })

  test('should replace them with any other rule', () => {
    const { properties } = schemaOf(ValidatedOther)

    assert.deepStrictEqual(properties.phone, { type: 'string' })
    assert.deepStrictEqual(properties.email, { type: 'string', maxLength: 80 })
    assert.strictEqual(properties.amount.minimum, 3)
    assert.strictEqual(properties.amount.maximum, undefined)
  })

  test('should apply the rules of every parent', () => {
    const { properties } = schemaOf(ValidatedGrandchild)

    assert.deepStrictEqual(properties.phone, { type: 'string', minLength: 3 })
    assert.deepStrictEqual(properties.email, {
      type: 'string',
      format: 'email',
      maxLength: 50,
    })
    assert.strictEqual(properties.amount.minimum, 3)
    assert.strictEqual(properties.amount.maximum, 10)
  })

  test('should only allow what every parent allows', () => {
    const text = { type: 'string' }

    assert.deepStrictEqual(schemaOf(ValidatedListsChild).properties, {
      tags: { type: 'array', items: text, minItems: 3 },
      kind: { ...text, enum: ['b'] },
      other: { ...text, not: { enum: ['a', 'b'] } },
      color: { ...text, enum: ['blue'] },
      size: { type: 'integer', format: 'int32' },
      // Nothing is valid, so it shows the nearest rule
      impossible: { ...text, enum: ['b'] },
    })
  })

  test('should not mix them when the class has its own rules', () => {
    const { properties: first } = schemaOf(ValidatedLists)
    const { properties: second } = schemaOf(ValidatedListsParent)

    assert.deepStrictEqual(first.kind.enum, ['a', 'b'])
    assert.strictEqual(second.tags.minItems, 1)
    assert.deepStrictEqual(second.kind.enum, ['b', 'c'])
    assert.deepStrictEqual(second.other.not.enum, ['b', 'a'])
    assert.deepStrictEqual(second.color.enum, ['blue', 'green'])
    assert.strictEqual(second.size.type, 'number')
  })

  test('should know every decorator of class-validator', () => {
    const kinds: Record<string, string[]> = {}
    for (const [name, create] of Object.entries(classValidator)) {
      class Sample {}
      try {
        const decorate = (create as any)({ name: 'x', validator: {} }, {})
        decorate(Sample.prototype, 'property')
      } catch {
        continue // It is not a decorator of properties
      }
      const [metadata] = classValidator
        .getMetadataStorage()
        .getTargetValidationMetadatas(Sample, '', false, false)
      if (metadata) (kinds[metadata.type] ??= []).push(name)
    }
    const { ruleDecorators, conditionDecorators } = constants

    assert.deepStrictEqual(
      kinds.customValidation!.sort(),
      [...ruleDecorators].sort()
    )
    assert.deepStrictEqual(
      kinds.conditionalValidation!.sort(),
      [...conditionDecorators].sort()
    )
  })
})

describe('Parameter properties of the constructor', () => {
  const properties = {
    body: { type: 'string' },
    id: { type: 'number', format: 'integer' },
    name: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
    count: { type: 'number', format: 'integer' },
    owner: {
      type: ['object', 'null'],
      properties: {
        id: { type: 'number', format: 'integer' },
        name: { type: 'string' },
      },
      required: ['id', 'name'],
    },
  }

  test('should be properties, unless they are private or plain', () => {
    assert.deepStrictEqual(schemaOf(ParameterProperties), {
      type: 'object',
      properties,
      required: ['body', 'id', 'tags', 'count', 'owner'],
    })
  })

  test('should be inherited', () => {
    assert.deepStrictEqual(schemaOf(ParameterPropertiesChild).properties, {
      ...properties,
      child: { type: 'boolean' },
    })
  })
})

describe('Classes with the same name', () => {
  test('should be told apart by the properties of the constructor', () => {
    const [first, second] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
        'a.ts': `export class Dto { id: number; name: string }`,
        'b.ts': `export class Dto {
          constructor(public id: number, private secret: string, readonly extra: boolean) {}
        }`,
      },
      `const a = class Dto { id; name }
       const b = class Dto {
         constructor(id, secret, extra) {
           this.id = id
           this.secret = secret
           this.extra = extra
         }
       }
       print(Object.keys(transform(a).schema.properties))
       print(Object.keys(transform(b).schema.properties))`
    )
    assert.deepStrictEqual(first, ['id', 'name'])
    assert.deepStrictEqual(second, ['id', 'extra'])
  })
  test('should respect filePath in any order of the calls', () => {
    const files = {
      'tsconfig.json': '{}',
      'a/same.ts': 'export class Same { a: string }',
      'b/same.ts': 'export class Same { b: string }',
    }
    const paths = ['', 'b/same', 'a/same', 'same', 'b/']
    const script = `
      class Same {}
      const call = filePath => transform(Same, filePath
        ? { sourceOptions: { isExternal: false, filePath } } : undefined)
      const keysOf = filePath => Object.keys(call(filePath).schema.properties)`

    const [first, second, shared] = runInProject(
      files,
      `${script}
       const paths = ${JSON.stringify(paths)}
       print(paths.map(keysOf))
       print(paths.toReversed().map(keysOf))
       print([
         call('') === call(''),
         call('') === call('a/same'),
         call('b/same') === call('b/'),
         call('') === call('b/same'),
       ])`
    )
    const alone = paths.map(
      path => runInProject(files, `${script}\nprint(keysOf('${path}'))`)[0]
    )

    assert.deepStrictEqual(alone, [['a'], ['b'], ['a'], ['a'], ['b']])
    assert.deepStrictEqual(first, alone)
    assert.deepStrictEqual(second, alone.toReversed())
    assert.deepStrictEqual(shared, [true, true, true, false])
  })
})
