'use server'

import { revalidatePath } from 'next/cache'
import {
  familiasSelecionadasValidas,
  lerConfiguracaoDashboard,
  validarPayloadDashboard,
} from '@/lib/dashboard/configuracao'
import {
  prepararCopiaModeloDashboard,
  validarPedidoCopiaModelo,
} from '@/lib/dashboard/modelos'
import {
  contextoAcessoUsuarioDashboard,
  dashboardElegivelParaUsuario,
  podeAssociarDashboards,
  rotuloPerfilUsuarioDashboard,
  sanitizarPesquisaUsuariosDashboard,
  validarAtribuicaoAssociacoes,
  validarOperacaoAssociacaoPontual,
  validarPayloadAssociacaoPontual,
  validarPayloadAssociacoes,
  type DashAcaoAssociacaoPontual,
  type DashDashboardAssociacao,
  type DashUsuarioAlvo,
} from '@/lib/dashboard/associacoes'
import { contextoAdminDashboard } from './contexto'
import { nomeDashboardCopia } from './duplicacao'

const LIST_PATH = '/cockpit/administracao/dashboards'
const DASH_USUARIO_BUSCA_MIN = 3
const DASH_USUARIO_BUSCA_LIMITE = 10
const DASH_USUARIO_BUSCA_SCAN = 50
const DASH_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function idDashboardValido(id: unknown): string | null {
  const dashboardId = String(id ?? '').trim()
  return DASH_ID_RE.test(dashboardId) ? dashboardId : null
}

function revalidar(id?: string) {
  revalidatePath(LIST_PATH)
  revalidatePath(`${LIST_PATH}/associacoes`)
  if (id) revalidatePath(`${LIST_PATH}/${id}`)
}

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

export async function salvarDashboard(
  payload: unknown,
  id?: string,
): Promise<{ error: string } | { id: string }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }

  const validado = validarPayloadDashboard(payload, ctx.perfil)
  if (!validado.ok) return { error: validado.error }

  if (validado.familias_modo === 'selecionadas') {
    const { data: familias, error: familiasErro } = await ctx.supabase
      .from('cad_sku_familias')
      .select('id')
      .eq('empresa_id', ctx.empresaId)
      .eq('ativo', true)
      .in('id', validado.familia_ids)

    if (familiasErro) return { error: 'Não foi possível validar as famílias selecionadas.' }
    if (!familiasSelecionadasValidas(validado.familia_ids, familias ?? [])) {
      return { error: 'Família inativa, inexistente ou de outra empresa.' }
    }
  }

  const registro = {
    nome: validado.nome,
    descricao: validado.descricao,
    ativo: id ? validado.ativo : false,
    componentes: validado.componentes,
    familias_modo: validado.familias_modo,
    familia_ids: validado.familia_ids,
  }

  if (id) {
    const dashboardId = String(id).trim()
    const { data: atual, error: leituraErro } = await ctx.supabase
      .from('dash_configuracoes')
      .select('id')
      .eq('id', dashboardId)
      .eq('empresa_id', ctx.empresaId)
      .maybeSingle()

    if (leituraErro || !atual) return { error: 'Dashboard não encontrado nesta empresa.' }

    const { data, error } = await ctx.supabase
      .from('dash_configuracoes')
      .update(registro)
      .eq('id', dashboardId)
      .eq('empresa_id', ctx.empresaId)
      .select('id')
      .maybeSingle()

    if (error || !data) return { error: 'Não foi possível gravar o dashboard.' }
    revalidar(dashboardId)
    return { id: dashboardId }
  }

  const { data, error } = await ctx.supabase
    .from('dash_configuracoes')
    .insert({
      ...registro,
      empresa_id: ctx.empresaId,
    })
    .select('id')
    .maybeSingle()

  if (error || !data) return { error: 'Não foi possível gravar o dashboard.' }
  revalidar(String(data.id))
  return { id: String(data.id) }
}

