import {
  formatoPermitidoNoComponente,
  obterComponenteCatalogoDashboard,
  situacaoPermiteExecucao,
} from './catalog.ts'
import { avaliarSinalizacaoMeta, lerMetasComponente, type DashMetaLimites } from './metas.ts'
import {
  resolverDestinoGeralComponente,
  resolverDestinoRegistroComponente,
} from './navegacao.ts'
import {
  componentesAutorizadosDashboard,
  contextoAcessoUsuarioDashboard,
  dashboardElegivelParaUsuario,
  type DashDashboardAssociacao,
  type DashUsuarioAlvo,
} from './associacoes.ts'
import {
  DASH_LARGURA_MAX,
  DASH_LARGURA_MIN,
  DASH_MAX_COMPONENTES,
  componenteRecebeRecorteFamilias,
  provedorRecebeFamiliasDashboard,
  type DashComponenteConfig,
} from './configuracao.ts'
import { agruparComponentesPorProvedor, executarComponentesDashboard } from './providers.ts'
import { lerEscopoFamiliasDashboard } from './configuracao.ts'
import type {
  DashboardComponenteResultado,
  DashboardContextoAcesso,
  DashboardEscopoFamilias,
  DashboardFiltrosExecucao,
  DashboardFormato,
  DashboardProvedorPayload,
  DashboardSinalizacao,
} from './types.ts'

export const DASH_HOME_PARAM = 'dashboard'

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const FORMATOS_RENDERIZAVEIS = new Set<DashboardFormato>(['card', 'tabela', 'barras', 'linhas', 'rosca'])

export type DashHomeOpcao = {
  id: string
  nome: string
}

export type DashHomeAssociacao = {
  dashboard_id: string
  inicial: boolean
}

export type DashHomeSeletor = { opcoes: DashHomeOpcao[]; selecionado: string } | null

export type DashHomeSelecao =
  | { modo: 'vazio'; seletor: null; dashboardId: null }
  | {
      modo: 'personalizado'
      seletor: DashHomeSeletor
      dashboardId: string
    }
  | { modo: 'recusado'; error: string; seletor: null; dashboardId: null }

export type DashHomeItemLayout = {
  codigo: string
  nome: string
  descricao: string
  formato: DashboardFormato
  ordem: number
  largura: number
  destinoGeralHref: string | null
  destinoRegistroId: string | null
  limiteRegistros: number | null
  metas: DashMetaLimites | null
}

export type DashHomeItemRender = DashHomeItemLayout & {
  estado: 'ok' | 'vazio' | 'erro' | 'indisponivel'
  valor?: number
  registros?: readonly Record<string, unknown>[]
  hrefsRegistro?: readonly (string | null)[]
  series?: readonly { id: string; categoria: string; valor: number }[]
  total?: number
  unidade?: string
  fuso?: string
  periodo?: string
  inicio?: string
  fim?: string
  error?: string
  sinalizacao?: DashboardSinalizacao
  sinalizacaoTexto?: string
}

export type DashHomeExecucao = {
  itens: DashHomeItemRender[]
  provedoresConsultados: readonly string[]
  consultasProvedor: number
}

