import { test, describe, mock } from 'node:test'
import assert from 'node:assert'
import { transform } from '../../src/index.js'
import type { SchemaType } from '../../src/index.js'
import { PropertyRules } from '../../src/property-rules.js'
import { classNamed, compilersStartedBy, runInProject } from '../helpers.js'
import {
  Account,
  AccountPage,
  AccountSecret,
  AccountTeam,
  AccountTeamPage,
  BothOnClass,
  CaptionChild,
  ConditionalExposure,
  ExcludedOneWay,
  ExposedGetterKey,
  ExposedGetters,
  ExposedGettersChild,
  ExposedParameters,
  ExposureChild,
  KeyWithGroups,
  KeyWithVersion,
  MovedKeyChild,
  OnlyExposed,
  OnlyExposedChild,
  OnlyExposedKeyChild,
  OnlyExposedMovedKey,
  ParameterKey,
  RepeatedKeys,
  SeveralExposures,
} from '../entities/exposure-classes.js'

type Mode = 'input' | 'output' | undefined
type Class = new (...args: any[]) => object

const optionsOf = (mode: Mode) => (mode ? { direction: mode } : {})

const toJson = (schema: SchemaType): Record<string, any> =>
  JSON.parse(JSON.stringify(schema))

const schemaOf = (cls: Class, mode?: Mode): Record<string, any> =>
  toJson(transform(cls, optionsOf(mode)).schema)

/** The keys, with a `?` in the ones that are not required. */
function keysOf(cls: Class, mode?: Mode): string[] {
  const { properties, required = [] } = schemaOf(cls, mode)
  assert.strictEqual(new Set(required).size, required.length)
  return Object.keys(properties).map(key =>
    required.includes(key) ? key : `${key}?`
  )
}

const text = { type: 'string' }
const number = { type: 'number', format: 'integer' }
const date = { type: 'string', format: 'date-time' }

