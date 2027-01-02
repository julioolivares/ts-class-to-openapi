import assert from 'node:assert'
import { describe, it } from 'node:test'
import { transform } from '../../src/index.js'
import { ThrowingClass as ClassA } from '../entities/collision/throwing/class-a.js'
import { ThrowingClass as ClassB } from '../entities/collision/throwing/class-b.js'
import { ArrayCollision as StringArrayClass } from '../entities/collision/arrays/string-array.js'
import { ArrayCollision as NumberArrayClass } from '../entities/collision/arrays/number-array.js'

describe('Advanced Class Collision Handling', () => {
  it('should correctly identify throwing classes using metadata or other means', () => {
    // This is expected to fail currently if we rely only on instantiation
    const { schema: schemaA } = transform(ClassA)
    assert.strictEqual(
      schemaA.properties?.['uniqueA']?.type,
      'string',
      'Should find uniqueA in ClassA'
    )
    assert.strictEqual(
      schemaA.properties?.['uniqueB'],
      undefined,
      'Should not find uniqueB in ClassA'
    )

    const { schema: schemaB } = transform(ClassB)
    assert.strictEqual(
      schemaB.properties?.['uniqueB']?.type,
      'boolean',
      'Should find uniqueB in ClassB'
    )
    assert.strictEqual(
      schemaB.properties?.['uniqueA'],
      undefined,
      'Should not find uniqueA in ClassB'
    )
  })

  it('should correctly identify classes with different array content types', () => {
    // This is expected to fail currently as checkTypeMatch is loose for arrays
    const { schema: schemaString } = transform(StringArrayClass)
    assert.strictEqual(
      schemaString.properties?.['tags'].items?.type,
      'string',
      'Should identify string array'
    )

    const { schema: schemaNumber } = transform(NumberArrayClass)
    assert.strictEqual(
      schemaNumber.properties?.['tags'].items?.type,
      'number',
      'Should identify number array'
    )
  })

  it('should answer for something that is not a class', () => {
    // TypeScript does not allow it, but JavaScript does
    for (const value of [() => {}, {}]) {
      Object.defineProperty(value, 'name', { value: 'ThrowingClass' })
      const { name, schema } = transform(value as typeof ClassA)

      assert.strictEqual(name, 'ThrowingClass')
      assert.ok(Object.keys(schema.properties).length > 0)
    }
  })
})