function texto(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function uuidValido(value: unknown): string | null {
  const id = texto(value)
  return UUID_RE.test(id) ? id : null
}

export function parseParametroDashboardHome(value: unknown): {
  informado: boolean
  dashboardId: string | null
  invalido: boolean
} {
  if (value == null || value === '') {
    return { informado: false, dashboardId: null, invalido: false }
  }
  if (Array.isArray(value)) {
    return { informado: true, dashboardId: null, invalido: true }
  }
  const bruto = texto(value)
  if (!bruto) {
    return { informado: false, dashboardId: null, invalido: false }
  }
  const dashboardId = uuidValido(bruto)
  if (!dashboardId) {
    return { informado: true, dashboardId: null, invalido: true }
  }
  return { informado: true, dashboardId, invalido: false }
}

export function contextoHomeDashboard(
  usuario: DashUsuarioAlvo | null | undefined,
  addons: Record<string, boolean> | null | undefined,
): DashboardContextoAcesso | null {
  return contextoAcessoUsuarioDashboard(usuario, addons)
}

export function componentesRenderizaveisHome(
  componentes: readonly DashComponenteConfig[] | null | undefined,
  contexto: DashboardContextoAcesso | null | undefined,
): DashComponenteConfig[] {
  return componentesAutorizadosDashboard(componentes, contexto).filter((item) => {
    const catalogo = obterComponenteCatalogoDashboard(item.codigo)
    if (!catalogo) return false
    if (!formatoPermitidoNoComponente(catalogo, item.formato)) return false
    return FORMATOS_RENDERIZAVEIS.has(item.formato)
  })
}

export function dashboardElegivelHome(
  dashboard: Pick<DashDashboardAssociacao, 'ativo' | 'componentes'> | null | undefined,
  contexto: DashboardContextoAcesso | null | undefined,
): boolean {
  if (!dashboardElegivelParaUsuario(dashboard, contexto)) return false
  return componentesRenderizaveisHome(dashboard?.componentes, contexto).length > 0
}

export function listarDashboardsHomeDisponiveis(params: {
  associacoes: readonly DashHomeAssociacao[]
  dashboards: readonly DashDashboardAssociacao[]
  usuario: DashUsuarioAlvo
  addons: Record<string, boolean> | null | undefined
  empresaId: string
}): { opcoes: DashHomeOpcao[]; inicialId: string | null } {
  const { associacoes, dashboards, usuario, addons, empresaId } = params
  const contexto = contextoHomeDashboard(usuario, addons)
  const porId = new Map(dashboards.map((item) => [item.id, item]))
  const opcoes: DashHomeOpcao[] = []
  let inicialId: string | null = null

  for (const associacao of associacoes) {
    const dashboard = porId.get(associacao.dashboard_id)
    if (!dashboard) continue
    if (dashboard.empresa_id !== empresaId || usuario.empresa_id !== empresaId) continue
    if (!dashboardElegivelHome(dashboard, contexto)) continue
    opcoes.push({ id: dashboard.id, nome: dashboard.nome })
    if (associacao.inicial) inicialId = dashboard.id
  }

  opcoes.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id.localeCompare(b.id))
  return { opcoes, inicialId }
}

export function resolverSelecaoDashboardHome(params: {
  parametro: unknown
  associacoes: readonly DashHomeAssociacao[]
  dashboards: readonly DashDashboardAssociacao[]
  usuario: DashUsuarioAlvo | null | undefined
  addons: Record<string, boolean> | null | undefined
  empresaId: string | null | undefined
  dashboardParametro?: DashDashboardAssociacao | null
}): DashHomeSelecao {
  const { parametro, associacoes, dashboards, usuario, addons, empresaId } = params
  const parsed = parseParametroDashboardHome(parametro)

  if (!usuario || usuario.ativo === false || !empresaId || usuario.empresa_id !== empresaId) {
    if (parsed.informado) {
      return {
        modo: 'recusado',
        error: 'Dashboard não disponível para esta sessão.',
        seletor: null,
        dashboardId: null,
      }
    }
    return { modo: 'vazio', seletor: null, dashboardId: null }
  }

  if (usuario.role_global === 'superadmin') {
    return { modo: 'vazio', seletor: null, dashboardId: null }
  }

  const disponiveis = listarDashboardsHomeDisponiveis({
    associacoes,
    dashboards,
    usuario,
    addons,
    empresaId,
  })

  if (parsed.invalido) {
    return {
      modo: 'recusado',
      error: 'Parâmetro de dashboard inválido.',
      seletor: null,
      dashboardId: null,
    }
  }

  if (parsed.dashboardId) {
    const associado = associacoes.some((item) => item.dashboard_id === parsed.dashboardId)
    const dashboard =
      params.dashboardParametro ??
      dashboards.find((item) => item.id === parsed.dashboardId) ??
      null

    if (!associado || !dashboard || dashboard.empresa_id !== empresaId) {
      return {
        modo: 'recusado',
        error: 'Dashboard não encontrado nesta empresa.',
        seletor: null,
        dashboardId: null,
      }
    }
    if (dashboard.ativo !== true) {
      return {
        modo: 'recusado',
        error: 'Dashboard inativo não pode ser carregado.',
        seletor: null,
        dashboardId: null,
      }
    }
    const contexto = contextoHomeDashboard(usuario, addons)
    if (!dashboardElegivelHome(dashboard, contexto)) {
      return {
        modo: 'recusado',
        error: 'Acesso insuficiente para os componentes deste dashboard.',
        seletor: null,
        dashboardId: null,
      }
    }
  }

  if (disponiveis.opcoes.length === 0) {
    if (parsed.dashboardId) {
      return {
        modo: 'recusado',
        error: 'Dashboard não encontrado nesta empresa.',
        seletor: null,
        dashboardId: null,
      }
    }
    return { modo: 'vazio', seletor: null, dashboardId: null }
  }

  const escolhido = parsed.dashboardId ?? disponiveis.inicialId ?? disponiveis.opcoes[0]?.id ?? null
  if (!escolhido) {
    return { modo: 'vazio', seletor: null, dashboardId: null }
  }

  return {
    modo: 'personalizado',
    seletor:
      disponiveis.opcoes.length > 1
        ? { opcoes: disponiveis.opcoes, selecionado: escolhido }
        : null,
    dashboardId: escolhido,
  }
}

