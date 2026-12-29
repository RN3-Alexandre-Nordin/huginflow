import {
  obterComponenteCatalogoDashboard,
  situacaoPermiteExecucao,
} from './catalog.ts'
import type {
  DashboardComponente,
  DashboardComponenteResultado,
  DashboardExecucaoResultado,
  DashboardFiltrosExecucao,
  DashboardPeriodo,
  DashboardFormato,
  DashboardProvedorDef,
  DashboardProvedorExecutor,
  DashboardProvedorPayload,
  DashboardProvedorPedido,
} from './types.ts'
import { provedorRecebeFamiliasDashboard } from './configuracao.ts'

const PERIODOS = new Set<DashboardPeriodo>(['hoje', 'semana', 'mes'])

const CAMPOS_PROIBIDOS_CLIENTE = [
  'sql',
  'rpc',
  'url',
  'href',
  'query',
  'provedor',
  'provedorId',
  'provider',
  'rpcName',
  'familia',
  'familia_ids',
  'familias',
  'familias_modo',
  'escopoFamilias',
] as const

const KPI_POR_CODIGO: Record<string, string> = {
  'EST-01': 'requisicoes_aguardando_separacao',
  'EST-02': 'requisicoes_em_separacao',
  'EST-03': 'requisicoes_atendidas_parcialmente',
  'EST-04': 'requisicoes_finalizadas',
  'EST-05': 'skus_abaixo_safety_stock',
  'COM-01': 'pedidos_em_aberto',
  'COM-02': 'pedidos_atrasados',
  'COM-03': 'skus_comprar_hoje',
}

/**
 * Provedores autorizados. O cliente escolhe códigos de componente;
 * nunca envia SQL, URL ou nome de RPC.
 */
export const DASHBOARD_PROVEDORES: readonly DashboardProvedorDef[] = [
  {
    id: 'suprimentos',
    nome: 'Dashboard de Suprimentos',
    acao: 'getSuprimentosDashboard',
    rpc: 'est_rpc_dashboard_suprimentos',
  },
  {
    id: 'estoque',
    nome: 'Relatórios de Estoque',
    acao: 'getDashboardEstoqueRelatorios',
    rpc: 'est_rpc_dashboard_estoque',
  },
  {
    id: 'compras',
    nome: 'Relatórios de Compras',
    acao: 'getDashboardComprasRelatorios',
    rpc: 'com_rpc_dashboard_compras',
  },
  {
    id: 'workflow',
    nome: 'Relatórios de Workflow',
    acao: 'getDashboardWorkflowRelatorios',
    rpc: 'crm_rpc_dashboard_workflow',
  },
  {
    id: 'omnichannel',
    nome: 'Relatórios de Omnichannel',
    acao: 'getDashboardOmniRelatorios',
    rpc: 'crm_rpc_dashboard_omni',
  },
]

const PROVEDOR_POR_ID = new Map(DASHBOARD_PROVEDORES.map((item) => [item.id, item]))

export function listarIdsProvedoresDashboard(): readonly string[] {
  return DASHBOARD_PROVEDORES.map((item) => item.id)
}

export function obterProvedorDashboard(id: unknown): DashboardProvedorDef | null {
  if (typeof id !== 'string' || !id.trim()) return null
  return PROVEDOR_POR_ID.get(id.trim()) ?? null
}

function asPeriodo(value: unknown): DashboardPeriodo {
  return PERIODOS.has(value as DashboardPeriodo) ? (value as DashboardPeriodo) : 'hoje'
}

function pedidoContemCampoProibido(pedido: Record<string, unknown>): string | null {
  for (const campo of CAMPOS_PROIBIDOS_CLIENTE) {
    if (campo in pedido) return campo
  }
  const filtros = pedido.filtros
  if (filtros && typeof filtros === 'object' && !Array.isArray(filtros)) {
    for (const campo of CAMPOS_PROIBIDOS_CLIENTE) {
      if (campo in (filtros as Record<string, unknown>)) return campo
    }
  }
  return null
}

