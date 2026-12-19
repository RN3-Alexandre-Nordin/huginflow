import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/utils/supabase/admin'
import { presencaAgente } from './heartbeat'

/** Lease do agente: renovar a cada 40 s. O servidor recusa intervalos menores que 10 s. */
export const LEASE_AGENTE_MS = 40_000
export const LEASE_INTERVALO_MINIMO_S = 10
/** Padrão de leitura. A recusa usa com_config na RPC e ignora este valor. */
export const ATIVIDADE_OPERADOR_MS = 120 * 60 * 1000

export type AgentSessionView = {
  session_id: string | null
  station_id: string
  printer_id: string | null
  printer_code: string | null
  printer_name: string | null
  manufacturer: string | null
  model: string | null
  printer_class: string | null
  connection_type: string | null
  mac_bluetooth: string | null
  reservation_expires_at: string | null
  session_status: 'ativa' | 'none'
  authorization_status: 'authorized' | 'revoked' | 'none'
  session_open: boolean
  printer_selected: boolean
  physical_identity_validated: boolean
  swap_pending: boolean
  agent_online: boolean
  ready_for_jobs: false
}

const EMPTY_PRINTER = {
  printer_id: null,
  printer_code: null,
  printer_name: null,
  manufacturer: null,
  model: null,
  printer_class: null,
  connection_type: null,
  mac_bluetooth: null,
  reservation_expires_at: null,
} as const

export async function loadAgentSession(input: {
  empresaId: string
  estacaoId: string
}): Promise<AgentSessionView> {
  const admin = createAdminClient()
  await admin.rpc('zpa_consolidar_sessoes_expiradas', { p_empresa_id: input.empresaId })

  const [{ data: station }, { data: credential }, { data: session }, { data: swap }] = await Promise.all([
    admin
      .from('zpa_estacoes')
      .select('ativo, revogada_em, ultimo_heartbeat_em')
      .eq('id', input.estacaoId)
      .eq('empresa_id', input.empresaId)
      .maybeSingle(),
    admin
      .from('zpa_credenciais')
      .select('ativa')
      .eq('estacao_id', input.estacaoId)
      .eq('empresa_id', input.empresaId)
      .eq('ativa', true)
      .maybeSingle(),
    admin
      .from('zpa_sessoes')
      .select('id, impressora_id, status, reserva_ate, identidade_fisica_ok')
      .eq('empresa_id', input.empresaId)
      .eq('estacao_id', input.estacaoId)
      .eq('status', 'ativa')
      .maybeSingle(),
    admin
      .from('zpa_trocas')
      .select('id')
      .eq('empresa_id', input.empresaId)
      .eq('estacao_id', input.estacaoId)
      .in('estado', ['solicitada', 'em_conexao', 'falha'])
      .limit(1),
  ])

  const online = presencaAgente({
    ultimoHeartbeatEm: (station?.ultimo_heartbeat_em as string | null) ?? null,
    ativo: station?.ativo === true,
    revogadaEm: (station?.revogada_em as string | null) ?? null,
    credencialAtiva: credential?.ativa === true,
  }).codigo === 'online'

  const base = {
    station_id: input.estacaoId,
    swap_pending: (swap?.length ?? 0) > 0,
    agent_online: online,
    ready_for_jobs: false as const,
  }

  if (!session || new Date(session.reserva_ate as string).getTime() <= Date.now()) {
    return {
      ...base,
      session_id: null,
      ...EMPTY_PRINTER,
      session_status: 'none',
      authorization_status: 'none',
      session_open: false,
      printer_selected: false,
      physical_identity_validated: false,
    }
  }

  const { data: printer } = await admin
    .from('zpa_impressoras')
    .select('id, codigo, nome, fabricante, modelo, classe, conexao, mac_bluetooth, ativo')
    .eq('id', session.impressora_id)
    .eq('empresa_id', input.empresaId)
    .maybeSingle()

  const { data: grant } = await admin
    .from('zpa_estacao_impressoras')
    .select('ativa')
    .eq('empresa_id', input.empresaId)
    .eq('estacao_id', input.estacaoId)
    .eq('impressora_id', session.impressora_id)
    .eq('ativa', true)
    .maybeSingle()

  const authorized = printer?.ativo === true && grant?.ativa === true
  return {
    ...base,
    session_id: session.id as string,
    printer_id: authorized ? (printer?.id as string) : null,
    printer_code: authorized ? (printer?.codigo as string) : null,
    printer_name: authorized ? (printer?.nome as string) : null,
    manufacturer: authorized ? (printer?.fabricante as string) : null,
    model: authorized ? (printer?.modelo as string | null) : null,
    printer_class: authorized ? (printer?.classe as string) : null,
    connection_type: authorized ? (printer?.conexao as string) : null,
    mac_bluetooth: authorized ? (printer?.mac_bluetooth as string | null) : null,
    reservation_expires_at: session.reserva_ate as string,
    session_status: 'ativa',
    authorization_status: authorized ? 'authorized' : 'revoked',
    session_open: true,
    printer_selected: authorized,
    physical_identity_validated: authorized && session.identidade_fisica_ok === true,
  }
}

