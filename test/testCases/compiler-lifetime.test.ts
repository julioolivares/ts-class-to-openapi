import { test, describe } from 'node:test'
import assert from 'node:assert'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { version } from 'typescript'
import { SchemaTransformer } from '../../src/transformer.js'
import { Watchdog } from '../../src/compiler/watchdog.js'
import {
  classNamed,
  compilersStartedBy,
  isRunning,
  runInProject,
  untilEnded,
} from '../helpers.js'

/** Milliseconds. Enough to use the compiler before it is closed. */
const IDLE = 60

const PERSON = ['firstName', 'lastName', 'age', 'isEmployed']
const ORGANIZATION = ['id', 'name', 'teams', 'headquarters', 'subsidiaries']

function start(
  limits: { idle?: number; request?: number } = {},
  autoCleanup = true
): { transformer: SchemaTransformer; compiler: ChildProcess } {
  let transformer: SchemaTransformer
  const [compiler] = compilersStartedBy(() => {
    transformer = new SchemaTransformer(undefined, { autoCleanup }, limits)
  })
  return { transformer: transformer!, compiler: compiler! }
}

const propertiesOf = (
  transformer: SchemaTransformer,
  className: string
): string[] =>
  Object.keys(transformer.transform(classNamed(className)).schema.properties)

describe('Compiler lifetime', () => {
  test('should recover when the compiler ends between calls', async () => {
    const { transformer, compiler } = start()
    const expected = propertiesOf(transformer, 'PureUser')
    assert.ok(expected.length > 0)

    // Nobody can know that it ended without going back to the event loop. This
    // class is in another file, so its answer needs a compiler. With the default
    // signal, the compiler can still answer this request before it ends.
    process.kill(compiler.pid!, 'SIGKILL')
    const [second, ...others] = compilersStartedBy(() => {
      assert.deepStrictEqual(
        propertiesOf(transformer, 'Organization'),
        ORGANIZATION
      )
    })
    assert.ok(second && others.length === 0)

    process.kill(second.pid!)
    await untilEnded(second)
    const [third] = compilersStartedBy(() => {
      assert.deepStrictEqual(propertiesOf(transformer, 'PureUser'), expected)
    })
    assert.ok(third)
    third.kill()
  })

  test('should end an idle compiler, but not the one that replaces it', async () => {
    const { transformer, compiler } = start({ idle: IDLE })
    await untilEnded(compiler)

    const [next] = compilersStartedBy(() => {
      assert.deepStrictEqual(propertiesOf(transformer, 'SimplePerson'), PERSON)
    })
    assert.ok(next)
    // Loading the project again and again would block the application
    await new Promise(resolve => setTimeout(resolve, IDLE * 2))
    assert.ok(await isRunning(next))
    next.kill()
  })

  test(
    'should replace a compiler that stops answering',
    { skip: process.platform === 'win32' && 'Windows cannot stop a process' },
    async () => {
      const { transformer, compiler } = start({ request: 4000 })
      process.kill(compiler.pid!, 'SIGSTOP')

      const [next] = compilersStartedBy(() => {
        assert.deepStrictEqual(
          propertiesOf(transformer, 'Organization'),
          ORGANIZATION
        )
      })
      assert.ok(next)
      await untilEnded(compiler)
      next.kill()
    }
  )

  test('should answer repeated calls without a compiler', async t => {
    t.mock.method(console, 'warn', () => {})
    const { transformer, compiler } = start({ idle: IDLE })
    const plain = classNamed('SimplePerson')
    const generic = classNamed('BasePaginatedResponse')
    const unknown = classNamed('ClassThatDoesNotExist')
    const classes = [plain, generic, unknown]
    const first = classes.map(cls => transformer.transform(cls))
    const shared = transformer.transform(plain)
    await untilEnded(compiler)

    const started = compilersStartedBy(() => {
      assert.deepStrictEqual(
        classes.map(cls => transformer.transform(cls)),
        first
      )
      assert.strictEqual(transformer.transform(plain), shared)
      assert.notStrictEqual(
        transformer.transform(generic).schema,
        transformer.transform(generic).schema
      )
    })
    assert.deepStrictEqual(started, [])
  })

  test('should keep the compiler if autoCleanup is false', async () => {
    const { compiler } = start({ idle: 1 }, false)

    assert.ok(await isRunning(compiler))
    compiler.kill()
  })

  test('should not pile up compilers of several copies', async () => {
    const [oldest, ...newest] = [start(), start(), start()]
    await untilEnded(oldest!.compiler)

    for (const { compiler } of newest) {
      assert.ok(await isRunning(compiler))
      compiler.kill()
    }
  })

  test('should not leave a compiler behind if the project fails', async t => {
    const log = t.mock.method(console, 'log', () => {})
    const [compiler] = compilersStartedBy(() => {
      assert.throws(
        () => new SchemaTransformer('missing.json'),
        /^Error: Error reading tsconfig file: .*missing\.json/
      )
    })

    assert.strictEqual(log.mock.callCount(), 1)
    await untilEnded(compiler!)
  })

  test('should fail fast if the compiler cannot start', () => {
    const [failures, spawned, isAlive, strayKills] = runInProject(
      { 'tsconfig.json': '{}', 'user.ts': 'export class User { id: number }' },
      `const { default: childProcess } = await import('node:child_process')
       const { spawn, ChildProcess } = childProcess
       const { kill } = ChildProcess.prototype
       let spawned = 0
       let strayKills = 0
       ChildProcess.prototype.kill = function (signal) {
         if (this.pid !== undefined) return kill.call(this, signal)
         strayKills++
       }
       childProcess.spawn = (path, args, options) => {
         spawned++
         return spawn(path + '.missing', args, options)
       }
       class User {}
       const failures = [1, 2].map(() => {
         const start = performance.now()
         try { transform(User) } catch (error) {
           return { message: error.message, time: performance.now() - start }
         }
       })
       print(failures)
       print(spawned)
       // An 'error' event without a listener would end the process before this
       setTimeout(() => { print(true); print(strayKills) }, 50)`
    )

    for (const { message, time } of failures) {
      assert.match(message, /The TypeScript compiler could not be started/)
      assert.ok(time < 3000, `it took ${time} ms`)
    }
    assert.strictEqual(spawned, 1)
    assert.strictEqual(isAlive, true)
    // Without a pid it would reach every process of the group on POSIX
    assert.strictEqual(strayKills, 0)
  })
})