describe('Directions of transform', () => {
  const secret = {
    none: {
      type: 'object',
      properties: { secret_id: number, answer: text, createdAt: date },
      required: ['secret_id', 'answer', 'createdAt'],
    },
    input: {
      type: 'object',
      properties: { secret_id: number, answer: text },
      required: ['secret_id', 'answer'],
    },
    output: {
      type: 'object',
      properties: { secret_id: number, createdAt: date },
      required: ['secret_id', 'createdAt'],
    },
  }

  test('should apply the rules of each one', () => {
    assert.deepStrictEqual(keysOf(Account), [
      'id',
      'password',
      'createdAt',
      'full_name',
      'nick_name?',
    ])
    assert.deepStrictEqual(keysOf(Account, 'input'), [
      'id',
      'password',
      'full_name',
      'nick_name?',
    ])
    assert.deepStrictEqual(keysOf(Account, 'output'), [
      'id',
      'createdAt',
      'full_name',
      'nick_name?',
    ])
  })

  test('should give each one its own result, in any order', () => {
    const modes: Mode[] = [undefined, 'input', 'output']
    for (const first of modes) {
      for (const second of modes) {
        const cls = classNamed('AccountSecret')
        for (const mode of [first, second, ...modes, ...modes]) {
          assert.deepStrictEqual(schemaOf(cls, mode), secret[mode ?? 'none'])
        }
      }
    }
  })

  test('should return the same object in each one, apart', () => {
    const cls = classNamed('AccountSecret')
    const modes: Mode[] = ['output', undefined, 'input']
    const call = (mode: Mode) => transform(cls, optionsOf(mode))
    const first = modes.map(call)
    const second = modes.map(call)

    assert.strictEqual(new Set([...first, ...second]).size, 6)
    modes.forEach((mode, index) => {
      assert.strictEqual(call(mode), second[index])
      assert.strictEqual(first[index]!.schema, second[index]!.schema)
    })
    assert.strictEqual(new Set(second.map(({ schema }) => schema)).size, 3)
  })

  test('should return a new object for the generic classes', () => {
    const call = (mode: Mode) =>
      transform(AccountPage<AccountSecret>, optionsOf(mode)).schema

    for (const mode of ['input', undefined, 'output', 'input'] as const) {
      const schema = call(mode)
      const page = {
        type: 'object',
        properties: {
          rows: { type: 'array', items: secret[mode ?? 'none'] },
          next_page: number,
        },
        required: ['rows', 'next_page'],
      }
      assert.deepStrictEqual(toJson(schema), page)
      schema.properties.rows = null
      assert.deepStrictEqual(toJson(call(mode)), page)
    }
  })

  test('should respect the class chosen by filePath', () => {
    const cls = classNamed('AccountSecret')
    const sourceOptions = {
      isExternal: false,
      filePath: 'exposure-classes.ts',
    } as any
    for (const direction of ['output', 'input'] as const) {
      const { schema } = transform(cls, { direction, sourceOptions })
      assert.deepStrictEqual(toJson(schema), secret[direction])
    }
  })

  test('should reach every class inside', () => {
    for (const mode of [undefined, 'input', 'output'] as const) {
      const item = secret[mode ?? 'none']
      assert.deepStrictEqual(schemaOf(AccountTeam, mode).properties, {
        owner: item,
        members: { type: 'array', items: item },
        guest: { ...item, type: ['object', 'null'] },
        byName: { type: 'object', properties: {}, additionalProperties: item },
      })
      assert.deepStrictEqual(schemaOf(AccountTeamPage, mode).properties, {
        rows: { type: 'array', items: item },
        next_page: number,
      })
    }
  })

  test('should choose the properties of each class only once', () => {
    const select = mock.method(PropertyRules.prototype, 'select')
    try {
      for (const mode of [undefined, 'input', 'output', 'input'] as const) {
        transform(classNamed('SharedOwner'), optionsOf(mode))
      }
      const chosen = select.mock.calls.map(
        ({ arguments: [{ owner }, , direction] }) =>
          `${owner.name!.text} ${direction}`
      )
      assert.strictEqual(new Set(chosen).size, chosen.length)
      assert.ok(chosen.includes('SharedItem input'))
    } finally {
      select.mock.restore()
    }
  })

  test('should reject any other one before doing anything', () => {
    const started = compilersStartedBy(() => {
      for (const direction of ['Input', '', null, 1, {}, ['input']]) {
        assert.throws(
          () => transform(Account, { direction } as any),
          (error: unknown) =>
            error instanceof TypeError &&
            /direction.*'input' or 'output'/.test(error.message)
        )
      }
    })
    assert.strictEqual(started.length, 0)
    assert.ok(transform(Account, { direction: undefined } as any))
  })
})

describe('@Exclude() and @Expose() on a class', () => {
  test('should only keep the properties that are exposed', () => {
    assert.deepStrictEqual(keysOf(OnlyExposed), ['id', 'full_name'])
    assert.deepStrictEqual(keysOf(OnlyExposed, 'input'), ['id', 'code'])
    assert.deepStrictEqual(keysOf(OnlyExposed, 'output'), [
      'id',
      'createdAt',
      'full_name',
    ])
  })

  test('should not count in the subclasses', () => {
    assert.deepStrictEqual(keysOf(OnlyExposedChild, 'output'), [
      'id',
      'password',
      'createdAt',
      'code',
      'full_name',
      'extra',
    ])
  })

  test('should not exclude anything with both', () => {
    assert.deepStrictEqual(keysOf(BothOnClass, 'output'), ['id'])
  })

  test('should apply in both directions, as class-transformer does', () => {
    assert.deepStrictEqual(keysOf(ExcludedOneWay), ['id', 'name'])
    assert.deepStrictEqual(keysOf(ExcludedOneWay, 'input'), ['id'])
    assert.deepStrictEqual(keysOf(ExcludedOneWay, 'output'), ['id'])
  })
})