export function lerComponentesHomePersistidos(
  bruto: unknown,
): { ok: true; componentes: DashComponenteConfig[] } | { ok: false; error: string } {
  if (!Array.isArray(bruto)) {
    return { ok: false, error: 'Configuração de dashboard inválida.' }
  }
  if (bruto.length > DASH_MAX_COMPONENTES) {
    return { ok: false, error: 'Configuração de dashboard inválida.' }
  }

  const vistos = new Set<string>()
  const componentes: DashComponenteConfig[] = []

  for (const item of bruto) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Configuração de dashboard inválida.' }
    }
    const registro = item as Record<string, unknown>
    const codigo = texto(registro.codigo)
    const catalogo = obterComponenteCatalogoDashboard(codigo)
    if (!catalogo || !situacaoPermiteExecucao(catalogo.situacao)) {
      return { ok: false, error: 'Componente de dashboard desconhecido.' }
    }
    if (!formatoPermitidoNoComponente(catalogo, registro.formato)) {
      return { ok: false, error: `Formato incompatível para ${catalogo.codigo}.` }
    }
    const ordem = Number(registro.ordem)
    const largura = Number(registro.largura)
    if (!Number.isInteger(ordem) || ordem < 1 || ordem > DASH_MAX_COMPONENTES) {
      return { ok: false, error: 'Ordem do componente inválida.' }
    }
    if (!Number.isInteger(largura) || largura < DASH_LARGURA_MIN || largura > DASH_LARGURA_MAX) {
      return { ok: false, error: 'Largura do componente deve estar entre 1 e 12.' }
    }
    if (vistos.has(catalogo.codigo)) {
      return { ok: false, error: 'Não é permitido repetir o mesmo componente no dashboard.' }
    }
    const metas = lerMetasComponente(registro.metas, catalogo.codigo)
    if (!metas.ok) {
      return { ok: false, error: metas.error }
    }
    vistos.add(catalogo.codigo)
    componentes.push({
      codigo: catalogo.codigo,
      formato: registro.formato as DashboardFormato,
      ordem,
      largura,
      ...(metas.metas ? { metas: metas.metas } : {}),
    })
  }

  componentes.sort((a, b) => a.ordem - b.ordem || a.codigo.localeCompare(b.codigo))
  return { ok: true, componentes }
}

