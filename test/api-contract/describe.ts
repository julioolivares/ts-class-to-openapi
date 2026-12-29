/**
 * Prints, as JSON, everything a client can observe when it transforms each class
 * of `test/entities` and `examples/entities`.
 *
 * `1.6.0.json` is the output for the version published in npm, NOT for this
 * code. This is how it was generated:
 *
 *   npm install --prefix <folder> ts-class-to-openapi@1.6.0
 *   cd test/api-contract
 *   npx tsx --tsconfig ../../tsconfig.json describe.ts \
 *     <folder>/node_modules/ts-class-to-openapi/dist/index.mjs > 1.6.0.json
 *   npx prettier --write 1.6.0.json
 *
 * It is what the clients in production receive, so a test that fails is not a
 * reason to generate it again. The differences that a minor version makes on
 * purpose are declared in `intended-changes.ts`, and the reference stays as it
 * is. It may only be generated again to add classes to those folders, always
 * with the published 1.6.0 and without changes in the classes that were already
 * there, or when a new major version changes the results on purpose.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { classNamed } from '../helpers.js'

export interface ApiDescription {
  /** Names that the module exports. */
  exports: string[]
  /** By file and name of the class. */
  classes: Record<string, ClassDescription>
  /** Classes with a repeated name, chosen by `sourceOptions.filePath`. */
  byFilePath: Record<string, ClassDescription>
  /** A class that is not in any file. */
  unknownClass: ClassDescription
}

interface ClassDescription {
  result: unknown
  /** What the first call writes to the console. */
  warnings: string[]
  /** Whether the second and the third call return the same object. */
  isShared: boolean
}

type Class = new (...args: any[]) => object

const ROOT = resolve(import.meta.dirname, '../..')

// The library takes the tsconfig from the folder where it is imported, and the
// paths inside it are relative to the folder where it is first used. This gives
// it a tsconfig that does not include the rest of the tests, whose calls to
// `transform` change the result of the generic classes. The published 1.6.0
// finds nothing if the paths of the tsconfig start with '../'.
const { transform, ...others } = await import(
  pathToFileURL(resolve(process.argv[2]!)).href
)
process.chdir(ROOT)

function listFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.ts'))
    .map(name => `${folder}/${name.replaceAll('\\', '/')}`)
}

/** The exported classes, including the ones inside exported objects. */
function listExportedClasses(
  exported: object,
  path: string,
  seen = new Set<unknown>()
): [string, Class][] {
  return Object.entries(exported).flatMap(([name, value]) => {
    if (seen.has(value)) return []
    seen.add(value)
    if (typeof value === 'function') {
      const isClass = /^class\b/.test(Function.prototype.toString.call(value))
      return isClass ? [[`${path}#${name}`, value]] : []
    }
    return typeof value === 'object' && value !== null
      ? listExportedClasses(value, `${path}#${name}`, seen)
      : []
  })
}

async function listClasses(file: string): Promise<[string, Class][]> {
  const exported = listExportedClasses(
    await import(pathToFileURL(join(ROOT, file)).href),
    file
  )
  const names = new Set(exported.map(([, cls]) => cls.name))
  const declared = readFileSync(file, 'utf8').matchAll(
    /^(?:export |default |abstract )*class (\w+)/gm
  )
  const notExported = [...declared]
    .map(([, name]) => name!)
    .filter(name => !names.has(name))
    .map((name): [string, Class] => [`${file}#${name}`, classNamed(name)])
  return [...exported, ...notExported]
}

function describe(cls: Class, options?: object): ClassDescription {
  const warnings: string[] = []
  const { warn } = console
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    const first = transform(cls, options)
    return {
      // JSON would hide the difference between undefined and missing
      result: JSON.parse(
        JSON.stringify(first, (_, value) =>
          value === undefined ? '<undefined>' : value
        )
      ),
      warnings: [...warnings],
      isShared: transform(cls, options) === transform(cls, options),
    }
  } finally {
    console.warn = warn
  }
}

const description: ApiDescription = {
  exports: ['transform', ...Object.keys(others)].sort(),
  classes: {},
  byFilePath: {},
  unknownClass: describe(classNamed('NotInAnyFile')),
}

const files = [
  ...listFiles('test/entities'),
  ...listFiles('examples/entities'),
].sort()
const filesByName = new Map<string, Set<string>>()

for (const file of files) {
  for (const [path, cls] of await listClasses(file)) {
    description.classes[path] = describe(cls)
    const sameName = filesByName.get(cls.name) ?? new Set()
    filesByName.set(cls.name, sameName.add(file))
  }
}

for (const [name, sameName] of filesByName) {
  if (sameName.size < 2) continue
  for (const filePath of sameName) {
    // Another class object, because the results are remembered by class
    description.byFilePath[`${filePath}#${name}`] = describe(classNamed(name), {
      sourceOptions: { isExternal: false, filePath },
    })
  }
}

console.log(JSON.stringify(description, null, 2))
