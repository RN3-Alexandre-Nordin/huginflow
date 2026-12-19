import type { SupabaseClient } from '@supabase/supabase-js'
import { LEASE_AGENTE_MS } from './agent-session'
import { HEARTBEAT_ONLINE_MS, presencaAgente, type PresencaAgente } from './heartbeat'

/** Igual à janela de `zpa_agente_preparar_fila` e a `LEASE_AGENTE_MS`. */
export const LEASE_OPERACIONAL_MS = LEASE_AGENTE_MS

export type EstadoImpressao =
  | 'sem_sessao'
  | 'agente_offline'
  | 'aguardando_conexao'
  | 'validando_impressora'
  | 'impressora_disponivel'
  | 'impressao_bloqueada'
  | 'sessao_expirada'
  | 'sessao_encerrada'

export type DisponibilidadeImpressao = {
  codigo: EstadoImpressao
  rotulo: string
  motivo: string | null
  presencaAgente: PresencaAgente
  comunicacaoAgente: PresencaAgente
  sessaoOperacional: 'nenhuma' | 'ativa' | 'expirada' | 'encerrada'
  identidadeFisicaRegistrada: boolean
  identidadeFisicaAtual: boolean
  leaseValido: boolean
  impressaoDisponivel: boolean
}

export type FatosDisponibilidade = {
  agora?: Date
  sessao: null | {
    status: 'ativa' | 'encerrada' | 'expirada' | 'revogada'
    reservaAte: string | null
    identidadeFisicaOk: boolean
    leaseRenovadoEm: string | null
  }
  ultimaSituacao: string | null
  ultimoHeartbeatEm: string | null
  estacaoAtiva: boolean
  estacaoRevogadaEm: string | null
  credencialAtiva: boolean
  impressoraAtiva: boolean
  impressoraBloqueada: boolean
  impressoraAutorizada: boolean
  trocaAberta: boolean
  trocaEstado: string | null
  trocaMotivo: string | null
}

const ROTULO: Record<EstadoImpressao, string> = {
  sem_sessao: 'Sem sessão de impressão',
  agente_offline: 'Agente offline',
  aguardando_conexao: 'Aguardando conexão da impressora',
  validando_impressora: 'Validando impressora',
  impressora_disponivel: 'Impressora disponível',
  impressao_bloqueada: 'Impressão bloqueada',
  sessao_expirada: 'Sessão expirada',
  sessao_encerrada: 'Sessão encerrada',
}

function resultado(
  codigo: EstadoImpressao,
  extras: Partial<DisponibilidadeImpressao> & { motivo?: string | null },
): DisponibilidadeImpressao {
  return {
    codigo,
    rotulo: ROTULO[codigo],
    motivo: extras.motivo ?? null,
    presencaAgente: extras.presencaAgente ?? 'offline',
    comunicacaoAgente: extras.comunicacaoAgente ?? extras.presencaAgente ?? 'offline',
    sessaoOperacional: extras.sessaoOperacional ?? 'nenhuma',
    identidadeFisicaRegistrada: extras.identidadeFisicaRegistrada ?? false,
    identidadeFisicaAtual: extras.identidadeFisicaAtual ?? false,
    leaseValido: extras.leaseValido ?? false,
    impressaoDisponivel: codigo === 'impressora_disponivel',
  }
}

export function leaseValido(leaseRenovadoEm: string | null, agora: Date): boolean {
  if (!leaseRenovadoEm) return false
  const idade = agora.getTime() - new Date(leaseRenovadoEm).getTime()
  return idade >= 0 && idade <= LEASE_OPERACIONAL_MS
}

