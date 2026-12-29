'use server'

import { createClient } from '@/utils/supabase/server'
import { getMyProfile } from '@/lib/auth/getMyProfile'
import { empresaHasAddon, getEmpresaAddons } from '@/lib/addons/entitlements'
import { hasPermission } from '@/utils/permissions'
import {
  componenteAcessivelDashboard,
  DASHBOARD_CODIGOS_SUPRIMENTOS,
  obterComponenteCatalogoDashboard,
} from '@/lib/dashboard/catalog'

export type DashboardGerencialPreferido = 'geral' | 'suprimentos'
export type SuprimentosPeriodo = 'hoje' | 'semana' | 'mes'

export type SuprimentosPrevisao = {
  pedido_id: string
  numero: string
  fornecedor: string
  previsao_chegada: string | null
  situacao: 'Atrasado' | 'Hoje' | 'Previsto' | 'Sem previsão'
}

export type SuprimentosDashboardData = {
  periodo: SuprimentosPeriodo
  hoje: string
  inicio: string
  fim: string
  kpis: {
    requisicoes_aguardando_separacao: number
    requisicoes_em_separacao: number
    requisicoes_atendidas_parcialmente: number
    requisicoes_finalizadas: number
    pedidos_em_aberto: number
    pedidos_atrasados: number
    skus_abaixo_safety_stock: number
    skus_comprar_hoje: number
  }
  classes_abc_vazias: boolean
  previsoes: SuprimentosPrevisao[]
  limitacoes: string[]
}

const PERIODOS = new Set<SuprimentosPeriodo>(['hoje', 'semana', 'mes'])
const PREFERENCIAS = new Set<DashboardGerencialPreferido>(['geral', 'suprimentos'])

function asPeriodo(value: unknown): SuprimentosPeriodo {
  return PERIODOS.has(value as SuprimentosPeriodo) ? (value as SuprimentosPeriodo) : 'hoje'
}

function parseDashboardGerencialPreferido(
  value: unknown,
): DashboardGerencialPreferido {
  return value === 'suprimentos' ? 'suprimentos' : 'geral'
}

export async function empresaPodeVerDashboardSuprimentos(
  empresaId: string | null | undefined,
  roleGlobal: string | null | undefined,
  profile: Parameters<typeof hasPermission>[0],
): Promise<boolean> {
  if (!empresaId || roleGlobal !== 'admin') return false

  const [estoque, compras] = await Promise.all([
    empresaHasAddon(empresaId, 'estoque'),
    empresaHasAddon(empresaId, 'compras'),
  ])
  if (!estoque || !compras) return false

  return (
    (hasPermission(profile, 'estoque_requisicoes', 'view') ||
      hasPermission(profile, 'estoque', 'view')) &&
    hasPermission(profile, 'estoque', 'view') &&
    hasPermission(profile, 'skus', 'view') &&
    hasPermission(profile, 'compras_pedidos', 'view') &&
    hasPermission(profile, 'compras_relatorios', 'view') &&
    hasPermission(profile, 'leads', 'view')
  )
}

const FAMILIA_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function familiaIdsValidos(value: unknown): string[] | null {
  if (value == null) return null
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) return []
  const ids: string[] = []
  const vistos = new Set<string>()
  for (const item of value) {
    const id = typeof item === 'string' ? item.trim() : ''
    if (!FAMILIA_UUID_RE.test(id)) return []
    if (vistos.has(id)) continue
    vistos.add(id)
    ids.push(id)
  }
  return ids
}

const KPI_POR_CODIGO: Record<string, keyof SuprimentosDashboardData['kpis']> = {
  'EST-01': 'requisicoes_aguardando_separacao',
  'EST-02': 'requisicoes_em_separacao',
  'EST-03': 'requisicoes_atendidas_parcialmente',
  'EST-04': 'requisicoes_finalizadas',
  'EST-05': 'skus_abaixo_safety_stock',
  'COM-01': 'pedidos_em_aberto',
  'COM-02': 'pedidos_atrasados',
  'COM-03': 'skus_comprar_hoje',
}

