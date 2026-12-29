'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import ReportExportBar from '@/components/estoque/relatorios/ReportExportBar'
import GerarPedidoModal from '@/components/compras/relatorios/GerarPedidoModal'
import NecessidadePendenciasModal from '@/components/compras/relatorios/NecessidadePendenciasModal'

type Column = { key: string; label: string; format?: 'money' | 'number' | 'qtd' }

type Props = {
  title: string
  columns: Column[]
  rows: Record<string, unknown>[]
  fileBase: string
  podeGerarPedido: boolean
  empresaId: string
}

const HEADER_LINES: Record<string, [string, string]> = {
  sku: ['SKU', ''],
  descricao: ['Descrição', ''],
  classe_abc: ['ABC', ''],
  fornecedor: ['Fornecedor', 'padrão'],
  unidade_estoque: ['Unidade', 'estoque'],
  saldo_atual: ['Saldo', 'atual'],
  estoque_minimo: ['Estoque', 'mínimo'],
  ponto_reposicao: ['Ponto de', 'reposição'],
  estoque_maximo: ['Estoque', 'máximo'],
  lead_time_dias: ['Lead', 'time'],
  qtd_pendente: ['Compras', 'aprovadas'],
  qtd_aguardando_aprovacao: ['Aguardando', 'aprovação'],
  qtd_prevista_horizonte: ['Compras no', 'horizonte'],
  qtd_requisicoes_pendentes: ['Requisições', 'pendentes'],
  saldo_disponivel: ['Saldo', 'disponível'],
  posicao_projetada: ['Posição no', 'horizonte'],
  posicao_total: ['Posição', 'total'],
  proxima_chegada: ['Próxima', 'chegada'],
  quantidade_sugerida: ['Qtd', 'sugerida'],
  situacao: ['Situação', ''],
}

function chaveLinha(row: Record<string, unknown>, index: number): string {
  return String(row.sku_id ?? row.sku ?? index)
}

function skuValido(row: Record<string, unknown>): boolean {
  return row.cadastro_incompleto !== true && row.quantidade_sugerida != null && Boolean(row.sku_id)
}

function qtdPositiva(value: unknown): boolean {
  const n = Number(value)
  return Number.isFinite(n) && n > 0
}

function textoProximaChegada(row: Record<string, unknown>): string {
  const data = row.proxima_chegada == null || row.proxima_chegada === '' ? '' : String(row.proxima_chegada)
  const avisos: string[] = []
  if (row.pedido_atrasado === true) avisos.push('atrasado')
  if (row.pedido_sem_previsao === true) avisos.push('sem previsão')
  if (!data && avisos.length === 0) return ''
  if (!data) return avisos.join(' · ')
  return avisos.length ? `${data} · ${avisos.join(' · ')}` : data
}

export default function NecessidadeComprasTable({
  title,
  columns,
  rows,
  fileBase,
  podeGerarPedido,
  empresaId,
}: Props) {
  const router = useRouter()
  const [selecionados, setSelecionados] = useState<Record<string, boolean>>({})
  const [modalAberto, setModalAberto] = useState(false)
  const [detalhe, setDetalhe] = useState<{
    skuId: string
    sku: string
    tipo: 'compras' | 'requisicoes'
  } | null>(null)

  const exportRows = useMemo(() => {
    return rows.map((row) => {
      const out: Record<string, unknown> = {}
      for (const c of columns) {
        out[c.key] = c.key === 'proxima_chegada' ? textoProximaChegada(row) : (row[c.key] ?? '')
      }
      return out
    })
  }, [columns, rows])

  const linhasSelecionadas = rows.filter((row, index) => selecionados[chaveLinha(row, index)] && skuValido(row))
  const podeAbrir = podeGerarPedido && linhasSelecionadas.length > 0

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {podeGerarPedido ? (
          <button
            type="button"
            disabled={!podeAbrir}
            onClick={() => setModalAberto(true)}
            className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
          >
            Gerar pedido
          </button>
        ) : (
          <span />
        )}
        <ReportExportBar title={title} columns={columns} rows={exportRows} fileBase={fileBase} />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-[#ffffff0a] bg-[#111111]">
        <table className="w-full min-w-[1100px] text-left text-[11px]">
          <thead className="border-b border-[#ffffff08] bg-[#0A0A0A] text-[9px] uppercase tracking-wider text-gray-500">
            <tr>
              {podeGerarPedido ? <th className="w-8 px-2 py-1.5"> </th> : null}
              {columns.map((c) => {
                const lines = HEADER_LINES[c.key] || [c.label, '']
                return (
                  <th key={c.key} className="px-2 py-1.5 leading-tight">
                    <span className="block">{lines[0]}</span>
                    {lines[1] ? <span className="block">{lines[1]}</span> : null}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ffffff06]">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length + (podeGerarPedido ? 1 : 0)}
                  className="px-3 py-8 text-center text-gray-500"
                >
                  Nenhum dado para os filtros informados.
                </td>
              </tr>
            ) : (
              rows.map((row, index) => {
                const chave = chaveLinha(row, index)
                const valido = skuValido(row)
                return (
                  <tr key={chave} className="hover:bg-[#ffffff04]">
                    {podeGerarPedido ? (
                      <td className="px-2 py-1.5">
                        <input
                          type="checkbox"
                          disabled={!valido}
                          checked={Boolean(selecionados[chave])}
                          onChange={(e) =>
                            setSelecionados((atual) => ({ ...atual, [chave]: e.target.checked }))
                          }
                          aria-label={`Selecionar SKU ${String(row.sku ?? '')}`}
                        />
                      </td>
                    ) : null}
                    {columns.map((c) => {
                      const clicavelCompras = c.key === 'qtd_pendente' && qtdPositiva(row.qtd_pendente)
                      const clicavelReq =
                        c.key === 'qtd_requisicoes_pendentes' && qtdPositiva(row.qtd_requisicoes_pendentes)
                      const conteudo =
                        c.key === 'proxima_chegada' ? textoProximaChegada(row) : String(row[c.key] ?? '')
                      return (
                        <td key={c.key} className="whitespace-nowrap px-2 py-1.5 text-gray-200">
                          {clicavelCompras || clicavelReq ? (
                            <button
                              type="button"
                              className="text-[#2BAADF] underline-offset-2 hover:underline"
                              onClick={() =>
                                setDetalhe({
                                  skuId: String(row.sku_id),
                                  sku: String(row.sku ?? ''),
                                  tipo: clicavelCompras ? 'compras' : 'requisicoes',
                                })
                              }
                            >
                              {conteudo}
                            </button>
                          ) : (
                            conteudo
                          )}
                        </td>
                      )
                    })}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {podeGerarPedido && modalAberto && (
        <GerarPedidoModal
          selecionados={linhasSelecionadas.map((row) => ({
            sku_id: String(row.sku_id),
            sku: String(row.sku ?? ''),
            descricao: String(row.descricao ?? ''),
            quantidade_sugerida:
              row.quantidade_sugerida == null || row.quantidade_sugerida === ''
                ? null
                : Number(row.quantidade_sugerida),
          }))}
          onClose={() => setModalAberto(false)}
          onGerado={() => {
            setSelecionados({})
            router.refresh()
          }}
        />
      )}

      {detalhe && (
        <NecessidadePendenciasModal
          empresaId={empresaId}
          skuId={detalhe.skuId}
          sku={detalhe.sku}
          tipo={detalhe.tipo}
          onClose={() => setDetalhe(null)}
        />
      )}
    </div>
  )
}
