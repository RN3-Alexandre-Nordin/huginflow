import { activateStation, activationRateSubject, registerActivationAttempt } from '@/lib/print-agent/activation'
import { createHash } from 'node:crypto'

function json(status: number, error: string, extraHeaders?: Record<string, string>) {
  return Response.json(
    { error, request_id: crypto.randomUUID() },
    { status, headers: extraHeaders },
  )
}

export async function POST(request: Request) {
  const subject = activationRateSubject(request)
  if (!subject) return json(503, 'unavailable')

  let limit: { allowed: boolean; retryAfter: number }
  try {
    limit = await registerActivationAttempt(createHash('sha256').update(subject).digest('hex'))
  } catch {
    return json(503, 'unavailable')
  }
  if (!limit.allowed) {
    return json(429, 'rate_limited', { 'retry-after': String(Math.max(1, limit.retryAfter)) })
  }

  let body: { code?: unknown; platform?: unknown; agent_version?: unknown }
  try {
    body = await request.json()
  } catch {
    return json(400, 'invalid_body')
  }
  if (typeof body.code !== 'string' || typeof body.platform !== 'string' || typeof body.agent_version !== 'string') {
    return json(400, 'invalid_body')
  }

  const result = await activateStation({
    code: body.code,
    platform: body.platform,
    agentVersion: body.agent_version,
  })
  if (!result.ok) {
    const headers = result.status === 429 && result.retryAfter
      ? { 'retry-after': String(result.retryAfter) }
      : undefined
    return json(result.status, result.error, headers)
  }
  return Response.json({
    key_id: result.keyId,
    secret: result.secret,
    station_id: result.stationId,
    protocol: result.protocol,
  })
}