const CODIGOS_SUPRIMENTOS = new Set<string>(DASHBOARD_CODIGOS_SUPRIMENTOS)
const DASHBOARD_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function numeroKpi(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export async function getSuprimentosDashboard(
  periodo: unknown = 'hoje',
  familiaIds: unknown = null,
  consulta?: { codigos?: unknown; dashboardId?: unknown } | null,
): Promise<{ data?: SuprimentosDashboardData; error?: string }> {
  const me = await getMyProfile()
  if (!me?.id) return { error: 'Não autenticado.' }
  if (me.ativo === false) return { error: 'Usuário inativo.' }
  if (!me.empresa_id) return { error: 'Empresa da sessão não encontrada.' }

  const consultaHome = Boolean(consulta && typeof consulta === 'object')
  let codigos: string[] | null = null
  let dashboardId: string | null = null

  if (consultaHome) {
    if (me.role_global === 'superadmin') {
      return { error: 'Dashboard não disponível para esta sessão.' }
    }
    dashboardId = typeof consulta?.dashboardId === 'string' ? consulta.dashboardId.trim() : ''
    if (!DASHBOARD_UUID_RE.test(dashboardId)) {
      return { error: 'Dashboard associado obrigatório para esta consulta.' }
    }
    if (!Array.isArray(consulta?.codigos) || consulta.codigos.length === 0) {
      return { error: 'Informe ao menos um componente de Suprimentos.' }
    }
    const vistos = new Set<string>()
    codigos = []
    for (const item of consulta.codigos) {
      const codigo = typeof item === 'string' ? item.trim() : ''
      if (!CODIGOS_SUPRIMENTOS.has(codigo)) {
        return { error: 'Componente de Suprimentos não autorizado.' }
      }
      if (vistos.has(codigo)) continue
      vistos.add(codigo)
      codigos.push(codigo)
    }

    const supabaseAddons = await createClient()
    const addons = await getEmpresaAddons(me.empresa_id, supabaseAddons)
    const contexto = {
      role_global: me.role_global,
      grupos_acesso: me.grupos_acesso,
      addons,
    }
    for (const codigo of codigos) {
      const componente = obterComponenteCatalogoDashboard(codigo)
      if (!componente || !componenteAcessivelDashboard(componente, contexto)) {
        return { error: `Componente ${codigo} não autorizado para esta consulta.` }
      }
    }
  } else {
    if (me.role_global !== 'admin') {
      return { error: 'Dashboard de suprimentos disponível apenas ao administrador da empresa.' }
    }
    const permitido = await empresaPodeVerDashboardSuprimentos(
      me.empresa_id,
      me.role_global,
      me,
    )
    if (!permitido) {
      return { error: 'Módulos ou permissões insuficientes para o dashboard de Suprimentos.' }
    }
  }

  const familias = familiaIdsValidos(familiaIds)
  if (Array.isArray(familiaIds) && (!familias || familias.length === 0)) {
    return { error: 'Seleção de famílias inválida para este dashboard.' }
  }

  const supabase = await createClient()
  const rpcArgs: Record<string, unknown> = {
    p_periodo: asPeriodo(periodo),
  }
  if (familias && familias.length > 0) rpcArgs.p_familia_ids = familias
  if (codigos) rpcArgs.p_codigos = codigos
  if (dashboardId) rpcArgs.p_dashboard_id = dashboardId

  const { data, error } = await supabase.rpc('est_rpc_dashboard_suprimentos', rpcArgs)

  if (error) {
    return { error: error.message.replace(/^ACESSO_NEGADO:\s*/i, '') }
  }

  const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : null
  if (!payload || !payload.kpis || typeof payload.kpis !== 'object') {
    return { error: 'Resposta inválida do dashboard de Suprimentos.' }
  }

  const kpis = payload.kpis as Record<string, unknown>
  const exigidos = consultaHome && codigos
    ? codigos.filter((codigo) => codigo !== 'COM-04').map((codigo) => KPI_POR_CODIGO[codigo])
    : ([
        'requisicoes_aguardando_separacao',
        'requisicoes_em_separacao',
        'requisicoes_atendidas_parcialmente',
        'requisicoes_finalizadas',
        'pedidos_em_aberto',
        'pedidos_atrasados',
        'skus_abaixo_safety_stock',
        'skus_comprar_hoje',
      ] as const)

  for (const key of exigidos) {
    if (!key || typeof kpis[key] !== 'number') {
      return { error: 'Indicadores incompletos no dashboard de Suprimentos.' }
    }
  }

  if (consultaHome && codigos?.includes('COM-04') && !Array.isArray(payload.previsoes)) {
    return { error: 'Indicadores incompletos no dashboard de Suprimentos.' }
  }

  return {
    data: {
      periodo: asPeriodo(payload.periodo),
      hoje: String(payload.hoje ?? ''),
      inicio: String(payload.inicio ?? ''),
      fim: String(payload.fim ?? ''),
      kpis: {
        requisicoes_aguardando_separacao: numeroKpi(kpis.requisicoes_aguardando_separacao),
        requisicoes_em_separacao: numeroKpi(kpis.requisicoes_em_separacao),
        requisicoes_atendidas_parcialmente: numeroKpi(kpis.requisicoes_atendidas_parcialmente),
        requisicoes_finalizadas: numeroKpi(kpis.requisicoes_finalizadas),
        pedidos_em_aberto: numeroKpi(kpis.pedidos_em_aberto),
        pedidos_atrasados: numeroKpi(kpis.pedidos_atrasados),
        skus_abaixo_safety_stock: numeroKpi(kpis.skus_abaixo_safety_stock),
        skus_comprar_hoje: numeroKpi(kpis.skus_comprar_hoje),
      },
      classes_abc_vazias: Boolean(payload.classes_abc_vazias),
      previsoes: Array.isArray(payload.previsoes)
        ? (payload.previsoes as SuprimentosPrevisao[])
        : [],
      limitacoes: Array.isArray(payload.limitacoes)
        ? payload.limitacoes.map((item) => String(item))
        : [],
    },
  }
}

export async function salvarDashboardGerencialPreferido(
  preferencia: unknown,
): Promise<{ data?: { dashboard_gerencial_preferido: DashboardGerencialPreferido }; error?: string }> {
  const me = await getMyProfile()
  if (!me?.id) return { error: 'Não autenticado.' }
  if (me.role_global !== 'admin') {
    return { error: 'Preferência disponível apenas ao administrador da empresa.' }
  }

  if (!PREFERENCIAS.has(preferencia as DashboardGerencialPreferido)) {
    return { error: 'Preferência deve ser geral ou suprimentos.' }
  }
  const valor = preferencia as DashboardGerencialPreferido

  if (valor === 'suprimentos') {
    const permitido = await empresaPodeVerDashboardSuprimentos(
      me.empresa_id,
      me.role_global,
      me,
    )
    if (!permitido) {
      return { error: 'Módulos ou permissões insuficientes para o dashboard de Suprimentos.' }
    }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('usr_rpc_salvar_dashboard_gerencial_preferido', {
    p_preferencia: valor,
  })

  if (error) {
    return { error: error.message.replace(/^ACESSO_NEGADO:\s*/i, '') }
  }

  const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : null
  return {
    data: {
      dashboard_gerencial_preferido: parseDashboardGerencialPreferido(
        payload?.dashboard_gerencial_preferido,
      ),
    },
  }
}
