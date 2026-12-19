import { createAdminClient } from '@/utils/supabase/admin'
import type { AgentAuth } from './authenticate'

export async function reserveNextJob(auth: Extract<AgentAuth, { ok: true }>) {
  const admin = createAdminClient()
  const { data, error } = await admin.rpc('zpa_reservar_proximo_trabalho', {
    p_empresa_id: auth.empresaId,
    p_estacao_id: auth.estacaoId,
    p_credencial_id: auth.credencialId,
  })
  if (error) return { ok: false as const, status: 409, error: 'unavailable' }
  return { ok: true as const, body: data }
}

export async function transitionJob(input: {
  auth: Extract<AgentAuth, { ok: true }>
  trabalhoId: string
  acao: 'start' | 'sent' | 'fail' | 'indeterminate'
  motivo?: string
}) {
  if (!/^[0-9a-f-]{36}$/i.test(input.trabalhoId)) return { ok: false as const, status: 404, error: 'not_found' }
  const motivo = input.motivo && /^[a-z_]{1,40}$/.test(input.motivo) ? input.motivo : null
  const admin = createAdminClient()
  const { data, error } = await admin.rpc('zpa_transicionar_trabalho', {
    p_empresa_id: input.auth.empresaId,
    p_estacao_id: input.auth.estacaoId,
    p_credencial_id: input.auth.credencialId,
    p_trabalho_id: input.trabalhoId,
    p_acao: input.acao,
    p_motivo: motivo,
  })
  if (error) {
    const missing = /trabalho_inexistente|reserva_alheia/.test(error.message)
    return { ok: false as const, status: missing ? 404 : 409, error: 'rejected' }
  }
  return { ok: true as const, body: data }
}
