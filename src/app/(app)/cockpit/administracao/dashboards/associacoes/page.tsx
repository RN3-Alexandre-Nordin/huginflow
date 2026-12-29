import Link from 'next/link'
import { Users } from 'lucide-react'
import BackTextButton from '@/components/BackTextButton'
import {
  DASH_ASSOC_PAGE_SIZE,
  classificarDashboardParaUsuario,
  contextoAcessoUsuarioDashboard,
  type DashDashboardAssociacao,
  type DashUsuarioAlvo,
} from '@/lib/dashboard/associacoes'
import { contextoAdminDashboard } from '../contexto'
import AssociacoesForm from '../AssociacoesForm'
import { salvarAssociacoesUsuario } from '../actions'

export const metadata = { title: 'Associar usuários | HuginFlow' }

function AcessoNegado() {
  return (
    <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-8 text-sm text-gray-400">
      Configuração de dashboards disponível apenas ao administrador da empresa.
    </div>
  )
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

export default async function AssociarUsuariosDashboardPage(props: {
  searchParams: Promise<{ usuario?: string; page?: string; dashPage?: string }>
}) {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return <AcessoNegado />

  const searchParams = await props.searchParams
  const page = Math.max(1, Number(searchParams.page) || 1)
  const dashPage = Math.max(1, Number(searchParams.dashPage) || 1)
  const usuarioId = typeof searchParams.usuario === 'string' ? searchParams.usuario.trim() : ''
  const from = (page - 1) * DASH_ASSOC_PAGE_SIZE
  const to = from + DASH_ASSOC_PAGE_SIZE - 1
  const dashFrom = (dashPage - 1) * DASH_ASSOC_PAGE_SIZE
  const dashTo = dashFrom + DASH_ASSOC_PAGE_SIZE - 1

  const { data: usuarios, count, error: usuariosErro } = await ctx.supabase
    .from('usuarios')
    .select('id, nome_completo, email, role_global, ativo, empresa_id', { count: 'exact' })
    .eq('empresa_id', ctx.empresaId)
    .eq('ativo', true)
    .order('nome_completo', { ascending: true })
    .range(from, to)

  const pages = Math.max(1, Math.ceil((count ?? 0) / DASH_ASSOC_PAGE_SIZE))

  let usuarioSelecionado: {
    id: string
    nome: string
    email: string
    role: string
    alvo: DashUsuarioAlvo
  } | null = null
  let dashboardsForm: Array<{
    id: string
    nome: string
    ativo: boolean
    classificacao: ReturnType<typeof classificarDashboardParaUsuario>
  }> = []
  let associadosIniciais: string[] = []
  let inicialIdInicial: string | null = null
  let dashPages = 1

  if (usuarioId) {
    const { data: usuario } = await ctx.supabase
      .from('usuarios')
      .select('id, nome_completo, email, role_global, ativo, empresa_id, grupos_acesso(is_admin, empresa_id, permissoes)')
      .eq('id', usuarioId)
      .eq('empresa_id', ctx.empresaId)
      .eq('ativo', true)
      .maybeSingle()

    if (usuario) {
      const alvo: DashUsuarioAlvo = {
        id: String(usuario.id),
        empresa_id: String(usuario.empresa_id),
        role_global: usuario.role_global,
        ativo: usuario.ativo,
        grupos_acesso: grupoAcesso(usuario.grupos_acesso),
      }
      usuarioSelecionado = {
        id: String(usuario.id),
        nome: String(usuario.nome_completo || usuario.email || 'Usuário'),
        email: String(usuario.email ?? ''),
        role: String(usuario.role_global ?? ''),
        alvo,
      }

      const { data: associacoes } = await ctx.supabase
        .from('dash_usuario_configuracoes')
        .select('dashboard_id, inicial')
        .eq('empresa_id', ctx.empresaId)
        .eq('usuario_id', usuarioSelecionado.id)

      const associados = new Map(
        (associacoes ?? []).map((item) => [
          String(item.dashboard_id),
          { dashboard_id: String(item.dashboard_id), inicial: Boolean(item.inicial) },
        ]),
      )
      associadosIniciais = [...associados.keys()]
      inicialIdInicial =
        [...associados.values()].find((item) => item.inicial)?.dashboard_id ?? null

      const { data: dashboards, count: dashCount } = await ctx.supabase
        .from('dash_configuracoes')
        .select('id, empresa_id, nome, ativo, componentes', { count: 'exact' })
        .eq('empresa_id', ctx.empresaId)
        .order('nome', { ascending: true })
        .range(dashFrom, dashTo)

      dashPages = Math.max(1, Math.ceil((dashCount ?? 0) / DASH_ASSOC_PAGE_SIZE))

      const porId = new Map<string, DashDashboardAssociacao>()
      for (const linha of dashboards ?? []) {
        porId.set(String(linha.id), {
          id: String(linha.id),
          empresa_id: String(linha.empresa_id),
          nome: String(linha.nome ?? 'Dashboard'),
          ativo: Boolean(linha.ativo),
          componentes: Array.isArray(linha.componentes) ? linha.componentes : [],
        })
      }

      const contextoUsuario = contextoAcessoUsuarioDashboard(alvo, ctx.perfil.addons)
      dashboardsForm = [...porId.values()].map((dashboard) => ({
        id: dashboard.id,
        nome: dashboard.nome,
        ativo: dashboard.ativo,
        classificacao: classificarDashboardParaUsuario({
          dashboard,
          associacao: associados.get(dashboard.id) ?? null,
          contextoUsuario,
        }),
      }))
    }
  }

  return (
    <div className="space-y-6 pb-20 font-sans">
      <BackTextButton
        fallbackHref="/cockpit/administracao/dashboards"
        className="text-xs font-semibold text-gray-500 hover:text-white"
      >
        Voltar
      </BackTextButton>
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
          <Users className="h-5 w-5 text-[#2BAADF]" />
          Associar usuários
        </h1>
        <p className="mt-0.5 text-xs text-gray-400">
          Associe dashboards a usuários ativos desta empresa. A associação não substitui permissões.
        </p>
      </div>

      {usuariosErro && (
        <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          Não foi possível listar os usuários.
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111]">
        {(usuarios ?? []).length === 0 ? (
          <p className="p-8 text-sm text-gray-500">Nenhum usuário ativo nesta empresa.</p>
        ) : (
          <ul className="divide-y divide-[#ffffff08]">
            {(usuarios ?? []).map((usuario) => {
              const id = String(usuario.id)
              const ativo = id === usuarioSelecionado?.id
              return (
                <li key={id} className="flex items-center justify-between gap-3 p-4">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {String(usuario.nome_completo || usuario.email || 'Usuário')}
                    </p>
                    <p className="text-xs text-gray-500">
                      {String(usuario.email ?? 'Sem e-mail')} · {String(usuario.role_global ?? '')}
                    </p>
                  </div>
                  <Link
                    href={`/cockpit/administracao/dashboards/associacoes?usuario=${id}&page=${page}`}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                      ativo
                        ? 'border-[#2BAADF]/40 text-[#2BAADF]'
                        : 'border-[#ffffff10] text-gray-300 hover:text-white'
                    }`}
                  >
                    {ativo ? 'Selecionado' : 'Selecionar'}
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs text-gray-400">
          {page > 1 && (
            <Link
              href={`/cockpit/administracao/dashboards/associacoes?page=${page - 1}${usuarioId ? `&usuario=${usuarioId}` : ''}`}
              className="text-[#2BAADF]"
            >
              Anterior
            </Link>
          )}
          <span>
            Página {page} de {pages}
          </span>
          {page < pages && (
            <Link
              href={`/cockpit/administracao/dashboards/associacoes?page=${page + 1}${usuarioId ? `&usuario=${usuarioId}` : ''}`}
              className="text-[#2BAADF]"
            >
              Próxima
            </Link>
          )}
        </div>
      )}

      {usuarioId && !usuarioSelecionado && (
        <p className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Usuário ativo não encontrado nesta empresa.
        </p>
      )}

      {usuarioSelecionado && (
        <>
          <AssociacoesForm
            usuario={usuarioSelecionado}
            dashboards={dashboardsForm}
            associadosIniciais={associadosIniciais}
            inicialIdInicial={inicialIdInicial}
            onSubmitAction={salvarAssociacoesUsuario}
          />
          {dashPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs text-gray-400">
              {dashPage > 1 && (
                <Link
                  href={`/cockpit/administracao/dashboards/associacoes?usuario=${usuarioSelecionado.id}&page=${page}&dashPage=${dashPage - 1}`}
                  className="text-[#2BAADF]"
                >
                  Dashboards anteriores
                </Link>
              )}
              <span>
                Dashboards {dashPage} de {dashPages}
              </span>
              {dashPage < dashPages && (
                <Link
                  href={`/cockpit/administracao/dashboards/associacoes?usuario=${usuarioSelecionado.id}&page=${page}&dashPage=${dashPage + 1}`}
                  className="text-[#2BAADF]"
                >
                  Próximos dashboards
                </Link>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
