import { test, describe } from 'node:test'
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { transform } from '../../src/index.js'
import type { SchemaType, TransformerOptions } from '../../src/index.js'
import type { ApiDescription } from '../api-contract/describe.js'

/**
 * What the published 1.6.0 returns for every class of `test/entities` and
 * `examples/entities`. Clients in production depend on it, so when a test fails
 * here the code is wrong, not the reference. How the reference was generated,
 * and when it may be generated again, is explained in
 * `test/api-contract/describe.ts`.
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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** Lists every difference, also in the order of the keys, with its path. */
function findChanges(before: unknown, now: unknown, path = ''): string[] {
  if (
    !isObject(before) ||
    !isObject(now) ||
    Array.isArray(before) !== Array.isArray(now)
  ) {
    return Object.is(before, now)
      ? []
      : [`${path}: was ${JSON.stringify(before)}, is ${JSON.stringify(now)}`]
  }

  const keysBefore = Object.keys(before)
  const keysNow = Object.keys(now)
  const changes = keysBefore
    .filter(key => key in now)
    .flatMap(key => findChanges(before[key], now[key], `${path}.${key}`))
  const missing = keysBefore.filter(key => !(key in now))
  const added = keysNow.filter(key => !(key in before))
  if (missing.length > 0 || added.length > 0) {
    changes.push(
      ...missing.map(
        key => `${path}.${key}: was ${JSON.stringify(before[key])}, is missing`
      ),
      ...added.map(
        key => `${path}.${key}: did not exist, is ${JSON.stringify(now[key])}`
      )
    )
  } else if (keysBefore.join('\n') !== keysNow.join('\n')) {
    changes.push(`${path}: keys were [${keysBefore}], are [${keysNow}]`)
  }
  return changes
}

function assertUnchanged(
  before: ApiDescription['classes'],
  now: ApiDescription['classes']
): void {
  const changes = Object.entries(before).flatMap(([name, description]) =>
    // Classes added after the reference are not part of the contract
    name in now
      ? findChanges(description, now[name], name)
      : [`${name}: the class is missing`]
  )
  const shown = changes.slice(0, 25).join('\n')
  assert.strictEqual(
    changes.length,
    0,
    `${changes.length} differences with the published 1.6.0:\n${shown}`
  )
}

describe('Contract with the clients of 1.6.0', () => {
  const reference = readReference()
  let current: ApiDescription
  const getCurrent = (): ApiDescription => (current ??= describeCurrentCode())

  test('should have a complete reference', () => {
    assert.ok(Object.keys(reference.classes).length >= 102)
    assert.ok(Object.keys(reference.byFilePath).length > 0)
  })

  test('should export the same names', () => {
    assert.deepStrictEqual(getCurrent().exports, reference.exports)
  })

  test('should return the same schema for every class', () => {
    assertUnchanged(reference.classes, getCurrent().classes)
  })

  test('should choose the same class by filePath', () => {
    assertUnchanged(reference.byFilePath, getCurrent().byFilePath)
  })

  test('should treat unknown classes in the same way', () => {
    assertUnchanged(
      { unknownClass: reference.unknownClass },
      { unknownClass: getCurrent().unknownClass }
    )
  })
})

/**
 * The types are checked by `tsc --noEmit`, not when the tests run. These are the
 * declarations of the published 1.6.0.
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

type PublishedTransform = <T>(
  cls: new (...args: any[]) => T,
  options?: PublishedOptions
) => { name: string; schema: PublishedSchema }

const typesAreTheSame: [
  Equal<keyof typeof import('../../src/index.js'), 'transform'>,
  Equal<Required<TransformerOptions>, Required<PublishedOptions>>,
  Equal<Parameters<typeof transform>, Parameters<PublishedTransform>>,
] = [true, true, true]
const newForOld: PublishedTransform = transform
const schemas: [
  (schema: SchemaType) => PublishedSchema,
  (schema: PublishedSchema) => SchemaType,
] = [schema => schema, schema => schema]
void [typesAreTheSame, newForOld, schemas]