export async function confirmAgentIdentity(input: {
  empresaId: string
  estacaoId: string
  credencialId: string
  sessionId: string
  printerId: string
  mac: string
  hiOk: boolean
  hsOk: boolean
}): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const admin = createAdminClient()
  const { data, error } = await admin.rpc('zpa_confirmar_identidade_sessao', {
    p_empresa_id: input.empresaId,
    p_estacao_id: input.estacaoId,
    p_credencial_id: input.credencialId,
    p_sessao_id: input.sessionId,
    p_impressora_id: input.printerId,
    p_mac: input.mac,
    p_hi_ok: input.hiOk,
    p_hs_ok: input.hsOk,
  })
  if (error) {
    const message = error.message ?? ''
    const code = message.match(/[a-z_]+/)?.[0] ?? 'rejected'
    const status = code === 'credencial_revogada' || code === 'estacao_revogada' ? 403 : 409
    return { ok: false, status, error: code }
  }
  return { ok: true, body: (data ?? {}) as Record<string, unknown> }
}

export type AgentLeaseSuccess = {
  ok: true
  session_id: string
  reservation_expires_at: string
  renewed_at: string
}

export type AgentLeaseFailure = {
  ok: false
  status: 401 | 403 | 404 | 409 | 429 | 503
  error: string
  retryAfter?: number
}

const LEASE_STATUS: Record<string, AgentLeaseFailure['status']> = {
  unauthorized: 401,
  credencial_revogada: 403,
  estacao_revogada: 403,
  empresa_inativa: 403,
  sessao_inexistente: 404,
  sessao_expirada: 409,
  sessao_nao_renovavel: 409,
  operador_inativo: 409,
  impressora_bloqueada: 409,
  impressora_nao_autorizada: 409,
  impressora_inativa: 409,
  rate_limited: 429,
}

export async function renewAgentLease(
  input: { empresaId: string; estacaoId: string; credencialId: string },
  db: SupabaseClient = createAdminClient(),
): Promise<{ ok: true; body: AgentLeaseSuccess } | AgentLeaseFailure> {
  let data: unknown
  let error: { message?: string } | null
  try {
    const result = await db.rpc('zpa_renovar_lease_agente', {
      p_empresa_id: input.empresaId,
      p_estacao_id: input.estacaoId,
      p_credencial_id: input.credencialId,
    })
    data = result.data
    error = result.error
  } catch {
    return { ok: false, status: 503, error: 'unavailable' }
  }
  if (error || !data || typeof data !== 'object') return { ok: false, status: 503, error: 'unavailable' }
  const row = data as {
    ok?: boolean
    error?: string
    session_id?: string
    reservation_expires_at?: string
    renewed_at?: string
    retry_after_seconds?: number
  }
  if (row.ok === true && row.session_id && row.reservation_expires_at && row.renewed_at) {
    return {
      ok: true,
      body: {
        ok: true,
        session_id: row.session_id,
        reservation_expires_at: row.reservation_expires_at,
        renewed_at: row.renewed_at,
      },
    }
  }
  const code = row.error ?? 'unavailable'
  const status = LEASE_STATUS[code] ?? 503
  return {
    ok: false,
    status,
    error: status === 503 ? 'unavailable' : code,
    retryAfter: code === 'rate_limited' ? Number(row.retry_after_seconds) || LEASE_INTERVALO_MINIMO_S : undefined,
  }
}
