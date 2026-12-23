import { test, describe } from 'node:test'
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { withProject } from '../helpers.js'

const LIBRARY = resolve(import.meta.dirname, '../../src/index.ts')

// Inside node_modules, where the bundle can find the installed compiler
const OUTPUT = resolve(
  import.meta.dirname,
  `../../node_modules/.cache/ts-class-to-openapi-${process.pid}`
)

// It comes with `tsx`
const esbuild = createRequire(import.meta.resolve('tsx'))('esbuild')

/** What people add to use CommonJS packages in an ESM bundle. */
const REQUIRE_BANNER = `import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)`

describe('Applications bundled together with the library', () => {
  for (const [format, banner] of [
    ['cjs', ''],
    ['esm', ''],
    ['esm', REQUIRE_BANNER],
  ] as const) {
    test(`should work as ${format}${banner && ' with createRequire'}`, () => {
      const bundle = join(OUTPUT, format === 'cjs' ? 'app.cjs' : 'app.mjs')
      mkdirSync(OUTPUT, { recursive: true })
      try {
        esbuild.buildSync({
          stdin: {
            contents: `import { transform } from ${JSON.stringify(LIBRARY)}
              class User {}
              console.log(JSON.stringify(transform(User).schema.properties))`,
            resolveDir: import.meta.dirname,
          },
          bundle: true,
          platform: 'node',
          format,
          banner: { js: banner },
          outfile: bundle,
          logLevel: 'error',
          logOverride: { 'empty-import-meta': 'silent' },
        })
        const output = withProject(
          {
            'tsconfig.json': JSON.stringify({ compilerOptions: { types: [] } }),
            'user.ts': 'export class User { name: string }',
          },
          cwd =>
            execFileSync(process.execPath, [bundle], { cwd, encoding: 'utf8' })
        )
        assert.deepStrictEqual(JSON.parse(output), { name: { type: 'string' } })
      } finally {
        rmSync(OUTPUT, { recursive: true, force: true })
      }
    })
  }
})
