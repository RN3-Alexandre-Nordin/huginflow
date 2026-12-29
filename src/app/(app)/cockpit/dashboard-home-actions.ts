'use server'

import { getMyProfile } from '@/lib/auth/getMyProfile'
import { getEmpresaAddons } from '@/lib/addons/entitlements'
import {
  executarDashboardHome,
  lerComponentesHomePersistidos,
  resolverSelecaoDashboardHome,
  type DashHomeExecucao,
  type DashHomeSelecao,
  type DashHomeSeletor,
} from '@/lib/dashboard/home'
import { lerEscopoFamiliasDashboard, podeConfigurarDashboards } from '@/lib/dashboard/configuracao'
import type { DashDashboardAssociacao, DashUsuarioAlvo } from '@/lib/dashboard/associacoes'
import { createClient } from '@/utils/supabase/server'

export type DashboardHomeCarga =
  | { modo: 'vazio'; podeConfigurar: boolean }
  | {
      modo: 'personalizado'
      seletor: DashHomeSeletor
      dashboard: { id: string; nome: string; descricao: string | null }
      execucao: DashHomeExecucao
      consultas: { associacoes: number; dashboards: number; provedores: number }
    }
  | { modo: 'recusado'; error: string }

function grupoAcesso(value: unknown): DashUsuarioAlvo['grupos_acesso'] {
  if (!value) return null
  const grupo = Array.isArray(value) ? value[0] : value
  if (!grupo || typeof grupo !== 'object') return null
  const registro = grupo as { is_admin?: boolean | null; permissoes?: unknown }
  return {
    is_admin: registro.is_admin ?? null,
    permissoes: registro.permissoes ?? {},
  }
}

type ContextoSessaoHome =
  | { error: string }
  | { superadmin: true }
  | {
      me: NonNullable<Awaited<ReturnType<typeof getMyProfile>>>
      supabase: Awaited<ReturnType<typeof createClient>>
      addons: Record<string, boolean>
      usuario: DashUsuarioAlvo
      empresaId: string
    }

async function contextoSessaoHome(): Promise<ContextoSessaoHome> {
  const me = await getMyProfile()
  if (!me?.id) return { error: 'Não autenticado.' }
  if (me.ativo === false) return { error: 'Usuário inativo.' }
  if (me.role_global === 'superadmin') return { superadmin: true }
  if (!me.empresa_id) return { error: 'Empresa da sessão não encontrada.' }

  const supabase = await createClient()
  const addons = await getEmpresaAddons(me.empresa_id, supabase)
  const usuario: DashUsuarioAlvo = {
    id: String(me.id),
    empresa_id: String(me.empresa_id),
    role_global: me.role_global,
    ativo: me.ativo,
    grupos_acesso: grupoAcesso(me.grupos_acesso),
  }

  return { me, supabase, addons, usuario, empresaId: String(me.empresa_id) }
}

async function lerAssociacoesHome(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
  usuarioId: string,
): Promise<
  | { error: string }
  | { associacoes: { dashboard_id: string; inicial: boolean }[] }
> {
  const { data, error } = await supabase
    .from('dash_usuario_configuracoes')
    .select('dashboard_id, inicial')
    .eq('empresa_id', empresaId)
    .eq('usuario_id', usuarioId)

  if (error) return { error: 'Não foi possível ler as associações de dashboard.' }
  return {
    associacoes: (data ?? []).map((item) => ({
      dashboard_id: String(item.dashboard_id),
      inicial: Boolean(item.inicial),
    })),
  }
}

async function lerDashboardsHome(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
  ids: readonly string[],
): Promise<
  | { error: string }
  | {
      dashboards: DashDashboardAssociacao[]
      descricoes: Map<string, string | null>
      familias: Map<string, ReturnType<typeof lerEscopoFamiliasDashboard>>
    }