export function avaliarDisponibilidadeImpressao(input: FatosDisponibilidade): DisponibilidadeImpressao {
  const agora = input.agora ?? new Date()
  const presenca = presencaAgente({
    ultimoHeartbeatEm: input.ultimoHeartbeatEm,
    ativo: input.estacaoAtiva,
    revogadaEm: input.estacaoRevogadaEm,
    credencialAtiva: input.credencialAtiva,
    agora,
  })
  const sessao = input.sessao
  const reservaVencida =
    sessao?.status === 'ativa' &&
    (!sessao.reservaAte || new Date(sessao.reservaAte).getTime() <= agora.getTime())
  const identidadeFisicaRegistrada = sessao?.identidadeFisicaOk === true
  const agenteOnline = presenca.codigo === 'online'
  const leaseOk = leaseValido(sessao?.leaseRenovadoEm ?? null, agora)
  const identidadeFisicaAtual = identidadeFisicaRegistrada && agenteOnline && leaseOk && !reservaVencida
  const base = {
    presencaAgente: presenca.codigo,
    comunicacaoAgente: presenca.codigo,
    identidadeFisicaRegistrada,
    identidadeFisicaAtual: false as const,
    leaseValido: leaseOk,
  }

  if (!sessao || sessao.status !== 'ativa' || reservaVencida) {
    const situacao = reservaVencida ? 'expirada' : (sessao?.status ?? input.ultimaSituacao)
    if (situacao === 'expirada') {
      return resultado('sessao_expirada', { ...base, sessaoOperacional: 'expirada' })
    }
    if (situacao === 'encerrada' || situacao === 'revogada') {
      return resultado('sessao_encerrada', { ...base, sessaoOperacional: 'encerrada' })
    }
    return resultado('sem_sessao', base)
  }

  if (!agenteOnline) {
    return resultado('agente_offline', { ...base, sessaoOperacional: 'ativa' })
  }

  if (input.trocaAberta) {
    if (!identidadeFisicaRegistrada && input.trocaEstado === 'em_conexao') {
      return resultado('validando_impressora', { ...base, sessaoOperacional: 'ativa' })
    }
    if (!identidadeFisicaRegistrada && (input.trocaEstado === 'solicitada' || !input.trocaEstado)) {
      return resultado('aguardando_conexao', { ...base, sessaoOperacional: 'ativa' })
    }
    return resultado('impressao_bloqueada', {
      ...base,
      sessaoOperacional: 'ativa',
      motivo: input.trocaEstado === 'falha' && input.trocaMotivo ? input.trocaMotivo : 'troca_aberta',
    })
  }

  if (!input.estacaoAtiva || input.estacaoRevogadaEm) {
    return resultado('impressao_bloqueada', { ...base, sessaoOperacional: 'ativa', motivo: 'estacao_inativa' })
  }
  if (!input.impressoraAtiva) {
    return resultado('impressao_bloqueada', { ...base, sessaoOperacional: 'ativa', motivo: 'impressora_bloqueada' })
  }
  if (input.impressoraBloqueada) {
    return resultado('impressao_bloqueada', { ...base, sessaoOperacional: 'ativa', motivo: 'impressora_bloqueada' })
  }
  if (!input.impressoraAutorizada) {
    return resultado('impressao_bloqueada', { ...base, sessaoOperacional: 'ativa', motivo: 'impressora_nao_autorizada' })
  }

  if (!identidadeFisicaRegistrada) {
    if (leaseOk) return resultado('validando_impressora', { ...base, sessaoOperacional: 'ativa' })
    return resultado('aguardando_conexao', { ...base, sessaoOperacional: 'ativa' })
  }

  if (!leaseOk) {
    return resultado('impressao_bloqueada', { ...base, sessaoOperacional: 'ativa', motivo: 'lease_invalido' })
  }

  return resultado('impressora_disponivel', {
    ...base,
    sessaoOperacional: 'ativa',
    identidadeFisicaAtual: true,
  })
}

export function impressoraEnvioBloqueado(row: {
  bloqueio_envio_em?: string | null
  bloqueio_liberado_em?: string | null
} | null): boolean {
  if (!row?.bloqueio_envio_em) return false
  return !row.bloqueio_liberado_em || row.bloqueio_liberado_em < row.bloqueio_envio_em
}

