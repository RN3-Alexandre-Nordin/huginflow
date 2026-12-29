import { hasPermission } from '../../utils/permissions.ts'
import type {
  DashboardAcesso,
  DashboardComponente,
  DashboardContextoAcesso,
  DashboardFiltroId,
  DashboardFormato,
  DashboardNavegacao,
  DashboardSituacao,
} from './types.ts'

export const DASHBOARD_FORMATOS: readonly DashboardFormato[] = [
  'card',
  'tabela',
  'barras',
  'linhas',
  'rosca',
]

export const DASHBOARD_CODIGOS_SUPRIMENTOS = [
  'EST-01',
  'EST-02',
  'EST-03',
  'EST-04',
  'EST-05',
  'COM-01',
  'COM-02',
  'COM-03',
  'COM-04',
] as const

export type DashboardCodigoSuprimentos = (typeof DASHBOARD_CODIGOS_SUPRIMENTOS)[number]

export const DASHBOARD_CODIGOS_ESTOQUE = [
  'EST-06',
  'EST-07',
  'EST-08',
  'EST-09',
  'EST-10',
  'EST-11',
  'EST-12',
  'EST-13',
  'EST-14',
  'EST-15',
] as const

export type DashboardCodigoEstoque = (typeof DASHBOARD_CODIGOS_ESTOQUE)[number]

export const DASHBOARD_CODIGOS_COMPRAS = [
  'COM-05',
  'COM-06',
  'COM-07',
  'COM-08',
  'COM-09',
  'COM-10',
  'COM-11',
  'COM-12',
  'COM-13',
  'COM-14',
  'COM-15',
  'COM-16',
] as const

export type DashboardCodigoCompras = (typeof DASHBOARD_CODIGOS_COMPRAS)[number]

export const DASHBOARD_CODIGOS_WORKFLOW = [
  'WF-01',
  'WF-02',
  'WF-03',
  'WF-04',
  'WF-05',
  'WF-06',
  'WF-07',
  'WF-08',
  'WF-09',
  'WF-10',
  'WF-11',
] as const

export type DashboardCodigoWorkflow = (typeof DASHBOARD_CODIGOS_WORKFLOW)[number]

export const DASHBOARD_CODIGOS_OMNI = [
  'OMN-01',
  'OMN-02',
  'OMN-03',
  'OMN-04',
  'OMN-05',
  'OMN-06',
  'OMN-07',
  'OMN-08',
  'OMN-10',
  'OMN-11',
] as const

export type DashboardCodigoOmni = (typeof DASHBOARD_CODIGOS_OMNI)[number]

export const DASHBOARD_CODIGOS_FINANCEIRO = [
  'FIN-01',
  'FIN-02',
  'FIN-03',
  'FIN-04',
  'FIN-05',
  'FIN-06',
  'FIN-07',
  'FIN-08',
] as const

export type DashboardCodigoFinanceiro = (typeof DASHBOARD_CODIGOS_FINANCEIRO)[number]

export const DASHBOARD_CODIGOS_CATALOGO = [
  ...DASHBOARD_CODIGOS_SUPRIMENTOS,
  ...DASHBOARD_CODIGOS_ESTOQUE,
  ...DASHBOARD_CODIGOS_COMPRAS,
  ...DASHBOARD_CODIGOS_WORKFLOW,
  ...DASHBOARD_CODIGOS_OMNI,
] as const

const ACESSO_CONSULTA = {
  rn3Only: false,
  somenteAdminEmpresa: false,
} as const

const ACESSO_REQUISICOES_KPI: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['estoque'],
  permissoes: [],
  permissoesAlguma: [
    { modulo: 'estoque_requisicoes', acao: 'view' },
    { modulo: 'estoque', acao: 'view' },
  ],
}

const ACESSO_ESTOQUE_MINIMO: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['estoque'],
  permissoes: [
    { modulo: 'estoque', acao: 'view' },
    { modulo: 'skus', acao: 'view' },
  ],
  permissoesAlguma: [],
}

const ACESSO_PEDIDOS_KPI: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['compras'],
  permissoes: [
    { modulo: 'compras_pedidos', acao: 'view' },
    { modulo: 'leads', acao: 'view' },
  ],
  permissoesAlguma: [],
}

const ACESSO_NECESSIDADE_KPI: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['compras', 'estoque'],
  permissoes: [
    { modulo: 'compras_relatorios', acao: 'view' },
    { modulo: 'skus', acao: 'view' },
    { modulo: 'estoque', acao: 'view' },
    { modulo: 'compras_pedidos', acao: 'view' },
    { modulo: 'leads', acao: 'view' },
  ],
  permissoesAlguma: [
    { modulo: 'compras', acao: 'view' },
    { modulo: 'compras_config', acao: 'view' },
    { modulo: 'compras_notas', acao: 'view' },
  ],
}

const ACESSO_REQUISICOES = {
  addons: ['estoque'] as const,
  permissoes: [] as const,
  permissoesAlguma: [
    { modulo: 'estoque_requisicoes', acao: 'view' },
    { modulo: 'estoque', acao: 'view' },
  ] as const,
}

const ACESSO_PEDIDOS = {
  addons: ['compras'] as const,
  permissoes: [{ modulo: 'compras_pedidos', acao: 'view' }] as const,
  permissoesAlguma: [] as const,
}

const ACESSO_ESTOQUE_RELATORIOS: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['estoque'],
  permissoes: [{ modulo: 'skus', acao: 'view' }],
  permissoesAlguma: [
    { modulo: 'estoque_relatorios', acao: 'view' },
    { modulo: 'estoque', acao: 'view' },
  ],
}

const ACESSO_RELATORIO_ESTOQUE = {
  addons: ['estoque'] as const,
  permissoes: [] as const,
  permissoesAlguma: [
    { modulo: 'estoque_relatorios', acao: 'view' },
    { modulo: 'estoque', acao: 'view' },
  ] as const,
}

