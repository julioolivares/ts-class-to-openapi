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
  const Matches = rule, IsIn = rule, IsNotIn = rule, IsEnum = rule
  const IsPositive = rule, IsInt = rule, IsNumber = rule, MaxLength = rule
  const IsNotEmpty = rule, ArrayNotEmpty = rule, IsOptional = rule
  const ArrayMinSize = rule, ArrayMaxSize = rule`

/** Transforms the class `Sample` twice, and returns what it warned about. */
function transformSample(code: string): {
  properties: Record<string, any>
  required: string[]
  warnings: string[]
} {
  const [{ properties, required }, warnings] = runInProject(
    {
      'tsconfig.json':
        '{ "compilerOptions": { "strict": true, "experimentalDecorators": true } }',
      'sample.ts': `${DECORATORS}\n${code}`,
    },
    `const warnings = []
     console.warn = text => warnings.push(text)
     transform(class Sample {})
     print(transform(class Sample {}).schema)
     print(warnings)`
  )
  return { properties, required, warnings }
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

describe('Decorators without a value', () => {
  test('should add nothing, and only warn if there was one to read', () => {
    const { properties, warnings } = transformSample(`
      export class Sample {
        @IsIn() oneOf: string
        @IsIn([]) noValues: string
        @IsNotIn() forbidden: string
        @IsNotIn([]) nothingForbidden: string
        @IsEnum() listed: string
        @Matches() pattern: string
        @Matches('^a', 5) flags: string
        @MinLength() size: string
        @Length() range: string
      }`)

    for (const schema of Object.values(properties)) {
      assert.deepStrictEqual(schema, { type: 'string' })
    }
    assert.strictEqual(warnings.length, 1)
    assert.match(warnings[0]!, /Sample\.flags: @Matches\(\) has flags/)
  })

  test('should read the ones of objects, lists and namespaces', () => {
    const { properties, warnings } = transformSample(`
      const validators = { Max }
      const SIZES = ['s', 'm']
      const FROZEN = Object.freeze({ max: 7, 'text key': 3, 5: 9 })
      const max = 12
      const SHORTHAND = { max }
      const first = second
      const second = first
      export class Sample {
        @IsIn(['xs', ...SIZES]) size: string
        @Max(FROZEN.max) frozen: number
        @Max(FROZEN['text key']) text: number
        @Max(FROZEN[5]) index: number
        @Max(SHORTHAND.max) shorthand: number
        @validators.Max(5) namespace: number
        @(validators['Max'](5)) unknown: number
        @Max(first) endless: number
        @Max('10' - 3) mixed: number
      }`)
    const number = { type: 'number', format: 'integer' }

    assert.deepStrictEqual(properties, {
      size: { type: 'string', enum: ['xs', 's', 'm'] },
      frozen: { ...number, maximum: 7 },
      text: { ...number, maximum: 3 },
      index: { ...number, maximum: 9 },
      shorthand: { ...number, maximum: 12 },
      namespace: { ...number, maximum: 5 },
      unknown: number,
      endless: number,
      mixed: number,
    })
    assert.deepStrictEqual(
      warnings.map(warning => /Sample\.\w+/.exec(warning)?.[0]),
      ['Sample.endless', 'Sample.mixed']
    )
  })

  test('should omit what the code of an object does not say', () => {
    const { properties, warnings } = transformSample(`
      const KEY = 'max'
      const COMPUTED = { [KEY]: 5 }
      const GETTER = { get max() { return 5 } }
      export class Sample {
        @Max(COMPUTED.max) computed: number
        @Max(GETTER.max) getter: number
        @Max(missing) missing: number
        @MinLength('a' - 'b') text: string
      }`)

    const number = { type: 'number', format: 'integer' }
    assert.deepStrictEqual(properties, {
      computed: number,
      getter: number,
      missing: number,
      text: { type: 'string' },
    })
    assert.strictEqual(warnings.length, 4)
  })

  test('should read enums and objects without as const', () => {
    const { properties } = transformSample(`
      enum Color { Red = 'red', Blue = 'blue' }
      const KINDS = { a: 'one', b: 'two' }
      const SIZES = { small: 1, large: 2, isOpen: true }
      export class Sample {
        @IsEnum(Color) color: (Color)
        @IsEnum(Color, { each: true }) colors: (Color)[]
        @IsEnum(Color) nullable: (Color | null)
        @IsEnum(KINDS) kind: string
        @IsEnum(SIZES) size: number
      }`)

    const color = { type: 'string', enum: ['red', 'blue'] }
    assert.deepStrictEqual(properties.color, color)
    assert.deepStrictEqual(properties.colors.items, color)
    assert.deepStrictEqual(properties.nullable.enum, ['red', 'blue', null])
    assert.deepStrictEqual(properties.kind.enum, ['one', 'two'])
    assert.deepStrictEqual(properties.size.enum, [1, 2])
  })

  test('should warn about a parent that has no name', () => {
    const [schema, warnings] = runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "types": [], "experimentalDecorators": true } }',
        'parent.ts': `${DECORATORS}
          export default class { @Min(Number('1')) id: number }`,
        'sample.ts': `import Parent from './parent'
          export class Sample extends Parent { parent: Parent }`,
      },
      `const warnings = []
       console.warn = text => warnings.push(text)
       print(transform(class Sample {}).schema)
       print(warnings)`
    )

    assert.deepStrictEqual(schema.properties, {
      id: { type: 'number', format: 'integer' },
      parent: { type: 'object' },
    })
    assert.strictEqual(warnings.length, 1)
    assert.match(warnings[0], /default\.id: @Min\(\)/)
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
  test('should have the first type that they accept', () => {
    const text = { type: 'string', minLength: 2 }

    assert.deepStrictEqual(schemaOf(UnionsOfArrays).properties, {
      lists: { type: 'array', items: { type: 'string' } },
      nullable: { type: ['array', 'null'], items: { type: 'string' } },
      onlyList: { type: 'array', items: { type: 'string' } },
      limited: { type: 'array', items: text, minItems: 1 },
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

describe('Several rules for the same keyword', () => {
  /** Writes the decorators in both orders. */
  const schemasOf = (type: string, ...rules: string[]): any[] => {
    const { properties, warnings } = transformSample(`
      export class Sample {
        ${rules.join(' ')} one: ${type}
        ${[...rules].reverse().join(' ')} other: ${type}
      }`)
    assert.deepStrictEqual(warnings, [])
    return [properties.one, properties.other]
  }

  test('should apply the strictest one in any order', () => {
    const list = { type: 'array', items: { type: 'string' } }
    const text = { type: 'string' }
    const number = { type: 'number', format: 'integer' }
    const cases: [type: string, rules: string[], expected: object][] = [
      [
        'string[]',
        ['@ArrayMinSize(3)', '@ArrayNotEmpty()'],
        { ...list, minItems: 3 },
      ],
      [
        'string[]',
        ['@ArrayMinSize(0)', '@ArrayNotEmpty()'],
        { ...list, minItems: 1 },
      ],
      [
        'string[]',
        ['@ArrayMaxSize(5)', '@ArrayMaxSize(2)'],
        { ...list, maxItems: 2 },
      ],
      [
        'string',
        ['@Length(2, 10)', '@MinLength(4)', '@MaxLength(20)'],
        { ...text, minLength: 4, maxLength: 10 },
      ],
      ['string', ['@IsNotEmpty()', '@MinLength(4)'], { ...text, minLength: 4 }],
      [
        'number',
        ['@Min(5)', '@Min(1)', '@Max(7)', '@Max(9)'],
        { ...number, minimum: 5, maximum: 7 },
      ],
      [
        'number',
        ['@Min(5)', '@IsPositive()'],
        { ...number, minimum: 5, exclusiveMinimum: 0 },
      ],
      [
        'number',
        ['@IsInt()', '@IsNumber()'],
        { type: 'integer', format: 'int32' },
      ],
      [
        'string',
        ["@IsIn(['a', 'b'])", "@IsIn(['b', 'c'])"],
        { ...text, enum: ['b'] },
      ],
      [
        'string[]',
        ['@MinLength(3, { each: true })', '@MinLength(2, { each: true })'],
        { type: 'array', items: { ...text, minLength: 3 } },
      ],
    ]
    for (const [type, rules, expected] of cases) {
      const name = rules.join(' ')
      for (const schema of schemasOf(type, ...rules)) {
        assert.deepStrictEqual(schema, expected, name)
      }
    }
  })

  test('should not require an optional property in any order', () => {
    const { required } = transformSample(`
      export class Sample {
        @IsOptional() @IsNotEmpty() first: string
        @IsNotEmpty() @IsOptional() last: string
        @IsOptional() @ArrayNotEmpty() list: string[]
        @ArrayNotEmpty() @IsOptional() listLast: string[]
        @IsNotEmpty() required?: string
        @ArrayNotEmpty() requiredList?: string[]
      }`)
    assert.deepStrictEqual(required, ['required', 'requiredList'])
  })

  test('should forbid the values of every rule', () => {
    const [one, other] = schemasOf(
      'string',
      "@IsNotIn(['a'])",
      "@IsNotIn(['b', 'a'])"
    )
    assert.deepStrictEqual(one.not.enum, ['a', 'b'])
    assert.deepStrictEqual(other.not.enum, ['b', 'a'])
  })
})

describe('An enum that cannot be read', () => {
  test('should be omitted with a warning, like a list', () => {
    const { properties, warnings } = transformSample(`
      enum Color { Red = 'red' }
      declare function load(): any
      export class Sample {
        @IsEnum(load()) color: string
        @IsIn(load()) list: string
        @IsEnum(Color) known: string
      }`)

    assert.deepStrictEqual(properties, {
      color: { type: 'string' },
      list: { type: 'string' },
      known: { type: 'string', enum: ['red'] },
    })
    assert.strictEqual(warnings.length, 2)
    assert.match(
      warnings[0]!,
      /Sample\.color: @IsEnum\(\) .* so "enum" is omitted/
    )
    assert.strictEqual(
      warnings[1],
      warnings[0]!.replace('color', 'list').replace('IsEnum', 'IsIn')
    )
  })
})
