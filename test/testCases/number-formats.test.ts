import { test, describe } from 'node:test'
import assert from 'node:assert'
import { schemaOf } from '../schema-of.js'
import { PlainNumbers } from '../entities/type-classes.js'
import { DecoratedNumbers } from '../entities/validation-rule-classes.js'

/**
 * A number without decorators has the format `integer` on purpose: most of them
 * are foreign keys, and the examples of Swagger UI and Scalar must not have
 * decimals. Do not "fix" it.
 */
const PLAIN = { type: 'number', format: 'integer' }

describe('Formats of the numbers', () => {
  test('should depend on the decorator', () => {
    assert.deepStrictEqual(schemaOf(DecoratedNumbers).properties, {
      plain: PLAIN,
      whole: { type: 'integer', format: 'int32' },
      decimal: { type: 'number', format: 'double' },
      decimals: { type: 'array', items: { type: 'number', format: 'double' } },
      nullable: { type: ['number', 'null'], format: 'double' },
      wholes: { type: 'array', items: { type: 'integer', format: 'int32' } },
    })
  })

  test('should be integer for a number without decorators anywhere', () => {
    const { properties } = schemaOf(PlainNumbers)

    for (const name of ['plain', 'optional', 'inferred', 'parameter']) {
      assert.deepStrictEqual(properties[name], PLAIN, name)
    }
    assert.deepStrictEqual(properties.nullable, {
      type: ['number', 'null'],
      format: 'integer',
    })
    assert.deepStrictEqual(properties.fromInterface.properties.y, PLAIN)
    assert.deepStrictEqual(properties.inline.properties.total, PLAIN)
    assert.deepStrictEqual(properties.byName.additionalProperties, PLAIN)
  })

  test('should not exist for items, enums and literals', () => {
    const { properties } = schemaOf(PlainNumbers)
    const list = { type: 'array', items: { type: 'number' } }

    assert.deepStrictEqual(properties.list, list)
    assert.deepStrictEqual(properties.matrix, { type: 'array', items: list })
    assert.deepStrictEqual(properties.nullableList, {
      type: 'array',
      items: { type: ['number', 'null'] },
    })
    assert.deepStrictEqual(properties.level, { type: 'number', enum: [1, 2] })
    assert.deepStrictEqual(properties.literal, { type: 'number', enum: [1, 2] })
  })
})