export async function avaliarSessaoPersistida(
  db: SupabaseClient,
  empresaId: string,
  sessao: null | {
    id: string
    estacao_id: string
    impressora_id: string
    status: 'ativa' | 'encerrada' | 'expirada' | 'revogada'
    reserva_ate: string | null
    identidade_fisica_ok: boolean
    lease_renovado_em?: string | null
  },
  ultimaSituacao: string | null,
): Promise<DisponibilidadeImpressao> {
  if (!sessao) {
    return avaliarDisponibilidadeImpressao({
      sessao: null,
      ultimaSituacao,
      ultimoHeartbeatEm: null,
      estacaoAtiva: false,
      estacaoRevogadaEm: null,
      credencialAtiva: false,
      impressoraAtiva: false,
      impressoraBloqueada: false,
      impressoraAutorizada: false,
      trocaAberta: false,
      trocaEstado: null,
      trocaMotivo: null,
    })
  }

  const [estacao, credencial, impressora, grant, troca, lease] = await Promise.all([
    db
      .from('zpa_estacoes')
      .select('ativo, revogada_em, ultimo_heartbeat_em')
      .eq('id', sessao.estacao_id)
      .eq('empresa_id', empresaId)
      .maybeSingle(),
    db
      .from('zpa_credenciais')
      .select('id')
      .eq('empresa_id', empresaId)
      .eq('estacao_id', sessao.estacao_id)
      .eq('ativa', true)
      .limit(1)
      .maybeSingle(),
    db
      .from('zpa_impressoras')
      .select('ativo, bloqueio_envio_em, bloqueio_liberado_em')
      .eq('id', sessao.impressora_id)
      .eq('empresa_id', empresaId)
      .maybeSingle(),
    db
      .from('zpa_estacao_impressoras')
      .select('id')
      .eq('empresa_id', empresaId)
      .eq('estacao_id', sessao.estacao_id)
      .eq('impressora_id', sessao.impressora_id)
      .eq('ativa', true)
      .limit(1)
      .maybeSingle(),
    db
      .from('zpa_trocas')
      .select('estado, motivo')
      .eq('empresa_id', empresaId)
      .eq('estacao_id', sessao.estacao_id)
      .in('estado', ['solicitada', 'em_conexao', 'falha'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    sessao.lease_renovado_em !== undefined
      ? Promise.resolve({ data: { lease_renovado_em: sessao.lease_renovado_em } })
      : db
          .from('zpa_sessoes')
          .select('lease_renovado_em')
          .eq('id', sessao.id)
          .eq('empresa_id', empresaId)
          .maybeSingle(),
  ])

  return avaliarDisponibilidadeImpressao({
    sessao: {
      status: sessao.status,
      reservaAte: sessao.reserva_ate,
      identidadeFisicaOk: sessao.identidade_fisica_ok === true,
      leaseRenovadoEm: (lease.data?.lease_renovado_em as string | null) ?? null,
    },
    ultimaSituacao,
    ultimoHeartbeatEm: (estacao.data?.ultimo_heartbeat_em as string | null) ?? null,
    estacaoAtiva: estacao.data?.ativo === true,
    estacaoRevogadaEm: (estacao.data?.revogada_em as string | null) ?? null,
    credencialAtiva: Boolean(credencial.data),
    impressoraAtiva: impressora.data?.ativo === true,
    impressoraBloqueada: impressoraEnvioBloqueado(impressora.data),
    impressoraAutorizada: Boolean(grant.data),
    trocaAberta: Boolean(troca.data),
    trocaEstado: (troca.data?.estado as string | null) ?? null,
    trocaMotivo: (troca.data?.motivo as string | null) ?? null,
  })
}

export function deveFecharPainelConexao(input: {
  acompanhando: boolean
  impressaoDisponivel: boolean
  sessaoId: string | null
  sessaoAlvo: string | null
}): boolean {
  return (
    input.acompanhando &&
    input.impressaoDisponivel &&
    input.sessaoId != null &&
    input.sessaoId === input.sessaoAlvo
  )
}

export function deveFecharModalEmissao(status: string | null): boolean {
  return status === 'enviado'
}

export const TEXTO_UNICA_IMPRESSORA =
  'A impressora selecionada é a única impressora autorizada para esta estação.'
export const TEXTO_NENHUMA_IMPRESSORA =
  'Nenhuma impressora ativa e autorizada para a estação selecionada.'

export function mensagemListaImpressoras(input: {
  estacaoSelecionada: boolean
  selecionaveis: number
  autorizadasIds: string[]
  atualId: string | null
}): string | null {
  if (!input.estacaoSelecionada || input.selecionaveis > 0) return null
  if (
    input.atualId &&
    input.autorizadasIds.length === 1 &&
    input.autorizadasIds[0] === input.atualId
  ) {
    return TEXTO_UNICA_IMPRESSORA
  }
  return TEXTO_NENHUMA_IMPRESSORA
}

export function textoIdentidadeFisica(disponibilidade: DisponibilidadeImpressao): string {
  if (disponibilidade.identidadeFisicaAtual) return 'Identidade física confirmada para esta operação.'
  if (disponibilidade.identidadeFisicaRegistrada) {
    return 'A identidade foi validada antes, mas não há conexão atual do agente ou o lease está vencido.'
  }
  return 'Identidade física ainda não verificada.'
}

export { HEARTBEAT_ONLINE_MS }