const ACESSO_COMPRAS_RELATORIOS: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['compras'],
  permissoes: [{ modulo: 'compras_relatorios', acao: 'view' }],
  permissoesAlguma: [],
}

const ACESSO_COMPRAS_NECESSIDADE: DashboardAcesso = {
  ...ACESSO_NECESSIDADE_KPI,
}

const ACESSO_COMPRAS_SERIES: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['compras', 'estoque'],
  permissoes: [
    { modulo: 'compras_relatorios', acao: 'view' },
    { modulo: 'skus', acao: 'view' },
  ],
  permissoesAlguma: [],
}

const ACESSO_COMPRAS_CAIXA: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['compras'],
  permissoes: [{ modulo: 'compras_relatorios', acao: 'view' }],
  permissoesAlguma: [
    { modulo: 'compras_pedidos', acao: 'view' },
    { modulo: 'compras_conferencia', acao: 'view' },
  ],
}

const ACESSO_COMPRAS_RECEBIMENTO: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['compras'],
  permissoes: [
    { modulo: 'compras_relatorios', acao: 'view' },
    { modulo: 'compras_pedidos', acao: 'view' },
  ],
  permissoesAlguma: [],
}

const ACESSO_RELATORIO_COMPRAS = {
  addons: ['compras'] as const,
  permissoes: [{ modulo: 'compras_relatorios', acao: 'view' }] as const,
  permissoesAlguma: [] as const,
}

const ACESSO_CAIXA = {
  addons: ['compras'] as const,
  permissoes: [] as const,
  permissoesAlguma: [
    { modulo: 'compras_pedidos', acao: 'view' },
    { modulo: 'compras_conferencia', acao: 'view' },
  ] as const,
}

const ACESSO_WORKFLOW: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['workflow'],
  permissoes: [{ modulo: 'relatorios', acao: 'view' }],
  permissoesAlguma: [],
}

const ACESSO_RELATORIO_WORKFLOW = {
  addons: ['workflow'] as const,
  permissoes: [{ modulo: 'relatorios', acao: 'view' }] as const,
  permissoesAlguma: [] as const,
}

const ACESSO_FUNIL_WORKFLOW = {
  addons: ['workflow'] as const,
  permissoes: [{ modulo: 'funis', acao: 'view' }] as const,
  permissoesAlguma: [] as const,
}

const ACESSO_OMNI: DashboardAcesso = {
  ...ACESSO_CONSULTA,
  addons: ['omni'],
  permissoes: [{ modulo: 'relatorios', acao: 'view' }],
  permissoesAlguma: [],
}

const ACESSO_RELATORIO_OMNI = {
  addons: ['omni'] as const,
  permissoes: [{ modulo: 'relatorios', acao: 'view' }] as const,
  permissoesAlguma: [] as const,
}

const ACESSO_CHAT_OMNI = {
  addons: ['omni'] as const,
  permissoes: [{ modulo: 'omni_chat', acao: 'view' }] as const,
  permissoesAlguma: [] as const,
}

const ACESSO_FINANCEIRO_RN3: DashboardAcesso = {
  rn3Only: true,
  somenteAdminEmpresa: false,
  addons: [],
  permissoes: [],
  permissoesAlguma: [],
}

