import { test, describe } from 'node:test'
import assert from 'node:assert'
import { runInProject } from '../helpers.js'
import { schemaOf } from '../schema-of.js'
import {
  ConstantArguments,
  EachRules,
  NullableWithDecorators,
  SizedItems,
  TextFormats,
  UnionsOfArrays,
} from '../entities/validation-rule-classes.js'

const DECORATORS = `
  const rule = (...args: any[]): any => () => {}
  const Min = rule, Max = rule, MinLength = rule, Length = rule
  const Matches = rule, IsIn = rule`

/** Transforms the class `Sample` twice, and returns what it warned about. */
function transformSample(code: string): {
  properties: Record<string, any>
  warnings: string[]
} {
  const [properties, warnings] = runInProject(
    {
      'tsconfig.json':
        '{ "compilerOptions": { "strict": true, "experimentalDecorators": true } }',
      'sample.ts': `${DECORATORS}\n${code}`,
    },
    `const warnings = []
     console.warn = text => warnings.push(text)
     transform(class Sample {})
     print(transform(class Sample {}).schema.properties)
     print(warnings)`
  )
  return { properties, warnings }
}

describe('Arguments of the decorators', () => {
  test('should read constants', () => {
    const number = { type: 'number', format: 'integer' }

    assert.deepStrictEqual(schemaOf(ConstantArguments).properties, {
      variable: { type: 'string', minLength: 3 },
      negative: { ...number, minimum: -3, maximum: -1 },
      property: { type: 'string', minLength: 2, maxLength: 20 },
      element: { ...number, maximum: 99.5 },
      arithmetic: { ...number, minimum: 6, maximum: 24 },
      size: { type: 'string', enum: ['small', 'large'] },
    })
  })

  test('should omit anything else, and say it once', () => {
    const { properties, warnings } = transformSample(`
      let changes = 1
      declare const unknown: { min: number }
      const read = (): number => { throw new Error('Never run this') }
      export class Sample {
        @Min(changes) variable: number
        @Max(unknown.min) property: number
        @Min(read()) call: number
        @Length(1, read()) half: string
        @MinLength(Number('5')) conversion: string
        @Min(1 / 0) infinite: number
        @IsIn([read()]) list: number
      }`)
    const number = { type: 'number', format: 'integer' }

    assert.deepStrictEqual(properties, {
      variable: number,
      property: number,
      call: number,
      half: { type: 'string', minLength: 1 },
      conversion: { type: 'string' },
      infinite: number,
      list: number,
    })
    assert.strictEqual(warnings.length, 7)
    assert.match(
      warnings[0]!,
      /Sample\.variable: @Min\(\) .* so "minimum" is omitted/
    )
    assert.match(
      warnings[3]!,
      /Sample\.half: @Length\(\) .* so "maxLength" is omitted/
    )
  })
})

describe('Decorators of a nullable property', () => {
  test('should not remove null', () => {
    const nullable = { type: ['string', 'null'] }
    const color = { ...nullable, enum: ['red', 'blue', null] }

    assert.deepStrictEqual(schemaOf(NullableWithDecorators).properties, {
      text: nullable,
      whole: { type: ['integer', 'null'], format: 'int32', minimum: 1 },
      flag: { type: ['boolean', 'null'] },
      email: { ...nullable, format: 'email' },
      color,
      looseColor: color,
      oneOf: { ...nullable, enum: ['a', 'b', null] },
      list: { type: ['array', 'null'], items: { type: 'string' } },
      names: {
        type: ['array', 'null'],
        items: { type: 'string', minLength: 2 },
        minItems: 1,
      },
      optional: nullable,
      colors: {
        type: ['array', 'null'],
        items: { type: 'string', enum: ['red', 'blue'] },
      },
    })
  })
})

