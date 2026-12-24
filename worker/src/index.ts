// Publisher-managed generation service for the Description Generator Figma plugin.

import { resolveIdentity } from './identity'
import { ChargedFailureError, getUsage, QuotaExceededError, withReservation } from './quota'
import { generateText, UpstreamError } from './gemini'
import { MAX_IMAGE_CHARS, MAX_PROMPT_CHARS } from './constants'
import { D1Database, Limits } from './types'

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface Env {
  GEMINI_API_KEY?: string
  FIGMA_TOKEN?: string
  DB?: D1Database
  PREAUTH_LIMIT?: RateLimiter
  PAYMENT_LOOKUP_LIMIT?: RateLimiter
  GENERATE_LIMIT?: RateLimiter
  FREE_LIFETIME_LIMIT?: string
  PRO_MONTHLY_LIMIT?: string
  FAKE_PAYMENTS?: string
}

const RETRY_AFTER_SECONDS = 10

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
}

interface GenerateRequest { prompt: string; imageBase64?: string; paymentToken: string }
interface UsageRequest { paymentToken: string }

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS_HEADERS, ...headers }
  })
}

function error(message: string, status: number, code: string, headers: Record<string, string> = {}, extra: Record<string, unknown> = {}): Response {
  return json({ error: message, code, ...extra }, status, headers)
}

function parseGenerateBody(body: unknown): GenerateRequest | string {
  if (!body || typeof body !== 'object') return 'Send a JSON object with a prompt and paymentToken.'
  const { prompt, imageBase64, paymentToken } = body as Record<string, unknown>
  if (typeof paymentToken !== 'string' || !paymentToken) return 'A Figma payment token is required.'
  if (typeof prompt !== 'string' || !prompt.trim()) return 'The prompt is empty.'
  if (prompt.length > MAX_PROMPT_CHARS) return 'The prompt is too long. Shorten your custom prompt or variant set.'
  if (imageBase64 !== undefined) {
    if (typeof imageBase64 !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(imageBase64)) return 'The image is not valid base64.'
    if (imageBase64.length > MAX_IMAGE_CHARS) return 'The component image is too large to send.'
  }
  return { prompt, imageBase64, paymentToken }
}

function parseUsageBody(body: unknown): UsageRequest | string {
  if (!body || typeof body !== 'object') return 'Send a JSON object with a paymentToken.'
  const { paymentToken } = body as Record<string, unknown>
  return typeof paymentToken === 'string' && paymentToken ? { paymentToken } : 'A Figma payment token is required.'
}

function getLimits(env: Env): Limits {
  return { freeLifetimeLimit: Number(env.FREE_LIFETIME_LIMIT) || 1_000, proMonthlyLimit: Number(env.PRO_MONTHLY_LIMIT) || 5_000 }
}

async function allowed(limiter: RateLimiter | undefined, key: string): Promise<boolean> {
  return !limiter || (await limiter.limit({ key })).success
}

// One IPv6 connection usually controls a whole /64, so its addresses share a key. IPv4 addresses are used as is.
function ipLimitKey(request: Request): string {
  const address = request.headers.get('cf-connecting-ip') || 'unknown'
  if (!address.includes(':') || address.includes('.')) return `ip:${address}`
  const [head, tail] = address.split('::')
  const groups = head ? head.split(':') : []
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : []
    groups.push(...Array<string>(Math.max(0, 8 - groups.length - end.length)).fill('0'), ...end)
  }
  return `ip:${groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':')}::/64`
}

function rateLimited(): Response {
  return error('Too many requests. Wait a moment and try again.', 429, 'rate_limited', { 'Retry-After': String(RETRY_AFTER_SECONDS) })
}