/** Destinos já usados no dashboard de Suprimentos. Sem URL arbitrária. */
export const DASHBOARD_NAVEGACOES: readonly DashboardNavegacao[] = [
  {
    id: 'estoque.requisicoes.em_separacao',
    caminho: '/cockpit/estoque/requisicoes?status=em_separacao',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_REQUISICOES,
  },
  {
    id: 'estoque.requisicoes.atendida_parcial',
    caminho: '/cockpit/estoque/requisicoes?status=atendida_parcial',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_REQUISICOES,
  },
  {
    id: 'compras.pedidos.lista',
    caminho: '/cockpit/compras/pedidos',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_PEDIDOS,
  },
  {
    id: 'compras.pedidos.detalhe',
    caminho: '/cockpit/compras/pedidos/:pedido_id',
    parametros: [{ nome: 'pedido_id', origem: 'registro' }],
    tipo: 'registro',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_PEDIDOS,
  },
  {
    id: 'estoque.relatorios.valor_estoque',
    caminho: '/cockpit/estoque/relatorios/valor-estoque',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'estoque.relatorios.consumo_doh',
    caminho: '/cockpit/estoque/relatorios/consumo-doh',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'estoque.relatorios.sem_movimento',
    caminho: '/cockpit/estoque/relatorios/estoque-sem-movimento',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'estoque.relatorios.poder_terceiros',
    caminho: '/cockpit/estoque/relatorios/poder-terceiros',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'estoque.relatorios.lead_time',
    caminho: '/cockpit/estoque/relatorios/lead-time-req',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'estoque.relatorios.ajustes',
    caminho: '/cockpit/estoque/relatorios/ajustes-shrinkage',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'estoque.relatorios.validade_lotes',
    caminho: '/cockpit/estoque/relatorios/validade-lotes',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'estoque.relatorios.fill_rate',
    caminho: '/cockpit/estoque/relatorios/fill-rate-requisicoes',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_ESTOQUE,
  },
  {
    id: 'compras.relatorios.compras_por_tipo',
    caminho: '/cockpit/compras/relatorios/compras-por-tipo',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.quem_liberou',
    caminho: '/cockpit/compras/relatorios/quem-liberou',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.divergencias',
    caminho: '/cockpit/compras/relatorios/divergencias',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.divergencias_caixa',
    caminho: '/cockpit/compras/relatorios/divergencias-caixa',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.preco_divergente',
    caminho: '/cockpit/compras/relatorios/preco-divergente',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.devolucoes',
    caminho: '/cockpit/compras/relatorios/devolucoes',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.custo_ultima_compra',
    caminho: '/cockpit/compras/relatorios/custo-ultima-compra',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.pre_titulos_parados',
    caminho: '/cockpit/compras/relatorios/pre-titulos-parados',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.onde_esta_serie',
    caminho: '/cockpit/compras/relatorios/onde-esta-serie',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.relatorios.necessidade_compras',
    caminho: '/cockpit/compras/relatorios/necessidade-compras',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_COMPRAS,
  },
  {
    id: 'compras.caixas.detalhe',
    caminho: '/cockpit/compras/pedidos/:pedido_id/caixas/:caixa_id',
    parametros: [
      { nome: 'pedido_id', origem: 'registro' },
      { nome: 'caixa_id', origem: 'registro' },
    ],
    tipo: 'registro',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_CAIXA,
  },
  {
    id: 'workflow.relatorios.carteira',
    caminho: '/cockpit/relatorios/wf-carteira',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_WORKFLOW,
  },
  {
    id: 'workflow.relatorios.receita',
    caminho: '/cockpit/relatorios/wf-receita',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_WORKFLOW,
  },
  {
    id: 'workflow.relatorios.velocidade',
    caminho: '/cockpit/relatorios/wf-velocidade',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_WORKFLOW,
  },
  {
    id: 'workflow.relatorios.conversao',
    caminho: '/cockpit/relatorios/wf-conversao-etapas',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_WORKFLOW,
  },
  {
    id: 'workflow.relatorios.forecast',
    caminho: '/cockpit/relatorios/wf-forecast',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_WORKFLOW,
  },
  {
    id: 'workflow.relatorios.gargalos',
    caminho: '/cockpit/relatorios/wf-gargalos',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_WORKFLOW,
  },
  {
    id: 'workflow.relatorios.produtividade',
    caminho: '/cockpit/relatorios/wf-produtividade',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_WORKFLOW,
  },
  {
    id: 'workflow.funis.detalhe',
    caminho: '/cockpit/crm/funis/:pipeline_id',
    parametros: [{ nome: 'pipeline_id', origem: 'registro' }],
    tipo: 'registro',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_FUNIL_WORKFLOW,
  },
  {
    id: 'omni.relatorios.fila',
    caminho: '/cockpit/relatorios/omni-fila',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_OMNI,
  },
  {
    id: 'omni.relatorios.volume',
    caminho: '/cockpit/relatorios/omni-volume',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_OMNI,
  },
  {
    id: 'omni.relatorios.sla',
    caminho: '/cockpit/relatorios/omni-sla',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_OMNI,
  },
  {
    id: 'omni.relatorios.heatmap',
    caminho: '/cockpit/relatorios/omni-heatmap',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_OMNI,
  },
  {
    id: 'omni.relatorios.por_canal',
    caminho: '/cockpit/relatorios/omni-por-canal',
    tipo: 'agregado',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_RELATORIO_OMNI,
  },
  {
    id: 'omni.chat.sessao',
    caminho: '/cockpit/crm/chat?sessao=:sessao_id',
    parametros: [{ nome: 'sessao_id', origem: 'registro' }],
    tipo: 'registro',
    suporteFamilias: false,
    suportePeriodo: false,
    ...ACESSO_CHAT_OMNI,
  },
]

const NAVEGACAO_POR_ID = new Map(DASHBOARD_NAVEGACOES.map((item) => [item.id, item]))

const PEDIDO_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function componenteSuprimentos(
  partial: Omit<
    DashboardComponente,
    | 'modulo'
    | 'situacao'
    | 'provedorId'
    | 'suporteMetas'
    | 'suporteAlertas'
    | 'acesso'
    | 'destinoGeral'
    | 'destinoRegistro'
  > &
    Partial<
      Pick<DashboardComponente, 'modulo' | 'destinoGeral' | 'destinoRegistro' | 'filtros' | 'acesso'>
    >,
): DashboardComponente {
  return {
    situacao: 'disponivel',
    provedorId: 'suprimentos',
    suporteMetas: partial.categoria !== 'lista_operacional' && partial.categoria !== 'lista_acompanhamento',
    suporteAlertas: false,
    destinoGeral: partial.destinoGeral ?? null,
    destinoRegistro: partial.destinoRegistro ?? null,
    acesso: partial.acesso ?? ACESSO_REQUISICOES_KPI,
    modulo: partial.modulo ?? (partial.codigo.startsWith('COM-') ? 'compras' : 'estoque'),
    ...partial,
  }
}

function componenteEstoque(
  partial: Omit<
    DashboardComponente,
    | 'modulo'
    | 'situacao'
    | 'provedorId'
    | 'suporteMetas'
    | 'suporteAlertas'
    | 'acesso'
    | 'destinoGeral'
    | 'destinoRegistro'
  > &
    Partial<Pick<DashboardComponente, 'destinoGeral' | 'destinoRegistro' | 'filtros'>>,
): DashboardComponente {
  const listagem =
    partial.categoria === 'lista_operacional' || partial.categoria === 'lista_acompanhamento'
  return {
    situacao: 'disponivel',
    provedorId: 'estoque',
    suporteMetas: !listagem,
    suporteAlertas: false,
    destinoGeral: partial.destinoGeral ?? null,
    destinoRegistro: partial.destinoRegistro ?? null,
    acesso: ACESSO_ESTOQUE_RELATORIOS,
    modulo: 'estoque',
    ...partial,
  }
}

function componenteCompras(
  partial: Omit<
    DashboardComponente,
    | 'modulo'
    | 'situacao'
    | 'provedorId'
    | 'suporteMetas'
    | 'suporteAlertas'
    | 'acesso'
    | 'destinoGeral'
    | 'destinoRegistro'
  > &
    Partial<
      Pick<DashboardComponente, 'destinoGeral' | 'destinoRegistro' | 'filtros' | 'acesso'>
    >,
): DashboardComponente {
  const listagem =
    partial.categoria === 'lista_operacional' || partial.categoria === 'lista_acompanhamento'
  return {
    situacao: 'disponivel',
    provedorId: 'compras',
    suporteMetas: !listagem,
    suporteAlertas: false,
    destinoGeral: partial.destinoGeral ?? null,
    destinoRegistro: partial.destinoRegistro ?? null,
    acesso: partial.acesso ?? ACESSO_COMPRAS_RELATORIOS,
    modulo: 'compras',
    ...partial,
  }
}

