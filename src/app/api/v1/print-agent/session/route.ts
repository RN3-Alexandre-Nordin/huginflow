import { confirmAgentIdentity, loadAgentSession } from '@/lib/print-agent/agent-session'
import { authenticatePrintAgent } from '@/lib/print-agent/authenticate'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function json(status: number, error: string) {
  return Response.json({ error, request_id: crypto.randomUUID() }, { status })
}

export async function GET(request: Request) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) return json(auth.status, auth.error)
  const body = await loadAgentSession({ empresaId: auth.empresaId, estacaoId: auth.estacaoId })
  return Response.json(body)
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
  if (raw.length < 2 || raw.length > 2048) return json(400, 'invalid_body')
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return json(400, 'invalid_body')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, 'invalid_body')
  const record = body as Record<string, unknown>
  if (record.protocol !== 'v1') return json(400, 'invalid_body')
  if (typeof record.session_id !== 'string' || !UUID.test(record.session_id)) return json(400, 'invalid_body')
  if (typeof record.printer_id !== 'string' || !UUID.test(record.printer_id)) return json(400, 'invalid_body')
  if (typeof record.mac !== 'string' || record.mac.length < 12 || record.mac.length > 17) return json(400, 'invalid_body')
  if (typeof record.hi_ok !== 'boolean' || typeof record.hs_ok !== 'boolean') return json(400, 'invalid_body')

  const result = await confirmAgentIdentity({
    empresaId: auth.empresaId,
    estacaoId: auth.estacaoId,
    credencialId: auth.credencialId,
    sessionId: record.session_id.toLowerCase(),
    printerId: record.printer_id.toLowerCase(),
    mac: record.mac,
    hiOk: record.hi_ok,
    hsOk: record.hs_ok,
  })
  if (!result.ok) return json(result.status, result.error)
  return Response.json(result.body)
}