async function authenticate(token: string, env: Env, ipKey: string) {
  if (!env.DB) return error('The generation service is not configured yet.', 500, 'not_configured')
  const result = await resolveIdentity(token, {
    DB: env.DB,
    FIGMA_TOKEN: env.FIGMA_TOKEN,
    FAKE_PAYMENTS: env.FAKE_PAYMENTS,
    allowLookup: () => allowed(env.PAYMENT_LOOKUP_LIMIT, ipKey),
    allowUser: userId => allowed(env.GENERATE_LIMIT, `user:${userId}`)
  })
  if (!('error' in result)) return { identity: result, db: env.DB }
  if (result.error === 'rate_limited') return rateLimited()
  if (result.error === 'invalid_token') return error('Your Figma session could not be verified. Reopen the plugin and try again.', 401, 'invalid_token')
  if (result.error === 'resource_mismatch') return error('This Figma payment could not be verified for Description Generator. Reopen the plugin and try again.', 403, 'resource_mismatch')
  return error('The generation service could not reach Figma. Try again in a moment.', 503, 'figma_unavailable', { 'Retry-After': String(RETRY_AFTER_SECONDS) })
}

async function parseJson(request: Request): Promise<unknown | Response> {
  try { return await request.json() } catch { return error('The request body is not valid JSON.', 400, 'bad_request') }
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
  const { pathname } = new URL(request.url)
  if (pathname !== '/generate' && pathname !== '/usage') return error('Not found', 404, 'bad_request')
  if (request.method !== 'POST') return error('Use POST.', 405, 'bad_request', { Allow: 'POST, OPTIONS' })
  const ipKey = ipLimitKey(request)
  if (!(await allowed(env.PREAUTH_LIMIT, ipKey))) return rateLimited()
  const body = await parseJson(request)
  if (body instanceof Response) return body

  if (pathname === '/usage') {
    const parsed = parseUsageBody(body)
    if (typeof parsed === 'string') return error(parsed, 400, 'bad_request')
    const checked = await authenticate(parsed.paymentToken, env, ipKey)
    if (checked instanceof Response) return checked
    return json({ usage: await getUsage(checked.db, checked.identity.userId, checked.identity.plan, getLimits(env)) })
  }

  const parsed = parseGenerateBody(body)
  if (typeof parsed === 'string') return error(parsed, 400, 'bad_request')
  if (!env.GEMINI_API_KEY) {
    console.error(JSON.stringify({ event: 'missing_secret' }))
    return error('The generation service is not configured yet.', 500, 'not_configured')
  }
  const checked = await authenticate(parsed.paymentToken, env, ipKey)
  if (checked instanceof Response) return checked
  const configuredLimits = getLimits(env)
  const { value, usage } = await withReservation(checked.db, checked.identity, configuredLimits, Boolean(parsed.imageBase64), () => generateText(parsed, env.GEMINI_API_KEY!), failure => failure instanceof UpstreamError && failure.refundable)
  console.log(JSON.stringify({ event: 'generate', ...checked.identity, hasImage: Boolean(parsed.imageBase64), ...value.tokenCounts }))
  return json({ description: value.description, usage })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env)
    } catch (thrown) {
      const charged = thrown instanceof ChargedFailureError
      const failure = charged ? thrown.cause : thrown
      const extra = charged ? { usage: thrown.usage } : {}
      if (failure instanceof QuotaExceededError) {
        const usage = failure.usage
        const message = usage.plan === 'free'
          ? usage.used < usage.limit
            ? `An image request uses ${failure.cost} free credits, but you have ${usage.limit - usage.used} left. Send text only or upgrade to Pro.`
            : `You've used all ${usage.limit.toLocaleString('en-US')} free credits. Upgrade to Pro for ${getLimits(env).proMonthlyLimit.toLocaleString('en-US')} descriptions a month.`
          : `You've used this month's ${usage.limit.toLocaleString('en-US')} descriptions. Your limit resets on ${new Date(usage.resetsAt!).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}.`
        console.log(JSON.stringify({ event: 'quota_exceeded', userId: failure.userId, plan: usage.plan }))
        return error(message, 402, 'quota_exceeded', {}, { usage })
      }
      if (failure instanceof UpstreamError) {
        console.error(JSON.stringify({ event: 'upstream_error', status: failure.status }))
        return error(failure.message, failure.status, 'upstream_error', failure.retryAfter ? { 'Retry-After': String(failure.retryAfter) } : {}, extra)
      }
      console.error(JSON.stringify({ event: 'service_error' }))
      return error('The generation service could not complete the request. Try again shortly.', 500, 'service_error', {}, extra)
    }
  }
}

export type { Limits, Plan, Usage } from './types'
