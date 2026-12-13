
import { type PerfilSessao } from '../../../lib/print-agent/sessions.ts'

export const RECURSO_IMPRESSAO_OPERACAO = 'impressao_operacao'

/** Padrão quando a empresa não tem linha em com_config. O PostgreSQL é a autoridade. */
export const INATIVIDADE_OPERADOR_PADRAO_MIN = 120
export const INATIVIDADE_OPERADOR_MIN = 15
export const INATIVIDADE_OPERADOR_MAX = 480

export function minutosInatividadeOperador(valor: number | null | undefined): number {
  if (valor == null || !Number.isInteger(valor)) return INATIVIDADE_OPERADOR_PADRAO_MIN
  if (valor < INATIVIDADE_OPERADOR_MIN || valor > INATIVIDADE_OPERADOR_MAX) return INATIVIDADE_OPERADOR_PADRAO_MIN
  return valor
}

/** Validade de 120 s e renovação de 40 s continuam no PostgreSQL. A inatividade vem da empresa. */
export const POLITICA_SESSAO_OPERACIONAL = {
  validadeSegundos: 120,
  renovacaoMs: 40_000,
  inatividadeMs: INATIVIDADE_OPERADOR_PADRAO_MIN * 60 * 1000,
} as const

export function politicaSessaoEmpresa(minutos: number | null | undefined) {
  return {
    validadeSegundos: POLITICA_SESSAO_OPERACIONAL.validadeSegundos,
    renovacaoMs: POLITICA_SESSAO_OPERACIONAL.renovacaoMs,
    inatividadeMs: minutosInatividadeOperador(minutos) * 60 * 1000,
  }
}

export type AcaoImpressao = 'view' | 'create' | 'edit' | 'delete'

type Grupo = {
  is_admin?: boolean | null
  empresa_id?: string | null
  permissoes?: Record<string, string[] | undefined> | null
}

export type PerfilImpressao = PerfilSessao & {
  role_global?: string | null
  grupos_acesso?: Grupo | Grupo[] | null
}

function grupoDo(perfil: PerfilImpressao | null | undefined): Grupo | null {
  const grupo = perfil?.grupos_acesso
  if (!grupo) return null
  return Array.isArray(grupo) ? grupo[0] ?? null : grupo
}

/**
 * A matriz do grupo autoriza a operação. `is_admin` do grupo da própria empresa cobre as quatro ações.
 * `role_global` admin/superadmin não concede a ação e não substitui `empresa_id` do perfil.
 */
export function podeOperarImpressao(
  perfil: PerfilImpressao | null | undefined,
  acao: AcaoImpressao,
): boolean {
  if (!perfil?.id || perfil.ativo === false || !perfil.empresa_id) return false
  const grupo = grupoDo(perfil)
  if (!grupo) return false
  if (grupo.empresa_id && grupo.empresa_id !== perfil.empresa_id) return false
  if (grupo.is_admin === true) return true
  const acoes = grupo.permissoes?.[RECURSO_IMPRESSAO_OPERACAO]
  return Array.isArray(acoes) && acoes.includes(acao)
}

export function podeTrocarSessao(perfil: PerfilImpressao | null | undefined): boolean {
  return podeOperarImpressao(perfil, 'delete') && podeOperarImpressao(perfil, 'create')
}

export type EquipamentoLista = {
  id: string
  codigo: string
  nome: string
  modelo: string | null
  classe: 'portatil' | 'mesa' | null
  bloqueada: boolean
  reservadaPorOutro: boolean
  selecionavel: boolean
}

export function impressoraOperacional(input: {
  ativo: boolean
  bloqueada: boolean
  classe: 'portatil' | 'mesa'
  reservadaPorOutro: boolean
}): boolean {
  if (!input.ativo || input.bloqueada || input.reservadaPorOutro) return false
  return true
}

/** Só interação direta do operador. Heartbeat, polling e renovação de lease ficam de fora. */
export function eventoReiniciaInatividade(tipo: string): boolean {
  return tipo === 'pointerdown' || tipo === 'keydown'
}

export function aplicarAtividade(
  ultimaAtividade: number,
  evento: string,
  agora: number,
): number {
  return eventoReiniciaInatividade(evento) ? agora : ultimaAtividade
}

/** Mesmo limiar da renovação. O relógio é injetado para o teste não esperar 120 minutos. */
export function deveEncerrarPorInatividade(input: {
  agora: number
  ultimaAtividade: number
  inatividadeMs: number
}): boolean {
  return input.agora - input.ultimaAtividade >= input.inatividadeMs
}

const ENCERRAMENTO_IDEMPOTENTE = ['sessao_inexistente', 'sessao_nao_encerravel', 'sessao_expirada'] as const

/** Segunda chamada, sessão ausente ou já encerrada não é falha nova. */
export function encerramentoOperacionalIdempotente(codigo: string | null): boolean {
  return codigo != null && (ENCERRAMENTO_IDEMPOTENTE as readonly string[]).includes(codigo)
}

export type DecisaoRenovacao = 'renovar' | 'consultar_expirada' | 'aba_oculta' | 'inativa' | 'sem_permissao' | 'sem_sessao'

export function decidirRenovacao(input: {
  abaVisivel: boolean
  autenticado: boolean
  podeRenovar: boolean
  sessaoAtiva: boolean
  inatividadeMs: number
  agora: number
  ultimaAtividade: number
}): DecisaoRenovacao {
  if (!input.abaVisivel) return 'aba_oculta'
  if (!input.autenticado || !input.podeRenovar) return 'sem_permissao'
  if (!input.sessaoAtiva) return input.autenticado ? 'sem_sessao' : 'sem_permissao'
  if (deveEncerrarPorInatividade(input)) return 'inativa'
  return 'renovar'
}

/** Ao voltar de aba oculta a consulta precede a renovação. Sessão expirada não renova. */
export function renovarAposConsulta(status: 'ativa' | 'expirada' | 'encerrada' | 'revogada' | null): boolean {
  return status === 'ativa'
}

export type ResultadoTroca =
  | { ok: true }
  | { ok: false; sessaoAnteriorEncerrada: false; sessaoAtiva: true; mensagem: string }

export function resultadoTrocaFalha(): ResultadoTroca {
  return {
    ok: false,
    sessaoAnteriorEncerrada: false,
    sessaoAtiva: true,
    mensagem: 'A troca não foi aceita. A sessão anterior permanece ativa.',
  }
}

