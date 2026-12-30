import type { PermissionData } from '../../utils/permissions.ts'

/** Escopo de leitura do componente no cockpit. */
export type DashboardEscopo = 'operacional' | 'gerencial' | 'estrategico'

/** Categoria visual/funcional do componente. */
export type DashboardCategoria =
  | 'indicador'
  | 'grafico'
  | 'lista_operacional'
  | 'lista_acompanhamento'

/** Situação de publicação. Somente `disponivel` pode ser executado. */
export type DashboardSituacao = 'disponivel' | 'revisao' | 'planejado'

/** Formatos de apresentação previstos pelo catálogo. */
export type DashboardFormato = 'card' | 'tabela' | 'barras' | 'linhas' | 'rosca'

/** Unidade do valor devolvido pelo provedor. */
export type DashboardUnidade = 'quantidade' | 'registros' | 'moeda' | 'dias'

/** Formato de exibição do valor. */
export type DashboardFormatoValor = 'inteiro' | 'lista' | 'moeda' | 'decimal'

/** Filtros efetivamente suportados pelos componentes atuais. */
export type DashboardFiltroId = 'periodo'

export type DashboardPeriodo = 'hoje' | 'semana' | 'mes'

export type DashboardPermissao = {
  modulo: string
  acao: string
}

/**
 * Restrições de acesso do componente.
 * Consulta usa addons e permissões das fontes. Administração permanece no gate de admin.
 */
export type DashboardAcesso = {
  rn3Only: boolean
  somenteAdminEmpresa: boolean
  addons: readonly string[]
  permissoes: readonly DashboardPermissao[]
  permissoesAlguma: readonly DashboardPermissao[]
}

export type DashboardNavegacaoParam = {
  nome: string
  origem: 'registro'
}

export type DashboardNavegacaoTipo = 'agregado' | 'registro'

/** Destino previamente registrado. O cliente não envia URL. */
export type DashboardNavegacao = {
  id: string
  caminho: string
  parametros?: readonly DashboardNavegacaoParam[]
  tipo: DashboardNavegacaoTipo
  suporteFamilias: boolean
  suportePeriodo: boolean
  addons: readonly string[]
  permissoes: readonly DashboardPermissao[]
  permissoesAlguma: readonly DashboardPermissao[]
}

export type DashboardMetaDirecao = 'maior_pior' | 'menor_pior'

export type DashboardSinalizacao = 'neutro' | 'verde' | 'amarelo' | 'vermelho'

export type DashboardComponente = {
  codigo: string
  nome: string
  descricao: string
  modulo: string
  escopo: DashboardEscopo
  categoria: DashboardCategoria
  situacao: DashboardSituacao
  formatoPadrao: DashboardFormato
  formatosPermitidos: readonly DashboardFormato[]
  provedorId: string
  unidade: DashboardUnidade
  formatoValor: DashboardFormatoValor
  filtros: readonly DashboardFiltroId[]
  larguraPadrao: number
  suporteMetas: boolean
  suporteAlertas: boolean
  destinoGeral: string | null
  destinoRegistro: string | null
  acesso: DashboardAcesso
  limiteRegistros: number | null
}

export type DashboardProvedorDef = {
  id: string
  nome: string
  acao:
    | 'getSuprimentosDashboard'
    | 'getDashboardEstoqueRelatorios'
    | 'getDashboardComprasRelatorios'
    | 'getDashboardWorkflowRelatorios'
    | 'getDashboardOmniRelatorios'
  rpc:
    | 'est_rpc_dashboard_suprimentos'
    | 'est_rpc_dashboard_estoque'
    | 'com_rpc_dashboard_compras'
    | 'crm_rpc_dashboard_workflow'
    | 'crm_rpc_dashboard_omni'
}

export type DashboardContextoAcesso = PermissionData & {
  addons?: Record<string, boolean> | null
}

/** Disponibilidade comercial do KPI no cadastro de dashboards. */
export type DashboardDisponibilidadeBiblioteca =
  | 'disponivel'
  | 'addon_nao_contratado'
  | 'sem_permissao'

/** Item da biblioteca de KPIs do cadastro. Metadados estáticos, sem execução. */
export type DashboardBibliotecaKpi = {
  codigo: string
  nome: string
  descricao: string
  modulo: string
  formatoPadrao: DashboardFormato
  formatosPermitidos: readonly DashboardFormato[]
  larguraPadrao: number
  suporteMetas: boolean
  disponibilidade: DashboardDisponibilidadeBiblioteca
  motivo: string | null
  addonsNecessarios: readonly string[]
  podeAdicionar: boolean
}

export type DashboardEscopoFamilias = {
  modo: 'todas' | 'selecionadas'
  ids: readonly string[]
}

export type DashboardFiltrosExecucao = {
  periodo?: DashboardPeriodo
  escopoFamilias?: DashboardEscopoFamilias
}

export type DashboardPedidoExecucao = {
  codigos: readonly string[]
  filtros?: DashboardFiltrosExecucao
  formatos?: Readonly<Record<string, DashboardFormato>>
}

export type DashboardIndicadorResultado = {
  codigo: string
  tipo: 'indicador'
  valor: number | null
  amostra?: number
  semAmostra?: boolean
}

export type DashboardListaResultado = {
  codigo: string
  tipo: 'lista'
  registros: readonly Record<string, unknown>[]
  limiteRegistros: number
}

export type DashboardSerieGrafico = {
  id: string
  categoria: string
  valor: number
}

export type DashboardGraficoResultado = {
  codigo: string
  tipo: 'grafico'
  valor: number
  total: number
  unidade: string
  series: readonly DashboardSerieGrafico[]
  fuso?: string
  periodo?: string
  inicio?: string
  fim?: string
}

export type DashboardComponenteResultado =
  | DashboardIndicadorResultado
  | DashboardListaResultado
  | DashboardGraficoResultado

export type DashboardExecucaoOk = {
  ok: true
  componentes: DashboardComponenteResultado[]
  provedoresConsultados: readonly string[]
}

export type DashboardExecucaoErro = {
  ok: false
  error: string
  codigo?: string
}

export type DashboardExecucaoResultado = DashboardExecucaoOk | DashboardExecucaoErro

export type DashboardProvedorPayload = {
  data?: unknown
  error?: string
}

export type DashboardProvedorPedido = {
  codigos: readonly string[]
  formatos?: Readonly<Record<string, DashboardFormato>>
  dashboardId?: string | null
}

export type DashboardProvedorExecutor = (
  filtros: DashboardFiltrosExecucao,
  pedido?: DashboardProvedorPedido,
) => Promise<DashboardProvedorPayload>