export async function definirAtivoDashboard(
  id: string,
  ativo: boolean,
): Promise<{ error: string } | { id: string; ativo: boolean }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }

  const dashboardId = String(id ?? '').trim()
  if (!dashboardId) return { error: 'Dashboard não encontrado nesta empresa.' }

  const { data: atual, error: leituraErro } = await ctx.supabase
    .from('dash_configuracoes')
    .select('id')
    .eq('id', dashboardId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (leituraErro || !atual) return { error: 'Dashboard não encontrado nesta empresa.' }

  const { data, error } = await ctx.supabase
    .from('dash_configuracoes')
    .update({ ativo: Boolean(ativo) })
    .eq('id', dashboardId)
    .eq('empresa_id', ctx.empresaId)
    .select('id, ativo')
    .maybeSingle()

  if (error || !data) return { error: 'Não foi possível alterar a situação do dashboard.' }
  revalidar(dashboardId)
  return { id: String(data.id), ativo: Boolean(data.ativo) }
}

export async function duplicarDashboard(
  id: string,
): Promise<{ error: string } | { id: string }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }

  const dashboardId = String(id ?? '').trim()
  if (!dashboardId) return { error: 'Dashboard não encontrado nesta empresa.' }

  const { data: atual, error: leituraErro } = await ctx.supabase
    .from('dash_configuracoes')
    .select('id, empresa_id, nome, descricao, ativo, componentes, familias_modo, familia_ids, created_at, updated_at')
    .eq('id', dashboardId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (leituraErro || !atual) return { error: 'Dashboard não encontrado nesta empresa.' }

  const lida = lerConfiguracaoDashboard(atual, ctx.perfil)
  if (!lida.ok) return { error: lida.error }

  return salvarDashboard({
    nome: nomeDashboardCopia(lida.configuracao.nome),
    descricao: lida.configuracao.descricao,
    ativo: false,
    componentes: lida.configuracao.componentes,
    familias_modo: lida.configuracao.familias_modo,
    familia_ids: lida.configuracao.familia_ids,
  })
}

export async function copiarModeloDashboard(
  payload: unknown,
): Promise<{ error: string } | { id: string }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }

  const pedido = validarPedidoCopiaModelo(payload, ctx.perfil)
  if (!pedido.ok) return { error: pedido.error }

  const preparado = prepararCopiaModeloDashboard(pedido.codigo, ctx.perfil, {
    confirmarParcial: pedido.confirmarParcial,
  })
  if (!preparado.ok) return { error: preparado.error }

  return salvarDashboard(preparado.payload)
}

export async function contarAssociacoesDashboard(
  id: string,
): Promise<{ error: string } | { quantidade: number; nome: string }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }

  const dashboardId = idDashboardValido(id)
  if (!dashboardId) return { error: 'Dashboard não encontrado nesta empresa.' }

  const { data: atual, error: leituraErro } = await ctx.supabase
    .from('dash_configuracoes')
    .select('id, nome, ativo')
    .eq('id', dashboardId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (leituraErro || !atual) return { error: 'Dashboard não encontrado nesta empresa.' }
  if (atual.ativo !== false) {
    return { error: 'Inative o dashboard antes de excluir.' }
  }

  const { count, error: countErro } = await ctx.supabase
    .from('dash_usuario_configuracoes')
    .select('id', { count: 'exact', head: true })
    .eq('empresa_id', ctx.empresaId)
    .eq('dashboard_id', dashboardId)

  if (countErro) return { error: 'Não foi possível ler as associações deste dashboard.' }

  return {
    quantidade: count ?? 0,
    nome: String(atual.nome ?? 'Dashboard'),
  }
}