> {
  if (ids.length === 0) {
    return {
      dashboards: [] as DashDashboardAssociacao[],
      descricoes: new Map<string, string | null>(),
      familias: new Map<string, ReturnType<typeof lerEscopoFamiliasDashboard>>(),
    }
  }

  const { data, error } = await supabase
    .from('dash_configuracoes')
    .select('id, empresa_id, nome, descricao, ativo, componentes, familias_modo, familia_ids')
    .eq('empresa_id', empresaId)
    .in('id', [...ids])

  if (error) return { error: 'Não foi possível ler os dashboards associados.' }

  const dashboards: DashDashboardAssociacao[] = []
  for (const linha of data ?? []) {
    const componentes = lerComponentesHomePersistidos(linha.componentes)
    if (!componentes.ok) continue
    dashboards.push({
      id: String(linha.id),
      empresa_id: String(linha.empresa_id),
      nome: String(linha.nome ?? 'Dashboard'),
      ativo: Boolean(linha.ativo),
      componentes: componentes.componentes,
    })
  }

  return {
    dashboards,
    descricoes: new Map(
      (data ?? []).map((linha) => [String(linha.id), linha.descricao == null ? null : String(linha.descricao)]),
    ),
    familias: new Map(
      (data ?? []).map((linha) => [
        String(linha.id),
        lerEscopoFamiliasDashboard({
          familias_modo: linha.familias_modo,
          familia_ids: linha.familia_ids,
        }),
      ]),
    ),
  }
}

async function resolverCargaHome(parametro: unknown): Promise<
  | { error: string }
  | { superadmin: true }
  | {
      selecao: DashHomeSelecao
      dashboards: DashDashboardAssociacao[]
      descricoes: Map<string, string | null>
      familias: Map<string, ReturnType<typeof lerEscopoFamiliasDashboard>>
      usuario: DashUsuarioAlvo
      addons: Record<string, boolean>
      consultas: { associacoes: number; dashboards: number }
    }
> {
  const ctx = await contextoSessaoHome()
  if ('error' in ctx) return { error: ctx.error }
  if ('superadmin' in ctx) return { superadmin: true }

  const assoc = await lerAssociacoesHome(ctx.supabase, ctx.empresaId, String(ctx.usuario.id))
  if ('error' in assoc) return { error: assoc.error }

  const ids = [...new Set(assoc.associacoes.map((item) => item.dashboard_id))]
  const parsedId =
    typeof parametro === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      parametro.trim(),
    )
      ? parametro.trim()
      : ''
  if (parsedId && !ids.includes(parsedId)) ids.push(parsedId)

  const lidos = await lerDashboardsHome(ctx.supabase, ctx.empresaId, ids)
  if ('error' in lidos) return { error: lidos.error }

  const dashboardParametro = parsedId
    ? (lidos.dashboards.find((item) => item.id === parsedId) ?? null)
    : null

  const selecao = resolverSelecaoDashboardHome({
    parametro,
    associacoes: assoc.associacoes,
    dashboards: lidos.dashboards.filter((item) =>
      assoc.associacoes.some((assocItem) => assocItem.dashboard_id === item.id),
    ),
    dashboardParametro,
    usuario: ctx.usuario,
    addons: ctx.addons,
    empresaId: ctx.empresaId,
  })

  return {
    selecao,
    dashboards: lidos.dashboards,
    descricoes: lidos.descricoes ?? new Map(),
    familias: lidos.familias ?? new Map(),
    usuario: ctx.usuario,
    addons: ctx.addons,
    consultas: {
      associacoes: 1,
      dashboards: ids.length > 0 ? 1 : 0,
    },
  }
}

