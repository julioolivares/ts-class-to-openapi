import assert from 'node:assert'
import { describe, it } from 'node:test'
import { transform } from '../../src/index.js'
import {
  PaginatedResponse,
  SingleGeneric,
  UserEntity,
  ProductEntity,
  PersonWithAddress,
} from '../entities/generic-args-classes.js'

const STRING = { type: 'string' }
const NUMBER = { type: 'number', format: 'integer' }
const BOOLEAN = { type: 'boolean' }

const objectWith = (properties: Record<string, object>): object => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
})

const PRODUCT = objectWith({
  id: NUMBER,
  title: STRING,
  price: NUMBER,
  inStock: BOOLEAN,
})
const USER = objectWith({
  id: NUMBER,
  name: STRING,
  email: STRING,
  createdAt: { type: 'string', format: 'date-time' },
})
const PERSON = objectWith({
  name: STRING,
  address: objectWith({ street: STRING, city: STRING, zipCode: STRING }),
})

const pageOf = (items: object): object =>
  objectWith({
    cursor: STRING,
    rows: { type: 'array', items },
    next: BOOLEAN,
    prev: BOOLEAN,
  })

const toJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('Generic classes given to transform', () => {
  it('should resolve generic array property with a class reference', () => {
    // The only call of the project that says it in this way
    assert.deepStrictEqual(toJson(transform(PaginatedResponse<UserEntity>)), {
      name: 'PaginatedResponse',
      schema: pageOf(USER),
    })
  })

  it('should resolve generic single property with a class reference', () => {
    // The only call of the project that says it in this way
    assert.deepStrictEqual(toJson(transform(SingleGeneric<ProductEntity>)), {
      name: 'SingleGeneric',
      schema: objectWith({ data: PRODUCT, label: STRING }),
    })
  })

  it('should resolve generic with a class that has nested class properties', () => {
    const { schema } = transform(SingleGeneric, {
      typeArguments: [PersonWithAddress],
    })
    assert.deepStrictEqual(
      toJson(schema),
      objectWith({ data: PERSON, label: STRING })
    )
  })

  it('should work with different class args for same generic class', () => {
    const people = transform(PaginatedResponse<PersonWithAddress>, {
      typeArguments: [PersonWithAddress],
    })
    const products = transform(PaginatedResponse<ProductEntity>, {
      typeArguments: [ProductEntity],
    })

    assert.deepStrictEqual(toJson(people), {
      name: 'PaginatedResponse',
      schema: pageOf(PERSON),
    })
    assert.deepStrictEqual(toJson(products), {
      name: 'PaginatedResponse',
      schema: pageOf(PRODUCT),
    })
  })
})
