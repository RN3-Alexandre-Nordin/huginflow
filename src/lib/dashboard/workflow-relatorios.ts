import { getMyProfile } from '@/lib/auth/getMyProfile'
import { getEmpresaAddons } from '@/lib/addons/entitlements'
import { createClient } from '@/utils/supabase/server'
import {
  componenteAcessivelDashboard,
  DASHBOARD_CODIGOS_WORKFLOW,
  obterComponenteCatalogoDashboard,
} from './catalog.ts'
import type { DashboardFormato, DashboardPeriodo, DashboardProvedorPayload } from './types.ts'

const PERIODOS = new Set<DashboardPeriodo>(['hoje', 'semana', 'mes'])
const CODIGOS = new Set<string>(DASHBOARD_CODIGOS_WORKFLOW)
const FAMILIA_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const FORMATOS = new Set<DashboardFormato>(['card', 'tabela', 'barras', 'rosca'])

function asPeriodo(value: unknown): DashboardPeriodo {
  return PERIODOS.has(value as DashboardPeriodo) ? (value as DashboardPeriodo) : 'hoje'
}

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

function codigosWorkflow(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const ids: string[] = []
  const vistos = new Set<string>()
  for (const item of value) {
    const codigo = typeof item === 'string' ? item.trim() : ''
    if (!CODIGOS.has(codigo)) return null
    if (vistos.has(codigo)) continue
    vistos.add(codigo)
    ids.push(codigo)
  }
  return ids.length ? ids : null
}

function formatosWorkflow(
  value: unknown,
  codigos: readonly string[],
): Record<string, DashboardFormato> {
  const saida: Record<string, DashboardFormato> = {}
  const bruto = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
  for (const codigo of codigos) {
    const formato = bruto[codigo]
    if (typeof formato === 'string' && FORMATOS.has(formato as DashboardFormato)) {
      saida[codigo] = formato as DashboardFormato
    }
  }
  return saida
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function getDashboardWorkflowRelatorios(params: {
  periodo?: unknown
  familiaIds?: unknown
  codigos?: unknown
  formatos?: unknown
  dashboardId?: unknown
}): Promise<DashboardProvedorPayload> {
  const me = await getMyProfile()
  if (!me?.id) return { error: 'Não autenticado.' }
  if (me.ativo === false) return { error: 'Usuário inativo.' }
  if (me.role_global === 'superadmin') {
    return { error: 'Dashboard não disponível para esta sessão.' }
  }
  if (!me.empresa_id) return { error: 'Empresa da sessão não encontrada.' }

  const dashboardId = typeof params.dashboardId === 'string' ? params.dashboardId.trim() : ''
  if (!UUID_RE.test(dashboardId)) {
    return { error: 'Dashboard associado obrigatório para esta consulta.' }
  }

  const supabase = await createClient()
  const addons = await getEmpresaAddons(me.empresa_id, supabase)
  const contexto = {
    role_global: me.role_global,
    grupos_acesso: me.grupos_acesso,
    addons,
  }

  const codigos = codigosWorkflow(params.codigos)
  if (!codigos) {
    return { error: 'Informe ao menos um componente de Workflow.' }
  }

  for (const codigo of codigos) {
    const componente = obterComponenteCatalogoDashboard(codigo)
    if (!componente || !componenteAcessivelDashboard(componente, contexto)) {
      return { error: `Componente ${codigo} não autorizado para esta consulta.` }
    }
  }

  const familias = familiaIdsValidos(params.familiaIds)
  if (Array.isArray(params.familiaIds) && (!familias || familias.length === 0)) {
    return { error: 'Seleção de famílias inválida para este dashboard.' }
  }

  const { data, error } = await supabase.rpc('crm_rpc_dashboard_workflow', {
    p_periodo: asPeriodo(params.periodo),
    p_codigos: codigos,
    p_familia_ids: familias && familias.length > 0 ? familias : null,
    p_formatos: formatosWorkflow(params.formatos, codigos),
    p_dashboard_id: dashboardId,
  })

  if (error) {
    return { error: error.message.replace(/^ACESSO_NEGADO:\s*/i, '') }
  }

  const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : null
  if (!payload || !payload.componentes || typeof payload.componentes !== 'object') {
    return { error: 'Resposta inválida do dashboard de Workflow.' }
  }

  return { data: payload }
}
