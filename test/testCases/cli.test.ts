import { test, describe } from 'node:test'
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createFileMatcher } from '../../src/file-patterns.js'
import { withProject } from '../helpers.js'

const CLI = resolve(import.meta.dirname, '../../src/cli.ts')

const TSCONFIG = JSON.stringify({
  compilerOptions: { types: [], experimentalDecorators: true },
  include: ['src'],
})

const FILES = {
  'tsconfig.json': TSCONFIG,
  'src/dto/user.dto.ts': `import { Node } from '../node'
    throw new Error('The code must not run')
    export class User { name: string; age?: number; node: Node }`,
  'src/dto/page.dto.ts': `import { User } from './user.dto'
    export class Page<T> { rows: T[] }
    export class UserPage extends Page<User> {}`,
  'src/node.ts': 'export class Node { next?: Node }',
}

function runCli(root: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--import', import.meta.resolve('tsx'), CLI, ...args],
    { cwd: root, encoding: 'utf8' }
  )
  return { status, stdout, stderr }
}

const readJson = (...path: string[]) =>
  JSON.parse(readFileSync(join(...path), 'utf8'))

describe('Command line', () => {
  test('should write one file with everything that the references need', () => {
    withProject(FILES, root => {
      const result = runCli(root, 'src/**/*.dto.ts', '-o', 'docs/api.json')

      assert.strictEqual(result.status, 0, result.stderr)
      assert.match(result.stderr, /Page skipped/)
      const { schemas } = readJson(root, 'docs/api.json').components
      assert.deepStrictEqual(Object.keys(schemas), ['Node', 'User', 'UserPage'])
      assert.deepStrictEqual(schemas.User, {
        type: 'object',
        properties: {
          name: { type: 'string' },
          age: { type: 'number', format: 'integer' },
          node: { $ref: '#/components/schemas/Node' },
        },
        required: ['name', 'node'],
      })
    })
  })

  test('should write one file for each class in a folder', () => {
    withProject(FILES, root => {
      const result = runCli(root, 'src', '-o', 'docs/schemas')

      assert.strictEqual(result.status, 0, result.stderr)
      assert.deepStrictEqual(readdirSync(join(root, 'docs/schemas')).sort(), [
        'Node.json',
        'User.json',
        'UserPage.json',
      ])
      assert.strictEqual(
        readJson(root, 'docs/schemas/Node.json').type,
        'object'
      )
    })
  })

  test('should read a tsconfig of another folder', () => {
    const files = {
      'api/tsconfig.json': TSCONFIG,
      'api/src/user.ts': 'export class User { name: string }',
    }
    withProject(files, root => {
      const result = runCli(root, '-p', 'api/src', '-c', 'api/tsconfig.json')

      assert.strictEqual(result.status, 0, result.stderr)
      const { schemas } = readJson(root, 'openapi-schemas.json').components
      assert.deepStrictEqual(Object.keys(schemas), ['User'])
    })
  })

  const paths: [string, string[], string[]][] = [
    ['src by default', [], ['Node', 'User', 'UserPage']],
    ['all of --path', ['-p', 'src/dto'], ['Node', 'User', 'UserPage']],
    ['--path with a slash first', ['-p', '/src/model'], ['Role']],
    [
      'the files and --path',
      ['src/node.ts', '-p', 'src/model'],
      ['Node', 'Role'],
    ],
  ]
  for (const [name, args, expected] of paths) {
    test(`should read ${name}`, () => {
      const files =
        args.length > 0
          ? {
              ...FILES,
              'src/model/role.ts': 'export class Role { id: number }',
            }
          : FILES
      withProject(files, root => {
        const result = runCli(root, ...args)

        assert.strictEqual(result.status, 0, result.stderr)
        const { schemas } = readJson(root, 'openapi-schemas.json').components
        assert.deepStrictEqual(Object.keys(schemas), expected)
      })
    })
  }

  test('should describe one direction', () => {
    const files = {
      'tsconfig.json': TSCONFIG,
      'src/user.ts': `import { Exclude } from 'class-transformer'
        export class User {
          name: string
          @Exclude({ toPlainOnly: true }) password: string
        }`,
    }
    withProject(files, root => {
      runCli(root, 'src', '-d', 'output')

      const { User } = readJson(root, 'openapi-schemas.json').components.schemas
      assert.deepStrictEqual(Object.keys(User.properties), ['name'])
    })
  })

  test('should show the help and the version', () => {
    withProject({}, root => {
      const help = runCli(root, '--help')
      const version = runCli(root, '-v')

      assert.strictEqual(help.status, 0)
      assert.match(help.stdout, /Usage\n {2}\$ ts-class-to-openapi/)
      assert.strictEqual(version.status, 0)
      assert.match(version.stdout, /^\d+\.\d+\.\d+\S*\n$/)
      assert.deepStrictEqual(readdirSync(root), [])
    })
  })

  const failures: [string, string[], RegExp, Record<string, string>?][] = [
    ['an empty path', ['-p', 'src/other'], /No classes found in "src\/other"/],
    ['no classes', ['src/other'], /No classes found in "src\/other"/],
    ['no tsconfig', ['-c', 'nope.json'], /nope\.json does not exist/],
    ['a wrong direction', ['src', '-d', 'both'], /--direction/],
    ['an unknown option', ['src', '--nope'], /--nope/],
    ['an output in YAML', ['-o', 'docs/api.yaml'], /--output has to be/],
    ['an empty output', ['-o', ''], /--output has to be/],
    [
      'two files that only differ in the case',
      ['src', '-o', 'docs'],
      /USER\.json and User\.json are the same file/,
      { 'src/other.ts': 'export class USER { id: number }' },
    ],
    [
      'two classes with the same name',
      ['src'],
      /Two classes are named User: .*Rename one/,
      { 'src/other.ts': 'export class User { id: number }' },
    ],
    [
      'only generic classes',
      ['src/generic.ts'],
      /Result skipped: [^]*There is nothing to generate/,
      { 'src/generic.ts': 'export class Result<T> { data: T }' },
    ],
    [
      'a reference with the name of another class',
      ['src/tree'],
      /Two different schemas are named Node\. Rename one/,
      {
        'src/tree/node.ts': 'export class Node { id: number; next?: Node }',
        'src/tree/list.ts': `import { Node } from '../node'
          export class List { first: Node }`,
      },
    ],
  ]
  for (const [name, args, message, files] of failures) {
    test(`should fail without writing anything with ${name}`, () => {
      withProject({ ...FILES, ...files }, root => {
        const result = runCli(root, ...args)

        assert.strictEqual(result.status, 1)
        assert.match(result.stderr, message)
        assert.deepStrictEqual(readdirSync(root).sort(), [
          'src',
          'tsconfig.json',
        ])
      })
    })
  }
})

