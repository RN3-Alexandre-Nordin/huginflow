import {
  componenteAcessivelDashboard,
  obterComponenteCatalogoDashboard,
  situacaoPermiteExecucao,
} from './catalog.ts'
import {
  podeConfigurarDashboards,
  type DashComponenteConfig,
  type DashPerfilSessao,
} from './configuracao.ts'
import type { DashboardContextoAcesso } from './types.ts'

export const DASH_ASSOC_PAGE_SIZE = 50

const CAMPOS_PROIBIDOS = [
  'sql',
  'rpc',
  'url',
  'href',
  'query',
  'formula',
  'provedor',
  'provedorId',
  'provider',
  'rpcName',
  'empresa_id',
] as const

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type DashUsuarioAlvo = {
  id?: string | null
  empresa_id?: string | null
  role_global?: string | null
  ativo?: boolean | null
  grupos_acesso?: DashboardContextoAcesso['grupos_acesso']
}

export type DashAssociacaoPersistida = {
  dashboard_id: string
  inicial: boolean
}

export type DashDashboardAssociacao = {
  id: string
  empresa_id: string
  nome: string
  ativo: boolean
  componentes: DashComponenteConfig[]
}

export type DashClassificacaoAssociacao = {
  dashboardId: string
  associado: boolean
  inicial: boolean
  inativo: boolean
  incompativel: boolean
  parcial: boolean
  elegivel: boolean
  disponivel: boolean
  motivos: string[]
}

export type DashPayloadAssociacoesOk = {
  ok: true
  usuarioId: string
  dashboardIds: string[]
  inicialId: string | null
}

export type DashPayloadAssociacoesErro = {
  ok: false
  error: string
}

export type DashPayloadAssociacoes = DashPayloadAssociacoesOk | DashPayloadAssociacoesErro

export type DashEstadoAssociacoes = {
  dashboardIds: string[]
  inicialId: string | null
}

