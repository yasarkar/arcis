import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { defineConfig, loadEnv, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { visualizer } from 'rollup-plugin-visualizer'
import { signInternalClientIpHeaders } from './api/_utils/trustedIp'

function apiPlugin(): Plugin {
  return {
    name: 'api-server-plugin',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url && (req.url.startsWith('/api/') || req.url.startsWith('/.well-known/workflow/'))) {
          try {
            const currentEnv = loadEnv(server.config.mode || 'development', process.cwd(), '')
            Object.assign(process.env, currentEnv)
            if (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) {
              Object.assign((globalThis as any).process.env, currentEnv)
            }
            const host = req.headers.host || 'localhost:3000'
            const urlObj = new URL(req.url, `http://${host}`)
            const pathname = urlObj.pathname

            // Start capturing stream body immediately before any async microtasks/imports
            let bodyPromise: Promise<string> = Promise.resolve('')
            if (['POST', 'PUT', 'PATCH'].includes(req.method || '')) {
              bodyPromise = new Promise<string>((resolve) => {
                let bodyStr = ''
                req.on('data', (chunk) => {
                  bodyStr += chunk
                })
                req.on('end', () => resolve(bodyStr))
                req.on('error', () => resolve(''))
              })
            }

            let handler: any = null
            if (pathname === '/api/health') {
              const mod = await server.ssrLoadModule('/api/_routes/health.ts')
              if (req.method === 'GET') handler = mod.GET
            } else if (pathname === '/api/ucw') {
              const mod = await server.ssrLoadModule('/api/_routes/ucw.ts')
              handler = mod.POST
            } else if (pathname === '/api/swap') {
              const mod = await server.ssrLoadModule('/api/_routes/swap.ts')
              handler = mod.POST
            } else if (pathname === '/api/swap-routes') {
              const mod = await server.ssrLoadModule('/api/_routes/swap-routes.ts')
              if (req.method === 'POST') handler = mod.POST
            } else if (pathname === '/api/circle-swap') {
              const mod = await server.ssrLoadModule('/api/_routes/circle-swap.ts')
              if (req.method === 'GET') handler = mod.GET
            } else if (pathname === '/api/swap-quote') {
              const mod = await server.ssrLoadModule('/api/_routes/swap-quote.ts')
              if (req.method === 'GET') handler = mod.GET
            } else if (pathname === '/api/faucet') {
              const mod = await server.ssrLoadModule('/api/_routes/faucet.ts')
              handler = mod.POST
            } else if (pathname === '/api/cache') {
              const mod = await server.ssrLoadModule('/api/_routes/cache.ts')
              if (req.method === 'GET') handler = mod.GET
              else if (req.method === 'POST') handler = mod.POST
              else if (req.method === 'DELETE') handler = mod.DELETE
            } else if (pathname === '/api/relayer') {
              const mod = await server.ssrLoadModule('/api/_routes/relayer.ts')
              if (req.method === 'GET') handler = mod.GET
              else if (req.method === 'POST') handler = mod.POST
            } else if (pathname === '/api/copilot') {
              const mod = await server.ssrLoadModule('/api/_routes/copilot.ts')
              if (req.method === 'POST') handler = mod.POST
            } else if (pathname.startsWith('/api/x402')) {
              const mod = await server.ssrLoadModule('/api/_routes/x402.ts')
              if (req.method === 'GET') handler = mod.GET
              else if (req.method === 'POST') handler = mod.POST
            } else if (pathname === '/api/history') {
              const mod = await server.ssrLoadModule('/api/_routes/history.ts')
              if (req.method === 'GET') handler = mod.GET
              else if (req.method === 'POST') handler = mod.POST
              else if (req.method === 'DELETE') handler = mod.DELETE
            } else if (pathname === '/api/bridge') {
              const mod = await server.ssrLoadModule('/api/_routes/bridge.ts')
              if (req.method === 'GET') handler = mod.GET
              else if (req.method === 'POST') handler = mod.POST
            } else if (pathname === '/api/earn') {
              const mod = await server.ssrLoadModule('/api/_routes/earn.ts')
              if (req.method === 'GET') handler = mod.GET
              else if (req.method === 'POST') handler = mod.POST
            } else if (pathname === '/api/borrow') {
              const mod = await server.ssrLoadModule('/api/_routes/borrow.ts')
              if (req.method === 'GET') handler = mod.GET
              else if (req.method === 'POST') handler = mod.POST
            } else if (
              pathname === '/.well-known/workflow/v1/flow' ||
              pathname === '/api/workflow-flow'
            ) {
              // Load the pre-bundled Node ESM flow handler directly so Vite's browser
              // `nodePolyfills` plugin does not rewrite Node built-ins to `path-browserify`.
              const flowPath = resolve(process.cwd(), 'api/_workflow/flow.mjs')
              const flowUrl = `${pathToFileURL(flowPath).href}?t=${statSync(flowPath).mtimeMs}`
              const mod = await import(/* @vite-ignore */ flowUrl)
              const method = (req.method || 'POST').toUpperCase()
              if (method === 'POST') handler = mod.POST
              else if (method === 'GET') handler = mod.GET
              else if (method === 'HEAD') handler = mod.HEAD
              else if (method === 'OPTIONS') handler = mod.OPTIONS
            }

            if (handler) {
              const bodyStr = await bodyPromise
              const fullUrl = `http://${host}${req.url}`
              const reqHeaders: Record<string, string> = {}
              for (const [key, value] of Object.entries(req.headers)) {
                if (typeof value === 'string') reqHeaders[key.toLowerCase()] = value
                else if (Array.isArray(value)) reqHeaders[key.toLowerCase()] = value.join(', ')
              }
              // `encrypted` only exists on a TLS socket, so it is narrowed rather than assumed.
              const socket = req.socket as (typeof req.socket & { encrypted?: boolean }) | undefined
              signInternalClientIpHeaders(
                reqHeaders,
                socket?.remoteAddress || '127.0.0.1',
                socket?.encrypted ? 'https' : 'http'
              )

              const abortCtrl = new AbortController()
              res.on('close', () => {
                if (!res.writableEnded) abortCtrl.abort()
              })

              const webReq = new Request(fullUrl, {
                method: req.method,
                headers: reqHeaders,
                signal: abortCtrl.signal,
                body: ['POST', 'PUT', 'PATCH'].includes(req.method || '') && bodyStr ? bodyStr : undefined,
              })

              const response = await handler(webReq)
              res.statusCode = response.status
              response.headers.forEach((val: string, key: string) => {
                res.setHeader(key, val)
              })

              const contentType = response.headers.get('content-type') || ''
              if (contentType.includes('text/event-stream') && response.body) {
                const reader = response.body.getReader()
                try {
                  while (true) {
                    const { done, value } = await reader.read()
                    if (done || res.writableEnded) break
                    if (value) res.write(value)
                  }
                } finally {
                  reader.releaseLock()
                  if (!res.writableEnded) res.end()
                }
                return
              }

              const resBody = await response.text()
              res.end(resBody)
              return
            }
          } catch (err: any) {
            console.error('Vite API Plugin Error:', err)
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({
              success: false,
              error: err.message || 'Internal server error',
              code: 'INTERNAL_SERVER_ERROR',
              errorDetails: {
                code: 'INTERNAL_SERVER_ERROR',
                message: err.message || 'Internal server error',
                details: null,
              },
              timestamp: Date.now(),
            }))
            return
          }
        }
        next()
      })
    },
  }
}