function componenteOmni(
  partial: Omit<
    DashboardComponente,
    | 'modulo'
    | 'situacao'
    | 'provedorId'
    | 'suporteMetas'
    | 'suporteAlertas'
    | 'acesso'
    | 'destinoGeral'
    | 'destinoRegistro'
  > &
    Partial<Pick<DashboardComponente, 'destinoGeral' | 'destinoRegistro' | 'filtros'>>,
): DashboardComponente {
  const listagem =
    partial.categoria === 'lista_operacional' || partial.categoria === 'lista_acompanhamento'
  return {
    situacao: 'disponivel',
    provedorId: 'omnichannel',
    suporteMetas: !listagem,
    suporteAlertas: false,
    destinoGeral: partial.destinoGeral ?? null,
    destinoRegistro: partial.destinoRegistro ?? null,
    acesso: ACESSO_OMNI,
    modulo: 'omni',
    ...partial,
  }
}

function componenteFinanceiro(
  partial: Omit<
    DashboardComponente,
    | 'modulo'
    | 'situacao'
    | 'provedorId'
    | 'suporteMetas'
    | 'suporteAlertas'
    | 'acesso'
    | 'destinoGeral'
    | 'destinoRegistro'
  > &
    Partial<Pick<DashboardComponente, 'destinoGeral' | 'destinoRegistro' | 'filtros'>>,
): DashboardComponente {
  const listagem =
    partial.categoria === 'lista_operacional' || partial.categoria === 'lista_acompanhamento'
  return {
    situacao: 'disponivel',
    provedorId: 'financeiro',
    suporteMetas: !listagem,
    suporteAlertas: false,
    destinoGeral: partial.destinoGeral ?? null,
    destinoRegistro: partial.destinoRegistro ?? null,
    acesso: ACESSO_FINANCEIRO_RN3,
    modulo: 'financeiro',
    ...partial,
  }
}

function componenteWorkflow(
  partial: Omit<
    DashboardComponente,
    | 'modulo'
    | 'situacao'
    | 'provedorId'
    | 'suporteMetas'
    | 'suporteAlertas'
    | 'acesso'
    | 'destinoGeral'
    | 'destinoRegistro'
  > &
    Partial<Pick<DashboardComponente, 'destinoGeral' | 'destinoRegistro' | 'filtros'>>,
): DashboardComponente {
  const listagem =
    partial.categoria === 'lista_operacional' || partial.categoria === 'lista_acompanhamento'
  return {
    situacao: 'disponivel',
    provedorId: 'workflow',
    suporteMetas: !listagem,
    suporteAlertas: false,
    destinoGeral: partial.destinoGeral ?? null,
    destinoRegistro: partial.destinoRegistro ?? null,
    acesso: ACESSO_WORKFLOW,
    modulo: 'workflow',
    ...partial,
  }
}

/**
 * Catálogo dos dashboards configuráveis: P05 (Suprimentos), P10-A (Estoque), P10-B (Compras), P11 (Workflow) e P12 (Omnichannel).
 * Metadados estáticos — nenhuma consulta ao banco.
 */