export async function carregarHomeDashboard(
  parametro: unknown,
): Promise<DashboardHomeCarga> {
  const resolvido = await resolverCargaHome(parametro)
  if ('error' in resolvido) return { modo: 'recusado', error: resolvido.error }
  if ('superadmin' in resolvido) return { modo: 'vazio', podeConfigurar: false }

  const { selecao } = resolvido
  if (selecao.modo === 'vazio') {
    return {
      modo: 'vazio',
      podeConfigurar: podeConfigurarDashboards({
        role_global: resolvido.usuario.role_global,
        ativo: resolvido.usuario.ativo,
        empresa_id: resolvido.usuario.empresa_id,
      }),
    }
  }
  if (selecao.modo === 'recusado') return { modo: 'recusado', error: selecao.error }

  const dashboard = resolvido.dashboards.find((item) => item.id === selecao.dashboardId)
  if (!dashboard) {
    return { modo: 'recusado', error: 'Dashboard não encontrado nesta empresa.' }
  }

  const familias = resolvido.familias.get(dashboard.id)
  if (!familias || !familias.ok) {
    return {
      modo: 'recusado',
      error: familias && !familias.ok ? familias.error : 'Seleção de famílias inválida para este dashboard.',
    }
  }

  const execucao = await executarDashboardHome({
    componentes: dashboard.componentes,
    contexto: {
      role_global: resolvido.usuario.role_global,
      grupos_acesso: resolvido.usuario.grupos_acesso ?? null,
      addons: resolvido.addons,
    },
    filtros: { periodo: 'hoje' },
    familias_modo: familias.familias_modo,
    familia_ids: familias.familia_ids,
    dashboardId: dashboard.id,
  })

  if ('error' in execucao) {
    return { modo: 'recusado', error: execucao.error }
  }

  return {
    modo: 'personalizado',
    seletor: selecao.seletor,
    dashboard: {
      id: dashboard.id,
      nome: dashboard.nome,
      descricao: resolvido.descricoes.get(dashboard.id) ?? null,
    },
    execucao,
    consultas: {
      associacoes: resolvido.consultas.associacoes,
      dashboards: resolvido.consultas.dashboards,
      provedores: execucao.consultasProvedor,
    },
  }
}

export async function atualizarDashboardHome(
  dashboardId: unknown,
): Promise<DashboardHomeCarga> {
  const resolvido = await resolverCargaHome(dashboardId)

  if ('error' in resolvido) return { modo: 'recusado', error: resolvido.error }
  if ('superadmin' in resolvido) return { modo: 'recusado', error: 'Dashboard não disponível para esta sessão.' }

  const { selecao } = resolvido
  if (selecao.modo !== 'personalizado' || !selecao.dashboardId) {
    if (selecao.modo === 'recusado') return { modo: 'recusado', error: selecao.error }
    return { modo: 'recusado', error: 'Dashboard não disponível para esta sessão.' }
  }

  const dashboard = resolvido.dashboards.find((item) => item.id === selecao.dashboardId)
  if (!dashboard) {
    return { modo: 'recusado', error: 'Dashboard não encontrado nesta empresa.' }
  }

  const familias = resolvido.familias.get(dashboard.id)
  if (!familias || !familias.ok) {
    return {
      modo: 'recusado',
      error: familias && !familias.ok ? familias.error : 'Seleção de famílias inválida para este dashboard.',
    }
  }

  const execucao = await executarDashboardHome({
    componentes: dashboard.componentes,
    contexto: {
      role_global: resolvido.usuario.role_global,
      grupos_acesso: resolvido.usuario.grupos_acesso ?? null,
      addons: resolvido.addons,
    },
    filtros: { periodo: 'hoje' },
    familias_modo: familias.familias_modo,
    familia_ids: familias.familia_ids,
    dashboardId: dashboard.id,
  })

  if ('error' in execucao) {
    return { modo: 'recusado', error: execucao.error }
  }

  return {
    modo: 'personalizado',
    seletor: selecao.seletor,
    dashboard: {
      id: dashboard.id,
      nome: dashboard.nome,
      descricao: resolvido.descricoes.get(dashboard.id) ?? null,
    },
    execucao,
    consultas: {
      associacoes: resolvido.consultas.associacoes,
      dashboards: resolvido.consultas.dashboards,
      provedores: execucao.consultasProvedor,
    },
  }
}
