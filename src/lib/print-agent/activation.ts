import { createAdminClient } from '@/utils/supabase/admin'
import { generateCredentialSecret, hashActivationCode, hashCredentialSecret, normalizeActivationCode } from './crypto'

const GENERIC = { ok: false as const, status: 401 as const, error: 'unauthorized' as const }

export type ActivationResult =
  | { ok: true; keyId: string; secret: string; stationId: string; protocol: 'v1' }
  | { ok: false; status: 400 | 401 | 429 | 503; error: string; retryAfter?: number }

/** Identificador fixo do balde local. Não deriva de cabeçalho do cliente. */
export const LOCAL_ACTIVATION_RATE_SUBJECT = 'zpa-local-dev'

function loopbackHostname(request: Request): boolean {
  try {
    const hostname = new URL(request.url).hostname
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
  } catch {
    return false
  }
}

/**
 * Modo local só com NODE_ENV=development, ZPA_ACTIVATION_LOCAL=1 e URL de loopback.
 * Produção ignora a flag. Cabeçalhos de IP não entram na chave.
 */
export function activationRateSubject(request: Request): string | null {
  if (process.env.NODE_ENV !== 'development') return null
  if (process.env.ZPA_ACTIVATION_LOCAL !== '1') return null
  if (!loopbackHostname(request)) return null
  return LOCAL_ACTIVATION_RATE_SUBJECT
}

export async function registerActivationAttempt(ipKey: string): Promise<{ allowed: boolean; retryAfter: number }> {
  const admin = createAdminClient()
  const { data, error } = await admin.rpc('zpa_registrar_tentativa_ativacao', { p_chave: ipKey })
  if (error || !data || typeof data !== 'object') {
    throw new Error('limite de ativação indisponível')
  }
  const row = data as { allowed?: boolean; retry_after_seconds?: number }
  return {
    allowed: row.allowed === true,
    retryAfter: Number(row.retry_after_seconds ?? 900),
  }
}

export async function activateStation(input: {
  code: string
  platform: string
  agentVersion: string
}): Promise<ActivationResult> {
  if (input.platform !== 'windows' && input.platform !== 'android') {
    return { ok: false, status: 400, error: 'invalid_body' }
  }
  if (!input.agentVersion || input.agentVersion.length > 40) {
    return { ok: false, status: 400, error: 'invalid_body' }
  }
  const normalized = normalizeActivationCode(input.code ?? '')
  if (normalized.length !== 26) return GENERIC

  let codigoHash: string
  let secret: string
  let secretHash: string
  try {
    codigoHash = hashActivationCode(normalized)
    secret = generateCredentialSecret()
    secretHash = hashCredentialSecret(secret)
  } catch {
    return { ok: false, status: 503, error: 'unavailable' }
  }

  const keyId = crypto.randomUUID()
  const admin = createAdminClient()
  const { data, error } = await admin.rpc('zpa_ativar', {
    p_codigo_hash: codigoHash,
    p_plataforma: input.platform,
    p_agente_versao: input.agentVersion,
    p_credencial_id: keyId,
    p_secret_hash: secretHash,
  })
  if (error || !data || typeof data !== 'object') return GENERIC
  const row = data as { ok?: boolean; estacao_id?: string }
  if (row.ok !== true || !row.estacao_id) return GENERIC
  return {
    ok: true,
    keyId,
    secret,
    stationId: row.estacao_id,
    protocol: 'v1',
  }
}