export function agruparComponentesPorProvedor(
  codigos: readonly string[],
): { grupos: Map<string, DashboardComponente[]>; error?: string; codigo?: string } {
  const grupos = new Map<string, DashboardComponente[]>()

  for (const codigo of codigos) {
    const componente = obterComponenteCatalogoDashboard(codigo)
    if (!componente) {
      return { grupos, error: 'Componente de dashboard desconhecido.', codigo }
    }
    if (!situacaoPermiteExecucao(componente.situacao)) {
      return {
        grupos,
        error: 'Componente indisponível para execução.',
        codigo: componente.codigo,
      }
    }
    if (componente.acesso.rn3Only) {
      return {
        grupos,
        error: 'Componente indisponível para este dashboard.',
        codigo: componente.codigo,
      }
    }
    if (!obterProvedorDashboard(componente.provedorId)) {
      return {
        grupos,
        error: 'Provedor de dados não autorizado.',
        codigo: componente.codigo,
      }
    }

    const atual = grupos.get(componente.provedorId) ?? []
    atual.push(componente)
    grupos.set(componente.provedorId, atual)
  }

  return { grupos }
}

function mapearIndicador(
  componente: DashboardComponente,
  kpis: Record<string, unknown>,
): DashboardComponenteResultado | { error: string } {
  const chave = KPI_POR_CODIGO[componente.codigo]
  if (!chave) {
    return { error: `Componente ${componente.codigo} sem mapeamento de indicador.` }
  }
  const valor = kpis[chave]
  if (typeof valor !== 'number' || !Number.isFinite(valor)) {
    return { error: `Indicador incompleto para ${componente.codigo}.` }
  }
  return { codigo: componente.codigo, tipo: 'indicador', valor }
}

function mapearLista(
  componente: DashboardComponente,
  previsoes: unknown,
): DashboardComponenteResultado | { error: string } {
  if (!Array.isArray(previsoes)) {
    return { error: `Listagem incompleta para ${componente.codigo}.` }
  }
  const limite = componente.limiteRegistros
  if (limite == null) {
    return { error: `Listagem ${componente.codigo} sem limite de registros.` }
  }

  const registros = previsoes.slice(0, limite).map((item) => {
    if (!item || typeof item !== 'object') return {}
    return item as Record<string, unknown>
  })

  return {
    codigo: componente.codigo,
    tipo: 'lista',
    registros,
    limiteRegistros: limite,
  }
}

export function mapearPayloadSuprimentos(
  payload: unknown,
  componentes: readonly DashboardComponente[],
): { componentes: DashboardComponenteResultado[] } | { error: string } {
  if (!payload || typeof payload !== 'object') {
    return { error: 'Resposta inválida do dashboard de Suprimentos.' }
  }

  const data = payload as Record<string, unknown>
  const kpis =
    data.kpis && typeof data.kpis === 'object' ? (data.kpis as Record<string, unknown>) : null
  const resultados: DashboardComponenteResultado[] = []

  for (const componente of componentes) {
    if (componente.categoria === 'indicador') {
      if (!kpis) return { error: 'Indicadores incompletos no dashboard de Suprimentos.' }
      const mapeado = mapearIndicador(componente, kpis)
      if ('error' in mapeado) return mapeado
      resultados.push(mapeado)
      continue
    }

    if (componente.codigo === 'COM-04') {
      const mapeado = mapearLista(componente, data.previsoes)
      if ('error' in mapeado) return mapeado
      resultados.push(mapeado)
      continue
    }

    return { error: `Componente ${componente.codigo} sem apresentação de dados.` }
  }

  return { componentes: resultados }
}

