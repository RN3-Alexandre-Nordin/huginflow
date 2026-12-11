import type { SupabaseClient } from '@supabase/supabase-js'

/** Prazo inicial do contrato (seção 6.1). Homologação física fica na B05. */
export const SESSAO_PRAZO_SEGUNDOS = 120

export type PerfilSessao = {
  id?: string | null
  empresa_id?: string | null
  ativo?: boolean | null
}

export type SessaoOperacional = {
  id: string
  empresa_id: string
  estacao_id: string
  impressora_id: string
  impressora_classe: 'portatil' | 'mesa'
  operador_usuario_id: string
  status: 'ativa' | 'encerrada' | 'expirada' | 'revogada'
  reserva_ate: string
  iniciada_em: string
  renovada_em: string
  encerrada_em: string | null
  encerrada_motivo: string | null
  identidade_fisica_ok: boolean
  apta_impressao_fisica: false
}

const ERROS = [
  'empresa_inativa',
  'operador_invalido',
  'estacao_inexistente',
  'estacao_nao_autorizada',
  'credencial_inativa',
  'impressora_inexistente',
  'impressora_inativa',
  'impressora_bloqueada',
  'impressora_nao_autorizada',
  'impressora_ocupada',
  'sessao_estacao_conflito',
  'sessao_operador_conflito',
  'sessao_inexistente',
  'sessao_expirada',
  'sessao_nao_renovavel',
  'operador_inativo',
  'sessao_nao_encerravel',
  'encerramento_nao_autorizado',
  'motivo_invalido',
  'identidade_sessao_aberta',
  'identidade_fisica_nao_verificada',
  'perfil_invalido',
  'troca_aberta',
  'impressora_igual',
] as const

export type CodigoErroSessao = (typeof ERROS)[number]

export function codigoErroSessao(error: { message?: string } | null | undefined): CodigoErroSessao | null {
  const message = error?.message ?? ''
  return ERROS.find((codigo) => message.includes(codigo)) ?? null
}

/** Empresa e operador saem do perfil autenticado. Ignora identificador vindo do browser. */
export function vinculoDoPerfil(perfil: PerfilSessao | null | undefined): { empresaId: string; operadorId: string } {
  if (!perfil?.id || perfil.ativo === false || !perfil.empresa_id) {
    throw new Error('perfil_invalido')
  }
  return { empresaId: perfil.empresa_id, operadorId: perfil.id }
}

/** A sessão lógica existe com ou sem identidade física. A aptidão de impressão permanece falsa até o fluxo de validação. */
export function sessaoDe(data: unknown): SessaoOperacional {
  const row = data as SessaoOperacional
  if (!row?.id) throw new Error('sessao_inexistente')
  return {
    ...row,
    identidade_fisica_ok: row.identidade_fisica_ok === true,
    apta_impressao_fisica: false,
  }
}

export async function abrirSessao(
  db: SupabaseClient,
  perfil: PerfilSessao,
  estacaoId: string,
  impressoraId: string,
): Promise<SessaoOperacional> {
  const { empresaId, operadorId } = vinculoDoPerfil(perfil)
  const { data, error } = await db.rpc('zpa_abrir_sessao', {
    p_empresa_id: empresaId,
    p_operador_usuario_id: operadorId,
    p_estacao_id: estacaoId,
    p_impressora_id: impressoraId,
  })
  if (error || !data) throw error ?? new Error('sessao_inexistente')
  return sessaoDe(data)
}

export async function sessaoAtual(
  db: SupabaseClient,
  perfil: PerfilSessao,
): Promise<SessaoOperacional | null> {
  const { empresaId, operadorId } = vinculoDoPerfil(perfil)
  const { data, error } = await db.rpc('zpa_sessao_atual', {
    p_empresa_id: empresaId,
    p_operador_usuario_id: operadorId,
  })
  if (error) throw error
  if (!data) return null
  return sessaoDe(data)
}

export async function renovarSessao(
  db: SupabaseClient,
  perfil: PerfilSessao,
  sessaoId: string,
): Promise<SessaoOperacional> {
  const { empresaId, operadorId } = vinculoDoPerfil(perfil)
  const { data, error } = await db.rpc('zpa_renovar_sessao', {
    p_empresa_id: empresaId,
    p_operador_usuario_id: operadorId,
    p_sessao_id: sessaoId,
  })
  if (error || !data) throw error ?? new Error('sessao_nao_renovavel')
  return sessaoDe(data)
}

export async function encerrarSessao(
  db: SupabaseClient,
  perfil: PerfilSessao,
  sessaoId: string,
  motivo: 'turno' | 'operador' | 'revogacao' | 'suporte' = 'operador',
): Promise<SessaoOperacional> {
  const { empresaId, operadorId } = vinculoDoPerfil(perfil)
  const { data, error } = await db.rpc('zpa_encerrar_sessao', {
    p_empresa_id: empresaId,
    p_sessao_id: sessaoId,
    p_ator_usuario_id: operadorId,
    p_autorizacao_administrativa: false,
    p_motivo: motivo,
  })
  if (error || !data) throw error ?? new Error('sessao_nao_encerravel')
  return sessaoDe(data)
}
