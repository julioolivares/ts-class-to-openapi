import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: './src/index.ts',
  outDir: './dist',
  tsconfig: './tsconfig.json',
  format: {
    // The command line is only ESM, because nobody imports it
    esm: { entry: ['./src/index.ts', './src/cli.ts'] },
    // The TypeScript client is only published as ESM. Tools that run CommonJS
    // in a module system of their own, like Jest, cannot `require` it, so this
    // build includes it, together with its license.
    cjs: {
      deps: { alwaysBundle: [/^typescript\//], onlyBundle: ['typescript'] },
      define: {
        __CLIENT_IS_BUNDLED__: 'true',
        // The client checks if it exists, which it does not in CommonJS
        'import.meta.resolve': 'undefined',
      },
      copy: {
        from: 'node_modules/typescript/{LICENSE,NOTICE.txt}',
        to: 'dist/licenses/typescript',
      },
      // It recommends to publish only ESM, but there are clients using CommonJS
      checks: { legacyCjs: false },
    },
  },
  dts: true,
  // The documentation is in the types, and the licenses have to stay
  outputOptions: { comments: { legal: true, annotation: true, jsdoc: false } },
  inputOptions: { experimental: { attachDebugInfo: 'none' } },
  // Without this, the public types would keep importing the TypeScript client,
  // whose types nobody needs to use this library
  treeshake: {
    moduleSideEffects: [{ test: /^typescript\//, sideEffects: false }],
  },
  failOnWarn: true,
  clean: true,
})