export async function excluirDashboard(
  id: string,
): Promise<{ error: string } | { ok: true }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }

  const dashboardId = idDashboardValido(id)
  if (!dashboardId) return { error: 'Dashboard não encontrado nesta empresa.' }

  const { data: atual, error: leituraErro } = await ctx.supabase
    .from('dash_configuracoes')
    .select('id, ativo')
    .eq('id', dashboardId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (leituraErro || !atual) return { error: 'Dashboard não encontrado nesta empresa.' }
  if (atual.ativo !== false) {
    return { error: 'Inative o dashboard antes de excluir.' }
  }

  const { data, error } = await ctx.supabase
    .from('dash_configuracoes')
    .delete()
    .eq('id', dashboardId)
    .eq('empresa_id', ctx.empresaId)
    .eq('ativo', false)
    .select('id')

  if (error) return { error: 'Não foi possível excluir o dashboard.' }
  if (!data || data.length !== 1) {
    return { error: 'Não foi possível excluir o dashboard inativo desta empresa.' }
  }

  revalidar(dashboardId)
  return { ok: true }
}

export async function salvarAssociacoesUsuario(
  payload: unknown,
): Promise<{ error: string } | { ok: true }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }
  if (!podeAssociarDashboards(ctx.perfil)) {
    return { error: 'Associação disponível apenas ao administrador da empresa.' }
  }

  const validado = validarPayloadAssociacoes(payload, ctx.perfil)
  if (!validado.ok) return { error: validado.error }

  const { data: usuario, error: usuarioErro } = await ctx.supabase
    .from('usuarios')
    .select('id, empresa_id, role_global, ativo, grupos_acesso(is_admin, empresa_id, permissoes)')
    .eq('id', validado.usuarioId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (usuarioErro || !usuario) return { error: 'Usuário não encontrado nesta empresa.' }

  const alvo: DashUsuarioAlvo = {
    id: String(usuario.id),
    empresa_id: String(usuario.empresa_id),
    role_global: usuario.role_global,
    ativo: usuario.ativo,
    grupos_acesso: grupoAcesso(usuario.grupos_acesso),
  }

  const { data: atuais, error: atuaisErro } = await ctx.supabase
    .from('dash_usuario_configuracoes')
    .select('dashboard_id, inicial')
    .eq('empresa_id', ctx.empresaId)
    .eq('usuario_id', validado.usuarioId)

  if (atuaisErro) return { error: 'Não foi possível ler as associações atuais.' }

  const idsConsulta = [
    ...new Set([
      ...validado.dashboardIds,
      ...((atuais ?? []).map((item) => String(item.dashboard_id))),
    ]),
  ]

  let dashboards: DashDashboardAssociacao[] = []
  if (idsConsulta.length > 0) {
    const { data: linhas, error: dashErro } = await ctx.supabase
      .from('dash_configuracoes')
      .select('id, empresa_id, nome, ativo, componentes')
      .eq('empresa_id', ctx.empresaId)
      .in('id', idsConsulta)

    if (dashErro) return { error: 'Não foi possível ler os dashboards da empresa.' }

    dashboards = (linhas ?? []).map((linha) => ({
      id: String(linha.id),
      empresa_id: String(linha.empresa_id),
      nome: String(linha.nome ?? 'Dashboard'),
      ativo: Boolean(linha.ativo),
      componentes: Array.isArray(linha.componentes) ? linha.componentes : [],
    }))
  }

  const atribuicao = validarAtribuicaoAssociacoes({
    atuais: (atuais ?? []).map((item) => ({
      dashboard_id: String(item.dashboard_id),
      inicial: Boolean(item.inicial),
    })),
    desejados: validado.dashboardIds,
    inicialId: validado.inicialId,
    dashboards,
    usuario: alvo,
    addons: ctx.perfil.addons,
    empresaId: ctx.empresaId,
  })
  if (!atribuicao.ok) return { error: atribuicao.error }

  const { error: rpcErro } = await ctx.supabase.rpc('dash_salvar_associacoes_usuario', {
    p_usuario_id: validado.usuarioId,
    p_dashboard_ids: validado.dashboardIds,
    p_inicial_id: validado.inicialId,
  })

  if (rpcErro) return { error: 'Não foi possível gravar as associações.' }
  revalidar()
  return { ok: true }
}

export type DashUsuarioAbaItem = {
  id: string
  nome: string
  email: string | null
  perfil: string
  associado: boolean
  inicial: boolean
  elegivel: boolean
  motivo: string | null
}

