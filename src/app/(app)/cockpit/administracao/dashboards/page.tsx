import Link from 'next/link'
import { redirect } from 'next/navigation'
import { LayoutDashboard, Plus, Users } from 'lucide-react'
import BackTextButton from '@/components/BackTextButton'
import { lerConfiguracaoDashboard } from '@/lib/dashboard/configuracao'
import { listarBibliotecaModelosDashboard } from '@/lib/dashboard/modelos'
import { contextoAdminDashboard } from './contexto'
import AtivacaoDashboard from './AtivacaoDashboard'
import CriarModeloButton from './CriarModeloButton'
import DuplicarDashboard from './DuplicarDashboard'
import ExcluirDashboardButton from './ExcluirDashboardButton'

export const metadata = { title: 'Dashboards | HuginFlow' }

const PAGE_SIZE = 50
const LIST_COLUNAS =
  'id, empresa_id, nome, descricao, ativo, componentes, familias_modo, familia_ids, created_at, updated_at'

const ABAS = [
  {
    id: 'empresa',
    label: 'Dashboards da empresa',
    hint: 'Cadastros desta empresa, com situação e ações.',
    href: '/cockpit/administracao/dashboards',
  },
  {
    id: 'modelos',
    label: 'Modelos HuginFlow',
    hint: 'Modelos imutáveis para consulta e cópia.',
    href: '/cockpit/administracao/dashboards?aba=modelos',
  },
] as const

function AcessoNegado() {
  return (
    <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-8 text-sm text-gray-400">
      Configuração de dashboards disponível apenas ao administrador da empresa.
    </div>
  )
}