function familiaIdsDoProvedor(
  provedorId: string,
  filtros: DashboardFiltrosExecucao,
): { ok: true; ids: string[] | null } | { ok: false; error: string } {
  if (!provedorRecebeFamiliasDashboard(provedorId)) {
    return { ok: true, ids: null }
  }
  const escopo = filtros.escopoFamilias
  if (escopo?.modo === 'selecionadas') {
    if (!escopo.ids.length) {
      return { ok: false, error: 'Seleção de famílias inválida para este dashboard.' }
    }
    return { ok: true, ids: [...escopo.ids] }
  }
  return { ok: true, ids: null }
}

async function executarProvedorSuprimentos(
  filtros: DashboardFiltrosExecucao,
  pedido?: DashboardProvedorPedido,
): Promise<DashboardProvedorPayload> {
  const { getSuprimentosDashboard } = await import(
    '../../app/(app)/cockpit/suprimentos-cockpit-actions.ts'
  )
  const familias = familiaIdsDoProvedor('suprimentos', filtros)
  if (!familias.ok) return { error: familias.error }
  const consulta = {
    codigos: pedido?.codigos ?? [],
    dashboardId: pedido?.dashboardId ?? null,
  }
  return getSuprimentosDashboard(filtros.periodo ?? 'hoje', familias.ids, consulta)
}

async function executarProvedorCompras(
  filtros: DashboardFiltrosExecucao,
  pedido?: DashboardProvedorPedido,
): Promise<DashboardProvedorPayload> {
  const { getDashboardComprasRelatorios } = await import('./compras-relatorios.ts')
  const familias = familiaIdsDoProvedor('compras', filtros)
  if (!familias.ok) return { error: familias.error }
  return getDashboardComprasRelatorios({
    periodo: filtros.periodo ?? 'hoje',
    familiaIds: familias.ids,
    codigos: pedido?.codigos ?? [],
    formatos: pedido?.formatos ?? {},
    dashboardId: pedido?.dashboardId ?? null,
  })
}

async function executarProvedorWorkflow(
  filtros: DashboardFiltrosExecucao,
  pedido?: DashboardProvedorPedido,
): Promise<DashboardProvedorPayload> {
  const { getDashboardWorkflowRelatorios } = await import('./workflow-relatorios.ts')
  return getDashboardWorkflowRelatorios({
    periodo: filtros.periodo ?? 'hoje',
    familiaIds: null,
    codigos: pedido?.codigos ?? [],
    formatos: pedido?.formatos ?? {},
    dashboardId: pedido?.dashboardId ?? null,
  })
}

async function executarProvedorOmni(
  filtros: DashboardFiltrosExecucao,
  pedido?: DashboardProvedorPedido,
): Promise<DashboardProvedorPayload> {
  const { getDashboardOmniRelatorios } = await import('./omni-relatorios.ts')
  return getDashboardOmniRelatorios({
    periodo: filtros.periodo ?? 'hoje',
    familiaIds: null,
    codigos: pedido?.codigos ?? [],
    formatos: pedido?.formatos ?? {},
    dashboardId: pedido?.dashboardId ?? null,
  })
}

async function executarProvedorEstoque(
  filtros: DashboardFiltrosExecucao,
  pedido?: DashboardProvedorPedido,
): Promise<DashboardProvedorPayload> {
  const { getDashboardEstoqueRelatorios } = await import('./estoque-relatorios.ts')
  const familias = familiaIdsDoProvedor('estoque', filtros)
  if (!familias.ok) return { error: familias.error }
  return getDashboardEstoqueRelatorios({
    periodo: filtros.periodo ?? 'hoje',
    familiaIds: familias.ids,
    codigos: pedido?.codigos ?? [],
    formatos: pedido?.formatos ?? {},
    dashboardId: pedido?.dashboardId ?? null,
  })
}

const EXECUTORES: Record<string, DashboardProvedorExecutor> = {
  suprimentos: executarProvedorSuprimentos,
  estoque: executarProvedorEstoque,
  compras: executarProvedorCompras,
  workflow: executarProvedorWorkflow,
  omnichannel: executarProvedorOmni,
}