export function montarLayoutDashboardHome(
  componentes: readonly DashComponenteConfig[],
  contexto: DashboardContextoAcesso | null | undefined,
  recorte?: {
    familias?: DashboardEscopoFamilias | null
    periodo?: DashboardFiltrosExecucao['periodo']
  },
): DashHomeItemLayout[] {
  const autorizados = componentesRenderizaveisHome(componentes, contexto)
  return autorizados
    .slice()
    .sort((a, b) => a.ordem - b.ordem || a.codigo.localeCompare(b.codigo))
    .map((item) => {
      const catalogo = obterComponenteCatalogoDashboard(item.codigo)!
      return {
        codigo: catalogo.codigo,
        nome: catalogo.nome,
        descricao: catalogo.descricao,
        formato: item.formato,
        ordem: item.ordem,
        largura: item.largura,
        destinoGeralHref: resolverDestinoGeralComponente({
          codigo: catalogo.codigo,
          contexto,
          recorte: componenteRecebeRecorteFamilias(catalogo.codigo)
            ? recorte
            : { ...recorte, familias: { modo: 'todas', ids: [] } },
        }),
        destinoRegistroId: catalogo.destinoRegistro,
        limiteRegistros: catalogo.limiteRegistros,
        metas: item.metas ?? null,
      }
    })
}

function apresentarItem(
  layout: DashHomeItemLayout,
  resultado: DashboardComponenteResultado | undefined,
  erroProvedor: string | undefined,
  contexto: DashboardContextoAcesso | null | undefined,
  recorte?: {
    familias?: DashboardEscopoFamilias | null
    periodo?: DashboardFiltrosExecucao['periodo']
  },
): DashHomeItemRender {
  if (erroProvedor) {
    return { ...layout, estado: 'erro', error: erroProvedor, sinalizacao: 'neutro', sinalizacaoTexto: 'Sem avaliação' }
  }
  if (!resultado) {
    return {
      ...layout,
      estado: 'erro',
      error: 'Componente sem resultado do provedor.',
      sinalizacao: 'neutro',
      sinalizacaoTexto: 'Sem avaliação',
    }
  }
  if (layout.formato === 'card') {
    if (resultado.tipo === 'indicador' && (resultado.semAmostra || resultado.valor == null)) {
      return {
        ...layout,
        estado: 'vazio',
        error: 'Sem amostra válida no período.',
        sinalizacao: 'neutro',
        sinalizacaoTexto: 'Sem avaliação',
      }
    }
    if (resultado.tipo !== 'indicador' || typeof resultado.valor !== 'number' || !Number.isFinite(resultado.valor)) {
      return {
        ...layout,
        estado: 'erro',
        error: 'Indicador incompleto.',
        sinalizacao: 'neutro',
        sinalizacaoTexto: 'Sem avaliação',
      }
    }
    const sinal = avaliarSinalizacaoMeta({
      valor: resultado.valor,
      metas: layout.metas,
      estado: 'ok',
    })
    return {
      ...layout,
      estado: 'ok',
      valor: resultado.valor,
      sinalizacao: sinal.sinalizacao,
      sinalizacaoTexto: sinal.texto,
    }
  }
  if (layout.formato === 'tabela') {
    if (resultado.tipo !== 'lista') {
      return { ...layout, estado: 'erro', error: 'Listagem incompleta.' }
    }
    const limite = layout.limiteRegistros ?? resultado.limiteRegistros
    const registros = resultado.registros.slice(0, limite)
    if (registros.length === 0) {
      return { ...layout, estado: 'vazio', registros: [], hrefsRegistro: [] }
    }
    return {
      ...layout,
      estado: 'ok',
      registros,
      hrefsRegistro: registros.map((registro) =>
        resolverDestinoRegistroComponente({
          codigo: layout.codigo,
          contexto,
          registro,
          recorte,
        }),
      ),
    }
  }
  if (layout.formato === 'barras' || layout.formato === 'rosca' || layout.formato === 'linhas') {
    if (resultado.tipo !== 'grafico' || !Array.isArray(resultado.series)) {
      return { ...layout, estado: 'erro', error: 'Gráfico incompleto.' }
    }
    if (resultado.series.length === 0) {
      return {
        ...layout,
        estado: 'vazio',
        series: [],
        total: resultado.total,
        unidade: resultado.unidade,
        valor: resultado.valor,
        fuso: resultado.fuso,
        periodo: resultado.periodo,
        inicio: resultado.inicio,
        fim: resultado.fim,
      }
    }
    const seriesOrdenadas =
      layout.formato === 'linhas'
        ? [...resultado.series].sort((a, b) => a.categoria.localeCompare(b.categoria))
        : resultado.series
    return {
      ...layout,
      estado: 'ok',
      series: seriesOrdenadas,
      total: resultado.total,
      unidade: resultado.unidade,
      valor: resultado.valor,
      fuso: resultado.fuso,
      periodo: resultado.periodo,
      inicio: resultado.inicio,
      fim: resultado.fim,
    }
  }
  return {
    ...layout,
    estado: 'indisponivel',
    error: 'Este formato ainda não possui renderizador com dados reais.',
    sinalizacao: 'neutro',
    sinalizacaoTexto: 'Sem avaliação',
  }
}

