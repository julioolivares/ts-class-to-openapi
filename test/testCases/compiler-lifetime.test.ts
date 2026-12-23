import { test, describe } from 'node:test'
import assert from 'node:assert'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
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
