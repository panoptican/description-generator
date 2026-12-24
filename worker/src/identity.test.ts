import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FIGMA_PLUGIN_ID } from './constants'
import { IdentityEnv, resolveIdentity } from './identity'
import { createTestDatabase } from './testing/sqliteD1'

// Figma's GET /v1/payments returns PaymentInformation inside this envelope.
// https://github.com/figma/rest-api-spec/blob/main/openapi/openapi.yaml#L10271
function paymentResponse(
  userId: string,
  paymentStatus: { type?: string; status?: string },
  resource: Record<string, unknown> = { resource_id: FIGMA_PLUGIN_ID, resource_type: 'PLUGIN' },
) {
  return { status: 200, error: false, meta: {
    user_id: userId, ...resource, payment_status: paymentStatus,
  } }
}

function identityEnv(values: Partial<IdentityEnv> = {}): IdentityEnv {
  return { DB: createTestDatabase(), allowLookup: async () => true, allowUser: async () => true, ...values }
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('payment identity', () => {
  const now = Date.parse('2026-09-09T12:00:00.000Z')

  it('checks payments against the plugin ID in the manifest', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))['figma-plugin']
    expect(FIGMA_PLUGIN_ID).toBe(manifest.id)
  })

  it('maps paid and trial users to Pro and unpaid users to free', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => paymentResponse('paid', { status: 'PAID' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => paymentResponse('trial', { type: 'TRIAL' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => paymentResponse('free', { status: 'UNPAID' }) })
    vi.stubGlobal('fetch', fetch)
    const env = identityEnv({ FIGMA_TOKEN: 'publisher-token' })

    await expect(resolveIdentity('paid-token', env, now)).resolves.toEqual({ userId: 'paid', plan: 'pro' })
    await expect(resolveIdentity('trial-token', env, now)).resolves.toEqual({ userId: 'trial', plan: 'pro' })
    await expect(resolveIdentity('free-token', env, now)).resolves.toEqual({ userId: 'free', plan: 'free' })
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls[0][1]).toEqual({ headers: { 'X-Figma-Token': 'publisher-token' } })
  })

  it('uses a cached token without calling Figma or rewriting the user', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => paymentResponse('user', { type: 'UNPAID' }) })
    vi.stubGlobal('fetch', fetch)
    const env = identityEnv({ FIGMA_TOKEN: 'publisher-token' })
    await resolveIdentity('same-token', env, now)
    const changes = () => env.DB.prepare('SELECT total_changes() AS count').first()
    const before = await changes()
    await expect(resolveIdentity('same-token', env, now + 60_000)).resolves.toEqual({ userId: 'user', plan: 'free' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(await changes()).toEqual(before)
  })

  it('requires a fresh payment lookup as soon as the cached identity expires', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => paymentResponse('user', { type: 'PAID' }) })
    vi.stubGlobal('fetch', fetch)
    const env = identityEnv({ FIGMA_TOKEN: 'publisher-token' })
    await resolveIdentity('token', env, now)
    const blocked = { ...env, allowLookup: async () => false }
    await expect(resolveIdentity('token', blocked, now + 599_999)).resolves.toEqual({ userId: 'user', plan: 'pro' })
    await expect(resolveIdentity('token', blocked, now + 600_000)).resolves.toEqual({ error: 'rate_limited' })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('rechecks tokens cached before the plugin check and keeps an existing Pro user on Pro', async () => {
    const token = 'previously-cached-token'
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    const legacyHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const env = identityEnv({ FIGMA_TOKEN: 'publisher-token' })
    await env.DB.prepare("INSERT INTO users (user_id, plan, period, period_count, pro_limit_override, first_seen_at, updated_at) VALUES ('existing', 'pro', '2026-09', 1200, 25000, '', '')").bind().run()
    await env.DB.prepare("INSERT INTO token_cache (token_hash, user_id, plan, expires_at) VALUES (?1, 'existing', 'pro', ?2)")
      .bind(legacyHash, now / 1000 + 600).run()
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => paymentResponse('existing', { type: 'PAID' }) })
    vi.stubGlobal('fetch', fetch)

    await expect(resolveIdentity(token, env, now)).resolves.toEqual({ userId: 'existing', plan: 'pro' })
    await expect(resolveIdentity(token, env, now)).resolves.toEqual({ userId: 'existing', plan: 'pro' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(await env.DB.prepare("SELECT plan, period_count, pro_limit_override FROM users WHERE user_id = 'existing'").first())
      .toEqual({ plan: 'pro', period_count: 1200, pro_limit_override: 25000 })
  })

  it.each([
    ['a missing plugin ID', { resource_type: 'PLUGIN' }],
    ['a blank plugin ID', { resource_id: ' ', resource_type: 'PLUGIN' }],
    ['a numeric plugin ID', { resource_id: 42, resource_type: 'PLUGIN' }],
    ['a missing resource type', { resource_id: FIGMA_PLUGIN_ID }],
  ])('does not grant Pro for %s', async (_label, resource) => {
    const db = createTestDatabase()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => paymentResponse('user', { status: 'PAID' }, resource) }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(resolveIdentity('token', identityEnv({ DB: db, FIGMA_TOKEN: 'publisher-token' }), now)).resolves.toEqual({ error: 'figma_unavailable' })
    expect(await db.prepare('SELECT total_changes() AS count').first()).toEqual({ count: 0 })
  })

  it.each([400, 403])('maps Figma %s to invalid_token', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({}) }))
    await expect(resolveIdentity('bad-token', identityEnv({ FIGMA_TOKEN: 'publisher-token' }), now)).resolves.toEqual({ error: 'invalid_token' })
  })

  it.each([408, 429])('treats Figma %s as a temporary failure without caching it', async (status) => {
    const db = createTestDatabase()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status }))
    await expect(resolveIdentity('token', identityEnv({ DB: db, FIGMA_TOKEN: 'publisher-token' }), now)).resolves.toEqual({ error: 'figma_unavailable' })
    expect(await db.prepare('SELECT total_changes() AS count').first()).toEqual({ count: 0 })
  })

  it('treats a Figma server error as a temporary failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    await expect(resolveIdentity('token', identityEnv({ FIGMA_TOKEN: 'publisher-token' }), now)).resolves.toEqual({ error: 'figma_unavailable' })
  })

  it('maps Figma failures to figma_unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(resolveIdentity('token', identityEnv({ FIGMA_TOKEN: 'publisher-token' }), now)).resolves.toEqual({ error: 'figma_unavailable' })
  })

  it('only accepts local fake payments when explicitly enabled', async () => {
    const db = createTestDatabase()
    await expect(resolveIdentity('dev:tester:free', identityEnv({ DB: db }), now)).resolves.toEqual({ error: 'figma_unavailable' })
    await expect(resolveIdentity('dev:tester:free', identityEnv({ DB: db, FAKE_PAYMENTS: '1' }), now)).resolves.toEqual({ userId: 'tester', plan: 'free' })
  })

  it.each([
    null,
    {},
    { user_id: 'user', payment_status: { status: 'PAID' } },
    { ...paymentResponse('user', { status: 'PAID' }), error: true },
    { ...paymentResponse('user', { status: 'PAID' }), status: 500 },
    paymentResponse('', { status: 'PAID' }),
    paymentResponse('user', { status: 'UNKNOWN' }),
  ])('rejects malformed or unsuccessful envelopes without caching an identity: %j', async (body) => {
    const db = createTestDatabase()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body }))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(resolveIdentity('private-payment-token', identityEnv({ DB: db, FIGMA_TOKEN: 'private-publisher-token' }), now)).resolves.toEqual({ error: 'figma_unavailable' })
    expect(await db.prepare('SELECT COUNT(*) AS count FROM token_cache').first()).toEqual({ count: 0 })
    expect(await db.prepare('SELECT COUNT(*) AS count FROM users').first()).toEqual({ count: 0 })
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-')
  })
})
