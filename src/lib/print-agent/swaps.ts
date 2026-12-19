import type { SupabaseClient } from '@supabase/supabase-js'
import { vinculoDoPerfil, type PerfilSessao } from './sessions'

export const ESTADOS_TROCA_ABERTA = ['solicitada', 'em_conexao', 'falha'] as const

export type EstadoTroca = 'solicitada' | 'em_conexao' | 'falha' | 'confirmada' | 'cancelada' | 'recuperada'

export type TrocaOperacional = {
  id: string
  empresa_id: string
  sessao_id: string
  estacao_id: string
  operador_usuario_id: string
  impressora_anterior_id: string
  impressora_nova_id: string
  estado: EstadoTroca
  agente_iniciou: boolean
  tentativa_id: string | null
  mac_informado: string | null
  numero_serie_informado: string | null
  hi_ok: boolean | null
  hs_ok: boolean | null
  motivo: string | null
  solicitada_em: string
  iniciada_em: string | null
  confirmada_em: string | null
  encerrada_em: string | null
  idempotente: boolean
}

const ERROS = [
  'empresa_inativa',
  'operador_invalido',
  'sessao_inexistente',
  'sessao_expirada',
  'sessao_nao_renovavel',
  'estacao_nao_autorizada',
  'credencial_inativa',
  'impressora_inexistente',
  'impressora_igual',
  'impressora_inativa',
  'impressora_bloqueada',
  'impressora_nao_autorizada',
  'impressora_ocupada',
  'troca_aberta',
  'troca_inexistente',
  'troca_estado_invalido',
  'tentativa_atrasada',
  'mac_invalido',
  'mac_divergente',
  'serie_divergente',
  'hi_invalido',
  'hs_invalido',
  'motivo_invalido',
  'cancelamento_inseguro',
  'perfil_invalido',
] as const

export type CodigoErroTroca = (typeof ERROS)[number]

export function codigoErroTroca(error: { message?: string } | null | undefined): CodigoErroTroca | null {
  const message = error?.message ?? ''
  return ERROS.find((codigo) => message.includes(codigo)) ?? null
}

export function trocaAberta(estado: string | null | undefined): boolean {
  return estado === 'solicitada' || estado === 'em_conexao' || estado === 'falha'
}

function trocaDe(data: unknown): TrocaOperacional {
  return data as TrocaOperacional
}

export async function solicitarTroca(
  db: SupabaseClient,
  perfil: PerfilSessao,
  sessaoId: string,
  impressoraNovaId: string,
): Promise<TrocaOperacional> {
  const { empresaId, operadorId } = vinculoDoPerfil(perfil)
  const { data, error } = await db.rpc('zpa_solicitar_troca', {
    p_empresa_id: empresaId,
    p_operador_usuario_id: operadorId,
    p_sessao_id: sessaoId,
    p_impressora_nova_id: impressoraNovaId,
  })
  if (error || !data) throw error ?? new Error('troca_inexistente')
  return trocaDe(data)
}

export async function cancelarTrocaOperador(
  db: SupabaseClient,
  perfil: PerfilSessao,
  trocaId: string,
): Promise<TrocaOperacional> {
  const { empresaId, operadorId } = vinculoDoPerfil(perfil)
  const { data, error } = await db.rpc('zpa_troca_cancelar', {
    p_empresa_id: empresaId,
    p_troca_id: trocaId,
    p_operador_usuario_id: operadorId,
    p_estacao_id: null,
    p_credencial_id: null,
  })
  if (error || !data) throw error ?? new Error('troca_inexistente')
  return trocaDe(data)
}

type Agente = { empresaId: string; estacaoId: string; credencialId: string }

async function rpcAgente(
  db: SupabaseClient,
  nome: string,
  args: Record<string, unknown>,
): Promise<TrocaOperacional> {
  const { data, error } = await db.rpc(nome, args)
  if (error || !data) throw error ?? new Error('troca_inexistente')
  return trocaDe(data)
}

export function iniciarConexaoTroca(db: SupabaseClient, agente: Agente, trocaId: string, tentativaId: string | null) {
  return rpcAgente(db, 'zpa_troca_iniciar_conexao', {
    p_empresa_id: agente.empresaId,
    p_estacao_id: agente.estacaoId,
    p_credencial_id: agente.credencialId,
    p_troca_id: trocaId,
    p_tentativa_id: tentativaId,
  })
}

export function registrarIdentidadeTroca(
  db: SupabaseClient,
  agente: Agente,
  input: { trocaId: string; tentativaId: string; mac: string; numeroSerie: string | null; hiOk: boolean; hsOk: boolean },
) {
  return rpcAgente(db, 'zpa_troca_registrar_identidade', {
    p_empresa_id: agente.empresaId,
    p_estacao_id: agente.estacaoId,
    p_credencial_id: agente.credencialId,
    p_troca_id: input.trocaId,
    p_tentativa_id: input.tentativaId,
    p_mac: input.mac,
    p_numero_serie: input.numeroSerie,
    p_hi_ok: input.hiOk,
    p_hs_ok: input.hsOk,
  })
}

export function confirmarTroca(db: SupabaseClient, agente: Agente, trocaId: string, tentativaId: string) {
  return rpcAgente(db, 'zpa_troca_confirmar', {
    p_empresa_id: agente.empresaId,
    p_estacao_id: agente.estacaoId,
    p_credencial_id: agente.credencialId,
    p_troca_id: trocaId,
    p_tentativa_id: tentativaId,
  })
}

export function falharTroca(db: SupabaseClient, agente: Agente, trocaId: string, tentativaId: string, motivo: string) {
  return rpcAgente(db, 'zpa_troca_falhar', {
    p_empresa_id: agente.empresaId,
    p_estacao_id: agente.estacaoId,
    p_credencial_id: agente.credencialId,
    p_troca_id: trocaId,
    p_tentativa_id: tentativaId,
    p_motivo: motivo,
  })
}

export function recuperarTrocaAnterior(
  db: SupabaseClient,
  agente: Agente,
  input: { trocaId: string; tentativaId: string; mac: string; hiOk: boolean; hsOk: boolean },
) {
  return rpcAgente(db, 'zpa_troca_recuperar_anterior', {
    p_empresa_id: agente.empresaId,
    p_estacao_id: agente.estacaoId,
    p_credencial_id: agente.credencialId,
    p_troca_id: input.trocaId,
    p_tentativa_id: input.tentativaId,
    p_mac: input.mac,
    p_hi_ok: input.hiOk,
    p_hs_ok: input.hsOk,
  })
}

export function cancelarTrocaAgente(db: SupabaseClient, agente: Agente, trocaId: string) {
  return rpcAgente(db, 'zpa_troca_cancelar', {
    p_empresa_id: agente.empresaId,
    p_troca_id: trocaId,
    p_operador_usuario_id: null,
    p_estacao_id: agente.estacaoId,
    p_credencial_id: agente.credencialId,
  })
}