export const DASHBOARD_CATALOGO: readonly DashboardComponente[] = [
  componenteSuprimentos({
    codigo: 'EST-01',
    nome: 'Requisições aguardando separação',
    descricao: 'Aprovadas ou parciais com pendência de atendimento.',
    modulo: 'estoque',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'EST-02',
    nome: 'Requisições em separação',
    descricao: 'Requisições com status em separação.',
    modulo: 'estoque',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'estoque.requisicoes.em_separacao',
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'EST-03',
    nome: 'Requisições atendidas parcialmente',
    descricao: 'Subconjunto das aguardando separação com atendimento parcial.',
    modulo: 'estoque',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'estoque.requisicoes.atendida_parcial',
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'EST-04',
    nome: 'Requisições finalizadas',
    descricao: 'Finalizadas no período pela última baixa efetiva de estoque.',
    modulo: 'estoque',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 3,
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'EST-05',
    acesso: ACESSO_ESTOQUE_MINIMO,
    nome: 'SKUs abaixo do estoque mínimo',
    descricao: 'Saldo próprio consolidado inferior ao estoque mínimo.',
    modulo: 'estoque',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 6,
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'COM-01',
    acesso: ACESSO_PEDIDOS_KPI,
    nome: 'Pedidos em aberto',
    descricao: 'Aprovados ou recebidos parcialmente com pendência.',
    modulo: 'compras',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 6,
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'COM-02',
    acesso: ACESSO_PEDIDOS_KPI,
    nome: 'Pedidos atrasados',
    descricao: 'Pedidos em aberto com previsão anterior a hoje.',
    modulo: 'compras',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 6,
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'COM-03',
    acesso: ACESSO_NECESSIDADE_KPI,
    nome: 'SKUs a comprar hoje',
    descricao: 'Critério Comprar do resumo da Necessidade de Compras.',
    modulo: 'compras',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 6,
    limiteRegistros: null,
  }),
  componenteSuprimentos({
    codigo: 'COM-04',
    acesso: ACESSO_PEDIDOS_KPI,
    nome: 'Listagem de próximas entregas',
    descricao: 'Próximos pedidos em aberto com recebimento pendente.',
    modulo: 'compras',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'compras.pedidos.lista',
    destinoRegistro: 'compras.pedidos.detalhe',
    limiteRegistros: 10,
  }),
  componenteEstoque({
    codigo: 'EST-06',
    nome: 'Valor do estoque',
    descricao:
      'Posição atual ao custo cadastrado (saldo × preço de custo), somente itens com saldo. Não é valor contábil.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'estoque.relatorios.valor_estoque',
    limiteRegistros: null,
  }),
  componenteEstoque({
    codigo: 'EST-07',
    nome: 'Consumo por SKU',
    descricao:
      'Saídas no período por SKU, na unidade de estoque de cada item. Não soma quantidades de unidades distintas.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'estoque.relatorios.consumo_doh',
    limiteRegistros: 10,
  }),
  componenteEstoque({
    codigo: 'EST-08',
    nome: 'Dias de cobertura (DOH)',
    descricao:
      'Dias de cobertura por SKU no período: saldo ÷ consumo médio diário. Mesma fonte do consumo por SKU.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'estoque.relatorios.consumo_doh',
    limiteRegistros: 10,
  }),
  componenteEstoque({
    codigo: 'EST-09',
    nome: 'Estoque sem saída',
    descricao: 'Saldo positivo sem saída há 60 dias ou mais, valorizado ao custo cadastrado.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'estoque.relatorios.sem_movimento',
    limiteRegistros: 10,
  }),
  componenteEstoque({
    codigo: 'EST-10',
    nome: 'Valor do estoque em poder de terceiros',
    descricao:
      'Estoque próprio em poder de terceiros, valorizado ao custo cadastrado. Card usa o total; tabela lista até 10 linhas.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 6,
    destinoGeral: 'estoque.relatorios.poder_terceiros',
    limiteRegistros: null,
  }),
  componenteEstoque({
    codigo: 'EST-11',
    nome: 'Tempo médio até aprovação',
    descricao:
      'Média de horas da criação até a aprovação no período. Requisições sem aprovação ficam de fora da média.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 3,
    destinoGeral: 'estoque.relatorios.lead_time',
    limiteRegistros: null,
  }),
  componenteEstoque({
    codigo: 'EST-12',
    nome: 'Tempo médio até primeira baixa',
    descricao:
      'Média de horas da criação até a primeira baixa no período. Requisições sem baixa ficam de fora da média.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 3,
    destinoGeral: 'estoque.relatorios.lead_time',
    limiteRegistros: null,
  }),
  componenteEstoque({
    codigo: 'EST-13',
    nome: 'Valor dos ajustes de estoque',
    descricao:
      'Valor movimentado em ajustes no período (quantidade × custo cadastrado), não a perda líquida. Card usa o total; tabela lista até 10 linhas.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 6,
    destinoGeral: 'estoque.relatorios.ajustes',
    limiteRegistros: null,
  }),
  componenteEstoque({
    codigo: 'EST-14',
    nome: 'Lotes vencidos e a vencer',
    descricao: 'Saldos de lote vencidos ou a vencer em 30 dias, com quantidade na unidade do SKU.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'estoque.relatorios.validade_lotes',
    limiteRegistros: 10,
  }),
  componenteEstoque({
    codigo: 'EST-15',
    nome: 'Fill rate por SKU/requisição',
    descricao:
      'Fill rate de cada item de requisição no período. Não usa o fill rate global do relatório legado.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'estoque.relatorios.fill_rate',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-05',
    nome: 'Valor e número de pedidos por tipo',
    descricao:
      'Valor dos pedidos no período, agrupado por tipo. Não representa gasto realizado.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.compras_por_tipo',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-06',
    nome: 'Aprovações e recusas de compras',
    descricao: 'Decisões de alçada no período. Conta decisões, não necessariamente pedidos distintos.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.quem_liberou',
    destinoRegistro: 'compras.pedidos.detalhe',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-07',
    nome: 'Divergências de recebimento',
    descricao: 'Quantidade recebida diferente da quantidade do pedido, na unidade do item.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.divergencias',
    destinoRegistro: 'compras.pedidos.detalhe',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-08',
    nome: 'Divergências por caixa',
    descricao:
      'Divergências do fechamento efetivado da conferência por caixa. Disponível somente no modelo Atlas.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.divergencias_caixa',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-09',
    nome: 'Divergências de preço',
    descricao: 'Preço da nota diferente do preço do pedido.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.preco_divergente',
    destinoRegistro: 'compras.pedidos.detalhe',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-10',
    nome: 'Devoluções ao fornecedor',
    descricao: 'Itens devolvidos ao fornecedor, com quantidade na unidade do item.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.devolucoes',
    destinoRegistro: 'compras.pedidos.detalhe',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-11',
    nome: 'Custo da última compra',
    descricao: 'Item mais frete rateado da última nota confirmada.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.custo_ultima_compra',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-12',
    nome: 'Pré-títulos parados',
    descricao:
      'Notas confirmadas que ainda aguardam o contas a pagar. Não representa contas a pagar efetivas.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 6,
    destinoGeral: 'compras.relatorios.pre_titulos_parados',
    destinoRegistro: 'compras.pedidos.detalhe',
    limiteRegistros: null,
  }),
  componenteCompras({
    codigo: 'COM-13',
    acesso: ACESSO_COMPRAS_SERIES,
    nome: 'Localização das séries',
    descricao: 'Cada peça em estoque ou em terceiro.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.onde_esta_serie',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-14',
    nome: 'Necessidade de reposição por SKU',
    descricao:
      'SKUs das classes ABC configuradas com quantidade sugerida positiva, no critério vigente da Necessidade de Compras.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'compras.relatorios.necessidade_compras',
    limiteRegistros: 10,
    acesso: ACESSO_COMPRAS_NECESSIDADE,
  }),
  componenteCompras({
    codigo: 'COM-15',
    acesso: ACESSO_COMPRAS_CAIXA,
    nome: 'Conferência de caixas',
    descricao:
      'Progresso da conferência por caixa. Item só conta como conferido quando a quantidade prevista é conhecida.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoRegistro: 'compras.caixas.detalhe',
    limiteRegistros: 10,
  }),
  componenteCompras({
    codigo: 'COM-16',
    acesso: ACESSO_COMPRAS_RECEBIMENTO,
    nome: 'Progresso de recebimento',
    descricao:
      'Posição de recebimento por pedido e unidade, com quantidade líquida após reversões e recebimentos parciais.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'compras.pedidos.lista',
    destinoRegistro: 'compras.pedidos.detalhe',
    limiteRegistros: 10,
  }),
  componenteWorkflow({
    codigo: 'WF-01',
    nome: 'Cards ativos',
    descricao: 'Cards ainda não finalizados. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'barras', 'rosca'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'workflow.relatorios.carteira',
    limiteRegistros: null,
  }),
  componenteWorkflow({
    codigo: 'WF-02',
    nome: 'Cards atrasados',
    descricao:
      'Cards ativos com prazo anterior a hoje. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'workflow.relatorios.carteira',
    destinoRegistro: 'workflow.funis.detalhe',
    limiteRegistros: null,
  }),
  componenteWorkflow({
    codigo: 'WF-03',
    nome: 'Valor da carteira aberta',
    descricao:
      'Soma do valor dos cards ativos. Não representa faturamento. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'barras'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'workflow.relatorios.carteira',
    limiteRegistros: null,
  }),
  componenteWorkflow({
    codigo: 'WF-04',
    nome: 'Cards finalizados',
    descricao:
      'Cards finalizados no período. Não representam necessariamente vendas ganhas. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'barras'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 3,
    destinoGeral: 'workflow.relatorios.receita',
    limiteRegistros: null,
  }),
  componenteWorkflow({
    codigo: 'WF-05',
    nome: 'Valor dos cards finalizados',
    descricao:
      'Soma do valor dos cards finalizados no período. Não representa faturamento. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'barras'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: ['periodo'],
    larguraPadrao: 3,
    destinoGeral: 'workflow.relatorios.receita',
    limiteRegistros: null,
  }),
  componenteWorkflow({
    codigo: 'WF-06',
    nome: 'Valor médio por card finalizado',
    descricao:
      'Média do valor dos cards finalizados no período, calculada no conjunto completo. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: ['periodo'],
    larguraPadrao: 3,
    destinoGeral: 'workflow.relatorios.receita',
    destinoRegistro: 'workflow.funis.detalhe',
    limiteRegistros: null,
  }),
  componenteWorkflow({
    codigo: 'WF-07',
    nome: 'Tempo de ciclo dos cards',
    descricao:
      'Dias médios e mediana da criação até a finalização no período. Identifica fallback legado de data. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'workflow.relatorios.velocidade',
    destinoRegistro: 'workflow.funis.detalhe',
    limiteRegistros: 10,
  }),
  componenteWorkflow({
    codigo: 'WF-08',
    nome: 'Movimentações entre etapas',
    descricao:
      'Volume de movimentações entre etapas no período. Não representa taxa de conversão. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela', 'barras'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'workflow.relatorios.conversao',
    destinoRegistro: 'workflow.funis.detalhe',
    limiteRegistros: 10,
  }),
  componenteWorkflow({
    codigo: 'WF-09',
    nome: 'Forecast ponderado',
    descricao:
      'Estimativa ponderada da carteira aberta pela probabilidade da etapa. Não é receita garantida. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'estrategico',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'workflow.relatorios.forecast',
    destinoRegistro: 'workflow.funis.detalhe',
    limiteRegistros: null,
  }),
  componenteWorkflow({
    codigo: 'WF-10',
    nome: 'Gargalos do funil',
    descricao:
      'Etapas com pelo menos 3 cards ativos. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'operacional',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela', 'barras'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    destinoGeral: 'workflow.relatorios.gargalos',
    destinoRegistro: 'workflow.funis.detalhe',
    limiteRegistros: 10,
  }),
  componenteWorkflow({
    codigo: 'WF-11',
    nome: 'Produtividade por responsável',
    descricao:
      'Movimentações e cards finalizados no período, agrupados pelo identificador do responsável. Famílias de SKU não se aplicam ao Workflow.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'workflow.relatorios.produtividade',
    limiteRegistros: 10,
  }),
  componenteOmni({
    codigo: 'OMN-01',
    nome: 'Conversas abertas',
    descricao:
      'Conversas ainda não encerradas. Card e tabela usam a mesma população. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'omni.relatorios.fila',
    destinoRegistro: 'omni.chat.sessao',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-02',
    nome: 'Conversas não atribuídas',
    descricao:
      'Atendimento humano sem responsável. Card e tabela usam a mesma população. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'omni.relatorios.fila',
    destinoRegistro: 'omni.chat.sessao',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-03',
    nome: 'Conversas em IA',
    descricao:
      'Conversas abertas em atendimento pela IA. Card e tabela usam a mesma população. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'omni.relatorios.fila',
    destinoRegistro: 'omni.chat.sessao',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-04',
    nome: 'Conversas em atendimento humano',
    descricao:
      'Conversas abertas em atendimento humano. Card e tabela usam a mesma população. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'tabela'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 3,
    destinoGeral: 'omni.relatorios.fila',
    destinoRegistro: 'omni.chat.sessao',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-05',
    nome: 'Novas conversas por período',
    descricao:
      'Conversas abertas no período, em quantidade e série diária. Unidade: conversas. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'linhas'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 6,
    destinoGeral: 'omni.relatorios.volume',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-06',
    nome: 'Mensagens recebidas',
    descricao:
      'Mensagens inbound no período, em quantidade e série diária. Unidade: mensagens. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'linhas'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 6,
    destinoGeral: 'omni.relatorios.volume',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-07',
    nome: 'Conversas encerradas no período',
    descricao:
      'Encerramentos pela data de fechamento, não pela abertura. Identifica fallback legado quando closed_at está ausente. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card', 'linhas'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: ['periodo'],
    larguraPadrao: 6,
    destinoGeral: 'omni.relatorios.volume',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-08',
    nome: 'Tempo médio de resolução',
    descricao:
      'Média em segundos das durações válidas no período. Sem amostra não retorna zero. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'decimal',
    filtros: ['periodo'],
    larguraPadrao: 3,
    destinoGeral: 'omni.relatorios.sla',
    limiteRegistros: null,
  }),
  componenteOmni({
    codigo: 'OMN-10',
    nome: 'Tráfego por hora e dia da semana',
    descricao:
      'Mensagens inbound agrupadas por dia da semana e hora no fuso America/Sao_Paulo. Unidade: mensagens. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela', 'barras'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'omni.relatorios.heatmap',
    limiteRegistros: 168,
  }),
  componenteOmni({
    codigo: 'OMN-11',
    nome: 'Conversas por canal',
    descricao:
      'Conversas abertas no período e encerradas dessa mesma coorte, por canal. Famílias de SKU não se aplicam ao Omnichannel.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela', 'barras', 'rosca'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: ['periodo'],
    larguraPadrao: 12,
    destinoGeral: 'omni.relatorios.por_canal',
    limiteRegistros: 10,
  }),
]

