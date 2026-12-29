import diagnostics from 'node:diagnostics_channel'
import { execFileSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const LIBRARY_URL = new URL('../src/index.ts', import.meta.url).href

/** Calls `run` with a temporary folder that contains the files. */
export function withProject<T>(
  files: Record<string, string | Buffer>,
  run: (root: string) => T
): T {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ts-class-')))
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(root, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
    }
    return run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/**
 * Creates a project in a temporary folder and runs a script in it, in another
 * process, because the library reads the tsconfig of the working directory.
 * @param script Code of an ES module. It can use `transform`, and `print`.
 * @param timeout Milliseconds. Only needed if a mistake would never end.
 * @returns The values given to `print`.
 */
export function runInProject(
  files: Record<string, string | Buffer>,
  script: string,
  timeout?: number
): any[] {
  return withProject(files, root => {
    const output = execFileSync(
      process.execPath,
      [
        '--import',
        import.meta.resolve('tsx'),
        '--input-type=module',
        '--eval',
        `const { transform } = await import(${JSON.stringify(LIBRARY_URL)})
         const print = value => console.log('>' + JSON.stringify(value))
         ${script}`,
      ],
      { cwd: root, encoding: 'utf8', timeout }
    )
    return output
      .split('\n')
      .filter(line => line.startsWith('>'))
      .map(line => JSON.parse(line.slice(1)))
  })
}

/** Calls `run` and returns the compiler processes that it started. */
export function compilersStartedBy(run: () => void): ChildProcess[] {
  const started: ChildProcess[] = []
  const onSpawn = (message: unknown): void => {
    started.push((message as { process: ChildProcess }).process)
  }
  diagnostics.subscribe('child_process', onSpawn)
  try {
    run()
  } finally {
    diagnostics.unsubscribe('child_process', onSpawn)
  }
  return started
}

const hasEnded = (child: ChildProcess): boolean =>
  child.exitCode !== null || child.signalCode !== null

/** Whether a process is still there, once its events had time to arrive. */
export async function isRunning(child: ChildProcess): Promise<boolean> {
  await new Promise(resolve => setTimeout(resolve, 60))
  return !hasEnded(child)
}

/** Waits for a process, which on its own does not keep the test running. */
export async function untilEnded(child: ChildProcess): Promise<void> {
  if (hasEnded(child)) return
  const keepRunning = setInterval(() => {}, 1000)
  try {
    await once(child, 'exit', { signal: AbortSignal.timeout(5000) })
  } finally {
    clearInterval(keepRunning)
  }
}

/** A runtime class that the library has never seen, found by its name. */
export function classNamed(name: string): new () => object {
  return { [name]: class {} }[name]!
}
