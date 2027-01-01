import { test, describe } from 'node:test'
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { transform } from '../../src/index.js'
import type { SchemaType, TransformerOptions } from '../../src/index.js'
import { compare, MISSING, showChanges } from '../api-contract/compare.js'
import type { Comparison, IntendedChange } from '../api-contract/compare.js'
import { intendedChanges } from '../api-contract/intended-changes.js'
import type { ApiDescription } from '../api-contract/describe.js'

/**
 * What the published 1.6.0 returns for every class of `test/entities` and
 * `examples/entities`. Clients in production depend on it, so when a test fails
 * here the code is wrong, not the reference. How the reference was generated,
 * and when it may be generated again, is explained in
 * `test/api-contract/describe.ts`.
 *
 * The changes that a later version makes on purpose are declared, one by one, in
 * `test/api-contract/intended-changes.ts`. Any other difference is an error, and
 * so is a declared one that no longer happens.
 */
const FOLDER = resolve(import.meta.dirname, '../api-contract')
const REFERENCE = join(FOLDER, '1.6.0.json')

const readReference = (): ApiDescription =>
  JSON.parse(readFileSync(REFERENCE, 'utf8'))

/** Runs in another process: the library reads the tsconfig of its folder. */
function describeCurrentCode(): ApiDescription {
  const output = execFileSync(
    process.execPath,
    [
      '--import',
      import.meta.resolve('tsx'),
      'describe.ts',
      resolve(import.meta.dirname, '../../src/index.ts'),
    ],
    {
      cwd: FOLDER,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, TSX_TSCONFIG_PATH: '../../tsconfig.json' },
    }
  )
  return JSON.parse(output)
}

type Section = 'classes' | 'byFilePath'

function assertOnlyIntended({ undeclared }: Comparison): void {
  assert.strictEqual(
    undeclared.length,
    0,
    `${undeclared.length} objects have differences with the published 1.6.0 ` +
      `that are not declared:\n${showChanges(undeclared)}`
  )
}

describe('Contract with the clients of 1.6.0', () => {
  const reference = readReference()
  let current: ApiDescription
  const getCurrent = (): ApiDescription => (current ??= describeCurrentCode())
  const compareSection = (section: Section): Comparison =>
    compare(reference[section], getCurrent()[section], intendedChanges, section)

  test('should have a complete reference', () => {
    assert.ok(Object.keys(reference.classes).length >= 102)
    assert.ok(Object.keys(reference.byFilePath).length > 0)
  })

  test('should export the same names', () => {
    assert.deepStrictEqual(getCurrent().exports, reference.exports)
  })

  test('should only change the schemas of the classes on purpose', () => {
    assertOnlyIntended(compareSection('classes'))
  })

  test('should choose the same class by filePath', () => {
    assertOnlyIntended(compareSection('byFilePath'))
  })

  test('should still make every change that is declared', () => {
    const { unused } = compareSection('classes')
    const unusedByFilePath = new Set(compareSection('byFilePath').unused)
    assert.deepStrictEqual(
      unused.filter(change => unusedByFilePath.has(change)),
      []
    )
  })

  test('should treat unknown classes in the same way', () => {
    assertOnlyIntended(
      compare(
        { unknownClass: reference.unknownClass },
        { unknownClass: getCurrent().unknownClass }
      )
    )
  })
})

describe('Comparison with the reference', () => {
  const describeClass = (result: unknown): ApiDescription['classes'] => ({
    User: { result, warnings: [], isShared: true },
  })
  const before = describeClass({ id: { type: 'integer', minimum: 0 } })
  const change: IntendedChange = {
    item: 'test',
    reason: 'test',
    path: '.User.result.id',
    keys: { type: ['integer', 'number'], minimum: [0, MISSING] },
  }
  const compareWith = (result: unknown): Comparison =>
    compare(before, describeClass(result), [change])

  test('should accept a declared change, and miss it if it does not happen', () => {
    assert.deepStrictEqual(compareWith({ id: { type: 'number' } }), {
      undeclared: [],
      unused: [],
    })
    assert.deepStrictEqual(compare(before, before, [change]), {
      undeclared: [],
      unused: [change],
    })
  })

  test('should not accept anything else', () => {
    const others = [
      // Another value, only a part of the change, or one more key
      { id: { type: 'string' } },
      { id: { type: 'number', minimum: 0 } },
      { id: { type: 'number', format: 'double' } },
      // Another object, a missing one, or another order
      { id: { type: 'integer', minimum: 0 }, age: { type: 'number' } },
      {},
      { id: { minimum: 0, type: 'integer' } },
    ]
    for (const result of others) {
      assert.strictEqual(compareWith(result).undeclared.length, 1)
    }
    assert.strictEqual(compare(before, {}, [change]).undeclared.length, 1)
  })
})

/**
 * The types are checked by `tsc --noEmit`, not when the tests run. These are the
 * declarations of the published 1.6.0, and the only options that changed since
 * then.
 */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

interface PublishedOptions {
  maxCacheSize?: number
  autoCleanup?: boolean
  sourceOptions?:
    | { isExternal: true; packageName: string; filePath?: string }
    | { isExternal: false; packageName: never; filePath?: string }
}

type PublishedSchema =
  | ({ [key: string]: any } & {
      properties: { [key: string]: any } & { additionalProperties?: boolean }
    } & { required?: string[] } & { type: string })
  | ({ [key: string]: any } & { $ref: string })
  | ({ [key: string]: any } & { type: 'array' } & { items: PublishedSchema })

type TransformWith<Options> = <T>(
  cls: new (...args: any[]) => T,
  options?: Options
) => { name: string; schema: PublishedSchema }

type PublishedTransform = TransformWith<PublishedOptions>

interface CurrentOptions extends Omit<PublishedOptions, 'sourceOptions'> {
  /** `packageName` was required with a type that has no values up to 2.1.0. */
  sourceOptions?:
    | { isExternal: true; packageName: string; filePath?: string }
    | { isExternal: false; packageName?: never; filePath?: string }
  /** Added in 2.1.0. */
  direction?: 'input' | 'output'
  /** Added in 2.1.0. */
  typeArguments?: readonly (abstract new (...args: any[]) => unknown)[]
}

const typesAreTheSame: [
  Equal<keyof typeof import('../../src/index.js'), 'transform'>,
  Equal<Required<TransformerOptions>, Required<CurrentOptions>>,
  Equal<
    Parameters<typeof transform>,
    Parameters<TransformWith<CurrentOptions>>
  >,
] = [true, true, true]
const newForOld: PublishedTransform = transform
const schemas: [
  (schema: SchemaType) => PublishedSchema,
  (schema: PublishedSchema) => SchemaType,
] = [schema => schema, schema => schema]
void [typesAreTheSame, newForOld, schemas]
