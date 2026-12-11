import { createAdminClient } from '@/utils/supabase/admin'
import { equalHex, hashCredentialSecret } from './crypto'

export type AgentAuth =
  | { ok: true; empresaId: string; estacaoId: string; credencialId: string }
  | { ok: false; status: 401 | 403 | 503; error: 'unauthorized' | 'station_inactive' | 'unavailable' }

const UNAUTHORIZED: AgentAuth = { ok: false, status: 401, error: 'unauthorized' }

function parseBearer(header: string | null): { keyId: string; secret: string } | null {
  const match = header?.match(/^Bearer\s+([0-9a-fA-F-]{36})\.([A-Za-z0-9_-]{43})$/)
  if (!match) return null
  return { keyId: match[1].toLowerCase(), secret: match[2] }
}

export async function authenticatePrintAgent(request: Request): Promise<AgentAuth> {
  const parsed = parseBearer(request.headers.get('authorization'))
  if (!parsed) return UNAUTHORIZED
  if (request.headers.get('x-agent-protocol') !== 'v1') return UNAUTHORIZED

  let presented: string
  try {
    presented = hashCredentialSecret(parsed.secret)
  } catch {
    return { ok: false, status: 503, error: 'unavailable' }
  }

  const admin = createAdminClient()
  const { data, error } = await admin
    .from('zpa_credenciais')
    .select('id, empresa_id, estacao_id, secret_hash, ativa')
    .eq('id', parsed.keyId)
    .maybeSingle()

  if (error) return { ok: false, status: 503, error: 'unavailable' }

  const stored = data?.secret_hash ?? presented
  if (!data || !equalHex(presented, stored) || data.ativa !== true) return UNAUTHORIZED

  const empresaId = data.empresa_id as string
  const [{ data: station, error: stationError }, { data: company, error: companyError }] = await Promise.all([
    admin
      .from('zpa_estacoes')
      .select('ativo, revogada_em')
      .eq('id', data.estacao_id)
      .eq('empresa_id', empresaId)
      .maybeSingle(),
    admin.from('empresas').select('ativo').eq('id', empresaId).maybeSingle(),
  ])
  if (stationError || companyError) return { ok: false, status: 503, error: 'unavailable' }
  if (!station || station.ativo !== true || station.revogada_em != null || company?.ativo !== true) {
    return { ok: false, status: 403, error: 'station_inactive' }
  }

  await admin
    .from('zpa_credenciais')
    .update({ ultimo_uso_em: new Date().toISOString() })
    .eq('id', data.id)
    .eq('empresa_id', empresaId)

  return {
    ok: true,
    empresaId,
    estacaoId: data.estacao_id as string,
    credencialId: data.id as string,
  }
}

/** Distingue credencial revogada de segredo inválido. Não altera o fluxo do heartbeat. */
export async function presentedCredentialRevoked(request: Request): Promise<boolean> {
  const parsed = parseBearer(request.headers.get('authorization'))
  if (!parsed || request.headers.get('x-agent-protocol') !== 'v1') return false
  let presented: string
  try {
    presented = hashCredentialSecret(parsed.secret)
  } catch {
    return false
  }
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('zpa_credenciais')
    .select('secret_hash, ativa')
    .eq('id', parsed.keyId)
    .maybeSingle()
  if (error || !data) return false
  return equalHex(presented, data.secret_hash as string) && data.ativa !== true
}