/**
 * Indicadores internos da RN3. Fora do catálogo configurável dos clientes.
 * Metadados estáticos — nenhuma consulta ao banco.
 */
export const DASHBOARD_CATALOGO_FINANCEIRO: readonly DashboardComponente[] = [
  componenteFinanceiro({
    codigo: 'FIN-01',
    nome: 'Saldo total a receber em aberto',
    descricao: 'Soma do saldo das contas a receber ainda não pagas nem canceladas.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: [],
    larguraPadrao: 3,
    limiteRegistros: null,
  }),
  componenteFinanceiro({
    codigo: 'FIN-02',
    nome: 'Valor vencido',
    descricao: 'Saldo em aberto com vencimento anterior a hoje.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: [],
    larguraPadrao: 3,
    limiteRegistros: null,
  }),
  componenteFinanceiro({
    codigo: 'FIN-03',
    nome: 'Valor a vencer em sete dias',
    descricao: 'Saldo em aberto com vencimento entre hoje e os próximos sete dias.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: [],
    larguraPadrao: 3,
    limiteRegistros: null,
  }),
  componenteFinanceiro({
    codigo: 'FIN-04',
    nome: 'Valor recebido nos últimos 30 dias',
    descricao: 'Soma das baixas com data de pagamento nos últimos 30 dias.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'moeda',
    formatoValor: 'moeda',
    filtros: [],
    larguraPadrao: 3,
    limiteRegistros: null,
  }),
  componenteFinanceiro({
    codigo: 'FIN-05',
    nome: 'Quantidade de contas abertas',
    descricao: 'Contas com status aberta, vencida ou paga parcial.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 4,
    limiteRegistros: null,
  }),
  componenteFinanceiro({
    codigo: 'FIN-06',
    nome: 'Quantidade de contas vencidas',
    descricao: 'Contas abertas, vencidas ou pagas parcialmente com vencimento anterior a hoje.',
    escopo: 'operacional',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 4,
    limiteRegistros: null,
  }),
  componenteFinanceiro({
    codigo: 'FIN-07',
    nome: 'Quantidade de contas quitadas',
    descricao: 'Contas com status paga.',
    escopo: 'gerencial',
    categoria: 'indicador',
    formatoPadrao: 'card',
    formatosPermitidos: ['card'],
    unidade: 'quantidade',
    formatoValor: 'inteiro',
    filtros: [],
    larguraPadrao: 4,
    limiteRegistros: null,
  }),
  componenteFinanceiro({
    codigo: 'FIN-08',
    nome: 'Saldo em aberto por tipo de conta',
    descricao: 'Saldo em aberto agrupado pelo tipo da conta a receber.',
    escopo: 'gerencial',
    categoria: 'lista_acompanhamento',
    formatoPadrao: 'tabela',
    formatosPermitidos: ['tabela', 'barras', 'rosca'],
    unidade: 'registros',
    formatoValor: 'lista',
    filtros: [],
    larguraPadrao: 12,
    limiteRegistros: 10,
  }),
]

