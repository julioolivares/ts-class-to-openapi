import { defineConfig } from 'tsdown'

/**
 * What `pnpm test:coverage` measures: the code of `dist`, with a file for each
 * module because the tests use some that are not exported. It has no comments
 * and no types, which would count as lines that the tests run.
 */
export default defineConfig({
  // `run.ts` is only for development
  entry: ['./src/**/*.ts', '!./src/run.ts'],
  outDir: './coverage/dist',
  tsconfig: './tsconfig.json',
  format: 'esm',
  unbundle: true,
  outputOptions: { comments: false },
  // Without it, each file starts with a comment that has its name
  inputOptions: { experimental: { attachDebugInfo: 'none' } },
  dts: false,
  failOnWarn: true,
  clean: true,
})
