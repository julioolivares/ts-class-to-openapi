import { test, describe } from 'node:test'
import assert from 'node:assert'
import { runInProject } from '../helpers.js'
import { schemaOf } from '../schema-of.js'
import { ChildOfMixin, WithDates } from '../entities/mixin-classes.js'

const STRING = { type: 'string' }
const DATE = { type: 'string', format: 'date-time' }

describe('Classes that extend the result of a call', () => {
  test('should have their properties and the ones of the parents', () => {
    const { properties, required } = schemaOf(WithDates)
    assert.deepStrictEqual(properties.base, { ...STRING, maxLength: 5 })
    assert.deepStrictEqual(properties.createdAt, DATE)
    assert.deepStrictEqual(properties.own, STRING)
    assert.deepStrictEqual(properties.shared, {
      type: 'object',
      additionalProperties: true,
    })
    assert.deepStrictEqual([...required].sort(), [
      'base',
      'createdAt',
      'own',
      'shared',
    ])

    const child = schemaOf(ChildOfMixin).properties
    assert.deepStrictEqual(child, {
      ...properties,
      last: { type: 'boolean' },
    })
  })

  test('should find a parent that is a property of an object', () => {
    const [schema] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "types": [] } }',
        'base.ts': 'export class Base { id: number }',
        'models.ts': `import { Base } from './base'
          declare const parents: { Base: typeof Base }
          export class Child extends parents.Base { name: string }`,
      },
      'print(transform(class Child {}).schema)'
    )

    assert.deepStrictEqual(Object.keys(schema.properties), ['id', 'name'])
  })

  test('should do the same if a constant has the result', () => {
    const [local, imported, external] = runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "strict": true, "module": "nodenext" } }',
        'node_modules/base/package.json':
          '{ "name": "base", "version": "1.0.0", "types": "index.d.ts" }',
        'node_modules/base/index.d.ts':
          'export declare const Base: new () => { hidden: string }',
        'mixin.ts': `
          type Constructor = new (...args: any[]) => object
          export const mixin = <T extends Constructor>(Parent: T) =>
            class extends Parent { extra: number }
          class Bar { bar: string }
          export const Shared = mixin(Bar)`,
        'models.ts': `
          import { mixin, Shared } from './mixin.js'
          import { Base } from 'base'
          class Foo { foo: string }
          const Mixed = mixin(Foo)
          export class Local extends Mixed { own: string }
          export class Imported extends Shared { own: string }
          export class External extends Base { own: string }`,
      },
      `for (const cls of [class Local {}, class Imported {}, class External {}]) {
         print(transform(cls).schema)
       }`
    )
    const schemaWith = (properties: Record<string, object>): object => ({
      type: 'object',
      properties,
      required: Object.keys(properties),
    })
    const extra = { type: 'number', format: 'integer' }
    assert.deepStrictEqual(
      local,
      schemaWith({ foo: STRING, extra, own: STRING })
    )
    assert.deepStrictEqual(
      imported,
      schemaWith({ bar: STRING, extra, own: STRING })
    )
    // The project does not say what it is
    assert.deepStrictEqual(external, schemaWith({ own: STRING }))
  })

  test('should not have the methods and getters of the parent', () => {
    const [omitted, partial] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
        'models.ts': `
          type Type<T> = new (...args: any[]) => T
          declare function OmitType<T, K extends keyof T>(
            cls: Type<T>, keys: readonly K[]
          ): Type<Omit<T, (typeof keys)[number]>>
          declare function PartialType<T>(cls: Type<T>): Type<Partial<T>>
          class Base {
            hidden: string
            /** How it is called */
            name: string
            toEntity(): Base { return this }
            get full(): string { return '' }
            get both(): string { return '' }
            set both(value: string) {}
          }
          export class Omitted extends OmitType(Base, ['hidden'] as const) {
            own: string
          }
          export class Partially extends PartialType(Base) { own: string }`,
      },
      `for (const cls of [class Omitted {}, class Partially {}]) {
         print(transform(cls).schema)
       }`
    )
    const name = { ...STRING, description: 'How it is called' }
    assert.deepStrictEqual(omitted, {
      type: 'object',
      properties: { name, own: STRING },
      required: ['name', 'own'],
    })
    assert.deepStrictEqual(partial, {
      type: 'object',
      properties: { hidden: STRING, name, own: STRING },
      required: ['own'],
    })
  })

  test('should follow the order of the calls and their type arguments', () => {
    const [nested, generic, external] = runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "strict": true, "module": "nodenext" } }',
        'node_modules/base/package.json':
          '{ "name": "base", "version": "1.0.0", "types": "index.d.ts" }',
        'node_modules/base/index.d.ts': `
          declare class Hidden { hidden: string }
          export declare const Base: typeof Hidden`,
        'models.ts': `
          import { Base } from 'base'
          type Constructor<T = any> = new (...args: any[]) => T
          const one = <T extends Constructor>(Parent: T) =>
            class extends Parent { value: string }
          const two = <T extends Constructor>(Parent: T) =>
            class extends Parent { value: 'two' }
          function holderOf<T>(_item: Constructor<T>) {
            return class { item: T }
          }
          class User { id: number }
          class Bar { bar: string }
          export class Nested extends two(one(Bar)) { own: string }
          export class Generic extends holderOf(User) { own: string }
          export class External extends Base { own: string }`,
      },
      `for (const cls of [class Nested {}, class Generic {}, class External {}]) {
         print(transform(cls).schema.properties)
       }`
    )
    assert.deepStrictEqual(nested.value, { ...STRING, enum: ['two'] })
    assert.deepStrictEqual(generic.item.properties, {
      id: { type: 'number', format: 'integer' },
    })
    assert.deepStrictEqual(external, { own: STRING })
  })

  test('should keep their own ones, whatever the call returns', () => {
    const [mixed, unknown] = runInProject(
      {
        'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
        'models.ts': `
          type Constructor<T> = new (...args: any[]) => T
          declare function partialOf<T>(cls: Constructor<T>): Constructor<Partial<T>>
          declare function build(): any
          class Base { base: string }
          export class Mixed extends partialOf(Base) { own: string }
          export class Unknown extends build() { own: string }`,
      },
      `for (const cls of [class Mixed {}, class Unknown {}]) {
         print(transform(cls).schema)
       }`
    )
    assert.deepStrictEqual(mixed, {
      type: 'object',
      properties: { base: STRING, own: STRING },
      required: ['own'],
    })
    assert.deepStrictEqual(unknown, {
      type: 'object',
      properties: { own: STRING },
      required: ['own'],
    })
  })
})
