// server.ts
// Arcis Protocol Standalone Production Express Server
// Serves static SPA build from dist/ and handles all /api/* backend services

import express, { type Request as ExpRequest, type Response as ExpResponse, type NextFunction } from 'express'
import compression from 'compression'
import cors from 'cors'
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs'

// Load environment variables from .env
dotenv.config()

// Handlers
import * as healthHandler from './api/_routes/health'
import * as ucwHandler from './api/_routes/ucw'
import * as relayerHandler from './api/_routes/relayer'
import * as swapHandler from './api/_routes/swap'
import * as faucetHandler from './api/_routes/faucet'
import * as cacheHandler from './api/_routes/cache'
import * as copilotHandler from './api/_routes/copilot'
import * as x402Handler from './api/_routes/x402'
import * as historyHandler from './api/_routes/history'
import * as bridgeHandler from './api/_routes/bridge'
import * as vaultHandler from './api/_routes/vault'
import * as earnHandler from './api/_routes/earn'
import * as borrowHandler from './api/_routes/borrow'
import * as swapQuoteHandler from './api/_routes/swap-quote'
import * as circleSwapHandler from './api/_routes/circle-swap'
import * as swapRoutesHandler from './api/_routes/swap-routes'
import { startVaultKeeper } from './api/_utils/vaultKeeper'
import { startX402Reconciler } from './api/_utils/x402Reconciler'
import { expressTrustProxy, signInternalClientIpHeaders } from './api/_utils/trustedIp'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()
const PORT = process.env.PORT || 3000

// Behind a declared proxy, `req.ip` and `req.protocol` come from the headers that proxy wrote.
app.set('trust proxy', expressTrustProxy())

// ─────────────────────────────────────────────────────────────
// 1. GLOBAL MIDDLEWARE
// ─────────────────────────────────────────────────────────────
// The API authenticates with request-body credentials (Circle userToken, wallet addresses) and
// never with cookies, so credentialed CORS is unnecessary and stays disabled. Allowed origins come
// from an explicit comma-separated CORS_ORIGIN allowlist; with none configured, only same-origin
// requests (which send no Origin header) are served cross-origin-wise.
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true)
    return callback(null, allowedOrigins.includes(origin))
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Payer-Address'],
  credentials: false,
}))

app.use(express.json({ limit: '256kb' }))
app.use(express.urlencoded({ extended: true, limit: '256kb' }))

// P01: gzip/brotli compression for text assets (JS/CSS/JSON/SVG). Must run
// before static + API adapters so both benefit; index.html stays short-cached.
app.use(compression())

// Security Headers Middleware (SEC-09: Centralized complete security policy)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'self'")
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  next()
})

