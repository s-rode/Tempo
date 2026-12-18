/**
 * Builds the browser demo (GitHub Pages). Run from electron-app/:
 *   bun run demo:dev    or    bun run demo:build
 * index.html is the simulated desktop and runs Tempo's server code in memory;
 * app.html is the real renderer, loaded into the Tempo window.
 */
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { defineConfig, type Plugin } from 'vite'

const demo = resolve(__dirname)
const shims = resolve(demo, 'src/backend/shims')

const replacements: Array<[RegExp, string]> = [
  [/server\/src\/trpc(\.ts)?$/, resolve(shims, 'trpc.ts')],
  [/server\/src\/services\/categorization\/provider(\.ts)?$/, resolve(shims, 'provider.ts')],
  [/server\/src\/services\/categorization\/personalizedClassification(\.ts)?$/, resolve(demo, 'src/backend/demoClassifier.ts')]
]

const bareShims: Record<string, string> = {
  mongoose: resolve(shims, 'mongoose.ts'),
  crypto: resolve(shims, 'crypto.ts'),
  'node:crypto': resolve(shims, 'crypto.ts'),
  util: resolve(shims, 'util.ts'),
  'node:util': resolve(shims, 'util.ts'),
  jsonwebtoken: resolve(shims, 'jsonwebtoken.ts')
}

/** Points the server at in-memory and rule-based stand-ins. */
const serverInBrowser = (): Plugin => ({
  name: 'tempo-demo-server-in-browser',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (bareShims[source]) return bareShims[source]
    if (!importer || !source.startsWith('.')) return null
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
    if (!resolved) return null
    const path = resolved.id.replace(/\\/g, '/')
    for (const [pattern, target] of replacements) if (pattern.test(path)) return target
    return null
  }
})

export default defineConfig({
  root: demo,
  base: process.env.DEMO_BASE || '/',
  publicDir: resolve(demo, 'public'),
  plugins: [serverInBrowser(), react()],
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, '../src/renderer/src'),
      src: resolve(__dirname, '../src/renderer/src')
    }
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'production')
  },
  server: { fs: { allow: [resolve(__dirname, '../..')] } },
  build: {
    outDir: resolve(demo, 'dist'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { index: resolve(demo, 'index.html'), app: resolve(demo, 'app.html') } }
  }
})