const CATALOGO_POR_CODIGO = new Map(
  [...DASHBOARD_CATALOGO, ...DASHBOARD_CATALOGO_FINANCEIRO].map((item) => [item.codigo, item]),
)

export function situacaoPermiteExecucao(situacao: DashboardSituacao): boolean {
  return situacao === 'disponivel'
}

export function listarMetadadosCatalogoDashboard(): readonly DashboardComponente[] {
  return DASHBOARD_CATALOGO
}

export function listarMetadadosCatalogoFinanceiroDashboard(): readonly DashboardComponente[] {
  return DASHBOARD_CATALOGO_FINANCEIRO
}

export function obterComponenteCatalogoDashboard(
  codigo: unknown,
): DashboardComponente | null {
  if (typeof codigo !== 'string' || !codigo.trim()) return null
  return CATALOGO_POR_CODIGO.get(codigo.trim()) ?? null
}

export function obterNavegacaoDashboard(id: unknown): DashboardNavegacao | null {
  if (typeof id !== 'string' || !id.trim()) return null
  return NAVEGACAO_POR_ID.get(id.trim()) ?? null
}

export function resolverDestinoDashboard(
  navegacaoId: unknown,
  registro?: Record<string, unknown> | null,
): { href: string } | { error: string } {
  const navegacao = obterNavegacaoDashboard(navegacaoId)
  if (!navegacao) return { error: 'Destino de navegação não registrado.' }

  if (!navegacao.parametros?.length) {
    return { href: navegacao.caminho }
  }

  let href = navegacao.caminho
  for (const parametro of navegacao.parametros) {
    const bruto = registro?.[parametro.nome]
    const valor = typeof bruto === 'string' ? bruto.trim() : ''
    if (!valor || !PEDIDO_ID_RE.test(valor)) {
      return { error: 'Registro sem identificador válido para o destino.' }
    }
    href = href.replace(`:${parametro.nome}`, valor)
  }

  if (href.includes(':')) {
    return { error: 'Destino de navegação incompleto.' }
  }

  return { href }
}

export function formatoPermitidoNoComponente(
  componente: DashboardComponente,
  formato: unknown,
): formato is DashboardFormato {
  return (
    typeof formato === 'string' &&
    componente.formatosPermitidos.includes(formato as DashboardFormato)
  )
}