// ─────────────────────────────────────────────────────────────
// 2. WEB REQUEST ADAPTER HELPER
// ─────────────────────────────────────────────────────────────
function adapt(handler: (req: Request) => Promise<Response>) {
  return async (req: ExpRequest, res: ExpResponse, next: NextFunction) => {
    try {
      const fullUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`
      const headers: Record<string, string> = {}
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers[key.toLowerCase()] = value
        else if (Array.isArray(value)) headers[key.toLowerCase()] = value.join(', ')
      }

      // Security (SEC-06): Strip caller-controlled forwarding headers and sign verified internal IP
      // alongside the scheme this process served the request over (ARC-020).
      signInternalClientIpHeaders(
        headers,
        (req.ip || req.socket.remoteAddress || '127.0.0.1').toString(),
        req.protocol
      )

      const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.body && Object.keys(req.body).length > 0
        ? JSON.stringify(req.body)
        : undefined

      const abortCtrl = new AbortController()
      res.on('close', () => {
        if (!res.writableEnded) abortCtrl.abort()
      })

      const webReq = new Request(fullUrl, {
        method: req.method,
        headers,
        signal: abortCtrl.signal,
        body,
      })

      const response = await handler(webReq)
      res.status(response.status)
      response.headers.forEach((val, key) => {
        res.setHeader(key, val)
      })

      const contentType = response.headers.get('content-type') || ''
      if (contentType.includes('text/event-stream') && response.body) {
        res.flushHeaders()
        const reader = response.body.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done || res.writableEnded) break
            if (value) {
              res.write(value)
              ;(res as ExpResponse & { flush?: () => void }).flush?.()
            }
          }
        } finally {
          reader.releaseLock()
          if (!res.writableEnded) res.end()
        }
        return
      }

      const text = await response.text()
      res.send(text)
    } catch (err) {
      next(err)
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 3. API ROUTE DEFINITIONS
// ─────────────────────────────────────────────────────────────
// System Health
app.get('/api/health', adapt(healthHandler.GET))

// Circle User-Controlled Wallets (UCW)
app.post('/api/ucw', adapt(ucwHandler.POST))
app.options('/api/ucw', adapt(ucwHandler.OPTIONS))

// Gasless Relayer Service (Arc Testnet)
app.get('/api/relayer', adapt(relayerHandler.GET))
app.post('/api/relayer', adapt(relayerHandler.POST))

// DEX Swap Execution
app.post('/api/swap', adapt(swapHandler.POST))

// Circle Faucet Proxy
app.post('/api/faucet', adapt(faucetHandler.POST))

// Redis Cache Layer
app.get('/api/cache', adapt(cacheHandler.GET))
app.post('/api/cache', adapt(cacheHandler.POST))
app.delete('/api/cache', adapt(cacheHandler.DELETE))

// AI Copilot Orchestrator (GPT-4o-mini)
app.post('/api/copilot', adapt(copilotHandler.POST))

// x402 Marketplace & Services (Matches /api/x402 and /api/x402/*)
app.use('/api/x402', (req, res, next) => {
  if (req.method === 'GET') return adapt(x402Handler.GET)(req, res, next)
  if (req.method === 'POST') return adapt(x402Handler.POST)(req, res, next)
  next()
})

// Transaction History Service (Connected Wallet History)
app.get('/api/history', adapt(historyHandler.GET))
app.post('/api/history', adapt(historyHandler.POST))
app.delete('/api/history', adapt(historyHandler.DELETE))

// Durable Bridge Delivery Tracking (Redis + SSE)
app.get('/api/bridge', adapt(bridgeHandler.GET))
app.post('/api/bridge', adapt(bridgeHandler.POST))

// USDC Yield Vault Management & Automated Distribution
app.get('/api/vault', adapt(vaultHandler.GET))
app.post('/api/vault', adapt(vaultHandler.POST))

// Circle App Kit Earn Vault Discovery (Arc Mainnet Morpho & Veda)
app.get('/api/earn', adapt(earnHandler.GET))
app.post('/api/earn', adapt(earnHandler.POST))

// Circle App Kit Borrow Markets & Loan Previews (Arc Mainnet Morpho)
app.get('/api/borrow', adapt(borrowHandler.GET))
app.post('/api/borrow', adapt(borrowHandler.POST))

// Non-Custodial Mainnet DEX Swap Quote Proxy (Read-Only, Unsigned Calldata)
app.get('/api/swap-quote', adapt(swapQuoteHandler.GET))
app.get('/api/circle-swap', adapt(circleSwapHandler.GET))
app.post('/api/swap-routes', adapt(swapRoutesHandler.POST))

// ─────────────────────────────────────────────────────────────
// 4. STATIC FRONTEND SPA SERVING
// ─────────────────────────────────────────────────────────────
// P13: the precompiled Docker bundle runs from dist-server/, so the SPA root
// is one level up from there. tsx-dev runs server.ts from the repo root.
// Prefer the sibling layout, fall back to the dev layout.
const distPath = [path.resolve(__dirname, 'dist'), path.resolve(__dirname, '../dist')].find((candidate) =>
  fs.existsSync(candidate)
) ?? path.resolve(__dirname, 'dist')

if (fs.existsSync(distPath)) {
  // P01: hashed Vite output under /assets/* is content-addressed, so it is
  // safe to cache immutably for a year. index.html and other entry files
  // keep the short 1h cache because they reference the hashed names.
  app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true, index: false }))
  app.use(express.static(distPath, { maxAge: '1h', index: false }))

  // SPA fallback for HTML5 History API (Handles all remaining non-static requests)
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/')) {
      return res.sendFile(path.join(distPath, 'index.html'))
    }
    if (req.url.startsWith('/api/')) {
      return res.status(404).json({
        success: false,
        error: `API endpoint '${req.path.replace(/0x[a-f0-9]{40}/gi, '[wallet]')}' not found.`,
        code: 'NOT_FOUND',
        errorDetails: {
          code: 'NOT_FOUND',
          message: `API endpoint '${req.path.replace(/0x[a-f0-9]{40}/gi, '[wallet]')}' not found.`,
          details: null,
        },
        timestamp: Date.now(),
      })
    }
    next()
  })
} else {
  console.warn('[Server] ⚠️ dist/ directory not found. Run "npm run build" to build frontend assets.')
  app.get('/', (_req, res) => {
    res.status(200).send(`
      <div style="font-family: system-ui, sans-serif; padding: 40px; text-align: center;">
        <h2>⚡ Arcis Protocol API Server Running</h2>
        <p>Frontend bundle is not built yet. Run <code>npm run build</code> to generate the SPA distribution.</p>
        <p><a href="/api/health">Check /api/health</a></p>
      </div>
    `)
  })
}

// ─────────────────────────────────────────────────────────────
// 5. GLOBAL ERROR HANDLER
// ─────────────────────────────────────────────────────────────
app.use((err: any, _req: ExpRequest, res: ExpResponse, _next: NextFunction) => {
  console.error('[Server Error]:', err)
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500
  const message = err?.message || 'Internal Server Error'
  const code = err?.code || 'INTERNAL_SERVER_ERROR'
  res.status(status).json({
    success: false,
    error: message,
    code,
    errorDetails: {
      code,
      message,
      details: process.env.NODE_ENV === 'development' ? err?.stack : null,
    },
    timestamp: Date.now(),
  })
})

// ─────────────────────────────────────────────────────────────
// 6. SERVER STARTUP
// ─────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`
  ╔════════════════════════════════════════════════════════════════╗
  ║                 ⚡ Arcis Production Server ⚡                  ║
  ╠════════════════════════════════════════════════════════════════╣
  ║  • Server URL:      http://localhost:${PORT}                    ║
  ║  • Healthcheck:     http://localhost:${PORT}/api/health         ║
  ║  • Environment:     ${(process.env.NODE_ENV || 'production').padEnd(35)}║
  ║  • Static Assets:   ${(fs.existsSync(distPath) ? 'dist/ (Loaded)' : 'dist/ (Missing - Run build)').padEnd(35)}║
  ╚════════════════════════════════════════════════════════════════╝
  `)
  startVaultKeeper()
  startX402Reconciler()
})
