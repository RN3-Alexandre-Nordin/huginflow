import { authenticatePrintAgent } from '@/lib/print-agent/authenticate'
import { recordHeartbeat } from '@/lib/print-agent/heartbeat'

const MAX_BODY = 2048

function json(status: number, error: string, extraHeaders?: Record<string, string>) {
  return Response.json({ error, request_id: crypto.randomUUID() }, { status, headers: extraHeaders })
}

export async function POST(request: Request) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) return json(auth.status, auth.error)

  let raw = ''
  try {
    raw = await request.text()
  } catch {
    return json(400, 'invalid_body')
  }
  if (raw.length < 2 || raw.length > MAX_BODY) return json(400, 'invalid_body')

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return json(400, 'invalid_body')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, 'invalid_body')
  const record = body as Record<string, unknown>
  const agentVersion = record.agent_version
  const os = record.os
  if (record.protocol !== 'v1') return json(400, 'invalid_body')
  if (typeof agentVersion !== 'string' || !/^[\w.+-]{1,40}$/.test(agentVersion)) return json(400, 'invalid_body')
  if (typeof os !== 'string' || os.length < 1 || os.length > 64 || /[\u0000-\u001f]/.test(os)) {
    return json(400, 'invalid_body')
  }

  const result = await recordHeartbeat({
    empresaId: auth.empresaId,
    estacaoId: auth.estacaoId,
    credencialId: auth.credencialId,
    agentVersion,
    os,
  })
  if (!result.ok) {
    const headers = result.status === 429 ? { 'retry-after': String(Math.max(1, result.retryAfter ?? 5)) } : undefined
    return json(result.status, result.error, headers)
  }
  return Response.json({ server_time: result.serverTime, station_active: true })
}
