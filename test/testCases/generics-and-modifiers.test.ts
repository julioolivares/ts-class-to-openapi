import assert from 'node:assert'
import { describe, it } from 'node:test'
import { transform } from '../../src/index.js'
import { AccessorAndModifiers } from '../entities/evaluation/modifiers.js'
import { ConcreteString } from '../entities/evaluation/generics.js'
import {
  paginatedModule,
  UserReference,
} from '../entities/evaluation/baePaginatedResponse-classes.js'

describe('Evaluation of Edge Cases', () => {
  it('should handle modifiers correctly (exclude private/static, include getters?)', () => {
    const { schema } = transform(AccessorAndModifiers)
    const props = schema.properties || {}

    // Public should be present
    assert.ok(props['publicProp'], 'Public property should be present')
  })

  it('should handle generic inheritance', () => {
    const { schema } = transform(ConcreteString)
    const props = schema.properties || {}

    assert.ok(props['other'], 'Own property should be present')
    assert.ok(props['data'], 'Inherited property should be present')

    assert.strictEqual(
      props['data'].type,
      'string',
      'Inherited generic type should be resolved'
    )
  })

  it('should resolve generic array property to the concrete class schema', () => {
    const { schema } = transform(paginatedModule.UserReference)
    const props = schema.properties || {}

    // Its rows are the class itself
    assert.strictEqual(props['rows'].type, 'array', 'rows should be an array')
    assert.deepStrictEqual(props['rows'].items, {
      $ref: '#/components/schemas/UserReference',
    })
    assert.strictEqual(props['name'].type, 'string')
    assert.strictEqual(props['email'].type, 'string')
  })
})