describe('File patterns', () => {
  const cwd = resolve('/app')
  const cases: [string, string, boolean][] = [
    ['src', 'src/a/b.ts', true],
    ['./src/', 'src/a.ts', true],
    ['src', 'src2/a.ts', false],
    ['.', 'src/a.ts', true],
    ['.', '../a.ts', false],
    ['../lib', '../lib/a.ts', true],
    ['..', 'src/a.ts', true],
    ['../*/src/*.ts', 'src/a.ts', true],
    ['../**/*.ts', '../lib/a.ts', true],
    ['**/*.ts', 'src/a.ts', true],
    ['**/*.ts', '../lib/a.ts', false],
    ['src/*/', 'src/a/b.ts', true],
    ['src/*.ts', 'src/a.ts', true],
    ['src/*.ts', 'src/a/b.ts', false],
    ['src/**/*.ts', 'src/a.ts', true],
    ['src/**/*.ts', 'src/a/b/c.ts', true],
    ['src/**/*.{dto,entity}.ts', 'src/a/b.entity.ts', true],
    ['src/**/*.{dto,entity}.ts', 'src/a/b.service.ts', false],
    ['src/?.ts', 'src/a.ts', true],
    ['src/?.ts', 'src/ab.ts', false],
    ['src/[id]/a.ts', 'src/[id]/a.ts', true],
    ['src/a.ts', 'src/abts', false],
    [join(cwd, 'src'), 'src/a.ts', true],
  ]
  for (const [pattern, file, expected] of cases) {
    test(`${pattern} ${expected ? 'includes' : 'ignores'} ${file}`, () => {
      const isIncluded = createFileMatcher(pattern, cwd)
      assert.strictEqual(isIncluded(resolve(cwd, file)), expected)
    })
  }
})
