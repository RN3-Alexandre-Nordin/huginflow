import { grupoAdminDaEmpresa } from '../estoque/aprovacao-requisicao'

type Grupo = { is_admin?: boolean | null; empresa_id?: string | null }

export type EstacaoAdminProfile = {
  id?: string | null
  ativo?: boolean | null
  empresa_id?: string | null
  role_global?: string | null
  grupos_acesso?: Grupo | Grupo[] | null
}

export function podeAdministrarEstacoes(me: EstacaoAdminProfile | null | undefined): boolean {
  if (!me?.id || me.ativo === false || !me.empresa_id) return false
  return grupoAdminDaEmpresa(me)
}

export type CodigoAtivacaoResumo = {
  expira_em: string
  usado_em: string | null
  revogado_em: string | null
}

export type SituacaoAtivacao = 'revogada' | 'ativada' | 'codigo_vigente' | 'codigo_expirado' | 'nao_ativada'

const ROTULOS: Record<SituacaoAtivacao, string> = {
  revogada: 'Revogada',
  ativada: 'Ativada',
  codigo_vigente: 'Código vigente',
  codigo_expirado: 'Código expirado',
  nao_ativada: 'Não ativada',
}

export function situacaoAtivacao(input: {
  revogadaEm: string | null
  credencialAtiva: boolean
  codigoAberto: CodigoAtivacaoResumo | null
  agora?: Date
}): { codigo: SituacaoAtivacao; rotulo: string } {
  if (input.revogadaEm) return { codigo: 'revogada', rotulo: ROTULOS.revogada }
  if (input.credencialAtiva) return { codigo: 'ativada', rotulo: ROTULOS.ativada }
  const codigo = input.codigoAberto
  const aberto = codigo && codigo.usado_em == null && codigo.revogado_em == null
  if (aberto) {
    const agora = input.agora ?? new Date()
    const vigente = new Date(codigo.expira_em).getTime() > agora.getTime()
    const codigoSituacao: SituacaoAtivacao = vigente ? 'codigo_vigente' : 'codigo_expirado'
    return { codigo: codigoSituacao, rotulo: ROTULOS[codigoSituacao] }
  }
  return { codigo: 'nao_ativada', rotulo: ROTULOS.nao_ativada }
}

/** Heartbeat ainda não valida presença. Nunca retorna online. */
export function rotuloConectividade(ultimoHeartbeatEm: string | null): string {
  return ultimoHeartbeatEm ? 'Não monitorada' : 'Sem comunicação'
}

export const ESTACAO_LISTA_COLUNAS =
  'id, codigo, nome, plataforma, local_estoque_id, ativo, revogada_em, ultimo_heartbeat_em, agente_versao, sistema_operacional'

export const CREDENCIAL_LISTA_COLUNAS = 'estacao_id, ativa'

export const CODIGO_LISTA_COLUNAS = 'estacao_id, expira_em, usado_em, revogado_em'