describe('@Expose() on a getter', () => {
  test('should be part of the output', () => {
    assert.deepStrictEqual(schemaOf(ExposedGetters), {
      type: 'object',
      properties: {
        first: text,
        fullName: { ...text, description: 'Both names.' },
        name_length: number,
        label: text,
      },
      required: ['first', 'fullName', 'name_length', 'label'],
    })
    const output = schemaOf(ExposedGetters, 'output')
    assert.deepStrictEqual(output.properties.onlyOutput, {
      type: ['object', 'null'],
      properties: { secret_id: number, createdAt: date },
      required: ['secret_id', 'createdAt'],
    })
    assert.deepStrictEqual(output.required, [
      'first',
      'fullName',
      'name_length',
      'onlyOutput',
      'label',
    ])
  })

  test('should not be part of the input', () => {
    assert.deepStrictEqual(keysOf(ExposedGetters, 'input'), ['first'])
  })

  test('should also apply to the getter of a subclass', () => {
    assert.deepStrictEqual(
      schemaOf(ExposedGettersChild, 'output').properties.fullName,
      { ...text, enum: ['child'] }
    )
  })
})

describe('Rules that depend on the options of each call', () => {
  test('should keep the property, but never as required', () => {
    for (const mode of [undefined, 'input', 'output'] as const) {
      assert.deepStrictEqual(keysOf(ConditionalExposure, mode), [
        'role?',
        'added?',
        'old_name?',
        'audited?',
        'confirmed?',
        'always',
      ])
    }
  })
})

describe('Several rules for one property', () => {
  test('should inherit the ones of the parent', () => {
    assert.deepStrictEqual(keysOf(ExposureChild), [
      'full_name',
      'e_mail',
      'pin',
    ])
    assert.deepStrictEqual(keysOf(ExposureChild, 'output'), [
      'full_name',
      'e_mail',
    ])
    assert.deepStrictEqual(keysOf(ExposureChild, 'input'), [
      'full_name',
      'e_mail',
      'pin',
    ])
    assert.deepStrictEqual(schemaOf(ExposureChild).properties.full_name, {
      ...text,
      enum: ['child'],
    })
  })

  test('should do the same as class-transformer', () => {
    assert.deepStrictEqual(keysOf(SeveralExposures), [
      'first',
      'notReturned',
      'forInput',
      'forOutput',
      'returned',
    ])
    assert.deepStrictEqual(keysOf(SeveralExposures, 'input'), [
      'first',
      'notReturned',
      'in_name',
      'forOutput',
      'both_name',
      'returned_name?',
    ])
    assert.deepStrictEqual(keysOf(SeveralExposures, 'output'), [
      'first',
      'in_name',
      'out_name',
      'returned_name',
    ])
  })

  test('should choose one of the properties with the same key', () => {
    // The last one is written over the first one
    for (const mode of [undefined, 'output'] as const) {
      assert.deepStrictEqual(schemaOf(RepeatedKeys, mode), {
        type: 'object',
        properties: { title: text, code: text },
        required: ['code'],
      })
    }
    // The first one with that name receives the value, and `second` keeps its
    // own name
    assert.deepStrictEqual(schemaOf(RepeatedKeys, 'input'), {
      type: 'object',
      properties: { title: text, code: number, second: text },
      required: ['code', 'second'],
    })
    // The getters are written after the properties
    assert.deepStrictEqual(schemaOf(ExposedGetterKey, 'output').properties, {
      name: { ...text, enum: ['label'] },
    })
  })

  test('should show the keys that the input reads', () => {
    // Without groups, `price` is ignored and `publicPrice` arrives. With them
    // it is the opposite, so nothing is sure.
    assert.deepStrictEqual(schemaOf(KeyWithGroups, 'input'), {
      type: 'object',
      properties: { publicPrice: text },
    })
    assert.deepStrictEqual(keysOf(KeyWithVersion, 'input'), [
      'total?',
      'label?',
      'title?',
    ])

    // `first` only arrives if both of its keys are sent
    assert.deepStrictEqual(schemaOf(MovedKeyChild, 'input'), {
      type: 'object',
      properties: { id: text, code: text, second: number },
      required: ['id', 'code', 'second'],
    })
    assert.deepStrictEqual(schemaOf(OnlyExposedMovedKey, 'input'), {
      type: 'object',
      properties: { code: text },
      required: ['code'],
    })
    // The output is not affected
    for (const cls of [MovedKeyChild, OnlyExposedMovedKey]) {
      assert.deepStrictEqual(schemaOf(cls, 'output'), {
        type: 'object',
        properties: { id: text, code: number },
        required: ['id', 'code'],
      })
    }
  })

  test('should write them in the order of class-transformer', () => {
    const enumOf = (cls: Class, key: string) =>
      schemaOf(cls, 'output').properties[key].enum

    assert.deepStrictEqual(enumOf(CaptionChild, 'title'), ['caption'])
    assert.deepStrictEqual(enumOf(OnlyExposedKeyChild, 'code'), ['first'])
    assert.deepStrictEqual(enumOf(ParameterKey, 'title'), ['heading'])
  })

  test('should apply to the parameters of a constructor', () => {
    assert.deepStrictEqual(keysOf(ExposedParameters, 'input'), [
      'full_name',
      'pin',
      'id',
    ])
    assert.deepStrictEqual(keysOf(ExposedParameters, 'output'), [
      'full_name',
      'id',
    ])
  })
})