function texto(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function objeto(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function uuidValido(value: unknown): string | null {
  const id = texto(value)
  return UUID_RE.test(id) ? id : null
}

function contemCampoProibido(payload: Record<string, unknown>): boolean {
  for (const campo of CAMPOS_PROIBIDOS) {
    if (campo in payload) return true
  }
  return false
}

export function podeAssociarDashboards(perfil: DashPerfilSessao | null | undefined): boolean {
  return podeConfigurarDashboards(perfil)
}

export function contextoAcessoUsuarioDashboard(
  usuario: DashUsuarioAlvo | null | undefined,
  addons: Record<string, boolean> | null | undefined,
): DashboardContextoAcesso | null {
  if (!usuario || usuario.ativo === false) return null
  if (!usuario.empresa_id) return null
  return {
    role_global: usuario.role_global,
    grupos_acesso: usuario.grupos_acesso ?? null,
    addons: addons ?? {},
  }
}

export function componentesAutorizadosDashboard(
  componentes: readonly DashComponenteConfig[] | null | undefined,
  contexto: DashboardContextoAcesso | null | undefined,
): DashComponenteConfig[] {
  if (!componentes?.length || !contexto) return []
  return componentes.filter((item) => {
    const catalogo = obterComponenteCatalogoDashboard(item.codigo)
    if (!catalogo) return false
    if (!situacaoPermiteExecucao(catalogo.situacao)) return false
    if (catalogo.acesso.rn3Only) return false
    return componenteAcessivelDashboard(catalogo, contexto)
  })
}

export function dashboardElegivelParaUsuario(
  dashboard: Pick<DashDashboardAssociacao, 'ativo' | 'componentes'> | null | undefined,
  contexto: DashboardContextoAcesso | null | undefined,
): boolean {
  if (!dashboard || dashboard.ativo !== true) return false
  return componentesAutorizadosDashboard(dashboard.componentes, contexto).length > 0
}

export function classificarDashboardParaUsuario(params: {
  dashboard: DashDashboardAssociacao
  associacao?: DashAssociacaoPersistida | null
  contextoUsuario: DashboardContextoAcesso | null
}): DashClassificacaoAssociacao {
  const { dashboard, associacao, contextoUsuario } = params
  const autorizados = componentesAutorizadosDashboard(dashboard.componentes, contextoUsuario)
  const inativo = dashboard.ativo !== true
  const incompativel = autorizados.length === 0
  const parcial =
    autorizados.length > 0 && autorizados.length < (dashboard.componentes?.length ?? 0)
  const associado = Boolean(associacao && associacao.dashboard_id === dashboard.id)
  const inicial = Boolean(associado && associacao?.inicial)
  const elegivel = !inativo && !incompativel
  const disponivel = associado && elegivel
  const motivos: string[] = []

  if (inativo) motivos.push('Dashboard inativo')
  if (incompativel) motivos.push('Nenhum componente autorizado para este usuário')
  else if (parcial) motivos.push('Alguns componentes permanecem bloqueados pelas permissões')
  if (inicial && !disponivel) motivos.push('Preferência inicial indisponível')

  return {
    dashboardId: dashboard.id,
    associado,
    inicial,
    inativo,
    incompativel,
    parcial,
    elegivel,
    disponivel,
    motivos,
  }
}

export function preferenciaDashboardDisponivel(params: {
  associacao: DashAssociacaoPersistida | null | undefined
  dashboard: DashDashboardAssociacao | null | undefined
  usuario: DashUsuarioAlvo | null | undefined
  addons: Record<string, boolean> | null | undefined
  empresaId: string | null | undefined
}): boolean {
  const { associacao, dashboard, usuario, addons, empresaId } = params
  if (!associacao || !dashboard || !usuario || !empresaId) return false
  if (usuario.ativo === false) return false
  if (usuario.empresa_id !== empresaId || dashboard.empresa_id !== empresaId) return false
  if (associacao.dashboard_id !== dashboard.id) return false
  const contexto = contextoAcessoUsuarioDashboard(usuario, addons)
  return dashboardElegivelParaUsuario(dashboard, contexto)
}

export function validarPayloadAssociacoes(
  payload: unknown,
  perfilAdmin: DashPerfilSessao | null | undefined,
): DashPayloadAssociacoes {
  if (!podeAssociarDashboards(perfilAdmin)) {
    return { ok: false, error: 'Associação disponível apenas ao administrador da empresa.' }
  }

  const registro = objeto(payload)
  if (!registro) return { ok: false, error: 'Payload de associação inválido.' }
  if (contemCampoProibido(registro)) {
    return { ok: false, error: 'A associação não pode receber empresa, SQL, URL, fórmula ou RPC.' }
  }

  const usuarioId = uuidValido(registro.usuario_id)
  if (!usuarioId) return { ok: false, error: 'Informe um usuário válido.' }

  if (!Array.isArray(registro.dashboard_ids)) {
    return { ok: false, error: 'Informe a lista de dashboards associados.' }
  }

  const vistos = new Set<string>()
  const dashboardIds: string[] = []
  for (const item of registro.dashboard_ids) {
    const id = uuidValido(item)
    if (!id) return { ok: false, error: 'Dashboard associado inválido.' }
    if (vistos.has(id)) return { ok: false, error: 'Não é permitido repetir o mesmo dashboard.' }
    vistos.add(id)
    dashboardIds.push(id)
  }

  const inicialBruto = registro.dashboard_inicial_id
  let inicialId: string | null = null
  if (inicialBruto != null && inicialBruto !== '') {
    inicialId = uuidValido(inicialBruto)
    if (!inicialId) return { ok: false, error: 'Dashboard inicial inválido.' }
    if (!vistos.has(inicialId)) {
      return { ok: false, error: 'O dashboard inicial deve estar associado ao usuário.' }
    }
  }

  return { ok: true, usuarioId, dashboardIds, inicialId }
}

export function validarAtribuicaoAssociacoes(params: {
  atuais: readonly DashAssociacaoPersistida[]
  desejados: readonly string[]
  inicialId: string | null
  dashboards: readonly DashDashboardAssociacao[]
  usuario: DashUsuarioAlvo
  addons: Record<string, boolean> | null | undefined
  empresaId: string
}): { ok: true } | DashPayloadAssociacoesErro {
  const { atuais, desejados, inicialId, dashboards, usuario, addons, empresaId } = params

  if (usuario.ativo === false) {
    return { ok: false, error: 'Somente usuários ativos da empresa podem receber dashboards.' }
  }
  if (!usuario.empresa_id || usuario.empresa_id !== empresaId) {
    return { ok: false, error: 'Usuário não encontrado nesta empresa.' }
  }

  const porId = new Map(dashboards.map((item) => [item.id, item]))
  const atuaisIds = new Set(atuais.map((item) => item.dashboard_id))
  const contexto = contextoAcessoUsuarioDashboard(usuario, addons)

  for (const dashboardId of desejados) {
    const dashboard = porId.get(dashboardId)
    if (!dashboard || dashboard.empresa_id !== empresaId) {
      return { ok: false, error: 'Dashboard não encontrado nesta empresa.' }
    }

    const jaAssociado = atuaisIds.has(dashboardId)
    if (!jaAssociado && !dashboardElegivelParaUsuario(dashboard, contexto)) {
      if (dashboard.ativo !== true) {
        return { ok: false, error: 'Não é permitido associar dashboard inativo.' }
      }
      return {
        ok: false,
        error: 'Não é permitido associar dashboard sem componente autorizado para o usuário.',
      }
    }
  }

  if (inicialId) {
    if (!desejados.includes(inicialId)) {
      return { ok: false, error: 'O dashboard inicial deve estar associado ao usuário.' }
    }
    const dashboard = porId.get(inicialId)
    if (!dashboard || !dashboardElegivelParaUsuario(dashboard, contexto)) {
      return {
        ok: false,
        error: 'O dashboard inicial precisa estar ativo e ter ao menos um componente autorizado.',
      }
    }
  }

  return { ok: true }
}

export const DASH_ASSOC_ACOES_PONTUAIS = ['associar', 'desassociar', 'definir_inicial'] as const

export type DashAcaoAssociacaoPontual = (typeof DASH_ASSOC_ACOES_PONTUAIS)[number]

export type DashPayloadAssociacaoPontualOk = {
  ok: true
  dashboardId: string
  usuarioId: string
  acao: DashAcaoAssociacaoPontual
}

export type DashPayloadAssociacaoPontual =
  | DashPayloadAssociacaoPontualOk
  | DashPayloadAssociacoesErro

export function sanitizarPesquisaUsuariosDashboard(value: unknown): string {
  return texto(value).replace(/[%_,.()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

export function rotuloPerfilUsuarioDashboard(role: unknown): string {
  const perfil = texto(role).toLowerCase()
  if (perfil === 'admin') return 'Administrador'
  if (perfil === 'operador') return 'Operador'
  return texto(role) || 'Sem perfil'
}

export function validarPayloadAssociacaoPontual(
  payload: unknown,
  perfilAdmin: DashPerfilSessao | null | undefined,
): DashPayloadAssociacaoPontual {
  if (!podeAssociarDashboards(perfilAdmin)) {
    return { ok: false, error: 'Associação disponível apenas ao administrador da empresa.' }
  }

  const registro = objeto(payload)
  if (!registro) return { ok: false, error: 'Payload de associação inválido.' }
  if (contemCampoProibido(registro)) {
    return { ok: false, error: 'A associação não pode receber empresa, SQL, URL, fórmula ou RPC.' }
  }

  const dashboardId = uuidValido(registro.dashboard_id)
  if (!dashboardId) return { ok: false, error: 'Dashboard não encontrado nesta empresa.' }

  const usuarioId = uuidValido(registro.usuario_id)
  if (!usuarioId) return { ok: false, error: 'Informe um usuário válido.' }

  const acao = texto(registro.acao)
  if (!DASH_ASSOC_ACOES_PONTUAIS.includes(acao as DashAcaoAssociacaoPontual)) {
    return { ok: false, error: 'Ação de associação inválida.' }
  }

  return {
    ok: true,
    dashboardId,
    usuarioId,
    acao: acao as DashAcaoAssociacaoPontual,
  }
}

export function validarOperacaoAssociacaoPontual(params: {
  acao: DashAcaoAssociacaoPontual
  atuais: readonly DashAssociacaoPersistida[]
  dashboard: DashDashboardAssociacao | null | undefined
  usuario: DashUsuarioAlvo
  addons: Record<string, boolean> | null | undefined
  empresaId: string
}): { ok: true } | DashPayloadAssociacoesErro {
  const { acao, atuais, dashboard, usuario, addons, empresaId } = params

  if (usuario.ativo === false) {
    return { ok: false, error: 'Somente usuários ativos da empresa podem receber dashboards.' }
  }
  if (!usuario.empresa_id || usuario.empresa_id !== empresaId) {
    return { ok: false, error: 'Usuário não encontrado nesta empresa.' }
  }
  if (!dashboard || dashboard.empresa_id !== empresaId) {
    return { ok: false, error: 'Dashboard não encontrado nesta empresa.' }
  }

  const jaAssociado = atuais.some((item) => item.dashboard_id === dashboard.id)
  const contexto = contextoAcessoUsuarioDashboard(usuario, addons)

  if (acao === 'associar') {
    if (jaAssociado) return { ok: true }
    if (dashboard.ativo !== true) {
      return { ok: false, error: 'Não é permitido associar dashboard inativo.' }
    }
    if (!dashboardElegivelParaUsuario(dashboard, contexto)) {
      return {
        ok: false,
        error: 'Não é permitido associar dashboard sem componente autorizado para o usuário.',
      }
    }
    return { ok: true }
  }

  if (acao === 'desassociar') {
    if (!jaAssociado) {
      return { ok: false, error: 'Usuário não está associado a este dashboard.' }
    }
    return { ok: true }
  }

  if (!jaAssociado) {
    return { ok: false, error: 'O dashboard inicial deve estar associado ao usuário.' }
  }
  if (!dashboardElegivelParaUsuario(dashboard, contexto)) {
    return {
      ok: false,
      error: 'O dashboard inicial precisa estar ativo e ter ao menos um componente autorizado.',
    }
  }
  return { ok: true }
}

/**
 * Aplica associação, desassociação ou preferência inicial de um único dashboard,
 * preservando as demais associações do usuário.
 */
export function aplicarAssociacaoPontual(
  estado: DashEstadoAssociacoes,
  dashboardId: string,
  acao: DashAcaoAssociacaoPontual,
  falhar = false,
): DashEstadoAssociacoes {
  const snapshot: DashEstadoAssociacoes = {
    dashboardIds: [...estado.dashboardIds],
    inicialId: estado.inicialId,
  }

  try {
    if (falhar) {
      throw new Error('Falha simulada.')
    }

    if (acao === 'associar') {
      if (estado.dashboardIds.includes(dashboardId)) return snapshot
      return {
        dashboardIds: [...estado.dashboardIds, dashboardId],
        inicialId: estado.inicialId,
      }
    }

    if (acao === 'desassociar') {
      return {
        dashboardIds: estado.dashboardIds.filter((id) => id !== dashboardId),
        inicialId: estado.inicialId === dashboardId ? null : estado.inicialId,
      }
    }

    if (!estado.dashboardIds.includes(dashboardId)) {
      throw new Error('Inicial fora das associações.')
    }
    return {
      dashboardIds: [...estado.dashboardIds],
      inicialId: dashboardId,
    }
  } catch (error) {
    void error
    return snapshot
  }
}

/**
 * Simula a substituição atômica em memória. Falha restaura o estado anterior.
 */
export function aplicarAssociacoesAtomicas(
  estado: DashEstadoAssociacoes,
  proximo: DashEstadoAssociacoes,
  falhar = false,
): DashEstadoAssociacoes {
  const snapshot: DashEstadoAssociacoes = {
    dashboardIds: [...estado.dashboardIds],
    inicialId: estado.inicialId,
  }

  try {
    const unicos = [...new Set(proximo.dashboardIds)]
    if (unicos.length !== proximo.dashboardIds.length) {
      throw new Error('Associação duplicada.')
    }
    if (proximo.inicialId && !unicos.includes(proximo.inicialId)) {
      throw new Error('Inicial fora das associações.')
    }
    if (falhar) {
      throw new Error('Falha simulada.')
    }
    return { dashboardIds: unicos, inicialId: proximo.inicialId }
  } catch (error) {
    void error
    return snapshot
  }
}
