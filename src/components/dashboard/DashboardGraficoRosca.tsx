import Link from 'next/link'
import { AlertCircle, Loader2 } from 'lucide-react'
import {
  DASHBOARD_GRAFICO_CORES,
  consolidarSeriesRosca,
  formatarValorGrafico,
  rotuloUnidadeGrafico,
  type DashboardSerieGrafico,
} from './grafico-dashboard'
import { hrefCategoriaGrafico, hrefGeralGrafico, serieGraficoEhOutros } from './navegacao-grafico'

const RAIO = 54
const CIRCUNFERENCIA = 2 * Math.PI * RAIO

export default function DashboardGraficoRosca({
  codigo,
  nome,
  descricao,
  estado,
  series,
  unidade,
  total,
  error,
  hrefGeral,
}: {
  codigo: string
  nome: string
  descricao: string
  estado: 'ok' | 'vazio' | 'erro' | 'indisponivel' | 'carregando'
  series?: readonly DashboardSerieGrafico[]
  unidade?: string
  total?: number
  error?: string
  hrefGeral?: string | null
}) {
  const unidadeAtual = unidade ?? 'quantidade'
  const itens = consolidarSeriesRosca(series ?? [])
  const somaSeries = itens.reduce((soma, item) => soma + item.valor, 0)
  const totalCompleto = total != null && Number.isFinite(total) ? total : somaSeries
  const destinoGeral = hrefGeralGrafico(hrefGeral)

  let acumulado = 0

  return (
    <section
      data-testid={`dashboard-rosca-${codigo}`}
      className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-6"
    >
      <div className="mb-4">
        <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">{codigo}</p>
        {destinoGeral && estado === 'ok' ? (
          <h3 className="text-lg font-bold text-white">
            <Link
              href={destinoGeral}
              data-testid={`dashboard-rosca-link-${codigo}`}
              className="hover:text-orange-400"
            >
              {nome}
            </Link>
          </h3>
        ) : (
          <h3 className="text-lg font-bold text-white">{nome}</h3>
        )}
        <p className="mt-1 text-[11px] text-gray-600">{descricao}</p>
      </div>

      {estado === 'carregando' ? (
        <div className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando gráfico...
        </div>
      ) : estado === 'erro' || estado === 'indisponivel' ? (
        <div className="text-red-300">
          <p className="flex items-center gap-2 text-sm font-bold">
            <AlertCircle className="h-4 w-4" />
            Não foi possível carregar o gráfico.
          </p>
          {error && <p className="mt-2 text-xs text-red-200/80">{error}</p>}
        </div>
      ) : estado === 'vazio' || itens.length === 0 || totalCompleto <= 0 ? (
        <p data-testid={`dashboard-rosca-vazio-${codigo}`} className="text-sm text-gray-500">
          Nenhum dado agregado para exibir.
        </p>
      ) : (
        <div className="flex flex-col gap-5 md:flex-row md:items-center">
          <div className="relative mx-auto h-40 w-40 shrink-0">
            <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" aria-hidden="true">
              <circle cx="70" cy="70" r={RAIO} fill="none" stroke="#ffffff0a" strokeWidth="16" />
              {itens.map((item, index) => {
                const fracao = totalCompleto > 0 ? item.valor / totalCompleto : 0
                const comprimento = fracao * CIRCUNFERENCIA
                const offset = acumulado
                acumulado += comprimento
                return (
                  <circle
                    key={item.id}
                    cx="70"
                    cy="70"
                    r={RAIO}
                    fill="none"
                    stroke={DASHBOARD_GRAFICO_CORES[index % DASHBOARD_GRAFICO_CORES.length]}
                    strokeWidth="16"
                    strokeDasharray={`${comprimento} ${CIRCUNFERENCIA - comprimento}`}
                    strokeDashoffset={-offset}
                  />
                )
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              {destinoGeral ? (
                <Link
                  href={destinoGeral}
                  data-testid={`dashboard-rosca-total-${codigo}`}
                  className="text-lg font-black text-white hover:text-orange-400"
                >
                  {formatarValorGrafico(totalCompleto, unidadeAtual)}
                </Link>
              ) : (
                <p className="text-lg font-black text-white">
                  {formatarValorGrafico(totalCompleto, unidadeAtual)}
                </p>
              )}
              <p className="text-[10px] uppercase tracking-wider text-gray-500">
                {rotuloUnidadeGrafico(unidadeAtual)}
              </p>
            </div>
          </div>
          <ul
            data-testid={`dashboard-rosca-legenda-${codigo}`}
            className="min-w-0 flex-1 space-y-2 text-sm"
          >
            {itens.map((item, index) => {
              const hrefCategoria = serieGraficoEhOutros(item)
                ? destinoGeral
                : hrefCategoriaGrafico({
                    codigo,
                    serie: item,
                    hrefGeral: destinoGeral,
                  })
              return (
                <li key={item.id} className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2 text-gray-300">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: DASHBOARD_GRAFICO_CORES[index % DASHBOARD_GRAFICO_CORES.length],
                      }}
                    />
                    {hrefCategoria ? (
                      <Link
                        href={hrefCategoria}
                        data-testid={`dashboard-rosca-categoria-${codigo}-${item.id}`}
                        className="truncate hover:text-orange-400"
                      >
                        {item.categoria}
                      </Link>
                    ) : (
                      <span className="truncate">{item.categoria}</span>
                    )}
                  </span>
                  <span className="shrink-0 font-bold text-white">
                    {formatarValorGrafico(item.valor, unidadeAtual)}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}