export default async function DashboardsPage(props: {
  searchParams: Promise<{ page?: string; aba?: string; excluido?: string }>
}) {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) return <AcessoNegado />

  const searchParams = await props.searchParams
  const aba = searchParams.aba === 'modelos' ? 'modelos' : 'empresa'
  const page = Math.max(1, Number(searchParams.page) || 1)
  const from = (page - 1) * PAGE_SIZE
  const to = from + PAGE_SIZE - 1
  const excluido = searchParams.excluido === '1'

  let rows: Array<Record<string, unknown>> = []
  let total = 0
  let pages = 1
  let error: { message?: string } | null = null
  let modelos: ReturnType<typeof listarBibliotecaModelosDashboard> = []

  if (aba === 'empresa') {
    const consulta = await ctx.supabase
      .from('dash_configuracoes')
      .select(LIST_COLUNAS, { count: 'exact' })
      .eq('empresa_id', ctx.empresaId)
      .order('updated_at', { ascending: false })
      .range(from, to)

    rows = (consulta.data ?? []) as Array<Record<string, unknown>>
    total = consulta.count ?? 0
    pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
    error = consulta.error

    if (!error && page > 1 && rows.length === 0) {
      const destino = Math.min(page - 1, pages)
      const params = new URLSearchParams()
      if (destino > 1) params.set('page', String(destino))
      if (excluido) params.set('excluido', '1')
      const query = params.toString()
      redirect(query ? `/cockpit/administracao/dashboards?${query}` : '/cockpit/administracao/dashboards')
    }
  } else {
    modelos = listarBibliotecaModelosDashboard(ctx.perfil)
  }

  return (
    <div className="space-y-6 pb-20 font-sans">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <BackTextButton
            fallbackHref="/cockpit/administracao"
            className="mb-3 text-xs font-semibold text-gray-500 hover:text-white"
          >
            Voltar
          </BackTextButton>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <LayoutDashboard className="h-5 w-5 text-[#2BAADF]" />
            Dashboards
          </h1>
          <p className="mt-0.5 text-xs text-gray-400">
            Cadastro e configuração visual dos dashboards desta empresa.
          </p>
        </div>
        {aba === 'empresa' ? (
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-start">
            <Link
              href="/cockpit/administracao/dashboards/associacoes"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#2BAADF]/25 bg-[#2BAADF]/10 px-4 py-2.5 text-sm font-semibold text-[#2BAADF]"
            >
              <Users className="h-4 w-4" /> Associar usuários
            </Link>
            <Link
              href="/cockpit/administracao/dashboards/novo"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2.5 text-sm font-semibold text-white"
            >
              <Plus className="h-4 w-4" /> Novo dashboard
            </Link>
          </div>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111]">
        <div className="border-b border-[#ffffff0a] bg-[#0A0A0A]/80 px-3 pt-3 pb-2 sm:px-4">
          <nav className="grid grid-cols-2 gap-1.5" role="tablist" aria-label="Dashboards">
            {ABAS.map((item) => {
              const active = item.id === aba
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  role="tab"
                  aria-selected={active}
                  className={`rounded-xl px-2.5 py-2.5 text-left transition-all ${
                    active
                      ? 'border border-[#2BAADF]/25 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]'
                      : 'border border-transparent text-gray-400 hover:bg-[#ffffff08] hover:text-white'
                  }`}
                >
                  <span className="block text-sm font-semibold leading-tight tracking-tight">
                    {item.label}
                  </span>
                  <span className="mt-0.5 block line-clamp-2 text-[10px] leading-snug text-gray-500">
                    {item.hint}
                  </span>
                </Link>
              )
            })}
          </nav>
        </div>
      </div>

      {excluido && aba === 'empresa' ? (
        <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300" role="status">
          Dashboard excluído.
        </p>
      ) : null}

      {aba === 'empresa' ? (
        <>
          {error && (
            <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              Não foi possível listar os dashboards.
            </p>
          )}

          <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111]">
            {rows.length === 0 ? (
              <p className="p-8 text-sm text-gray-500">Nenhum dashboard cadastrado nesta empresa.</p>
            ) : (
              <ul className="divide-y divide-[#ffffff08]">
                {rows.map((linha) => {
                  const lida = lerConfiguracaoDashboard(linha, ctx.perfil)
                  const nome = lida.ok ? lida.configuracao.nome : String(linha.nome ?? 'Dashboard')
                  const descricao = lida.ok
                    ? lida.configuracao.descricao
                    : linha.descricao == null
                      ? null
                      : String(linha.descricao)
                  const ativo = Boolean(linha.ativo)
                  const quantidade = lida.ok
                    ? lida.configuracao.componentes.length
                    : Array.isArray(linha.componentes)
                      ? linha.componentes.length
                      : 0

                  return (
                    <li key={String(linha.id)} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-semibold text-white">{nome}</p>
                        <p className="text-xs text-gray-500">
                          {descricao || 'Sem descrição'} · {quantidade} componente(s) ·{' '}
                          {ativo ? 'Ativo' : 'Inativo'}
                          {lida.ok
                            ? lida.configuracao.familias_modo === 'selecionadas'
                              ? ` · ${lida.configuracao.familia_ids.length} família(s)`
                              : ' · Todas as famílias'
                            : ''}
                          {!lida.ok ? ' · Configuração inválida' : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <AtivacaoDashboard id={String(linha.id)} ativo={ativo} />
                        <DuplicarDashboard id={String(linha.id)} />
                        <Link
                          href={`/cockpit/administracao/dashboards/${linha.id}`}
                          className="rounded-lg border border-[#2BAADF]/25 px-3 py-1.5 text-xs font-semibold text-[#2BAADF]"
                        >
                          Editar
                        </Link>
                        <ExcluirDashboardButton
                          id={String(linha.id)}
                          nome={nome}
                          ativo={ativo}
                          page={page}
                          quantidadeNaPagina={rows.length}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {pages > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs text-gray-400">
              {page > 1 && (
                <Link href={`/cockpit/administracao/dashboards?page=${page - 1}`} className="text-[#2BAADF]">
                  Anterior
                </Link>
              )}
              <span>
                Página {page} de {pages}
              </span>
              {page < pages && (
                <Link href={`/cockpit/administracao/dashboards?page=${page + 1}`} className="text-[#2BAADF]">
                  Próxima
                </Link>
              )}
            </div>
          )}
        </>
      ) : (
        <CriarModeloButton modelos={modelos} />
      )}
    </div>
  )
}