function mapearUsuarioAba(
  usuario: {
    id: unknown
    nome_completo?: unknown
    email?: unknown
    role_global?: unknown
    ativo?: unknown
    empresa_id?: unknown
    grupos_acesso?: unknown
  },
  dashboard: DashDashboardAssociacao,
  associacao: { inicial: boolean } | null,
  addons: Record<string, boolean> | null | undefined,
): DashUsuarioAbaItem {
  const alvo: DashUsuarioAlvo = {
    id: String(usuario.id),
    empresa_id: usuario.empresa_id == null ? null : String(usuario.empresa_id),
    role_global: usuario.role_global == null ? null : String(usuario.role_global),
    ativo: usuario.ativo !== false,
    grupos_acesso: grupoAcesso(usuario.grupos_acesso),
  }
  const contexto = contextoAcessoUsuarioDashboard(alvo, addons)
  const elegivel = dashboardElegivelParaUsuario(dashboard, contexto)
  let motivo: string | null = null
  if (dashboard.ativo !== true) motivo = 'Dashboard inativo'
  else if (!elegivel) motivo = 'Nenhum componente autorizado para este usuário'

  return {
    id: String(usuario.id),
    nome: String(usuario.nome_completo || usuario.email || 'Usuário'),
    email: usuario.email == null || String(usuario.email).trim() === '' ? null : String(usuario.email),
    perfil: rotuloPerfilUsuarioDashboard(usuario.role_global),
    associado: Boolean(associacao),
    inicial: Boolean(associacao?.inicial),
    elegivel,
    motivo,
  }
}

async function lerDashboardAssociacao(
  ctx: Exclude<Awaited<ReturnType<typeof contextoAdminDashboard>>, { error: string }>,
  dashboardId: string,
): Promise<DashDashboardAssociacao | { error: string }> {
  const { data, error } = await ctx.supabase
    .from('dash_configuracoes')
    .select('id, empresa_id, nome, ativo, componentes')
    .eq('id', dashboardId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (error || !data) return { error: 'Dashboard não encontrado nesta empresa.' }

  return {
    id: String(data.id),
    empresa_id: String(data.empresa_id),
    nome: String(data.nome ?? 'Dashboard'),
    ativo: Boolean(data.ativo),
    componentes: Array.isArray(data.componentes) ? data.componentes : [],
  }
}

export async function carregarUsuariosDashboard(payload: {
  dashboard_id: string
}): Promise<
  | { error: string }
  | {
      associados: DashUsuarioAbaItem[]
      dashboardAtivo: boolean
      dashboardNome: string
    }
> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }
  if (!podeAssociarDashboards(ctx.perfil)) {
    return { error: 'Associação disponível apenas ao administrador da empresa.' }
  }

  const dashboardId = String(payload?.dashboard_id ?? '').trim()
  const dashboard = await lerDashboardAssociacao(ctx, dashboardId)
  if ('error' in dashboard) return dashboard

  const { data: associacoes, error: assocErro } = await ctx.supabase
    .from('dash_usuario_configuracoes')
    .select('usuario_id, inicial')
    .eq('empresa_id', ctx.empresaId)
    .eq('dashboard_id', dashboard.id)

  if (assocErro) return { error: 'Não foi possível ler as associações deste dashboard.' }

  const associadosMap = new Map(
    (associacoes ?? []).map((item) => [
      String(item.usuario_id),
      { inicial: Boolean(item.inicial) },
    ]),
  )
  const associadosIds = [...associadosMap.keys()]

  let associados: DashUsuarioAbaItem[] = []
  if (associadosIds.length > 0) {
    const { data: usuariosAssociados, error: usuariosAssocErro } = await ctx.supabase
      .from('usuarios')
      .select('id, nome_completo, email, role_global, ativo, empresa_id, grupos_acesso(is_admin, empresa_id, permissoes)')
      .eq('empresa_id', ctx.empresaId)
      .in('id', associadosIds)
      .order('nome_completo', { ascending: true })

    if (usuariosAssocErro) return { error: 'Não foi possível listar os usuários associados.' }

    associados = (usuariosAssociados ?? []).map((usuario) =>
      mapearUsuarioAba(
        usuario,
        dashboard,
        associadosMap.get(String(usuario.id)) ?? { inicial: false },
        ctx.perfil.addons,
      ),
    )
  }

  return {
    associados,
    dashboardAtivo: dashboard.ativo,
    dashboardNome: dashboard.nome,
  }
}

