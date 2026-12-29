import Link from 'next/link'
import { AlertCircle, Loader2 } from 'lucide-react'
import {
  DASHBOARD_GRAFICO_CORES,
  formatarValorGrafico,
  ordenarSerieTemporal,
  rotuloUnidadeGrafico,
  serieTemporalSemEventos,
  type DashboardSerieGrafico,
} from './grafico-dashboard'
import { hrefCategoriaGrafico, hrefGeralGrafico } from './navegacao-grafico'

const LARGURA = 560
const ALTURA = 220
const PAD_X = 36
const PAD_Y = 24

function formatarDataCurta(valor: string): string {
  const [year, month, day] = valor.split('-')
  if (!year || !month || !day) return valor
  return `${day}/${month}`
}

export default function DashboardGraficoLinhas({
  codigo,
  nome,
  descricao,
  estado,
  series,
  unidade,
  total,
  error,
  fuso,
  periodo,
  inicio,
  fim,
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
  fuso?: string
  periodo?: string
  inicio?: string
  fim?: string
  hrefGeral?: string | null
}) {
  const unidadeAtual = unidade ?? 'quantidade'
  const itens = ordenarSerieTemporal(series ?? [])
  const maximo = Math.max(...itens.map((item) => item.valor), 0)
  const larguraUtil = LARGURA - PAD_X * 2
  const alturaUtil = ALTURA - PAD_Y * 2
  const pontos = itens.map((item, index) => {
    const x = itens.length <= 1 ? PAD_X + larguraUtil / 2 : PAD_X + (index / (itens.length - 1)) * larguraUtil
    const y = PAD_Y + alturaUtil - (maximo > 0 ? (item.valor / maximo) * alturaUtil : 0)
    return { ...item, x, y }
  })
  const caminho = pontos.map((ponto, index) => `${index === 0 ? 'M' : 'L'} ${ponto.x} ${ponto.y}`).join(' ')
  const ausenciaEventos = serieTemporalSemEventos(itens)
  const destinoGeral = hrefGeralGrafico(hrefGeral)

  return (
    <section
      data-testid={`dashboard-linhas-${codigo}`}
      className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-6"
    >
      <div className="mb-4">
        <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">{codigo}</p>
        {destinoGeral && estado === 'ok' ? (
          <h3 className="text-lg font-bold text-white">
            <Link
              href={destinoGeral}
              data-testid={`dashboard-linhas-link-${codigo}`}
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
            Dados do gráfico indisponíveis.
          </p>
          {error && <p className="mt-2 text-xs text-red-200/80">{error}</p>}
        </div>
      ) : estado === 'vazio' || itens.length === 0 ? (
        <p data-testid={`dashboard-linhas-vazio-${codigo}`} className="text-sm text-gray-500">
          Série temporal indisponível para o período.
        </p>
      ) : (
        <div className="space-y-4">
          <p className="text-xs font-medium text-gray-500">
            {rotuloUnidadeGrafico(unidadeAtual)}
            {total != null ? ` · Total ${formatarValorGrafico(total, unidadeAtual)}` : ''}
            {periodo ? ` · Período ${periodo}` : ''}
            {inicio && fim ? ` (${formatarDataCurta(inicio)}–${formatarDataCurta(fim)})` : ''}
            {fuso ? ` · Fuso ${fuso}` : ''}
          </p>
          {ausenciaEventos && (
            <p data-testid={`dashboard-linhas-sem-eventos-${codigo}`} className="text-sm text-gray-500">
              Nenhum evento no período. A série permanece disponível com valores zero.
            </p>
          )}
          <svg
            viewBox={`0 0 ${LARGURA} ${ALTURA}`}
            className="h-56 w-full"
            role="img"
            aria-label={`${nome}: série temporal`}
          >
            <line
              x1={PAD_X}
              y1={ALTURA - PAD_Y}
              x2={LARGURA - PAD_X}
              y2={ALTURA - PAD_Y}
              stroke="#ffffff14"
            />
            <path d={caminho} fill="none" stroke={DASHBOARD_GRAFICO_CORES[0]} strokeWidth="2.5" />
            {pontos.map((ponto) => (
              <g key={ponto.id}>
                <circle cx={ponto.x} cy={ponto.y} r="3.5" fill={DASHBOARD_GRAFICO_CORES[0]} />
                <text
                  x={ponto.x}
                  y={ponto.y - 8}
                  textAnchor="middle"
                  className="fill-gray-300"
                  fontSize="10"
                >
                  {formatarValorGrafico(ponto.valor, unidadeAtual)}
                </text>
              </g>
            ))}
            {pontos.map((ponto, index) =>
              index === 0 || index === pontos.length - 1 || pontos.length <= 8 ? (
                <text
                  key={`eixo-${ponto.id}`}
                  x={ponto.x}
                  y={ALTURA - 6}
                  textAnchor="middle"
                  className="fill-gray-500"
                  fontSize="10"
                >
                  {formatarDataCurta(ponto.categoria)}
                </text>
              ) : null,
            )}
          </svg>
          <ul
            data-testid={`dashboard-linhas-legenda-${codigo}`}
            className="flex flex-wrap gap-3 pt-1 text-[11px] text-gray-500"
          >
            <li className="flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: DASHBOARD_GRAFICO_CORES[0] }}
              />
              {rotuloUnidadeGrafico(unidadeAtual)}
            </li>
            {itens.map((item) => {
              const hrefCategoria = hrefCategoriaGrafico({
                codigo,
                serie: item,
                hrefGeral: destinoGeral,
              })
              const rotulo = `${formatarDataCurta(item.categoria)}: ${formatarValorGrafico(item.valor, unidadeAtual)}`
              return (
                <li key={`valor-${item.id}`}>
                  {hrefCategoria ? (
                    <Link
                      href={hrefCategoria}
                      data-testid={`dashboard-linhas-categoria-${codigo}-${item.id}`}
                      className="hover:text-orange-400"
                    >
                      {rotulo}
                    </Link>
                  ) : (
                    rotulo
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}
