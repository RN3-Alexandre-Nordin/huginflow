'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/utils/supabase/client'
import { PAGE_SIZE_DEFAULT, runNecessidadePendencias } from '@/lib/compras/relatorios/queries'

type TipoPendencia = 'compras' | 'requisicoes'

type Props = {
  empresaId: string
  skuId: string
  sku: string
  tipo: TipoPendencia
  onClose: () => void
}

function texto(value: unknown): string {
  if (value == null || value === '') return '—'
  return String(value)
}

export default function NecessidadePendenciasModal({
  empresaId,
  skuId,
  sku,
  tipo,
  onClose,
}: Props) {
  const [offset, setOffset] = useState(0)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [total, setTotal] = useState(0)

  useEffect(() => {
    let ativo = true
    const supabase = createClient()
    runNecessidadePendencias(empresaId, skuId, tipo, { limit: PAGE_SIZE_DEFAULT, offset }, supabase)
      .then((res) => {
        if (!ativo) return
        if (res.error) {
          setErro(res.error)
          setRows([])
          setTotal(0)
          return
        }
        setErro(null)
        setRows(res.rows)
        setTotal(Number(res.resumo?.total_count ?? res.rows.length) || 0)
      })
      .catch(() => {
        if (!ativo) return
        setErro('Não foi possível carregar as pendências.')
        setRows([])
        setTotal(0)
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [empresaId, skuId, tipo, offset])

  const hasPrev = offset > 0
  const hasNext = offset + PAGE_SIZE_DEFAULT < total
  const fromRow = total === 0 ? 0 : offset + 1
  const toRow = Math.min(offset + PAGE_SIZE_DEFAULT, total)
  const titulo = tipo === 'compras' ? 'Compras aprovadas pendentes' : 'Requisições pendentes'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#ffffff08] px-5 py-3">
          <div>
            <h2 className="text-base font-semibold text-white">{titulo}</h2>
            <p className="text-xs text-gray-500">
              SKU {sku}. Consulta somente leitura, carregada ao abrir o detalhe.
              {tipo === 'requisicoes'
                ? ' Todas as requisições pendentes elegíveis entram como demanda imediata.'
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#ffffff15] px-3 py-1.5 text-xs text-gray-200 hover:bg-[#ffffff08]"
          >
            Fechar
          </button>
        </div>

        <div className="space-y-3 p-5">
          {carregando && <p className="text-xs text-gray-400">Carregando pendências…</p>}
          {erro && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {erro}
            </div>
          )}

          {!carregando && !erro && (
            <div className="overflow-x-auto rounded-xl border border-[#ffffff0a]">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-[#ffffff08] bg-[#0A0A0A] text-[9px] uppercase tracking-wider text-gray-500">
                  {tipo === 'compras' ? (
                    <tr>
                      <th className="px-2 py-1.5">Pedido</th>
                      <th className="px-2 py-1.5">Fornecedor</th>
                      <th className="px-2 py-1.5">Pendente</th>
                      <th className="px-2 py-1.5">Previsão</th>
                      <th className="px-2 py-1.5">Situação</th>
                    </tr>
                  ) : (
                    <tr>
                      <th className="px-2 py-1.5">Requisição</th>
                      <th className="px-2 py-1.5">Requisitante</th>
                      <th className="px-2 py-1.5">Pendente</th>
                      <th className="px-2 py-1.5">Data</th>
                      <th className="px-2 py-1.5">Status</th>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-[#ffffff06]">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-gray-500">
                        Nenhuma pendência para este SKU.
                      </td>
                    </tr>
                  ) : tipo === 'compras' ? (
                    rows.map((row, i) => (
                      <tr key={String(row.pedido_id ?? i)}>
                        <td className="whitespace-nowrap px-2 py-1.5 text-gray-200">{texto(row.pedido)}</td>
                        <td className="px-2 py-1.5 text-gray-200">{texto(row.fornecedor)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-gray-200">
                          {texto(row.quantidade_pendente)} {texto(row.unidade) === '—' ? '' : texto(row.unidade)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-gray-200">
                          {texto(row.previsao_chegada)}
                        </td>
                        <td className="px-2 py-1.5 text-gray-200">{texto(row.situacao)}</td>
                      </tr>
                    ))
                  ) : (
                    rows.map((row, i) => (
                      <tr key={String(row.requisicao_id ?? i)}>
                        <td className="whitespace-nowrap px-2 py-1.5 text-gray-200">
                          {texto(row.requisicao)}
                        </td>
                        <td className="px-2 py-1.5 text-gray-200">{texto(row.requisitante)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-gray-200">
                          {texto(row.quantidade_pendente)} {texto(row.unidade) === '—' ? '' : texto(row.unidade)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-gray-200">
                          {texto(row.data_requisicao)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-gray-200">{texto(row.status)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
              <span>
                {fromRow}–{toRow} de {total}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!hasPrev || carregando}
                  onClick={() => {
                    setCarregando(true)
                    setOffset((atual) => Math.max(0, atual - PAGE_SIZE_DEFAULT))
                  }}
                  className="rounded-xl border border-[#ffffff15] px-3 py-1.5 text-gray-200 disabled:opacity-40"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={!hasNext || carregando}
                  onClick={() => {
                    setCarregando(true)
                    setOffset((atual) => atual + PAGE_SIZE_DEFAULT)
                  }}
                  className="rounded-xl border border-[#ffffff15] px-3 py-1.5 text-gray-200 disabled:opacity-40"
                >
                  Próxima
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
