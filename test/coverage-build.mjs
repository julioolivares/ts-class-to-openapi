/**
 * Makes the tests use the code that `tsdown.coverage.config.ts` builds instead
 * of the one in `src`. It is only for `pnpm test:coverage`, which needs Node.js
 * 22.15 or later.
 */
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
// It goes first, because the last hooks that are registered are the first to run
import 'tsx'

const SOURCE = new URL('../src/', import.meta.url).href
const BUILD = new URL('../coverage/dist/', import.meta.url).href

// The processes that the tests start count too
const option = `--import=${import.meta.url}`
const { NODE_OPTIONS = '' } = process.env
if (!NODE_OPTIONS.includes(option)) {
  process.env.NODE_OPTIONS = `${NODE_OPTIONS} ${option}`.trim()
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context)
    const [path] = resolved.url.split('?')
    if (!path.startsWith(SOURCE)) return resolved
    const url = path.replace(SOURCE, BUILD).replace(/\.ts$/, '.mjs')
    return { url, format: 'module', shortCircuit: true }
  },
  // As it is in the disk: if `tsx` changes it, the lines are not the same ones
  load(url, context, nextLoad) {
    if (!url.startsWith(BUILD)) return nextLoad(url, context)
    const source = readFileSync(new URL(url), 'utf8')
    return { format: 'module', source, shortCircuit: true }
  },
})
