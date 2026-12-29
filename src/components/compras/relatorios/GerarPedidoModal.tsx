'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import SearchableSelect from '@/components/SearchableSelect'
import { TIPO_COMPRA_LABEL, type TipoCompra } from '@/lib/compras/tipos'
import {
  carregarDadosGeracaoPedido,
  gerarPedidoReposicao,
} from '@/app/(app)/cockpit/compras/relatorios/necessidade-compras-actions'

type SkuLinha = {
  sku_id: string
  sku: string
  descricao: string
  quantidade_sugerida: number | null
}

type ItemGeracao = {
  sku_id: string
  sku: string
  descricao: string
  unidade_estoque: string
  unidade_compra: string
  preco_custo: number | string | null
  lead_time_dias: number | null
  fornecedor_padrao_id: string | null
  fornecedor_nome: string | null
  fator_compra_estoque: number | string | null
  conversao_inconsistente: boolean
}

type Pessoa = { id: string; nome: string; email?: string | null }

type Props = {
  selecionados: SkuLinha[]
  onClose: () => void
  onGerado: () => void
}

const TIPOS_MATERIAL: TipoCompra[] = ['produtivo', 'consumo']

function num(value: unknown): number | null {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function qtdCompra(sugeridaEstoque: number | null, fator: number | null): string {
  if (sugeridaEstoque == null || fator == null || fator <= 0) return ''
  const qtd = sugeridaEstoque / fator
  if (!Number.isFinite(qtd)) return ''
  return String(Math.round(qtd * 10000) / 10000)
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + days)
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export default function GerarPedidoModal({ selecionados, onClose, onGerado }: Props) {
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [hoje, setHoje] = useState('')
  const [itensDb, setItensDb] = useState<ItemGeracao[]>([])
  const [fornecedores, setFornecedores] = useState<Pessoa[]>([])
  const [compradores, setCompradores] = useState<Pessoa[]>([])
  const [fornecedorId, setFornecedorId] = useState('')
  const [compradorId, setCompradorId] = useState('')
  const [tipo, setTipo] = useState<TipoCompra>('produtivo')
  const [previsao, setPrevisao] = useState('')
  const [qtds, setQtds] = useState<Record<string, string>>({})
  const [precos, setPrecos] = useState<Record<string, string>>({})
  const [enviando, setEnviando] = useState(false)
  const [chave] = useState(() => crypto.randomUUID())
  const [sucesso, setSucesso] = useState<{ id: string; numero: string; status: string } | null>(null)

  const sugeridas = useMemo(() => {
    const map = new Map<string, number | null>()
    for (const row of selecionados) map.set(row.sku_id, row.quantidade_sugerida)
    return map
  }, [selecionados])

  async function abrir() {
    setCarregando(true)
    setErro(null)
    const res = await carregarDadosGeracaoPedido(selecionados.map((s) => s.sku_id))
    if (res.error || !res.data) {
      setErro(res.error || 'Não foi possível carregar os SKUs selecionados.')
      setCarregando(false)
      return
    }
    const data = res.data
    const itens = Array.isArray(data.itens) ? (data.itens as ItemGeracao[]) : []
    const fors = Array.isArray(data.fornecedores) ? (data.fornecedores as Pessoa[]) : []
    const comps = Array.isArray(data.compradores) ? (data.compradores as Pessoa[]) : []
    const dataHoje = String(data.hoje || '')
    setHoje(dataHoje)
    setItensDb(itens)
    setFornecedores(fors)
    setCompradores(comps)

    const padroes = [...new Set(itens.map((i) => i.fornecedor_padrao_id).filter(Boolean))] as string[]
    setFornecedorId(padroes.length === 1 ? padroes[0] : '')

    const lead = Math.max(0, ...itens.map((i) => Number(i.lead_time_dias) || 0))
    setPrevisao(dataHoje ? addDaysIso(dataHoje, lead) : '')

    const nextQtd: Record<string, string> = {}
    const nextPreco: Record<string, string> = {}
    for (const item of itens) {
      const fator = item.conversao_inconsistente ? null : num(item.fator_compra_estoque)
      nextQtd[item.sku_id] = qtdCompra(sugeridas.get(item.sku_id) ?? null, fator)
      const preco = num(item.preco_custo)
      nextPreco[item.sku_id] = preco == null ? '' : String(preco)
    }
    setQtds(nextQtd)
    setPrecos(nextPreco)
    setCarregando(false)
  }

  useEffect(() => {
    void abrir()
    // Carga única ao abrir o modal, somente com os SKUs selecionados.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const padroesDistintos = [
    ...new Set(itensDb.map((i) => i.fornecedor_padrao_id).filter(Boolean)),
  ] as string[]
  const semPadrao = itensDb.some((i) => !i.fornecedor_padrao_id)
  const fornecedoresDiferentes = padroesDistintos.length > 1
  const conversaoFaltando = itensDb.some((i) => i.conversao_inconsistente)

  const linhas = itensDb.map((item) => {
    const qtd = Number(String(qtds[item.sku_id] || '').replace(',', '.'))
    const preco = Number(String(precos[item.sku_id] || '').replace(',', '.'))
    const subtotal = Number.isFinite(qtd) && Number.isFinite(preco) ? qtd * preco : 0
    return { item, qtd, preco, subtotal }
  })
  const total = linhas.reduce((s, l) => s + (Number.isFinite(l.subtotal) ? l.subtotal : 0), 0)

  async function confirmar() {
    if (enviando || sucesso) return
    setErro(null)
    if (!fornecedorId) {
      setErro('Confirme o fornecedor do pedido.')
      return
    }
    if (!compradorId) {
      setErro('Selecione o comprador responsável.')
      return
    }
    if (!previsao) {
      setErro('Informe a previsão de chegada.')
      return
    }
    if (conversaoFaltando) {
      setErro('Há SKU sem conversão de unidade cadastrada. Ajuste o cadastro antes de gerar o pedido.')
      return
    }
    const payload = []
    for (const linha of linhas) {
      if (!(linha.qtd > 0) || !Number.isFinite(linha.preco) || linha.preco < 0 || precos[linha.item.sku_id] === '') {
        setErro('Confirme quantidade e preço de todos os itens.')
        return
      }
      payload.push({
        sku_id: linha.item.sku_id,
        quantidade: linha.qtd,
        unidade: linha.item.unidade_compra,
        preco_unitario: linha.preco,
      })
    }

    setEnviando(true)
    const res = await gerarPedidoReposicao({
      chave,
      fornecedorId,
      compradorPessoaId: compradorId,
      tipo,
      previsaoChegada: previsao,
      itens: payload,
    })
    setEnviando(false)
    if (res.error || !res.id || !res.numero) {
      setErro(res.error || 'Não foi possível gerar o pedido.')
      return
    }
    setSucesso({ id: res.id, numero: res.numero, status: res.status || '' })
    onGerado()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl">
        <div className="border-b border-[#ffffff08] px-5 py-3">
          <h2 className="text-base font-semibold text-white">Gerar pedido</h2>
          <p className="text-xs text-gray-500">Um único pedido para um único fornecedor confirmado.</p>
        </div>

        <div className="space-y-4 p-5">
          {carregando && <p className="text-xs text-gray-400">Carregando SKUs selecionados…</p>}

          {sucesso ? (
            <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
              <p>
                Pedido <span className="font-mono">{sucesso.numero}</span> gerado com status{' '}
                <span className="font-semibold">{sucesso.status}</span>.
              </p>
              <Link
                href={`/cockpit/compras/pedidos/${sucesso.id}`}
                className="inline-flex rounded-xl bg-[#2BAADF] px-4 py-2 text-xs font-semibold text-white"
              >
                Abrir pedido
              </Link>
            </div>
          ) : (
            <>
              {fornecedoresDiferentes && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                  Os SKUs selecionados possuem fornecedores padrão diferentes. Confirme um único
                  fornecedor para este pedido. O cadastro do SKU não será alterado.
                </div>
              )}
              {semPadrao && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                  Há item sem fornecedor padrão. Selecione o fornecedor manualmente.
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-gray-400">
                  Fornecedor confirmado
                  <div className="mt-1">
                    <SearchableSelect
                      value={fornecedorId}
                      onChange={setFornecedorId}
                      options={fornecedores.map((f) => ({ value: f.id, label: f.nome }))}
                      placeholder="Selecione o fornecedor"
                    />
                  </div>
                </label>
                <label className="text-xs text-gray-400">
                  Comprador responsável
                  <div className="mt-1">
                    <SearchableSelect
                      value={compradorId}
                      onChange={setCompradorId}
                      options={compradores.map((f) => ({ value: f.id, label: f.nome }))}
                      placeholder="Selecione o comprador"
                    />
                  </div>
                </label>
                <label className="text-xs text-gray-400">
                  Tipo de compra
                  <select
                    value={tipo}
                    onChange={(e) => setTipo(e.target.value as TipoCompra)}
                    className="mt-1 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white"
                  >
                    {TIPOS_MATERIAL.map((t) => (
                      <option key={t} value={t}>
                        {TIPO_COMPRA_LABEL[t]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-gray-400">
                  Previsão de chegada
                  <input
                    type="date"
                    value={previsao}
                    onChange={(e) => setPrevisao(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white [color-scheme:dark]"
                  />
                  {hoje ? (
                    <span className="mt-1 block text-[10px] text-gray-500">
                      Sugerida pela data atual mais o maior lead time dos SKUs selecionados.
                    </span>
                  ) : null}
                </label>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#ffffff0a]">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead className="bg-[#0A0A0A] text-[10px] uppercase tracking-wider text-gray-500">
                    <tr>
                      <th className="px-2 py-2">SKU / descrição</th>
                      <th className="px-2 py-2">Un. compra</th>
                      <th className="px-2 py-2">Qtd sugerida</th>
                      <th className="px-2 py-2">Qtd a comprar</th>
                      <th className="px-2 py-2">Preço unitário</th>
                      <th className="px-2 py-2">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ffffff06]">
                    {linhas.map(({ item, subtotal }) => {
                      const fator = item.conversao_inconsistente ? null : num(item.fator_compra_estoque)
                      const sugerida = qtdCompra(sugeridas.get(item.sku_id) ?? null, fator)
                      return (
                        <tr key={item.sku_id}>
                          <td className="px-2 py-2 text-gray-200">
                            <div className="font-medium text-white">{item.sku}</div>
                            <div className="text-[10px] text-gray-500">{item.descricao}</div>
                          </td>
                          <td className="px-2 py-2 text-gray-200">{item.unidade_compra}</td>
                          <td className="px-2 py-2 text-gray-200">
                            {item.conversao_inconsistente ? 'Sem conversão' : sugerida || '—'}
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              min={0}
                              step="0.0001"
                              value={qtds[item.sku_id] ?? ''}
                              onChange={(e) =>
                                setQtds((atual) => ({ ...atual, [item.sku_id]: e.target.value }))
                              }
                              className="w-24 rounded-lg border border-[#ffffff15] bg-[#0A0A0A] px-2 py-1 text-xs text-white"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              min={0}
                              step="0.0001"
                              value={precos[item.sku_id] ?? ''}
                              onChange={(e) =>
                                setPrecos((atual) => ({ ...atual, [item.sku_id]: e.target.value }))
                              }
                              className="w-28 rounded-lg border border-[#ffffff15] bg-[#0A0A0A] px-2 py-1 text-xs text-white"
                            />
                          </td>
                          <td className="px-2 py-2 font-mono text-emerald-200/90">
                            {subtotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <p className="text-right text-sm text-white">
                Total do pedido:{' '}
                <span className="font-mono text-emerald-200">
                  {total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                </span>
              </p>
            </>
          )}

          {erro && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {erro}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[#ffffff08] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#ffffff15] px-4 py-2 text-xs text-gray-200"
          >
            {sucesso ? 'Fechar' : 'Cancelar'}
          </button>
          {!sucesso && (
            <button
              type="button"
              disabled={enviando || carregando}
              onClick={() => void confirmar()}
              className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              {enviando ? 'Gerando…' : 'Confirmar pedido'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
