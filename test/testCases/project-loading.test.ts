import { test, describe } from 'node:test'
import assert from 'node:assert'
import { resolve } from 'node:path'
import { runInProject } from '../helpers.js'

const TRANSFORM_USER = 'class User {}; print(transform(User).schema)'

describe('Projects with baseUrl', () => {
  const files = {
    'src/shared/address.ts': 'export class Address { zip: number }',
    'src/user.ts': `import { Address } from 'src/shared/address'
      export class User { address: Address }`,
  }

  test('should resolve imports that start at baseUrl', () => {
    const [schema] = runInProject(
      {
        ...files,
        'tsconfig.json': JSON.stringify({
          compilerOptions: { baseUrl: './', types: [] },
        }),
      },
      TRANSFORM_USER
    )

    assert.deepStrictEqual(schema.properties.address.properties.zip, {
      type: 'number',
      format: 'integer',
    })
  })

  test('should resolve a baseUrl inherited through extends, with paths', () => {
    const [schema] = runInProject(
      {
        ...files,
        'src/user.ts': `import { Address } from '@shared/address'
          import { Role } from 'roles/role'
          export class User { address: Address; role: Role }`,
        'src/roles/role.ts': 'export class Role { title: string }',
        'config/tsconfig.base.json': JSON.stringify({
          compilerOptions: {
            baseUrl: '../src',
            paths: { '@shared/*': ['shared/*'] },
            types: [],
          },
        }),
        'tsconfig.json': JSON.stringify({
          extends: './config/tsconfig.base.json',
          include: ['src'],
        }),
      },
      TRANSFORM_USER
    )

    assert.strictEqual(schema.properties.address.properties.zip.type, 'number')
    assert.strictEqual(schema.properties.role.properties.title.type, 'string')
  })
})

describe('Projects with moduleResolution "node"', () => {
  test('should resolve files that a package does not export', () => {
    const [schema] = runInProject(
      {
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            module: 'commonjs',
            moduleResolution: 'node',
            types: [],
          },
          include: ['src'],
        }),
        'node_modules/shared/package.json': JSON.stringify({
          name: 'shared',
          version: '1.0.0',
          exports: { '.': './index.js' },
        }),
        'node_modules/shared/dto/page.d.ts':
          'export declare class Page { total: number }',
        'src/user.ts': `import { Page } from 'shared/dto/page'
          export class User extends Page { name: string }`,
      },
      TRANSFORM_USER
    )

    assert.deepStrictEqual(Object.keys(schema.properties), ['total', 'name'])
  })
})

describe('Projects with absolute paths', () => {
  test('should not put baseUrl before them', () => {
    const entities = resolve(import.meta.dirname, '../entities')
    const [schema] = runInProject(
      {
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            baseUrl: './src',
            paths: { '@entities/*': [`${entities}/*`] },
            types: [],
          },
        }),
        'src/user.ts': `import { PureUser } from '@entities/pure-classes'
          export class User { friend: PureUser }`,
      },
      TRANSFORM_USER
    )

    assert.ok(Object.keys(schema.properties.friend.properties).length > 0)
  })
})

describe('Finding classes in the source files', () => {
  test('should ask the compiler about the files that it cannot read', () => {
    const [schema] = runInProject(
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { types: [] } }),
        'user.ts': 'export class User { id: number }',
      },
      `const { default: fs } = await import('node:fs')
       const { syncBuiltinESMExports } = await import('node:module')
       const { readFileSync } = fs
       fs.readFileSync = (path, ...options) => {
         if (String(path).endsWith('user.ts')) throw new Error('EACCES')
         return readFileSync(path, ...options)
       }
       syncBuiltinESMExports()
       ${TRANSFORM_USER}`
    )

    assert.deepStrictEqual(Object.keys(schema.properties), ['id'])
  })

  test('should not choose a file by the folders above the project', () => {
    // The name of the temporary folder of the project starts with 'ts-class-'
    const [byFolder, byFullPath] = runInProject(
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { types: [] } }),
        'src/orders/item.ts': 'export class Item { order: string }',
        'src/ts-class-items/item.ts': 'export class Item { user: string }',
      },
      `const { resolve } = await import('node:path')
       const paths = ['ts-class-', resolve('src/ts-class-items')]
       for (const path of paths) {
         const filePath = path.replaceAll('\\\\', '/')
         class Item {}
         const { schema } = transform(Item, { sourceOptions: { filePath } })
         print(Object.keys(schema.properties))
       }`
    )

    assert.deepStrictEqual(byFolder, ['user'])
    assert.deepStrictEqual(byFullPath, ['user'])
  })

  test('should find a class however it is written', () => {
    const [schemas] = runInProject(
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { types: [] } }),
        'a.ts': 'export class NoSpace{a: string}',
        'b.ts': 'export class /* one */ // two\n Commented { b: string }',
        'c.ts': 'export class Esc\\u0061ped { c: string }',
        'd.ts': Buffer.from(
          '\ufeffexport class Utf16 { d: string }',
          'utf16le'
        ),
        'e.ts': '// a class Imaginary would be nice\nexport const e = 1',
      },
      `const names = ['NoSpace', 'Commented', 'Escaped', 'Utf16', 'Imaginary']
       print(names.map(name =>
         Object.keys(transform({ [name]: class {} }[name]).schema.properties)
       ))`
    )

    assert.deepStrictEqual(schemas, [['a'], ['b'], ['c'], ['d'], []])
  })
})