/**
 * Executa somente os componentes autorizados do dashboard selecionado.
 * Agrupa por provedor e isola falha de um provedor sem converter erro em zero.
 */
export async function executarDashboardHome(params: {
  componentes: readonly DashComponenteConfig[]
  contexto: DashboardContextoAcesso | null | undefined
  filtros?: DashboardFiltrosExecucao
  familias_modo?: unknown
  familia_ids?: unknown
    dashboardId?: string | null
    executarProvedor?: (
    provedorId: string,
    filtros: DashboardFiltrosExecucao,
    pedido?: {
      codigos: readonly string[]
      formatos?: Readonly<Record<string, DashboardFormato>>
      dashboardId?: string | null
    },
  ) => Promise<DashboardProvedorPayload>
}): Promise<DashHomeExecucao | { error: string }> {
  const familias = lerEscopoFamiliasDashboard({
    familias_modo: params.familias_modo ?? params.filtros?.escopoFamilias?.modo,
    familia_ids: params.familia_ids ?? params.filtros?.escopoFamilias?.ids,
  })
  if (!familias.ok) {
    return { error: familias.error }
  }
  const escopoFamilias: DashboardEscopoFamilias = {
    modo: familias.familias_modo,
    ids: familias.familia_ids,
  }
  const filtros: DashboardFiltrosExecucao = {
    periodo: params.filtros?.periodo ?? 'hoje',
    escopoFamilias,
  }
  const recorte = { familias: escopoFamilias, periodo: filtros.periodo }
  const recorteSemFamilias = {
    familias: { modo: 'todas' as const, ids: [] as string[] },
    periodo: filtros.periodo,
  }

  const layout = montarLayoutDashboardHome(params.componentes, params.contexto, recorte)
  if (layout.length === 0) {
    return { error: 'Nenhum componente autorizado para este dashboard.' }
  }

  const agrupado = agruparComponentesPorProvedor(layout.map((item) => item.codigo))
  if (agrupado.error) {
    return { error: agrupado.error }
  }

  const porCodigo = new Map(layout.map((item) => [item.codigo, item]))
  const resultados = new Map<string, DashboardComponenteResultado>()
  const errosPorCodigo = new Map<string, string>()
  const provedoresConsultados: string[] = []
  let consultasProvedor = 0
  for (const [provedorId, componentes] of agrupado.grupos) {
    consultasProvedor += 1
    const formatos = Object.fromEntries(
      componentes.map((item) => {
        const layoutItem = porCodigo.get(item.codigo)
        return [item.codigo, layoutItem?.formato ?? item.formatoPadrao]
      }),
    )
    const filtrosProvedor: DashboardFiltrosExecucao = provedorRecebeFamiliasDashboard(provedorId)
      ? filtros
      : { periodo: filtros.periodo, escopoFamilias: recorteSemFamilias.familias }
    const familiaIdsProvedor =
      provedorRecebeFamiliasDashboard(provedorId) && escopoFamilias.modo === 'selecionadas'
        ? [...escopoFamilias.ids]
        : null
    const execucao = await executarComponentesDashboard(
      {
        codigos: componentes.map((item) => item.codigo),
        filtros: { periodo: filtros.periodo },
        formatos,
        dashboardId: params.dashboardId ?? null,
      },
      params.executarProvedor
        ? {
            executarProvedor: (id, _atuais, pedido) =>
              params.executarProvedor!(id, filtrosProvedor, {
                codigos: pedido?.codigos ?? componentes.map((item) => item.codigo),
                formatos: pedido?.formatos,
                dashboardId: params.dashboardId ?? pedido?.dashboardId ?? null,
              }),
          }
        : {
            executarProvedor: async (id, atuais, pedido) => {
              if (id === 'estoque') {
                const { getDashboardEstoqueRelatorios } = await import('./estoque-relatorios.ts')
                return getDashboardEstoqueRelatorios({
                  periodo: atuais.periodo ?? 'hoje',
                  familiaIds: familiaIdsProvedor,
                  codigos: pedido?.codigos ?? componentes.map((item) => item.codigo),
                  formatos: pedido?.formatos ?? formatos,
                  dashboardId: params.dashboardId ?? pedido?.dashboardId ?? null,
                })
              }
              if (id === 'compras') {
                const { getDashboardComprasRelatorios } = await import('./compras-relatorios.ts')
                return getDashboardComprasRelatorios({
                  periodo: atuais.periodo ?? 'hoje',
                  familiaIds: familiaIdsProvedor,
                  codigos: pedido?.codigos ?? componentes.map((item) => item.codigo),
                  formatos: pedido?.formatos ?? formatos,
                  dashboardId: params.dashboardId ?? pedido?.dashboardId ?? null,
                })
              }
              if (id === 'workflow') {
                const { getDashboardWorkflowRelatorios } = await import('./workflow-relatorios.ts')
                return getDashboardWorkflowRelatorios({
                  periodo: atuais.periodo ?? 'hoje',
                  familiaIds: null,
                  codigos: pedido?.codigos ?? componentes.map((item) => item.codigo),
                  formatos: pedido?.formatos ?? formatos,
                  dashboardId: params.dashboardId ?? pedido?.dashboardId ?? null,
                })
              }
              if (id === 'omnichannel') {
                const { getDashboardOmniRelatorios } = await import('./omni-relatorios.ts')
                return getDashboardOmniRelatorios({
                  periodo: atuais.periodo ?? 'hoje',
                  familiaIds: null,
                  codigos: pedido?.codigos ?? componentes.map((item) => item.codigo),
                  formatos: pedido?.formatos ?? formatos,
                  dashboardId: params.dashboardId ?? pedido?.dashboardId ?? null,
                })
              }
              const { getSuprimentosDashboard } = await import(
                '../../app/(app)/cockpit/suprimentos-cockpit-actions.ts'
              )
              const consulta = {
                codigos: pedido?.codigos ?? componentes.map((item) => item.codigo),
                dashboardId: params.dashboardId ?? pedido?.dashboardId ?? null,
              }
              return getSuprimentosDashboard(atuais.periodo ?? 'hoje', familiaIdsProvedor, consulta)
            },
          },
    )
    provedoresConsultados.push(provedorId)

    if (!execucao.ok) {
      for (const componente of componentes) {
        errosPorCodigo.set(componente.codigo, execucao.error)
      }
      continue
    }

    for (const resultado of execucao.componentes) {
      resultados.set(resultado.codigo, resultado)
    }
  }

  const itens = layout.map((item) =>
    apresentarItem(
      porCodigo.get(item.codigo)!,
      resultados.get(item.codigo),
      errosPorCodigo.get(item.codigo),
      params.contexto,
      componenteRecebeRecorteFamilias(item.codigo) ? recorte : recorteSemFamilias,
    ),
  )

  return { itens, provedoresConsultados, consultasProvedor }
}