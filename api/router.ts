// api/router.ts
// Single Vercel Serverless Function dispatcher for all HTTP /api/* routes.
// Keeps the deployment at 2 functions (router + workflow-flow) to stay within
// the Vercel Hobby plan's 12-function limit.

import { apiError } from './_utils/apiResponse.js'
import * as borrow from './_routes/borrow.js'
import * as bridge from './_routes/bridge.js'
import * as cache from './_routes/cache.js'
import * as circleSwap from './_routes/circle-swap.js'
import * as copilot from './_routes/copilot.js'
import * as earn from './_routes/earn.js'
import * as faucet from './_routes/faucet.js'
import * as health from './_routes/health.js'
import * as history from './_routes/history.js'
import * as relayer from './_routes/relayer.js'
import * as swap from './_routes/swap.js'
import * as swapQuote from './_routes/swap-quote.js'
import * as swapRoutes from './_routes/swap-routes.js'
import * as ucw from './_routes/ucw.js'
import * as vault from './_routes/vault.js'
import * as x402 from './_routes/x402.js'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
type RouteHandler = (req: Request) => Promise<Response> | Response
type RouteModule = Partial<Record<HttpMethod, RouteHandler>>

const ROUTES: Record<string, RouteModule> = {
  borrow,
  bridge,
  cache,
  'circle-swap': circleSwap,
  copilot,
  earn,
  faucet,
  health,
  history,
  relayer,
  swap,
  'swap-quote': swapQuote,
  'swap-routes': swapRoutes,
  ucw,
  vault,
  x402,
}

const SUBPATH_ROUTES = new Set(['x402'])
const ROUTE_QUERY_PARAM = '__route'
const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

function redactWallet(path: string): string {
  return path.replace(/0x[a-f0-9]{40}/gi, '[wallet]')
}

function buildTargetRequest(req: Request, url: URL, route: string): Request {
  const cleanParams = new URLSearchParams(url.searchParams)
  cleanParams.delete(ROUTE_QUERY_PARAM)
  const targetUrl = new URL(`/api/${route}`, url.origin)
  targetUrl.search = cleanParams.toString()

  if (targetUrl.href === req.url) return req

  const hasBody = req.body !== null && !['GET', 'HEAD'].includes(req.method.toUpperCase())
  const init: RequestInit & { duplex?: 'half' } = {
    method: req.method,
    headers: req.headers,
    signal: req.signal,
    ...(hasBody ? { body: req.body, duplex: 'half' } : {}),
  }
  return new Request(targetUrl.href, init)
}

async function dispatch(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const rawRoute = url.searchParams.has(ROUTE_QUERY_PARAM)
    ? (url.searchParams.get(ROUTE_QUERY_PARAM) ?? '')
    : url.pathname.replace(/^\/api\/?/, '')
  const route = rawRoute.replace(/^\/+|\/+$/g, '')
  const segment = route.split('/')[0] ?? ''
  const mod = ROUTES[segment]

  if (!mod || (route !== segment && !SUBPATH_ROUTES.has(segment))) {
    return apiError(`API endpoint '/api/${redactWallet(route)}' not found.`, 'NOT_FOUND', 404)
  }

  const method = req.method.toUpperCase() as HttpMethod
  const handler = mod[method]
  if (typeof handler !== 'function') {
    const allowed = METHODS.filter((m) => typeof mod[m] === 'function')
    const res = apiError(`Method ${method} not allowed.`, 'METHOD_NOT_ALLOWED', 405)
    if (allowed.length > 0) res.headers.set('Allow', allowed.join(', '))
    return res
  }

  return await handler(buildTargetRequest(req, url, route))
}

export const GET = dispatch
export const POST = dispatch
export const PUT = dispatch
export const PATCH = dispatch
export const DELETE = dispatch
export const HEAD = dispatch
export const OPTIONS = dispatch
