import Link from 'next/link'
import { AlertCircle, Loader2 } from 'lucide-react'
import {
  DASHBOARD_GRAFICO_CORES,
  formatarValorGrafico,
  rotuloUnidadeGrafico,
  type DashboardSerieGrafico,
} from './grafico-dashboard'
import { hrefCategoriaGrafico, hrefGeralGrafico } from './navegacao-grafico'

export default function DashboardGraficoBarras({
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
  const itens = series ?? []
  const maximo = Math.max(...itens.map((item) => item.valor), 0)
  const destinoGeral = hrefGeralGrafico(hrefGeral)

  return (
    <section
      data-testid={`dashboard-barras-${codigo}`}
      className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-6"
    >
      <div className="mb-4">
        <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">{codigo}</p>
        {destinoGeral && estado === 'ok' ? (
          <h3 className="text-lg font-bold text-white">
            <Link
              href={destinoGeral}
              data-testid={`dashboard-barras-link-${codigo}`}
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
      ) : estado === 'vazio' || itens.length === 0 ? (
        <p data-testid={`dashboard-barras-vazio-${codigo}`} className="text-sm text-gray-500">
          Nenhum dado agregado para exibir.
        </p>
      ) : (
        <div className="space-y-4">
          <p className="text-xs font-medium text-gray-500">
            {rotuloUnidadeGrafico(unidadeAtual)}
            {total != null ? ` · Total ${formatarValorGrafico(total, unidadeAtual)}` : ''}
          </p>
          <ul className="space-y-3">
            {itens.map((item, index) => {
              const largura = maximo > 0 ? Math.max((item.valor / maximo) * 100, 2) : 0
              const cor = DASHBOARD_GRAFICO_CORES[index % DASHBOARD_GRAFICO_CORES.length]
              const hrefCategoria = hrefCategoriaGrafico({
                codigo,
                serie: item,
                hrefGeral: destinoGeral,
              })
              return (
                <li key={item.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    {hrefCategoria ? (
                      <Link
                        href={hrefCategoria}
                        data-testid={`dashboard-barras-categoria-${codigo}-${item.id}`}
                        className="truncate font-medium text-gray-300 hover:text-orange-400"
                      >
                        {item.categoria}
                      </Link>
                    ) : (
                      <span className="truncate font-medium text-gray-300">{item.categoria}</span>
                    )}
                    <span className="shrink-0 font-bold text-white">
                      {formatarValorGrafico(item.valor, unidadeAtual)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-[#ffffff0a]">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${largura}%`, backgroundColor: cor }}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
          <ul
            data-testid={`dashboard-barras-legenda-${codigo}`}
            className="flex flex-wrap gap-3 pt-1 text-[11px] text-gray-500"
          >
            {itens.map((item, index) => (
              <li key={`legenda-${item.id}`} className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: DASHBOARD_GRAFICO_CORES[index % DASHBOARD_GRAFICO_CORES.length],
                  }}
                />
                {item.categoria}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