// P07: emits dist/bundle-stats.html (gitignored) for manual chunk audits.
// Only wired in when ANALYZE=1, so normal builds pay nothing for it.
function visualizerReportPlugin(): Plugin {
  return visualizer({
    filename: 'dist/bundle-stats.html',
    gzipSize: true,
    brotliSize: true,
  }) as unknown as Plugin
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  Object.assign(process.env, env)

  const polyfillPlugins = [
    nodePolyfills({
      protocolImports: false,
      // P07: exclude server-only core modules so no browser chunk can pull
      // their shims in. `rollupOptions.onwarn` below enforces this guardrail by
      // failing the build on any unexpected "externalized for browser
      // compatibility" warning (only the audited `asn1.js -> vm` try/catch
      // fallback is allowlisted).
      exclude: [
        'fs',
        'child_process',
        'cluster',
        'dgram',
        'dns',
        'net',
        'tls',
        'http',
        'https',
        'zlib',
        'readline',
        'repl',
        'vm',
        'module',
      ],
      // Audited browser need: `Buffer` is used by the x402 gateway
      // client + WalletConnect/Coinbase paths; `process.env` guards are
      // spread across config; `global` is needed by crypto-browserify/randombytes.
      globals: {
        Buffer: true,
        process: true,
        global: true,
      },
    }),
  ].flat()

  // Prevent browser process/Buffer shims from being injected into `ssrLoadModule('/api/**')`.
  const skipPolyfillsInSsrPlugin: Plugin = {
    name: 'skip-node-polyfills-in-ssr',
    configResolved() {
      const injectPlugin = polyfillPlugins.find(
        (p): p is Plugin => Boolean(p && typeof p === 'object' && 'name' in p && p.name === 'vite-plugin-node-polyfills:inject'),
      )
      if (injectPlugin && typeof injectPlugin.transform === 'function') {
        const origTransform = injectPlugin.transform
        injectPlugin.transform = function (code, id, options) {
          if (options?.ssr) return null
          return origTransform.call(this, code, id, options)
        }
      }
    },
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...polyfillPlugins,
      skipPolyfillsInSsrPlugin,
      apiPlugin(),
      // P07: bundle visualizer is dev-only and opt-in (`npm run build:analyze`);
      // it never runs in normal builds or CI.
      ...(process.env.ANALYZE === '1' ? [visualizerReportPlugin()] : []),
    ],
    resolve: {
      // P07: single React copy — duplicates break hooks and bloat the bundle.
      dedupe: ['react', 'react-dom'],
    },
    // P07: pre-bundle the always-eager vendor families so dev starts fast and
    // HMR doesn't re-resolve them per edit.
    optimizeDeps: {
      include: ['react', 'react-dom', '@tanstack/react-query'],
    },
    build: {
      // P07: modern target + esbuild minify; no sourcemaps in prod output.
      target: 'es2022',
      minify: 'esbuild',
      sourcemap: false,
      // Uncompressed warning floor set above the unsplittable 715 kB upstream
      // `@circle-fin/app-kit/index.mjs` bundle and ~938 kB entry; strict gzip
      // regression enforcement lives in `scripts/check-bundle-budget.mjs` (≤ 350 KB).
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        onwarn(warning, defaultHandler) {
          const id = warning.id?.replace(/\\/g, '/') ?? ''
          const message = warning.message?.replace(/\\/g, '/') ?? ''
          if (warning.code === 'INVALID_ANNOTATION' && id.includes('/node_modules/ox/')) {
            return
          }
          if (message.includes('has been externalized for browser compatibility')) {
            if (message.includes('Module "vm"') && message.includes('/asn1.js/lib/asn1/api.js')) {
              return
            }
            throw new Error(
              `[vite-build-guard] Unexpected Node module externalized for browser: ${warning.message}`
            )
          }
          defaultHandler(warning)
        },
        output: {
          // ARC-027: split only the vendor families that are eagerly needed by the shell and that
          // nothing lazy-only depends on, so the browser can cache them across app releases.
          //
          // Deliberately NOT listed: the Web3 stack (Circle SDKs, wagmi/RainbowKit, viem) and
          // `@web3icons`. Rollup reports mutually-importing groups as a circular chunk, and — the
          // reason this is not just a warning — a name in `manualChunks` forces *every* module it
          // matches into that chunk, so vendor code the app only reaches through `import()` gets
          // hoisted into the preloaded entry. Measured: grouping them produced one 8.65 MB
          // `web3-vendor` plus a 12.8 MB icon chunk on the critical path, worse than the monolith.
          // Those SDKs therefore stay with their lazy importers and become on-demand chunks.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined
            const modulePath = id.replace(/\\/g, '/')

            if (/node_modules\/(react|react-dom|scheduler)\//.test(modulePath)) return 'react-vendor'
            if (modulePath.includes('/lucide-react/')) return 'icons'
            if (modulePath.includes('/@tanstack/')) return 'query-vendor'
            return undefined
          },
        },
      },
    },
    server: {
      port: 3000,
      open: true,
      // P07: don't let file churn outside the app trigger dev restarts/HMR.
      watch: {
        ignored: ['**/contracts/**', '**/dist/**', '**/docs/**'],
      },
    },
  }
})

