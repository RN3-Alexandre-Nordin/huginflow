import { createAdminClient } from '@/utils/supabase/admin'

export const HEARTBEAT_ONLINE_MS = 90_000

export type PresencaAgente = 'online' | 'offline' | 'sem_comunicacao'

export function presencaAgente(input: {
  ultimoHeartbeatEm: string | null
  ativo: boolean
  revogadaEm: string | null
  credencialAtiva: boolean
  agora?: Date
}): { codigo: PresencaAgente; rotulo: string } {
  if (!input.ultimoHeartbeatEm) return { codigo: 'sem_comunicacao', rotulo: 'Sem comunicação' }
  const agora = input.agora ?? new Date()
  const idade = agora.getTime() - new Date(input.ultimoHeartbeatEm).getTime()
  const elegivel = input.ativo === true && input.revogadaEm == null && input.credencialAtiva === true
  if (elegivel && idade >= 0 && idade <= HEARTBEAT_ONLINE_MS) {
    return { codigo: 'online', rotulo: 'Online' }
  }
  return { codigo: 'offline', rotulo: 'Offline' }
}

export type HeartbeatResult =
  | { ok: true; serverTime: string }
  | { ok: false; status: 400 | 401 | 403 | 429 | 503; error: string; retryAfter?: number }

export async function recordHeartbeat(input: {
  empresaId: string
  estacaoId: string
  credencialId: string
  agentVersion: string
  os: string
}): Promise<HeartbeatResult> {
  const admin = createAdminClient()
  const { data, error } = await admin.rpc('zpa_registrar_heartbeat', {
    p_empresa_id: input.empresaId,
    p_estacao_id: input.estacaoId,
    p_credencial_id: input.credencialId,
    p_agente_versao: input.agentVersion,
    p_sistema_operacional: input.os,
  })
  if (error || !data || typeof data !== 'object') return { ok: false, status: 503, error: 'unavailable' }
  const row = data as { ok?: boolean; error?: string; server_time?: string; retry_after_seconds?: number }
  if (row.ok === true && typeof row.server_time === 'string') {
    return { ok: true, serverTime: row.server_time }
  }
  if (row.error === 'rate_limited') {
    return { ok: false, status: 429, error: 'rate_limited', retryAfter: Number(row.retry_after_seconds) || 5 }
  }
  if (row.error === 'station_inactive') return { ok: false, status: 403, error: 'station_inactive' }
  if (row.error === 'invalid_body') return { ok: false, status: 400, error: 'invalid_body' }
  if (row.error === 'unauthorized') return { ok: false, status: 401, error: 'unauthorized' }
  return { ok: false, status: 503, error: 'unavailable' }
}