function formatoDoComponente(
  componente: DashboardComponente,
  formatos: Readonly<Record<string, DashboardFormato>> | undefined,
): DashboardFormato {
  const informado = formatos?.[componente.codigo]
  if (informado && componente.formatosPermitidos.includes(informado)) return informado
  return componente.formatoPadrao
}

function numeroFinito(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const numero = Number(value)
    return Number.isFinite(numero) ? numero : null
  }
  return null
}

export function mapearPayloadEstoque(
  payload: unknown,
  componentes: readonly DashboardComponente[],
  formatos?: Readonly<Record<string, DashboardFormato>>,
): { componentes: DashboardComponenteResultado[] } | { error: string } {
  if (!payload || typeof payload !== 'object') {
    return { error: 'Resposta inválida do dashboard de Estoque.' }
  }

  const data = payload as Record<string, unknown>
  const blocos =
    data.componentes && typeof data.componentes === 'object' && !Array.isArray(data.componentes)
      ? (data.componentes as Record<string, unknown>)
      : null
  if (!blocos) return { error: 'Indicadores incompletos no dashboard de Estoque.' }

  const resultados: DashboardComponenteResultado[] = []

  for (const componente of componentes) {
    const bloco = blocos[componente.codigo]
    if (!bloco || typeof bloco !== 'object' || Array.isArray(bloco)) {
      return { error: `Componente ${componente.codigo} sem dados do provedor de Estoque.` }
    }
    const registro = bloco as Record<string, unknown>
    const formato = formatoDoComponente(componente, formatos)
    const querLista =
      formato === 'tabela' ||
      componente.categoria === 'lista_operacional' ||
      componente.categoria === 'lista_acompanhamento'

    if (querLista) {
      if (!Array.isArray(registro.registros)) {
        return { error: `Listagem incompleta para ${componente.codigo}.` }
      }
      const limite = componente.limiteRegistros ?? 10
      resultados.push({
        codigo: componente.codigo,
        tipo: 'lista',
        registros: registro.registros.slice(0, limite).map((item) => {
          if (!item || typeof item !== 'object') return {}
          return item as Record<string, unknown>
        }),
        limiteRegistros: limite,
      })
      continue
    }

    const valor = numeroFinito(registro.valor)
    if (valor == null) {
      return { error: `Indicador incompleto para ${componente.codigo}.` }
    }
    resultados.push({ codigo: componente.codigo, tipo: 'indicador', valor })
  }

  return { componentes: resultados }
}

function mapearSerieGrafico(series: unknown): { id: string; categoria: string; valor: number }[] | null {
  if (!Array.isArray(series)) return null
  const saida: { id: string; categoria: string; valor: number }[] = []
  for (const item of series) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const registro = item as Record<string, unknown>
    const id =
      typeof registro.id === 'string'
        ? registro.id.trim()
        : registro.id == null
          ? ''
          : String(registro.id).trim()
    const categoria = typeof registro.categoria === 'string' ? registro.categoria.trim() : ''
    const valor = numeroFinito(registro.valor)
    if (!id || !categoria || valor == null) return null
    saida.push({ id, categoria, valor })
  }
  return saida
}

