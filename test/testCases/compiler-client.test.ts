import { test, describe } from 'node:test'
import assert from 'node:assert'
import type { ChildProcess } from 'node:child_process'
import { compilersStartedBy, untilEnded } from '../helpers.js'

// What the CommonJS build defines, which has to be there before the library
Object.assign(globalThis, { __CLIENT_IS_BUNDLED__: true })
const { CachedChecker } = await import('../../src/compiler/checker.js')
const { CompilerProcess } = await import('../../src/compiler/process.js')
const { loadProject, readProjectConfig } =
  await import('../../src/compiler/project.js')

function start(): {
  compiler: InstanceType<typeof CompilerProcess>
  child: ChildProcess
} {
  let compiler: InstanceType<typeof CompilerProcess>
  const [child] = compilersStartedBy(() => {
    compiler = new CompilerProcess(process.cwd(), 10_000)
  })
  return { compiler: compiler!, child: child! }
}

describe('Process of the compiler', () => {
  test('should not leave the listeners of a client that is bundled', async () => {
    const before = process.listenerCount('exit')
    const { compiler, child } = start()
    // Its own one, which it removes when it is closed
    assert.strictEqual(process.listenerCount('exit'), before + 1)

    compiler.close()
    assert.strictEqual(process.listenerCount('exit'), before)
    await untilEnded(child)
  })

  test('should not answer after it is closed', async () => {
    const { compiler, child } = start()
    compiler.close()
    compiler.close()

    assert.strictEqual(compiler.isOpen, false)
    assert.throws(
      () => compiler.api.readConfigFile('tsconfig.json'),
      /The TypeScript compiler stopped working: it is closed/
    )
    await untilEnded(child)
  })

  test('should be closed even if the client fails', async () => {
    const { compiler, child } = start()
    const { client } = compiler.api as unknown as {
      client: { close: () => void }
    }
    const close = client.close.bind(client)
    client.close = () => {
      close()
      throw new Error('EBADF: bad file descriptor')
    }
    compiler.close()

    assert.strictEqual(compiler.isOpen, false)
    await untilEnded(child)
  })
})

describe('Answers of the compiler', () => {
  test('should ask one by one if it cannot answer all at once', () => {
    const nodes = [{}, {}] as any[]
    const answers = new Map(nodes.map((node, index) => [node, { index }]))
    const answer = (node: unknown): unknown => {
      if (Array.isArray(node)) throw new Error('One of them has no answer')
      return answers.get(node)
    }
    const checker = new CachedChecker(
      {} as any,
      { getTypeAtLocation: answer, getSymbolAtLocation: answer } as any,
      true
    )
    checker.prefetchTypes(nodes)
    checker.prefetchSymbols(nodes)

    for (const node of nodes) {
      assert.strictEqual(checker.getTypeAtLocation(node), answers.get(node))
      assert.strictEqual(checker.getSymbolAtLocation(node), answers.get(node))
    }
  })

  test('should fail if there is no project', () => {
    const snapshot = {
      operation: { createdPrograms: [{ id: 1 }] },
      getProject: () => undefined,
    }
    const config = { cwd: '.', rootFiles: [], compilerOptions: {} }

    assert.throws(
      () => loadProject({ createSnapshot: () => snapshot } as any, config),
      /The project could not be loaded/
    )
  })

  test('should use the default options if the tsconfig has nothing', () => {
    const api = {
      readConfigFile: () => ({}),
      parseJsonConfigFileContent: (json: { compilerOptions: object }) => ({
        options: json.compilerOptions,
        fileNames: ['user.ts'],
      }),
    }
    const config = readProjectConfig(api as any, 'tsconfig.json', '.')

    assert.deepStrictEqual(config.rootFiles, ['user.ts'])
    assert.strictEqual(config.compilerOptions.noEmit, true)
  })
})