export async function pesquisarUsuariosDashboard(payload: {
  dashboard_id: string
  pesquisa?: string
}): Promise<{ error: string } | { candidatos: DashUsuarioAbaItem[] }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }
  if (!podeAssociarDashboards(ctx.perfil)) {
    return { error: 'Associação disponível apenas ao administrador da empresa.' }
  }

  const dashboardId = String(payload?.dashboard_id ?? '').trim()
  const dashboard = await lerDashboardAssociacao(ctx, dashboardId)
  if ('error' in dashboard) return dashboard

  const pesquisa = sanitizarPesquisaUsuariosDashboard(payload?.pesquisa)
  if (pesquisa.length < DASH_USUARIO_BUSCA_MIN) {
    return { candidatos: [] }
  }
  if (dashboard.ativo !== true) {
    return { candidatos: [] }
  }

  const { data: associacoes, error: assocErro } = await ctx.supabase
    .from('dash_usuario_configuracoes')
    .select('usuario_id')
    .eq('empresa_id', ctx.empresaId)
    .eq('dashboard_id', dashboard.id)

  if (assocErro) return { error: 'Não foi possível ler as associações deste dashboard.' }

  const associadosIds = (associacoes ?? [])
    .map((item) => String(item.usuario_id))
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id))

  let consulta = ctx.supabase
    .from('usuarios')
    .select('id, nome_completo, email, role_global, ativo, empresa_id, grupos_acesso(is_admin, empresa_id, permissoes)')
    .eq('empresa_id', ctx.empresaId)
    .eq('ativo', true)
    .or(`nome_completo.ilike.%${pesquisa}%,email.ilike.%${pesquisa}%`)
    .order('nome_completo', { ascending: true })
    .limit(DASH_USUARIO_BUSCA_SCAN)

  if (associadosIds.length > 0) {
    consulta = consulta.not('id', 'in', `(${associadosIds.join(',')})`)
  }

  const { data: candidatosBrutos, error: candidatosErro } = await consulta
  if (candidatosErro) return { error: 'Não foi possível pesquisar os usuários.' }

  const candidatos = (candidatosBrutos ?? [])
    .map((usuario) => mapearUsuarioAba(usuario, dashboard, null, ctx.perfil.addons))
    .filter((usuario) => usuario.elegivel)
    .slice(0, DASH_USUARIO_BUSCA_LIMITE)

  return { candidatos }
}