export function mapearPayloadWorkflow(
  payload: unknown,
  componentes: readonly DashboardComponente[],
  formatos?: Readonly<Record<string, DashboardFormato>>,
): { componentes: DashboardComponenteResultado[] } | { error: string } {
  if (!payload || typeof payload !== 'object') {
    return { error: 'Resposta inválida do dashboard de Workflow.' }
  }

  const data = payload as Record<string, unknown>
  const blocos =
    data.componentes && typeof data.componentes === 'object' && !Array.isArray(data.componentes)
      ? (data.componentes as Record<string, unknown>)
      : null
  if (!blocos) return { error: 'Indicadores incompletos no dashboard de Workflow.' }

  const resultados: DashboardComponenteResultado[] = []

  for (const componente of componentes) {
    const bloco = blocos[componente.codigo]
    if (!bloco || typeof bloco !== 'object' || Array.isArray(bloco)) {
      return { error: `Componente ${componente.codigo} sem dados do provedor de Workflow.` }
    }
    const registro = bloco as Record<string, unknown>
    if (registro.tipo === 'incompativel') {
      return {
        error:
          typeof registro.error === 'string' && registro.error.trim()
            ? registro.error
            : `Componente ${componente.codigo} incompatível com a segmentação.`,
      }
    }
    const formato = formatoDoComponente(componente, formatos)

    if (formato === 'barras' || formato === 'rosca') {
      const series = mapearSerieGrafico(registro.series)
      const total = numeroFinito(registro.total ?? registro.valor)
      if (!series || total == null) {
        return { error: `Gráfico incompleto para ${componente.codigo}.` }
      }
      resultados.push({
        codigo: componente.codigo,
        tipo: 'grafico',
        valor: numeroFinito(registro.valor) ?? total,
        total,
        unidade: typeof registro.unidade === 'string' ? registro.unidade : componente.unidade,
        series,
      })
      continue
    }

    const querLista =
      formato === 'tabela' ||
      componente.categoria === 'lista_operacional' ||
      componente.categoria === 'lista_acompanhamento'

    if (querLista) {
      if (!Array.isArray(registro.registros)) {
        return { error: `Listagem incompleta para ${componente.codigo}.` }
      }
      const limite = componente.limiteRegistros ?? 10
      resultados.push({
        codigo: componente.codigo,
        tipo: 'lista',
        registros: registro.registros.slice(0, limite).map((item) => {
          if (!item || typeof item !== 'object') return {}
          return item as Record<string, unknown>
        }),
        limiteRegistros: limite,
      })
      continue
    }

    const valor = numeroFinito(registro.valor)
    if (valor == null) {
      return { error: `Indicador incompleto para ${componente.codigo}.` }
    }
    resultados.push({ codigo: componente.codigo, tipo: 'indicador', valor })
  }

  return { componentes: resultados }
}

export function mapearPayloadCompras(
  payload: unknown,
  componentes: readonly DashboardComponente[],
  formatos?: Readonly<Record<string, DashboardFormato>>,
): { componentes: DashboardComponenteResultado[] } | { error: string } {
  if (!payload || typeof payload !== 'object') {
    return { error: 'Resposta inválida do dashboard de Compras.' }
  }

  const data = payload as Record<string, unknown>
  const blocos =
    data.componentes && typeof data.componentes === 'object' && !Array.isArray(data.componentes)
      ? (data.componentes as Record<string, unknown>)
      : null
  if (!blocos) return { error: 'Indicadores incompletos no dashboard de Compras.' }

  const resultados: DashboardComponenteResultado[] = []

  for (const componente of componentes) {
    const bloco = blocos[componente.codigo]
    if (!bloco || typeof bloco !== 'object' || Array.isArray(bloco)) {
      return { error: `Componente ${componente.codigo} sem dados do provedor de Compras.` }
    }
    const registro = bloco as Record<string, unknown>
    if (registro.tipo === 'incompativel') {
      return {
        error:
          typeof registro.error === 'string' && registro.error.trim()
            ? registro.error
            : `Componente ${componente.codigo} incompatível com a segmentação.`,
      }
    }
    const formato = formatoDoComponente(componente, formatos)
    const querLista =
      formato === 'tabela' ||
      componente.categoria === 'lista_operacional' ||
      componente.categoria === 'lista_acompanhamento'

    if (querLista) {
      if (!Array.isArray(registro.registros)) {
        return { error: `Listagem incompleta para ${componente.codigo}.` }
      }
      const limite = componente.limiteRegistros ?? 10
      resultados.push({
        codigo: componente.codigo,
        tipo: 'lista',
        registros: registro.registros.slice(0, limite).map((item) => {
          if (!item || typeof item !== 'object') return {}
          return item as Record<string, unknown>
        }),
        limiteRegistros: limite,
      })
      continue
    }

    const valor = numeroFinito(registro.valor)
    if (valor == null) {
      return { error: `Indicador incompleto para ${componente.codigo}.` }
    }
    resultados.push({ codigo: componente.codigo, tipo: 'indicador', valor })
  }

  return { componentes: resultados }
}