describe('Options that cannot be read', () => {
  test('should be ignored, and say it once', () => {
    const [keys, warnings] = runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "strict": true, "experimentalDecorators": true } }',
        'sample.ts': `
          const Expose = (options?: any): any => () => {}
          const Exclude = Expose
          let name = 'x'
          declare const options: object
          const HIDDEN = { toPlainOnly: true }
          @Exclude({ toPlainOnly: name === 'x' })
          export class Sample {
            @Expose({ name, toPlainOnly: true }) renamed: string
            @Expose({ name: \`b\`, since: Number('1') }) known: string
            @Exclude(options) unknown: string
            @Exclude({ ...HIDDEN }) spread: string
            @Expose({ name: undefined }) nothing: string
            @Expose name2: string
          }`,
      },
      `const warnings = []
       console.warn = text => warnings.push(text)
       const keys = [{}, { direction: 'output' }, { direction: 'input' }, {}].map(
         options => Object.keys(transform(class Sample {}, options).schema.properties)
       )
       print(keys)
       print(warnings)`
    )
    // Nothing is known of the options of the class, so it is always excluded
    assert.deepStrictEqual(keys, [
      ['b', 'nothing', 'name2'],
      ['renamed', 'b', 'nothing', 'name2'],
      ['b', 'nothing', 'name2'],
      ['b', 'nothing', 'name2'],
    ])
    assert.strictEqual(warnings.length, 3)
    assert.match(warnings[0], / Sample: @Exclude\(\) .*: "toPlainOnly"$/)
    assert.match(warnings[1], / Sample\.renamed: @Expose\(\) .*: "name"$/)
    assert.match(
      warnings[2],
      / Sample\.unknown: @Exclude\(\) .*: "toClassOnly", "toPlainOnly"$/
    )
  })
})

describe('Conditions that cannot be read', () => {
  test('should do the same in their short form', () => {
    const [required, warnings] = runInProject(
      {
        'tsconfig.json':
          '{ "compilerOptions": { "strict": true, "experimentalDecorators": true } }',
        'sample.ts': `
          const Expose = (options?: any): any => () => {}
          declare const since: number
          declare const until: number
          declare const groups: string[]
          declare function load(): object
          export class Sample {
            @Expose({ since }) a: string
            @Expose({ until }) b: string
            @Expose({ groups }) c: string
            @Expose({ since: since }) d: string
            @Expose({ ...load() }) e: string
            f: string
          }`,
      },
      `const warnings = []
       console.warn = text => warnings.push(text)
       print(transform(class Sample {}).schema.required)
       print(warnings)`
    )
    // A spread may hide any option, so it still says it
    assert.deepStrictEqual(required, ['e', 'f'])
    assert.strictEqual(warnings.length, 1)
    assert.match(warnings[0], / Sample\.e: @Expose\(\)/)
  })
})