export function filtroPermitidoNoComponente(
  componente: DashboardComponente,
  filtro: unknown,
): filtro is DashboardFiltroId {
  return (
    typeof filtro === 'string' &&
    componente.filtros.includes(filtro as DashboardFiltroId)
  )
}

/**
 * Avalia acesso com o perfil e os addons já resolvidos.
 * Não consulta o banco e não trata ausência de autorização como valor zero.
 */
export function componenteAcessivelDashboard(
  componente: DashboardComponente,
  contexto: DashboardContextoAcesso | null | undefined,
): boolean {
  if (!contexto) return false

  if (componente.acesso.rn3Only) {
    if ((contexto as { ativo?: boolean | null }).ativo === false) return false
    return contexto.role_global === 'superadmin'
  }

  if (componente.acesso.somenteAdminEmpresa && contexto.role_global !== 'admin') {
    return false
  }

  if (contexto.role_global === 'superadmin') {
    return false
  }

  const addons = contexto.addons ?? {}
  for (const addon of componente.acesso.addons) {
    if (addons[addon] !== true) return false
  }

  if (componente.acesso.permissoesAlguma.length > 0) {
    const alguma = componente.acesso.permissoesAlguma.some((permissao) =>
      hasPermission(contexto, permissao.modulo, permissao.acao),
    )
    if (!alguma) return false
  }

  return componente.acesso.permissoes.every((permissao) =>
    hasPermission(contexto, permissao.modulo, permissao.acao),
  )
}

/**
 * Addons exigidos pelo KPI e ainda não contratados no contexto já resolvido.
 * Não consulta o banco.
 */
export function addonsNaoContratadosDashboard(
  componente: DashboardComponente,
  contexto: DashboardContextoAcesso | null | undefined,
): string[] {
  const addons = contexto?.addons ?? {}
  return componente.acesso.addons.filter((addon) => addons[addon] !== true)
}

export function validarCatalogoDashboard(
  provedoresConhecidos: readonly string[],
): string[] {
  const erros: string[] = []
  const vistos = new Set<string>()
  const provedores = new Set(provedoresConhecidos)
  const navegacoes = new Set(DASHBOARD_NAVEGACOES.map((item) => item.id))

  if (DASHBOARD_CATALOGO.length !== DASHBOARD_CODIGOS_CATALOGO.length) {
    erros.push('Catálogo deve conter os componentes de Suprimentos, Estoque, Compras, Workflow e Omnichannel autorizados.')
  }

  for (const componente of DASHBOARD_CATALOGO) {
    if (vistos.has(componente.codigo)) {
      erros.push(`Código duplicado: ${componente.codigo}`)
    }
    vistos.add(componente.codigo)

    if (!DASHBOARD_CODIGOS_CATALOGO.includes(componente.codigo as (typeof DASHBOARD_CODIGOS_CATALOGO)[number])) {
      erros.push(`Código fora do catálogo: ${componente.codigo}`)
    }

    if (!componente.formatosPermitidos.includes(componente.formatoPadrao)) {
      erros.push(`${componente.codigo}: formato padrão fora dos formatos permitidos.`)
    }

    for (const formato of componente.formatosPermitidos) {
      if (!DASHBOARD_FORMATOS.includes(formato)) {
        erros.push(`${componente.codigo}: formato desconhecido ${formato}.`)
      }
    }

    if (!provedores.has(componente.provedorId)) {
      erros.push(`${componente.codigo}: provedor inexistente ${componente.provedorId}.`)
    }

    if (componente.larguraPadrao < 1 || componente.larguraPadrao > 12) {
      erros.push(`${componente.codigo}: largura padrão fora da grade de 12 colunas.`)
    }

    if (componente.destinoGeral && !navegacoes.has(componente.destinoGeral)) {
      erros.push(`${componente.codigo}: destino geral não registrado.`)
    }
    if (componente.destinoRegistro && !navegacoes.has(componente.destinoRegistro)) {
      erros.push(`${componente.codigo}: destino por registro não registrado.`)
    }

    const listagem =
      componente.categoria === 'lista_operacional' ||
      componente.categoria === 'lista_acompanhamento'
    if (listagem) {
      if (
        componente.limiteRegistros == null ||
        !Number.isInteger(componente.limiteRegistros) ||
        componente.limiteRegistros < 1
      ) {
        erros.push(`${componente.codigo}: listagem sem limite de registros.`)
      }
      if (componente.suporteMetas) {
        erros.push(`${componente.codigo}: listagem não admite metas.`)
      }
    } else if (componente.limiteRegistros != null) {
      erros.push(`${componente.codigo}: indicador não deve declarar limite de listagem.`)
    } else if (!componente.suporteMetas) {
      erros.push(`${componente.codigo}: indicador numérico deve admitir metas.`)
    }

    if (
      (componente.codigo === 'EST-10' ||
        componente.codigo === 'EST-13' ||
        componente.codigo === 'COM-12' ||
        componente.codigo === 'WF-02' ||
        componente.codigo === 'WF-06' ||
        componente.codigo === 'WF-09' ||
        componente.codigo === 'OMN-01' ||
        componente.codigo === 'OMN-02' ||
        componente.codigo === 'OMN-03' ||
        componente.codigo === 'OMN-04' ||
        componente.codigo === 'OMN-05' ||
        componente.codigo === 'OMN-06' ||
        componente.codigo === 'OMN-07') &&
      componente.formatosPermitidos.includes('tabela') &&
      componente.categoria !== 'indicador'
    ) {
      erros.push(`${componente.codigo}: card/tabela deve permanecer indicador no catálogo.`)
    }

    if (componente.filtros.includes('familia' as DashboardFiltroId)) {
      erros.push(`${componente.codigo}: filtro de família ainda não é suportado.`)
    }
  }

  for (const codigo of DASHBOARD_CODIGOS_CATALOGO) {
    if (!vistos.has(codigo)) erros.push(`Código obrigatório ausente: ${codigo}`)
  }

  return erros
}