describe('Compilers that are hard to start', () => {
  const files = {
    'tsconfig.json': '{ "compilerOptions": { "types": [] } }',
    'user.ts': 'export class User { id: number }',
  }
  const transformerUrl = new URL('../../src/transformer.ts', import.meta.url)

  /** What the scripts need to replace a part of Node.js. */
  const SETUP = `
    const { default: fs } = await import('node:fs')
    const { default: childProcess } = await import('node:child_process')
    const { default: threads } = await import('node:worker_threads')
    const { default: nodeModule } = await import('node:module')
    const { existsSync } = fs
    const { spawn } = childProcess
    class User {}
    const describeUser = () => {
      try { return Object.keys(transform(User).schema.properties) }
      catch (error) { return error.message }
    }
    // As in a bundled application, where the client is not in its package
    const hideCompiler = () => {
      fs.existsSync = path =>
        !/typescript-[^\\\\/]+[\\\\/]package\\.json$/.test(path) && existsSync(path)
      nodeModule.syncBuiltinESMExports()
    }`

  test('should find the compiler if the client does not', () => {
    const [properties] = runInProject(
      files,
      `${SETUP}
       hideCompiler()
       print(describeUser())`
    )

    assert.deepStrictEqual(properties, ['id'])
  })

  test('should say how to install the compiler if it is not there', () => {
    const [message] = runInProject(
      files,
      `${SETUP}
       hideCompiler()
       nodeModule.createRequire = () => ({
         resolve() { throw new Error('Cannot find module') }
       })
       print(describeUser())`
    )

    assert.match(message, /could not be started: @typescript\/typescript-/)
    assert.match(message, /is not installed\. .* do not omit the optional ones/)
  })

  test('should fail if the compiler ends before it answers', () => {
    const [atOnce, connected] = runInProject(
      files,
      `${SETUP}
       // On Windows the client waits until somebody listens in a named pipe
       const listen = \`const index = process.argv.indexOf('--pipe')
         if (index === -1) process.exit()
         require('net')
           .createServer(() => process.exit())
           .listen(process.argv[index + 1])\`
       const { SchemaTransformer } = await import(${JSON.stringify(transformerUrl.href)})
       for (const code of ['', listen]) {
         childProcess.spawn = (path, args, options) =>
           spawn(process.execPath, ['--eval', code, '--', ...args], options)
         try {
           new SchemaTransformer(undefined, {}, { startRetry: 0 })
         } catch (error) {
           print(error.message)
         }
         await new Promise(resolve => setTimeout(resolve, 50))
       }`
    )

    assert.match(atOnce, /The TypeScript compiler could not be started/)
    assert.match(connected, /it ended before answering any request/)
  })

  test('should try again after some time', () => {
    const results = runInProject(
      files,
      `${SETUP}
       const { SchemaTransformer } = await import(${JSON.stringify(transformerUrl.href)})
       const start = () => {
         try {
           new SchemaTransformer(undefined, {}, { startRetry: 50 })
           return 'started'
         } catch { return 'failed' }
       }
       childProcess.spawn = (path, ...args) => spawn(path + '.missing', ...args)
       print(start())
       childProcess.spawn = spawn
       print(start())
       await new Promise(resolve => setTimeout(resolve, 200))
       print(start())`
    )

    assert.deepStrictEqual(results, ['failed', 'failed', 'started'])
  })

  test('should run the program of each platform', () => {
    // Enough by itself, because the temporary folder of Linux is short: `/tmp`
    const long = 'long'.repeat(60)
    const manifest = JSON.stringify({ version })
    const [windows, windowsLong, linux] = runInProject(
      {
        ...files,
        'short/package.json': manifest,
        [`${long}/package.json`]: manifest,
      },
      `${SETUP}
       hideCompiler()
       const { resolve } = await import('node:path')
       const { SchemaTransformer } = await import(${JSON.stringify(transformerUrl.href)})
       childProcess.spawn = path => {
         print(path)
         throw new Error('It is not a real one')
       }
       for (const [platform, folder] of [
         ['win32', 'short'], ['win32', '${long}'], ['linux', '${long}']
       ]) {
         Object.defineProperty(process, 'platform', { value: platform })
         nodeModule.createRequire = () => ({
           resolve: () => resolve(folder, 'package.json')
         })
         try {
           new SchemaTransformer(undefined, {}, { startRetry: 0 })
         } catch {}
         await new Promise(resolve => setTimeout(resolve, 50))
       }`
    )

    assert.match(windows, /^(?!\\\\).*short[\\/]lib[\\/]tsc\.exe$/)
    assert.match(windowsLong, /^\\\\\?\\.*[\\/]lib[\\/]tsc\.exe$/)
    assert.match(linux, /^(?!\\\\).*[\\/]lib[\\/]tsc$/)
  })

  test('should ignore the errors of the thread that watches it', () => {
    const results = runInProject(
      files,
      `${SETUP}
       const { EventEmitter } = await import('node:events')
       const { SchemaTransformer } = await import(${JSON.stringify(transformerUrl.href)})
       threads.Worker = class extends EventEmitter {
         constructor() {
           super()
           setTimeout(() => this.emit('error', new Error('No memory')), 10)
         }
         unref() {}
         terminate() { return Promise.reject(new Error('It has ended')) }
       }
       nodeModule.syncBuiltinESMExports()
       const transformer = new SchemaTransformer(undefined, {}, { idle: 50 })
       print(Object.keys(transformer.transform(User).schema.properties))
       // Any of the two errors would end the process before this
       setTimeout(() => print('still running'), 300)`
    )

    assert.deepStrictEqual(results, [['id'], 'still running'])
  })

  test('should work without threads to watch the compiler', () => {
    const [properties] = runInProject(
      files,
      `${SETUP}
       threads.Worker = class { constructor() { throw new Error('No threads') } }
       nodeModule.syncBuiltinESMExports()
       print(describeUser())`
    )

    assert.deepStrictEqual(properties, ['id'])
  })
})

describe('Watchdog', () => {
  const block = (time: number): void => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, time)
  }

  test('should only end a process that takes too long to answer', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    const watchdog = new Watchdog(child.pid!, 250)

    for (let i = 0; i < 5; i++) watchdog.watch(() => block(60))
    block(300)
    assert.ok(await isRunning(child))

    watchdog.watch(() => block(600))
    await untilEnded(child)
    watchdog.stop()
  })
})
