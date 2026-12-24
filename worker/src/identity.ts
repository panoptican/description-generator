import { FIGMA_PLUGIN_ID } from './constants'
import { D1Database, Plan } from './types'

export interface IdentityEnv {
  DB: D1Database
  FIGMA_TOKEN?: string
  FAKE_PAYMENTS?: string
  // Required so a caller cannot skip the limits by forgetting them.
  allowLookup: () => Promise<boolean>
  allowUser: (userId: string) => Promise<boolean>
}

interface Identity { userId: string; plan: Plan }

export type IdentityResult =
  | Identity
  | { error: 'invalid_token' | 'resource_mismatch' | 'figma_unavailable' | 'rate_limited' }

interface PaymentResponse {
  status?: number
  error?: boolean
  meta?: {
    user_id?: string
    resource_id?: string
    resource_type?: string
    payment_status?: { type?: string; status?: string }
  }
}

const TOKEN_CACHE_NAMESPACE = `figma-plugin:${FIGMA_PLUGIN_ID}:resource-bound-v1`

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function nowSeconds(now: number | Date): number {
  const value = now instanceof Date ? now.getTime() : now
  return value > 1_000_000_000_000 ? Math.floor(value / 1000) : Math.floor(value)
}

function isoNow(now: number | Date): string {
  return new Date(now instanceof Date ? now.getTime() : now > 1_000_000_000_000 ? now : now * 1000).toISOString()
}

async function hashToken(token: string): Promise<string> {
  // The namespace makes cache entries saved before the plugin check unreachable.
  const bytes = new TextEncoder().encode(`${TOKEN_CACHE_NAMESPACE}\0${token}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function saveIdentity(env: IdentityEnv, { userId, plan }: Identity, tokenHash: string, now: number | Date) {
  const timestamp = isoNow(now)
  await env.DB.prepare('INSERT INTO users (user_id, plan, first_seen_at, updated_at) VALUES (?1, ?2, ?3, ?3) ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, updated_at = excluded.updated_at')
    .bind(userId, plan, timestamp)
    .run()
  await env.DB.prepare('INSERT INTO token_cache (token_hash, user_id, plan, expires_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(token_hash) DO UPDATE SET user_id = excluded.user_id, plan = excluded.plan, expires_at = excluded.expires_at')
    .bind(tokenHash, userId, plan, nowSeconds(now) + 600)
    .run()
}

function fakeIdentity(token: string, env: IdentityEnv): Identity | null {
  if (!env.FAKE_PAYMENTS) return null
  const match = /^dev:([^:]+):(free|pro)$/.exec(token)
  if (!match) return null
  return { userId: match[1], plan: match[2] as Plan }
}

export async function resolveIdentity(token: string, env: IdentityEnv, now: number | Date = Date.now()): Promise<IdentityResult> {
  if (!token) return { error: 'invalid_token' }
  const tokenHash = await hashToken(token)
  const fake = fakeIdentity(token, env)
  // A cache hit must have a user row so quota can be reserved without another upsert.
  const cached = fake ? null : await env.DB.prepare(`SELECT t.user_id AS userId, t.plan
    FROM token_cache t JOIN users u ON u.user_id = t.user_id
    WHERE t.token_hash = ?1 AND t.expires_at > ?2`)
    .bind(tokenHash, nowSeconds(now))
    .first<Identity>()
  const identity = fake ?? cached ?? await lookupPayment(token, env)
  if ('error' in identity) return identity
  if (!(await env.allowUser(identity.userId))) return { error: 'rate_limited' }
  if (!cached) await saveIdentity(env, identity, tokenHash, now)
  return identity
}

async function lookupPayment(token: string, env: IdentityEnv): Promise<IdentityResult> {
  if (!env.FIGMA_TOKEN) return { error: 'figma_unavailable' }
  if (!(await env.allowLookup())) return { error: 'rate_limited' }
  let response: Response
  try {
    response = await fetch(`https://api.figma.com/v1/payments?plugin_payment_token=${encodeURIComponent(token)}`, {
      headers: { 'X-Figma-Token': env.FIGMA_TOKEN }
    })
  } catch {
    return { error: 'figma_unavailable' }
  }

  if (response.status === 408 || response.status === 429) return { error: 'figma_unavailable' }
  if (response.status >= 400 && response.status < 500) return { error: 'invalid_token' }
  if (!response.ok) return { error: 'figma_unavailable' }

  let body: PaymentResponse | null
  try {
    body = await response.json() as PaymentResponse | null
  } catch {
    return { error: 'figma_unavailable' }
  }
  // The REST API wraps PaymentInformation in meta, unlike the plugin Payments API.
  const payment = body?.meta
  if (body?.error !== false || body.status !== 200 || !isText(payment?.user_id) || !isText(payment.resource_id) || !isText(payment.resource_type)) {
    console.error(JSON.stringify({ event: 'figma_identity_error', reason: 'invalid_response' }))
    return { error: 'figma_unavailable' }
  }
  const paymentStatus = payment.payment_status?.type || payment.payment_status?.status
  if (paymentStatus !== 'PAID' && paymentStatus !== 'TRIAL' && paymentStatus !== 'UNPAID') return { error: 'figma_unavailable' }
  // A paid status alone does not say what was paid for. Figma returns the resource so callers can check it.
  if (payment.resource_type !== 'PLUGIN' || payment.resource_id !== FIGMA_PLUGIN_ID) {
    console.error(JSON.stringify({ event: 'figma_identity_error', reason: 'resource_mismatch' }))
    return { error: 'resource_mismatch' }
  }
  const plan: Plan = paymentStatus === 'PAID' || paymentStatus === 'TRIAL' ? 'pro' : 'free'
  return { userId: payment.user_id, plan }
}