export function mapearPayloadOmni(
  payload: unknown,
  componentes: readonly DashboardComponente[],
  formatos?: Readonly<Record<string, DashboardFormato>>,
): { componentes: DashboardComponenteResultado[] } | { error: string } {
  if (!payload || typeof payload !== 'object') {
    return { error: 'Resposta inválida do dashboard de Omnichannel.' }
  }

  const data = payload as Record<string, unknown>
  const blocos =
    data.componentes && typeof data.componentes === 'object' && !Array.isArray(data.componentes)
      ? (data.componentes as Record<string, unknown>)
      : null
  if (!blocos) return { error: 'Indicadores incompletos no dashboard de Omnichannel.' }

  const resultados: DashboardComponenteResultado[] = []
  const fuso = typeof data.fuso === 'string' ? data.fuso : undefined
  const periodo = typeof data.periodo === 'string' ? data.periodo : undefined
  const inicio = typeof data.inicio === 'string' ? data.inicio : undefined
  const fim = typeof data.fim === 'string' ? data.fim : undefined

  for (const componente of componentes) {
    const bloco = blocos[componente.codigo]
    if (!bloco || typeof bloco !== 'object' || Array.isArray(bloco)) {
      return { error: `Componente ${componente.codigo} sem dados do provedor de Omnichannel.` }
    }
    const registro = bloco as Record<string, unknown>
    if (registro.tipo === 'incompativel') {
      return {
        error:
          typeof registro.error === 'string' && registro.error.trim()
            ? registro.error
            : `Componente ${componente.codigo} incompatível com a segmentação.`,
      }
    }
    const formato = formatoDoComponente(componente, formatos)

    if (formato === 'linhas' || formato === 'barras' || formato === 'rosca') {
      const series = mapearSerieGrafico(registro.series)
      const total = numeroFinito(registro.total ?? registro.valor)
      if (!series || total == null) {
        return { error: `Gráfico incompleto para ${componente.codigo}.` }
      }
      resultados.push({
        codigo: componente.codigo,
        tipo: 'grafico',
        valor: numeroFinito(registro.valor) ?? total,
        total,
        unidade: typeof registro.unidade === 'string' ? registro.unidade : componente.unidade,
        series,
        fuso: typeof registro.fuso === 'string' ? registro.fuso : fuso,
        periodo: typeof registro.periodo === 'string' ? registro.periodo : periodo,
        inicio: typeof registro.inicio === 'string' ? registro.inicio : inicio,
        fim: typeof registro.fim === 'string' ? registro.fim : fim,
      })
      continue
    }

    const querLista =
      formato === 'tabela' ||
      componente.categoria === 'lista_operacional' ||
      componente.categoria === 'lista_acompanhamento'

    if (querLista) {
      if (!Array.isArray(registro.registros)) {
        return { error: `Listagem incompleta para ${componente.codigo}.` }
      }
      const limite = componente.limiteRegistros ?? 10
      resultados.push({
        codigo: componente.codigo,
        tipo: 'lista',
        registros: registro.registros.slice(0, limite).map((item) => {
          if (!item || typeof item !== 'object') return {}
          const linha = { ...(item as Record<string, unknown>) }
          delete linha.last_message
          delete linha.conteudo
          delete linha.mensagem
          delete linha.content
          return linha
        }),
        limiteRegistros: limite,
      })
      continue
    }

    if (registro.sem_amostra === true || registro.valor == null) {
      if (componente.codigo === 'OMN-08') {
        resultados.push({
          codigo: componente.codigo,
          tipo: 'indicador',
          valor: null,
          amostra: 0,
          semAmostra: true,
        })
        continue
      }
      return { error: `Indicador incompleto para ${componente.codigo}.` }
    }

    const valor = numeroFinito(registro.valor)
    if (valor == null) {
      return { error: `Indicador incompleto para ${componente.codigo}.` }
    }
    resultados.push({
      codigo: componente.codigo,
      tipo: 'indicador',
      valor,
      amostra: numeroFinito(registro.amostra) ?? undefined,
    })
  }

  return { componentes: resultados }
}

