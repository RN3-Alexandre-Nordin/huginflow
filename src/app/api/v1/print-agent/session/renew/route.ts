import { renewAgentLease } from '@/lib/print-agent/agent-session'
import { authenticatePrintAgent, presentedCredentialRevoked } from '@/lib/print-agent/authenticate'

const MAX_BODY = 2048
const FORBIDDEN_AUTHORITY = ['empresa_id', 'estacao_id', 'operador_usuario_id', 'printer_id', 'session_id']

function json(status: number, error: string, extraHeaders?: Record<string, string>) {
  return Response.json({ error, request_id: crypto.randomUUID() }, { status, headers: extraHeaders })
}

export async function POST(request: Request) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) {
    if (auth.status === 401 && (await presentedCredentialRevoked(request))) {
      return json(403, 'credencial_revogada')
    }
    return json(auth.status, auth.error)
  }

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
  if (record.protocol !== 'v1') return json(400, 'invalid_body')
  if (FORBIDDEN_AUTHORITY.some((key) => key in record)) return json(400, 'invalid_body')

  const result = await renewAgentLease({
    empresaId: auth.empresaId,
    estacaoId: auth.estacaoId,
    credencialId: auth.credencialId,
  })
  if (!result.ok) {
    const headers = result.status === 429 ? { 'retry-after': String(Math.max(1, result.retryAfter ?? 10)) } : undefined
    return json(result.status, result.error, headers)
  }
  return Response.json(result.body)
}
