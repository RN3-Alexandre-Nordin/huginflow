'use client'

import { AlertCircle, LayoutDashboard, Loader2 } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { getDashboardRefetchInterval } from '@/lib/query/polling'
import { atualizarDashboardHome } from '@/app/(app)/cockpit/dashboard-home-actions'
import type { DashHomeItemRender } from '@/lib/dashboard/home'
import { obterComponenteCatalogoDashboard } from '@/lib/dashboard/catalog'
import DashboardCardNumerico from './DashboardCardNumerico'
import DashboardGraficoBarras from './DashboardGraficoBarras'
import DashboardGraficoLinhas from './DashboardGraficoLinhas'
import DashboardGraficoRosca from './DashboardGraficoRosca'
import DashboardListagemTabular from './DashboardListagemTabular'

const LARGURA_CLASS: Record<number, string> = {
  1: 'md:col-span-1',
  2: 'md:col-span-2',
  3: 'md:col-span-3',
  4: 'md:col-span-4',
  5: 'md:col-span-5',
  6: 'md:col-span-6',
  7: 'md:col-span-7',
  8: 'md:col-span-8',
  9: 'md:col-span-9',
  10: 'md:col-span-10',
  11: 'md:col-span-11',
  12: 'md:col-span-12',
}

export default function DashboardHomeRenderer({
  userName,
  userId,
  dashboardId,
  nome,
  descricao,
  itensIniciais,
}: {
  userName: string
  userId: string
  dashboardId: string
  nome: string
  descricao: string | null
  itensIniciais: DashHomeItemRender[]
}) {
  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ['dashboard-home', userId, dashboardId],
    queryFn: () => atualizarDashboardHome(dashboardId),
    initialData: {
      modo: 'personalizado' as const,
      seletor: { opcoes: [], selecionado: dashboardId },
      dashboard: { id: dashboardId, nome, descricao },
      execucao: { itens: itensIniciais, provedoresConsultados: [], consultasProvedor: 0 },
      consultas: { associacoes: 0, dashboards: 0, provedores: 0 },
    },
    staleTime: getDashboardRefetchInterval(),
    refetchOnMount: false,
    refetchInterval: getDashboardRefetchInterval(),
  })

  const recusa = data?.modo === 'recusado' ? data.error : null
  const falha =
    recusa ||
    (isError ? (error instanceof Error ? error.message : 'Falha ao carregar o dashboard.') : null)
  const itens = data?.modo === 'personalizado' ? data.execucao.itens : []
  const acessoPerdido = Boolean(falha)

  return (
    <div
      data-testid="dashboard-home-personalizado"
      className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-20"
    >
      <div className="flex flex-col gap-2">
        <h2 className="flex items-center gap-3 text-3xl font-black uppercase italic tracking-tight text-orange-500">
          {nome}
          <LayoutDashboard className="h-6 w-6" />
        </h2>
        <p className="text-sm font-medium text-gray-400">
          Olá, <span className="font-bold text-white">{userName}</span>.
          {descricao ? ` ${descricao}` : ' Acompanhe os indicadores autorizados deste dashboard.'}
        </p>
      </div>

      {isLoading && itensIniciais.length === 0 && (
        <div
          data-testid="dashboard-home-loading"
          className="flex items-center justify-center gap-3 rounded-2xl border border-[#ffffff0a] bg-[#111111] p-10 text-gray-400"
        >
          <Loader2 className="h-6 w-6 animate-spin" />
          Carregando dashboard...
        </div>
      )}

      {acessoPerdido && (
        <div
          data-testid="dashboard-home-erro"
          className="rounded-2xl border border-red-500/20 bg-red-500/10 p-6 text-red-300"
        >
          <p className="flex items-center gap-2 font-bold">
            <AlertCircle className="h-4 w-4" />
            Não foi possível carregar o dashboard.
          </p>
          <p className="mt-2 text-sm text-red-200/80">{falha}</p>
        </div>
      )}

      {!acessoPerdido && (
        <div data-testid="dashboard-home-grade" className="grid grid-cols-1 gap-4 md:grid-cols-12">
          {(itens.length > 0 ? itens : itensIniciais).map((item) => (
            <div
              key={item.codigo}
              className={LARGURA_CLASS[item.largura] ?? 'md:col-span-12'}
              style={{ order: item.ordem }}
            >
              {item.formato === 'tabela' ? (
                <DashboardListagemTabular
                  codigo={item.codigo}
                  nome={item.nome}
                  estado={isFetching && itens.length === 0 ? 'carregando' : item.estado}
                  registros={item.registros}
                  hrefsRegistro={item.hrefsRegistro}
                  hrefGeral={item.destinoGeralHref}
                  error={item.error}
                  limiteRegistros={item.limiteRegistros}
                />
              ) : item.formato === 'card' ? (
                <DashboardCardNumerico
                  codigo={item.codigo}
                  nome={item.nome}
                  descricao={item.descricao}
                  estado={item.estado}
                  valor={item.valor}
                  formatoValor={obterComponenteCatalogoDashboard(item.codigo)?.formatoValor}
                  error={item.error}
                  href={item.destinoGeralHref}
                  sinalizacao={item.sinalizacao}
                  sinalizacaoTexto={item.sinalizacaoTexto}
                />
              ) : item.formato === 'barras' ? (
                <DashboardGraficoBarras
                  codigo={item.codigo}
                  nome={item.nome}
                  descricao={item.descricao}
                  estado={item.estado}
                  series={item.series}
                  unidade={item.unidade}
                  total={item.total}
                  error={item.error}
                  hrefGeral={item.destinoGeralHref}
                />
              ) : item.formato === 'rosca' ? (
                <DashboardGraficoRosca
                  codigo={item.codigo}
                  nome={item.nome}
                  descricao={item.descricao}
                  estado={item.estado}
                  series={item.series}
                  unidade={item.unidade}
                  total={item.total}
                  error={item.error}
                  hrefGeral={item.destinoGeralHref}
                />
              ) : item.formato === 'linhas' ? (
                <DashboardGraficoLinhas
                  codigo={item.codigo}
                  nome={item.nome}
                  descricao={item.descricao}
                  estado={item.estado}
                  series={item.series}
                  unidade={item.unidade}
                  total={item.total}
                  error={item.error}
                  fuso={item.fuso}
                  periodo={item.periodo}
                  inicio={item.inicio}
                  fim={item.fim}
                  hrefGeral={item.destinoGeralHref}
                />
              ) : (
                <DashboardCardNumerico
                  codigo={item.codigo}
                  nome={item.nome}
                  descricao={item.descricao}
                  estado="indisponivel"
                  error="Este formato ainda não possui renderizador com dados reais."
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