const KPI_FINANCEIRO_POR_CODIGO: Record<string, string> = {
  'FIN-01': 'total_aberto',
  'FIN-02': 'total_vencido',
  'FIN-03': 'total_a_vencer_7_dias',
  'FIN-04': 'total_recebido_periodo',
  'FIN-05': 'qtd_contas_abertas',
  'FIN-06': 'qtd_contas_vencidas',
  'FIN-07': 'qtd_contas_pagas',
}

function porTipoFinanceiro(
  value: unknown,
): { registros: { tipo: string; saldo_aberto: number }[]; series: { id: string; categoria: string; valor: number }[]; total: number } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const registros: { tipo: string; saldo_aberto: number }[] = []
  const series: { id: string; categoria: string; valor: number }[] = []
  let total = 0
  for (const [tipoBruto, saldoBruto] of Object.entries(value as Record<string, unknown>)) {
    const tipo = tipoBruto.trim()
    const saldo = numeroFinito(saldoBruto)
    if (!tipo || saldo == null) return null
    registros.push({ tipo, saldo_aberto: saldo })
    series.push({ id: tipo, categoria: tipo, valor: saldo })
    total += saldo
  }
  return { registros, series, total }
}

/**
 * Converte o payload de fn_finance_dashboard nos componentes FIN-01–FIN-08.
 * Campo ausente ou inválido é erro — nunca vira zero fictício.
 */
export function mapearPayloadFinanceiro(
  payload: unknown,
  componentes: readonly DashboardComponente[],
  formatos?: Readonly<Record<string, DashboardFormato>>,
): { componentes: DashboardComponenteResultado[] } | { error: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { error: 'Resposta inválida do dashboard financeiro.' }
  }

  const data = payload as Record<string, unknown>
  const resultados: DashboardComponenteResultado[] = []

  for (const componente of componentes) {
    if (componente.codigo === 'FIN-08') {
      const agrupado = porTipoFinanceiro(data.por_tipo)
      if (!agrupado) {
        return { error: 'Indicador incompleto para FIN-08.' }
      }
      const formato = formatoDoComponente(componente, formatos)
      if (formato === 'barras' || formato === 'rosca') {
        resultados.push({
          codigo: componente.codigo,
          tipo: 'grafico',
          valor: agrupado.total,
          total: agrupado.total,
          unidade: 'moeda',
          series: agrupado.series,
        })
        continue
      }
      const limite = componente.limiteRegistros ?? 10
      resultados.push({
        codigo: componente.codigo,
        tipo: 'lista',
        registros: agrupado.registros.slice(0, limite),
        limiteRegistros: limite,
      })
      continue
    }

    const chave = KPI_FINANCEIRO_POR_CODIGO[componente.codigo]
    if (!chave) {
      return { error: `Componente ${componente.codigo} sem mapeamento financeiro.` }
    }
    const valor = numeroFinito(data[chave])
    if (valor == null) {
      return { error: `Indicador incompleto para ${componente.codigo}.` }
    }
    resultados.push({ codigo: componente.codigo, tipo: 'indicador', valor })
  }

  return { componentes: resultados }
}

/**
 * Executa componentes disponíveis, agrupando pelo mesmo provedor.
 * Erro ou falta de autorização permanece erro — nunca vira zero.
 */
