import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from './index'
import { FIGMA_PLUGIN_ID, GEMINI_MODEL, MAX_IMAGE_CHARS, MAX_PROMPT_CHARS } from './constants'
import { createTestDatabase } from './testing/sqliteD1'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

let env: { GEMINI_API_KEY: string; DB: ReturnType<typeof createTestDatabase>; FAKE_PAYMENTS: string }
beforeEach(() => { env = { GEMINI_API_KEY: 'secret', DB: createTestDatabase(), FAKE_PAYMENTS: '1' } })

function post(body: unknown, headers: Record<string, string> = {}) {
  if (body && typeof body === 'object' && !Array.isArray(body) && !('paymentToken' in body)) {
    body = { ...body as Record<string, unknown>, paymentToken: 'dev:tester:free' }
  }
  return new Request('https://service.test/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  })
}

function geminiResponse(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data }
}

function figmaPaymentResponse(resource = { resource_id: FIGMA_PLUGIN_ID, resource_type: 'PLUGIN' }, status = 'UNPAID') {
  return Response.json({ status: 200, error: false, meta: {
    user_id: 'envelope-user', ...resource,
    payment_status: { status },
  } })
}

function paymentRequest(path: string, paymentToken: string, ip = '203.0.113.9') {
  return new Request(`https://service.test/${path}`, {
    method: 'POST',
    headers: { 'cf-connecting-ip': ip },
    body: JSON.stringify({ paymentToken, prompt: 'Describe' })
  })
}

function perKeyLimit(max: number) {
  const counts = new Map<string, number>()
  return {
    async limit({ key }: { key: string }) {
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      return { success: count <= max }
    }
  }
}

