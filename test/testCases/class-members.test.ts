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

  test('should replace the decorators, and what they say of required', () => {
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
        amount: { type: 'number', format: 'integer' },
      },
      required: ['name'],
    })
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
})