async function operarAssociacaoDashboard(
  payload: unknown,
  acao: DashAcaoAssociacaoPontual,
): Promise<{ error: string } | { ok: true }> {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return { error: ctx.error }
  if (!podeAssociarDashboards(ctx.perfil)) {
    return { error: 'Associação disponível apenas ao administrador da empresa.' }
  }

  const registro =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? { ...(payload as Record<string, unknown>), acao }
      : { acao }

  const validado = validarPayloadAssociacaoPontual(registro, ctx.perfil)
  if (!validado.ok) return { error: validado.error }

  const dashboard = await lerDashboardAssociacao(ctx, validado.dashboardId)
  if ('error' in dashboard) return dashboard

  const { data: usuario, error: usuarioErro } = await ctx.supabase
    .from('usuarios')
    .select('id, empresa_id, role_global, ativo, grupos_acesso(is_admin, empresa_id, permissoes)')
    .eq('id', validado.usuarioId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (usuarioErro || !usuario) return { error: 'Usuário não encontrado nesta empresa.' }

  const alvo: DashUsuarioAlvo = {
    id: String(usuario.id),
    empresa_id: String(usuario.empresa_id),
    role_global: usuario.role_global,
    ativo: usuario.ativo,
    grupos_acesso: grupoAcesso(usuario.grupos_acesso),
  }

  const { data: atuais, error: atuaisErro } = await ctx.supabase
    .from('dash_usuario_configuracoes')
    .select('dashboard_id, inicial')
    .eq('empresa_id', ctx.empresaId)
    .eq('usuario_id', validado.usuarioId)

  if (atuaisErro) return { error: 'Não foi possível ler as associações atuais.' }

  const atuaisLista = (atuais ?? []).map((item) => ({
    dashboard_id: String(item.dashboard_id),
    inicial: Boolean(item.inicial),
  }))

  const operacao = validarOperacaoAssociacaoPontual({
    acao: validado.acao,
    atuais: atuaisLista,
    dashboard,
    usuario: alvo,
    addons: ctx.perfil.addons,
    empresaId: ctx.empresaId,
  })
  if (!operacao.ok) return { error: operacao.error }

  if (validado.acao === 'definir_inicial') {
    const { error: inicialErro } = await ctx.supabase.rpc('dash_definir_dashboard_inicial', {
      p_dashboard_id: validado.dashboardId,
      p_usuario_id: validado.usuarioId,
    })

    if (inicialErro) {
      const funcaoAusente =
        inicialErro.code === 'PGRST202' ||
        /could not find the function|schema cache|PGRST202/i.test(String(inicialErro.message ?? ''))
      if (funcaoAusente) {
        return {
          error: 'A função dash_definir_dashboard_inicial não está instalada neste ambiente.',
        }
      }
      return { error: 'Não foi possível definir o dashboard inicial.' }
    }

    revalidar(validado.dashboardId)
    return { ok: true }
  }

  const { error: rpcErro } = await ctx.supabase.rpc('dash_operar_associacao_dashboard', {
    p_dashboard_id: validado.dashboardId,
    p_usuario_id: validado.usuarioId,
    p_acao: validado.acao,
  })

  if (rpcErro) {
    const funcaoAusente =
      rpcErro.code === 'PGRST202' ||
      /could not find the function|schema cache|PGRST202/i.test(String(rpcErro.message ?? ''))
    if (funcaoAusente && validado.acao === 'desassociar') {
      const { error: deleteErro } = await ctx.supabase
        .from('dash_usuario_configuracoes')
        .delete()
        .eq('empresa_id', ctx.empresaId)
        .eq('usuario_id', validado.usuarioId)
        .eq('dashboard_id', validado.dashboardId)
      if (deleteErro) return { error: 'Não foi possível atualizar a associação.' }
    } else if (funcaoAusente && validado.acao === 'associar') {
      const jaAssociado = atuaisLista.some((item) => item.dashboard_id === validado.dashboardId)
      if (!jaAssociado) {
        const { error: insertErro } = await ctx.supabase.from('dash_usuario_configuracoes').insert({
          empresa_id: ctx.empresaId,
          usuario_id: validado.usuarioId,
          dashboard_id: validado.dashboardId,
          inicial: false,
        })
        if (insertErro) return { error: 'Não foi possível atualizar a associação.' }
      }
    } else if (funcaoAusente) {
      return {
        error: 'A função dash_operar_associacao_dashboard não está instalada neste ambiente.',
      }
    } else {
      return { error: 'Não foi possível atualizar a associação.' }
    }
  }

  revalidar(validado.dashboardId)
  return { ok: true }
}

export async function associarUsuarioDashboard(payload: {
  dashboard_id: string
  usuario_id: string
}): Promise<{ error: string } | { ok: true }> {
  return operarAssociacaoDashboard(payload, 'associar')
}

export async function desassociarUsuarioDashboard(payload: {
  dashboard_id: string
  usuario_id: string
}): Promise<{ error: string } | { ok: true }> {
  return operarAssociacaoDashboard(payload, 'desassociar')
}

export async function definirDashboardInicialUsuario(payload: {
  dashboard_id: string
  usuario_id: string
}): Promise<{ error: string } | { ok: true }> {
  return operarAssociacaoDashboard(payload, 'definir_inicial')
}