describe('generation service', () => {
  it('reads usage and generates through the real Figma payment response envelope', async () => {
    const liveShapeEnv = { DB: createTestDatabase(), FIGMA_TOKEN: 'publisher-token', GEMINI_API_KEY: 'secret' }
    const fetch = vi.fn()
      .mockResolvedValueOnce(figmaPaymentResponse())
      .mockResolvedValueOnce(geminiResponse({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Displays an action.' }] } }] }))
    vi.stubGlobal('fetch', fetch)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const usage = await worker.fetch(new Request('https://service.test/usage', {
      method: 'POST', body: JSON.stringify({ paymentToken: 'figma-session-token' }),
    }), liveShapeEnv)
    expect(usage.status).toBe(200)
    expect(await usage.json()).toMatchObject({ usage: { plan: 'free', used: 0, limit: 1000 } })
    const generated = await worker.fetch(post({ prompt: 'Describe Button', paymentToken: 'figma-session-token' }), liveShapeEnv)
    expect(generated.status).toBe(200)
    expect(await generated.json()).toMatchObject({ description: 'Displays an action.', usage: { used: 1 } })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][0]).toContain('api.figma.com/v1/payments?')
    expect(fetch.mock.calls[1][0]).toContain('generativelanguage.googleapis.com/')
  })

  it.each([
    { path: 'usage', label: 'another plugin', resource: { resource_id: '9999999999999999999', resource_type: 'PLUGIN' } },
    { path: 'generate', label: 'another plugin', resource: { resource_id: '9999999999999999999', resource_type: 'PLUGIN' } },
    { path: 'usage', label: 'a widget', resource: { resource_id: FIGMA_PLUGIN_ID, resource_type: 'WIDGET' } },
    { path: 'generate', label: 'a widget', resource: { resource_id: FIGMA_PLUGIN_ID, resource_type: 'WIDGET' } },
  ])('returns 403 from $path for a payment to $label without side effects', async ({ path, resource }) => {
    const fetch = vi.fn(async () => figmaPaymentResponse(resource, 'PAID'))
    vi.stubGlobal('fetch', fetch)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const limit = vi.fn()

    const response = await worker.fetch(paymentRequest(path, 'private-token'), { ...env, FIGMA_TOKEN: 'publisher-token', GENERATE_LIMIT: { limit } })

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: expect.stringContaining('could not be verified for Description Generator'), code: 'resource_mismatch' })
    expect(response.headers.has('Retry-After')).toBe(false)
    expect(fetch).toHaveBeenCalledOnce()
    expect(limit).not.toHaveBeenCalled()
    expect(await env.DB.prepare('SELECT total_changes() AS count').first()).toEqual({ count: 0 })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-token|envelope-user/)
  })

  it('answers preflight with permissive CORS for the null plugin origin', async () => {
    const response = await worker.fetch(new Request('https://service.test/generate', { method: 'OPTIONS' }), env)
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST')
  })

  it('rejects unknown paths and methods', async () => {
    expect((await worker.fetch(new Request('https://service.test/other', { method: 'POST' }), env)).status).toBe(404)
    const wrongMethod = await worker.fetch(new Request('https://service.test/generate'), env)
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers.get('Allow')).toBe('POST, OPTIONS')
  })

  it('requires a payment token and exposes usage without reserving a description', async () => {
    const missing = await worker.fetch(post({ prompt: 'Describe', paymentToken: undefined }), env)
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ code: 'bad_request' })

    const usage = await worker.fetch(new Request('https://service.test/usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentToken: 'dev:usage-only:free' })
    }), env)
    expect(usage.status).toBe(200)
    expect(await usage.json()).toEqual({ usage: { plan: 'free', used: 0, limit: 1000, period: null, resetsAt: null } })
  })

  it('validates the body before touching the model', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect((await worker.fetch(post('not json'), env)).status).toBe(400)
    expect((await worker.fetch(post({ prompt: '  ' }), env)).status).toBe(400)
    expect((await worker.fetch(post({ prompt: 'x'.repeat(MAX_PROMPT_CHARS + 1) }), env)).status).toBe(400)
    expect((await worker.fetch(post({ prompt: 'Describe', imageBase64: 'not base64!' }), env)).status).toBe(400)
    expect((await worker.fetch(post({ prompt: 'Describe', imageBase64: 'A'.repeat(MAX_IMAGE_CHARS + 1) }), env)).status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports a missing secret without calling Google', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const response = await worker.fetch(post({ prompt: 'Describe' }), {})
    expect(response.status).toBe(500)
    expect((await response.json()).error).toContain('not configured')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('forwards the prompt and image to Gemini and returns the text', async () => {
    const fetch = vi.fn().mockResolvedValue(geminiResponse({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '  Displays a list of actions.  ' }] } }],
      usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 12, totalTokenCount: 312 }
    }))
    vi.stubGlobal('fetch', fetch)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    const response = await worker.fetch(post({ prompt: 'Describe Button', imageBase64: 'aGVsbG8=' }), env)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      description: 'Displays a list of actions.',
      usage: { plan: 'free', used: 2, limit: 1000, period: null, resetsAt: null }
    })
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const [url, request] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toContain(`/models/${GEMINI_MODEL}:generateContent`)
    expect(url).not.toContain('secret')
    expect((request.headers as Record<string, string>)['x-goog-api-key']).toBe('secret')
    const body = JSON.parse(request.body as string)
    expect(body.contents[0].parts).toEqual([
      { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } },
      { text: 'Describe Button' }
    ])
    expect(body.generationConfig.maxOutputTokens).toBe(256)
    // Usage logging must never include prompt or description content.
    const logged = log.mock.calls[0][0] as string
    expect(logged).toContain('"totalTokens":312')
    expect(logged).not.toContain('Describe Button')
    expect(logged).not.toContain('Displays')
  })

  it('retains both free credits when a dispatched image generation fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(geminiResponse({ error: { message: 'bad key' } }, 400)))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await worker.fetch(post({ prompt: 'Describe', imageBase64: 'aGVsbG8=' }), env)
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ code: 'upstream_error', usage: { plan: 'free', used: 2, limit: 1000 } })
    expect(await env.DB.prepare('SELECT lifetime_count, period_count FROM users WHERE user_id = ?1').bind('tester').first()).toEqual({ lifetime_count: 2, period_count: 1 })
  })

  it('blocks an image with one free credit left while allowing text', async () => {
    const fetch = vi.fn().mockResolvedValue(geminiResponse({ candidates: [{ content: { parts: [{ text: 'Done.' }] } }] }))
    vi.stubGlobal('fetch', fetch)
    await worker.fetch(new Request('https://service.test/usage', { method: 'POST', body: JSON.stringify({ paymentToken: 'dev:almost-full:free' }) }), env)
    await env.DB.prepare('UPDATE users SET lifetime_count = 999 WHERE user_id = ?1').bind('almost-full').run()
    const blocked = await worker.fetch(post({ prompt: 'Describe', imageBase64: 'aGVsbG8=', paymentToken: 'dev:almost-full:free' }), env)
    expect(blocked.status).toBe(402)
    expect(await blocked.json()).toMatchObject({ error: expect.stringContaining('2 free credits, but you have 1 left'), code: 'quota_exceeded', usage: { used: 999, limit: 1000 } })
    expect(fetch).not.toHaveBeenCalled()
    const text = await worker.fetch(post({ prompt: 'Describe', paymentToken: 'dev:almost-full:free' }), env)
    expect(text.status).toBe(200)
    expect(await text.json()).toMatchObject({ usage: { used: 1000 } })
    const exhausted = await worker.fetch(post({ prompt: 'Describe', paymentToken: 'dev:almost-full:free' }), { ...env, PRO_MONTHLY_LIMIT: '6000' })
    expect(await exhausted.json()).toMatchObject({ code: 'quota_exceeded', error: expect.stringContaining('6,000 descriptions a month') })
  })

  it('allows the 5,000th Pro description and blocks the next before calling Gemini', async () => {
    const fetch = vi.fn().mockResolvedValue(geminiResponse({ candidates: [{ content: { parts: [{ text: 'Done.' }] } }] }))
    vi.stubGlobal('fetch', fetch)
    const paymentToken = 'dev:last-description:pro'
    const usage = await worker.fetch(new Request('https://service.test/usage', { method: 'POST', body: JSON.stringify({ paymentToken }) }), env)
    const { usage: { period } } = await usage.json()
    await env.DB.prepare('UPDATE users SET period = ?1, period_count = 4999 WHERE user_id = ?2').bind(period, 'last-description').run()

    const last = await worker.fetch(post({ prompt: 'Describe', paymentToken, imageBase64: 'aGVsbG8=' }), env)
    expect(last.status).toBe(200)
    expect(await last.json()).toMatchObject({ usage: { plan: 'pro', used: 5000, limit: 5000 } })
    const blocked = await worker.fetch(post({ prompt: 'Describe', paymentToken }), env)
    expect(blocked.status).toBe(402)
    expect(await blocked.json()).toMatchObject({ code: 'quota_exceeded', usage: { used: 5000, limit: 5000 } })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(['usage', 'generate'])('checks the IP limit before reading the /%s body', async (path) => {
    const request = new Request(`https://service.test/${path}`, { method: 'POST', body: 'not json' })
    const response = await worker.fetch(request, { ...env, PREAUTH_LIMIT: perKeyLimit(0) })
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('10')
    expect(request.bodyUsed).toBe(false)
  })

  it.each(['PREAUTH_LIMIT', 'PAYMENT_LOOKUP_LIMIT'])('shares %s across routes and stops invalid tokens from reaching Figma', async (binding) => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 403 })
    vi.stubGlobal('fetch', fetch)
    const limit = vi.fn()
    const limitedEnv = { ...env, FIGMA_TOKEN: 'publisher-token', [binding]: perKeyLimit(2), GENERATE_LIMIT: { limit } }

    const statuses = []
    for (const [i, path] of ['usage', 'generate', 'usage', 'generate'].entries()) {
      const response = await worker.fetch(paymentRequest(path, `invalid-${i}`), limitedEnv)
      statuses.push(response.status)
    }
    expect(statuses).toEqual([401, 401, 429, 429])
    expect(fetch).toHaveBeenCalledTimes(2)
    const other = await worker.fetch(paymentRequest('usage', 'invalid-4', '203.0.113.10'), limitedEnv)
    expect(other.status).toBe(401)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(limit).not.toHaveBeenCalled()
  })

  it.each([
    ['2001:db8:1:1::1', '2001:0db8:0001:0001:ffff:0:0:2', 'ip:2001:db8:1:1::/64', '2001:db8:1:2::1'],
    ['2001:db8::1', '2001:db8:0:0:5::', 'ip:2001:db8:0:0::/64', '2001:db8:0:1::1'],
    ['203.0.113.9', '203.0.113.9', 'ip:203.0.113.9', '203.0.113.10'],
  ])('groups IP limits by IPv4 address or IPv6 /64: %s', async (first, same, key, other) => {
    const preauth = vi.fn().mockResolvedValue({ success: true })
    const lookup = vi.fn().mockResolvedValue({ success: false })
    const limitedEnv = { ...env, FIGMA_TOKEN: 'publisher-token', PREAUTH_LIMIT: { limit: preauth }, PAYMENT_LOOKUP_LIMIT: { limit: lookup } }
    for (const ip of [first, same, other]) await worker.fetch(paymentRequest('usage', 'token', ip), limitedEnv)

    const keys = preauth.mock.calls.map(([options]) => options.key)
    expect(keys.slice(0, 2)).toEqual([key, key])
    expect(keys[2]).not.toBe(key)
    expect(lookup.mock.calls).toEqual(preauth.mock.calls)
  })

  it('lets cached users continue when the IP has exhausted its Figma lookups', async () => {
    const fetch = vi.fn(async () => figmaPaymentResponse())
    vi.stubGlobal('fetch', fetch)
    const limitedEnv = { ...env, FIGMA_TOKEN: 'publisher-token', PAYMENT_LOOKUP_LIMIT: perKeyLimit(1) }
    expect((await worker.fetch(paymentRequest('usage', 'cached'), limitedEnv)).status).toBe(200)
    const blocked = await worker.fetch(paymentRequest('generate', 'new'), limitedEnv)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBe('10')
    expect((await worker.fetch(paymentRequest('usage', 'cached'), limitedEnv)).status).toBe(200)
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('denies both cached and newly verified tokens for the same user before any D1 writes', async () => {
    const fetch = vi.fn(async () => figmaPaymentResponse())
    vi.stubGlobal('fetch', fetch)
    const limitedEnv = { ...env, FIGMA_TOKEN: 'publisher-token', GENERATE_LIMIT: perKeyLimit(1) }
    expect((await worker.fetch(paymentRequest('usage', 'cached'), limitedEnv)).status).toBe(200)
    const changes = () => env.DB.prepare('SELECT total_changes() AS count').first()
    const before = await changes()
    expect((await worker.fetch(paymentRequest('generate', 'cached'), limitedEnv)).status).toBe(429)
    expect((await worker.fetch(paymentRequest('usage', 'renewed', '203.0.113.10'), limitedEnv)).status).toBe(429)
    expect(await changes()).toEqual(before)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([408, 429])('returns retryable 503 when Figma responds with %s', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status }))
    const response = await worker.fetch(paymentRequest('usage', 'token'), { ...env, FIGMA_TOKEN: 'publisher-token' })
    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('10')
    expect(await response.json()).toMatchObject({ code: 'figma_unavailable' })
  })

  it('keeps malformed requests out of authenticated rate-limit buckets', async () => {
    const limit = vi.fn().mockResolvedValue({ success: false })
    const limitedEnv = { ...env, GENERATE_LIMIT: { limit } }
    const invalidUsage = new Request('https://service.test/usage', {
      method: 'POST',
      body: JSON.stringify({})
    })

    expect((await worker.fetch(post('not json'), limitedEnv)).status).toBe(400)
    expect((await worker.fetch(post({ prompt: 'Describe', paymentToken: undefined }), limitedEnv)).status).toBe(400)
    expect((await worker.fetch(invalidUsage, limitedEnv)).status).toBe(400)
    expect(limit).not.toHaveBeenCalled()
  })

  it('keeps invalid tokens out of authenticated rate-limit buckets', async () => {
    const limit = vi.fn().mockResolvedValue({ success: false })
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({}) })
    vi.stubGlobal('fetch', fetch)

    const response = await worker.fetch(post({ prompt: 'Describe', paymentToken: 'invalid-token' }), {
      ...env,
      FAKE_PAYMENTS: undefined,
      FIGMA_TOKEN: 'publisher-token',
      GENERATE_LIMIT: { limit }
    })

    expect(response.status).toBe(401)
    expect(fetch).toHaveBeenCalledOnce()
    expect(limit).not.toHaveBeenCalled()
  })

  it('gives authenticated users on one address independent rate-limit buckets', async () => {
    const limit = vi.fn().mockResolvedValue({ success: true })
    const fetch = vi.fn().mockResolvedValue(geminiResponse({ candidates: [{ content: { parts: [{ text: 'Done.' }] } }] }))
    vi.stubGlobal('fetch', fetch)
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    const limitedEnv = { ...env, GENERATE_LIMIT: { limit } }

    const first = await worker.fetch(post({ prompt: 'Describe', paymentToken: 'dev:first:free' }, headers), limitedEnv)
    const second = await worker.fetch(post({ prompt: 'Describe', paymentToken: 'dev:second:free' }, headers), limitedEnv)

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(limit).toHaveBeenNthCalledWith(1, { key: 'user:first' })
    expect(limit).toHaveBeenNthCalledWith(2, { key: 'user:second' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('applies rate-limit denials after authentication and before protected work', async () => {
    const limit = vi.fn().mockResolvedValue({ success: false })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const limitedEnv = { ...env, GENERATE_LIMIT: { limit } }

    const generated = await worker.fetch(post({ prompt: 'Describe' }, { 'cf-connecting-ip': '203.0.113.9' }), limitedEnv)
    const usage = await worker.fetch(new Request('https://service.test/usage', {
      method: 'POST',
      body: JSON.stringify({ paymentToken: 'dev:usage:free' })
    }), limitedEnv)

    expect(limit).toHaveBeenNthCalledWith(1, { key: 'user:tester' })
    expect(limit).toHaveBeenNthCalledWith(2, { key: 'user:usage' })
    expect(generated.status).toBe(429)
    expect(usage.status).toBe(429)
    expect(generated.headers.get('Retry-After')).toBe('10')
    expect(usage.headers.get('Retry-After')).toBe('10')
    expect(await env.DB.prepare('SELECT total_changes() AS count').first()).toEqual({ count: 0 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('maps upstream failures to readable plugin errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    fetch.mockResolvedValueOnce(geminiResponse({}, 429))
    const busy = await worker.fetch(post({ prompt: 'Describe' }), env)
    expect(busy.status).toBe(503)
    expect(busy.headers.get('Retry-After')).toBe('10')

    fetch.mockResolvedValueOnce(geminiResponse({ error: { message: 'bad key' } }, 400))
    const failed = await worker.fetch(post({ prompt: 'Describe' }), env)
    expect(failed.status).toBe(502)
    expect((await failed.json()).error).not.toContain('bad key')

    fetch.mockResolvedValueOnce(geminiResponse({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'Partial' }] } }] }))
    expect((await (await worker.fetch(post({ prompt: 'Describe' }), env)).json()).error).toContain('response limit')

    fetch.mockResolvedValueOnce(geminiResponse({ promptFeedback: { blockReason: 'SAFETY' } }))
    expect((await worker.fetch(post({ prompt: 'Describe' }), env)).status).toBe(422)

    fetch.mockResolvedValueOnce(geminiResponse({ candidates: [{ content: { parts: [{}] } }] }))
    expect((await (await worker.fetch(post({ prompt: 'Describe' }), env)).json()).error).toContain('No description')
    expect(await env.DB.prepare('SELECT lifetime_count, period_count FROM users WHERE user_id = ?1').bind('tester').first()).toEqual({ lifetime_count: 4, period_count: 4 })
  })

  it('returns quota details and blocks retries after a dispatched Gemini failure', async () => {
    const db = env.DB
    await worker.fetch(new Request('https://service.test/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentToken: 'dev:limited:free' }) }), env)
    await db.prepare('UPDATE users SET free_limit_override = 1 WHERE user_id = ?1').bind('limited').run()
    const fetch = vi.fn().mockResolvedValueOnce(geminiResponse({ error: { message: 'bad key' } }, 400))
    vi.stubGlobal('fetch', fetch)

    const failed = await worker.fetch(post({ prompt: 'Describe', paymentToken: 'dev:limited:free' }), env)
    expect(failed.status).toBe(502)
    const usage = await worker.fetch(new Request('https://service.test/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentToken: 'dev:limited:free' }) }), env)
    expect(usage.status).toBe(200)
    expect(await usage.json()).toMatchObject({ usage: { used: 1, limit: 1 } })

    const blocked = await worker.fetch(post({ prompt: 'Describe', paymentToken: 'dev:limited:free' }), env)
    expect(blocked.status).toBe(402)
    expect(await blocked.json()).toMatchObject({ code: 'quota_exceeded', usage: { used: 1, limit: 1 } })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    null,
    { candidates: {} },
    { candidates: [null] },
    { candidates: [{ content: { parts: {} } }] },
    { candidates: [{ content: { parts: [null] } }] },
    { candidates: [{ content: { parts: [{ text: 42 }] } }] },
  ])('returns a structured error and retains malformed Gemini responses: %j', async (body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(geminiResponse(body)))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const prepare = vi.spyOn(env.DB, 'prepare')
    const response = await worker.fetch(post({ prompt: 'Describe' }), env)
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ code: 'upstream_error' })
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(await env.DB.prepare('SELECT lifetime_count, period_count FROM users WHERE user_id = ?1').bind('tester').first()).toEqual({ lifetime_count: 1, period_count: 1 })
    expect(prepare.mock.calls.filter(([sql]) => sql.includes('lifetime_count = MAX'))).toHaveLength(0)
  })

  it('returns the charged description when the usage read fails after generation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(geminiResponse({ candidates: [{ content: { parts: [{ text: 'Done.' }] } }] })))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const prepare = env.DB.prepare.bind(env.DB)
    vi.spyOn(env.DB, 'prepare').mockImplementation(sql => {
      if (sql.startsWith('SELECT user_id, plan, lifetime_count')) throw new Error('Database unavailable')
      return prepare(sql)
    })
    const response = await worker.fetch(post({ prompt: 'Describe' }), env)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ description: 'Done.', usage: { used: 1, limit: 1000 } })
    expect(await env.DB.prepare('SELECT lifetime_count, period_count FROM users WHERE user_id = ?1').bind('tester').first()).toEqual({ lifetime_count: 1, period_count: 1 })
  })

  it('refunds a busy response so an automatic retry can use the last credits', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const image = { prompt: 'Describe', imageBase64: 'aGVsbG8=' }
    await env.DB.prepare("INSERT INTO users (user_id, free_limit_override, first_seen_at, updated_at) VALUES ('tester', 2, '', '')").bind().run()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(geminiResponse({}, 429))
      .mockResolvedValueOnce(geminiResponse({ candidates: [{ content: { parts: [{ text: 'Done.' }] } }] })))

    const busy = await worker.fetch(post(image), env)
    expect(busy.status).toBe(503)
    expect(await busy.json()).not.toHaveProperty('usage')
    const retried = await worker.fetch(post(image), env)
    expect(await retried.json()).toMatchObject({ description: 'Done.', usage: { used: 2, limit: 2 } })
  })

  it('logs refund failure once without leaking raw database errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(geminiResponse({}, 429)))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const prepare = env.DB.prepare.bind(env.DB)
    const queries = vi.spyOn(env.DB, 'prepare').mockImplementation(sql => {
      if (sql.includes('lifetime_count = MAX')) throw new Error('Sensitive database error')
      return prepare(sql)
    })
    const response = await worker.fetch(post({ prompt: 'Describe' }), env)
    expect(response.status).toBe(503)
    expect(queries.mock.calls.filter(([sql]) => sql.includes('lifetime_count = MAX'))).toHaveLength(1)
    expect(log.mock.calls.filter(([message]) => JSON.parse(message).event === 'reservation_release_failed')).toHaveLength(1)
    expect(JSON.stringify(log.mock.calls)).not.toContain('Sensitive')
  })

  it('retains the reservation when the Gemini dispatch result is unknown', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network unavailable')))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const prepare = vi.spyOn(env.DB, 'prepare')
    const response = await worker.fetch(post({ prompt: 'Describe' }), env)
    expect(response.status).toBe(502)
    expect(await env.DB.prepare('SELECT lifetime_count, period_count FROM users WHERE user_id = ?1').bind('tester').first()).toEqual({ lifetime_count: 1, period_count: 1 })
    expect(prepare.mock.calls.filter(([sql]) => sql.includes('lifetime_count = MAX'))).toHaveLength(0)
  })
})