export async function executarComponentesDashboard(
  pedido: unknown,
  deps?: {
    executarProvedor?: (
      provedorId: string,
      filtros: DashboardFiltrosExecucao,
      pedido?: DashboardProvedorPedido,
    ) => Promise<DashboardProvedorPayload>
  },
): Promise<DashboardExecucaoResultado> {
  if (!pedido || typeof pedido !== 'object' || Array.isArray(pedido)) {
    return { ok: false, error: 'Pedido de execução inválido.' }
  }

  const bruto = pedido as Record<string, unknown>
  const campoProibido = pedidoContemCampoProibido(bruto)
  if (campoProibido) {
    return { ok: false, error: 'Pedido de execução contém campo não autorizado.' }
  }

  if (!Array.isArray(bruto.codigos) || bruto.codigos.length === 0) {
    return { ok: false, error: 'Informe ao menos um código de componente.' }
  }

  const agrupado = agruparComponentesPorProvedor(bruto.codigos.map((item) => String(item)))
  if (agrupado.error) {
    return { ok: false, error: agrupado.error, codigo: agrupado.codigo }
  }

  const filtrosBrutos =
    bruto.filtros && typeof bruto.filtros === 'object' && !Array.isArray(bruto.filtros)
      ? (bruto.filtros as Record<string, unknown>)
      : {}

  if (
    'familia' in filtrosBrutos ||
    'familia_ids' in filtrosBrutos ||
    'familias' in filtrosBrutos ||
    'familias_modo' in filtrosBrutos ||
    'escopoFamilias' in filtrosBrutos
  ) {
    return { ok: false, error: 'Filtro não suportado pelos componentes atuais.' }
  }

  const filtros: DashboardFiltrosExecucao = {
    periodo: asPeriodo(filtrosBrutos.periodo),
  }

  const formatosBrutos =
    bruto.formatos && typeof bruto.formatos === 'object' && !Array.isArray(bruto.formatos)
      ? (bruto.formatos as Record<string, unknown>)
      : {}
  const formatos: Record<string, DashboardFormato> = {}
  for (const [codigo, formato] of Object.entries(formatosBrutos)) {
    if (
      formato === 'card' ||
      formato === 'tabela' ||
      formato === 'barras' ||
      formato === 'linhas' ||
      formato === 'rosca'
    ) {
      formatos[codigo] = formato
    }
  }

  const resultados: DashboardComponenteResultado[] = []
  const provedoresConsultados: string[] = []

  for (const [provedorId, componentes] of agrupado.grupos) {
    const pedidoProvedor: DashboardProvedorPedido = {
      codigos: componentes.map((item) => item.codigo),
      formatos,
      dashboardId:
        typeof bruto.dashboardId === 'string' && bruto.dashboardId.trim()
          ? bruto.dashboardId.trim()
          : null,
    }
    const executar =
      deps?.executarProvedor ??
      (async (id: string, atuais: DashboardFiltrosExecucao, atualPedido?: DashboardProvedorPedido) => {
        const executor = EXECUTORES[id]
        if (!executor) return { error: 'Provedor de dados não autorizado.' }
        return executor(atuais, atualPedido)
      })

    const resposta = await executar(provedorId, filtros, pedidoProvedor)
    provedoresConsultados.push(provedorId)

    if (resposta.error) {
      return { ok: false, error: resposta.error }
    }
    if (resposta.data == null) {
      return { ok: false, error: 'Provedor não devolveu dados do dashboard.' }
    }

    const mapeado =
      provedorId === 'suprimentos'
        ? mapearPayloadSuprimentos(resposta.data, componentes)
        : provedorId === 'estoque'
          ? mapearPayloadEstoque(resposta.data, componentes, formatos)
          : provedorId === 'compras'
            ? mapearPayloadCompras(resposta.data, componentes, formatos)
            : provedorId === 'workflow'
              ? mapearPayloadWorkflow(resposta.data, componentes, formatos)
              : provedorId === 'omnichannel'
                ? mapearPayloadOmni(resposta.data, componentes, formatos)
                : { error: 'Provedor de dados não autorizado.' }
    if ('error' in mapeado) {
      return { ok: false, error: mapeado.error }
    }
    resultados.push(...mapeado.componentes)
  }

  return { ok: true, componentes: resultados, provedoresConsultados }
}
