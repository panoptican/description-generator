import { D1Database, Limits, Plan, Usage } from './types'

interface UserRow {
  user_id: string
  plan: Plan
  lifetime_count: number
  period: string
  period_count: number
  free_limit_override: number | null
  pro_limit_override: number | null
}

export interface Reservation {
  userId: string
  period: string
  lifetimeCost: number
}

export class QuotaExceededError extends Error {
  constructor(public readonly usage: Usage, public readonly userId: string, public readonly cost: number) {
    super('Description limit reached')
  }
}

// The operation failed after spending allowance. Carries the new count so the plugin can show it.
export class ChargedFailureError extends Error {
  constructor(public readonly usage: Usage, public readonly cause: unknown) {
    super('Charged operation failed')
  }
}

function currentPeriod(now: number | Date): string {
  const date = new Date(now instanceof Date ? now.getTime() : now > 1_000_000_000_000 ? now : now * 1000)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

function nextMonthReset(period: string): string {
  const [year, month] = period.split('-').map(Number)
  const next = new Date(Date.UTC(year, month, 1))
  return next.toISOString()
}

function usageFromRow(row: Pick<UserRow, 'lifetime_count' | 'period' | 'period_count' | 'free_limit_override' | 'pro_limit_override'>, plan: Plan, limits: Limits, period: string): Usage {
  if (plan === 'free') {
    return {
      plan,
      used: row.lifetime_count,
      limit: row.free_limit_override ?? limits.freeLifetimeLimit,
      period: null,
      resetsAt: null
    }
  }
  return {
    plan,
    used: row.period === period ? row.period_count : 0,
    limit: row.pro_limit_override ?? limits.proMonthlyLimit,
    period,
    resetsAt: nextMonthReset(period)
  }
}

export async function reserve(db: D1Database, userId: string, plan: Plan, limits: Limits, now: number | Date = Date.now(), hasImage = false): Promise<{ ok: true; usage: Usage; reservation: Reservation } | { ok: false; usage: Usage }> {
  const period = currentPeriod(now)
  const updatedAt = new Date(now instanceof Date ? now.getTime() : now > 1_000_000_000_000 ? now : now * 1000).toISOString()
  const lifetimeCost = plan === 'free' && hasImage ? 2 : 1
  const result = await db.prepare(`UPDATE users SET
  period_count = CASE WHEN period = ?1 THEN period_count + 1 ELSE 1 END,
  period = ?1,
  lifetime_count = lifetime_count + ?7,
  updated_at = ?2
WHERE user_id = ?3 AND (
  (?4 = 1 AND (CASE WHEN period = ?1 THEN period_count ELSE 0 END) < COALESCE(pro_limit_override, ?6))
  OR
  (?4 = 0 AND lifetime_count + ?7 <= COALESCE(free_limit_override, ?5))
)
RETURNING lifetime_count, period, period_count, free_limit_override, pro_limit_override;`)
    .bind(period, updatedAt, userId, plan === 'pro' ? 1 : 0, limits.freeLifetimeLimit, limits.proMonthlyLimit, lifetimeCost)
    .first<UserRow>()

  if (result) return { ok: true, usage: usageFromRow(result, plan, limits, period), reservation: { userId, period, lifetimeCost } }
  return { ok: false, usage: await getUsage(db, userId, plan, limits, now) }
}

export async function getUsage(db: D1Database, userId: string, plan: Plan, limits: Limits, now: number | Date = Date.now()): Promise<Usage> {
  const period = currentPeriod(now)
  const row = await db.prepare('SELECT user_id, plan, lifetime_count, period, period_count, free_limit_override, pro_limit_override FROM users WHERE user_id = ?1')
    .bind(userId)
    .first<UserRow>()
  if (!row) {
    return plan === 'free'
      ? { plan, used: 0, limit: limits.freeLifetimeLimit, period: null, resetsAt: null }
      : { plan, used: 0, limit: limits.proMonthlyLimit, period, resetsAt: nextMonthReset(period) }
  }
  return usageFromRow(row, plan, limits, period)
}

export async function release(db: D1Database, reservation: Reservation): Promise<void> {
  await db.prepare(`UPDATE users SET
  lifetime_count = MAX(lifetime_count - ?3, 0),
  period_count = CASE WHEN period = ?2 THEN MAX(period_count - 1, 0) ELSE period_count END
WHERE user_id = ?1`)
    .bind(reservation.userId, reservation.period, reservation.lifetimeCost)
    .run()
}

// Spends allowance for one operation. A failure keeps the charge unless isRefundable says otherwise,
// so an unexpected or attacker-induced failure can never restore reusable allowance.
export async function withReservation<T>(db: D1Database, identity: { userId: string; plan: Plan }, limits: Limits, hasImage: boolean, operation: () => Promise<T>, isRefundable: (error: unknown) => boolean): Promise<{ value: T; usage: Usage }> {
  const result = await reserve(db, identity.userId, identity.plan, limits, Date.now(), hasImage)
  if (!result.ok) throw new QuotaExceededError(result.usage, identity.userId, identity.plan === 'free' && hasImage ? 2 : 1)

  // Concurrent requests can move the count, so prefer a fresh read. The reserved count is close enough
  // that a failed read should not discard a description the user already paid for.
  const latestUsage = () => getUsage(db, identity.userId, identity.plan, limits).catch(() => {
    console.error(JSON.stringify({ event: 'usage_read_failed', userId: identity.userId }))
    return result.usage
  })

  let value: T
  try {
    value = await operation()
  } catch (error) {
    if (!isRefundable(error)) throw new ChargedFailureError(await latestUsage(), error)
    try {
      await release(db, result.reservation)
    } catch {
      // Do not log database error text, which can include query contents.
      console.error(JSON.stringify({ event: 'reservation_release_failed', ...result.reservation }))
    }
    throw error
  }
  return { value, usage: await latestUsage() }
}