describe('Decorators of a union', () => {
  test('should keep every type that they accept', () => {
    const text = { type: 'string', minLength: 2 }

    assert.deepStrictEqual(schemaOf(UnionsOfArrays).properties, {
      lists: {
        anyOf: [
          { type: 'array', items: { type: 'string' } },
          { type: 'array', items: { type: 'number' } },
        ],
      },
      nullable: {
        anyOf: [
          { type: 'array', items: { type: 'string' } },
          {
            type: 'array',
            prefixItems: [
              { type: 'number', format: 'integer' },
              { type: 'number', format: 'integer' },
            ],
            minItems: 2,
            maxItems: 2,
          },
          { type: 'null' },
        ],
      },
      onlyList: { type: 'array', items: { type: 'string' } },
      limited: {
        anyOf: [
          { type: 'array', items: text },
          { type: 'array', prefixItems: [text], minItems: 1, maxItems: 1 },
        ],
        minItems: 1,
      },
      // Equal once the decorator says what their items are
      texts: { type: 'array', items: { type: 'string' } },
      numbers: {
        type: ['array', 'null'],
        items: { type: 'number', format: 'double' },
      },
      text: { type: 'string' },
    })
  })
})

describe('Rules for every element of an array', () => {
  test('should go to the items only with each: true', () => {
    const arrayOf = (items: object): object => ({ type: 'array', items })

    assert.deepStrictEqual(schemaOf(EachRules).properties, {
      numbers: arrayOf({ type: 'number', minimum: 1, maximum: 5 }),
      positives: arrayOf({ type: 'number', exclusiveMinimum: 0 }),
      texts: arrayOf({ type: 'string', minLength: 1, maxLength: 3 }),
      both: {
        type: 'array',
        items: { type: 'string', maxLength: 4 },
        maxLength: 9,
      },
      patterns: arrayOf({ type: 'string', pattern: '^a' }),
      ids: arrayOf({ type: 'string', format: 'uuid' }),
      links: arrayOf({ type: 'string', format: 'uri' }),
      dates: arrayOf({ type: 'string', format: 'date-time' }),
      withoutEach: { type: 'array', items: { type: 'number' }, minimum: 1 },
      disabled: { type: 'array', items: { type: 'string' }, minLength: 2 },
    })
  })

  test('should replace the values of a union of literals', () => {
    assert.deepStrictEqual(schemaOf(SizedItems).properties, {
      sizes: {
        type: 'array',
        items: { type: 'string', enum: ['small', 'large'] },
      },
      untouched: {
        type: 'array',
        items: { type: 'string', enum: ['small', 'medium', 'large'] },
      },
    })
  })
})

describe('Formats and patterns', () => {
  test('should describe texts and positive numbers', () => {
    assert.deepStrictEqual(schemaOf(TextFormats).properties, {
      literal: { type: 'string', pattern: '^\\d+$' },
      constant: { type: 'string', pattern: '^[A-Z]{3}$' },
      text: { type: 'string', pattern: '^[a-z]+$' },
      two: { type: 'string', pattern: '^a', allOf: [{ pattern: 'z$' }] },
      harmlessFlag: { type: 'string', pattern: '^\\w+$' },
      url: { type: 'string', format: 'uri' },
      uuid: { type: 'string', format: 'uuid' },
      date: { type: 'string', format: 'date-time' },
      nullable: { type: ['string', 'null'], format: 'uuid' },
      positive: { type: 'number', format: 'integer', exclusiveMinimum: 0 },
    })
  })

  test('should omit a pattern whose flags change what it means', () => {
    const { properties, warnings } = transformSample(`
      const IGNORE_CASE = /^b$/i
      export class Sample {
        @Matches(/^a$/i) literal: string
        @Matches(IGNORE_CASE) constant: string
        @Matches('^c$', 'i') modifiers: string
        @Matches(new RegExp('^d$')) built: string
        @Matches(/^[a-z--e]$/v) sets: string
      }`)

    for (const [name, schema] of Object.entries(properties)) {
      assert.deepStrictEqual(schema, { type: 'string' }, name)
    }
    assert.strictEqual(warnings.length, 5)
    assert.match(warnings[0]!, /Sample\.literal: @Matches\(\) has the flag "i"/)
    assert.match(warnings[4]!, /Sample\.sets: @Matches\(\) has the flag "v"/)
  })
})
