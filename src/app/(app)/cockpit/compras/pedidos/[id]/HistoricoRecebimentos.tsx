'use client'

import { Info, Printer } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { rotuloDestinoHistorico, rotuloDestinoLeitura, type DestinoRecebimento } from '@/lib/compras/destino-recebimento'
import { useRouter } from 'next/navigation'
import { STATUS_ETIQUETA } from '@/lib/compras/etiqueta-consulta'
import { BotaoReversao, useReversaoRecebimento } from './ReversaoRecebimento'
import { agruparConsulta, type AlocacaoItem, type ItemConsulta, type LinhaConsulta } from './consulta-recebimento'
import ReimpressaoEtiqueta from './ReimpressaoEtiqueta'

type Destino = DestinoRecebimento

type ItemEvento = {
  recebimentoItemId: string
  pedidoItemId: string
  skuCodigo: string | null
  descricao: string | null
  unidade: string | null
  quantidadePedidoAtual: number | string
  quantidadeEvento: number | string
  quantidadeAcumulada: number | string
  quantidadePendenteApos: number | string
  quantidadeFisica: number | string | null
  divergenciaQuantidade: number | string | null
  divergenciaPreco: number | string | null
  caixas: Array<string | { id?: string | null; codigo?: string | null }>
  destinos: Destino[]
  alocacao?: AlocacaoItem
}

type Evento = {
  recebimentoId: string
  efetivadoEm: string
  usuarioNome: string | null
  observacao: string | null
  caixas: string[]
  quantidades: Array<{ unidade: string; quantidade: number }>
  itens: ItemEvento[]
  indisponivel?: boolean
}

type Pagina = { page: number; pageSize: number; total: number; eventos: Evento[] }

type EmissaoDetalhe = {
  leituraId: string
  emissoes: Array<{
    trabalhoId: string
    status: string
    em: string
    operador: string | null
    estacao: string | null
    impressora: string | null
  }>
}

type Detalhe = {
  observacao: string | null
  movimentosIndisponiveis: boolean
  divergenciasIndisponiveis: boolean
  leituras: Array<{
    id: string
    pedidoItemId: string | null
    quantidadeFisica: number | string | null
    quantidadeRecebida: number | string | null
    temporario: boolean | null
    codigoTemporario: string | null
    localNome: string | null
    localIndisponivel?: boolean
    caixaCodigo: string | null
    caixaIndisponivel?: boolean
    movimentoSituacao?: 'ausente' | 'disponivel' | 'indisponivel'
    movimento: { id: string; tipo: string; quantidade: number | string; unidadeEstoque: string | null } | null
  }>
  divergencias: Array<{
    caixaCodigo: string | null
    tipo: string
    diferenca: number | string
    descricao: string | null
    codigoLido: string | null
  }>
}

function contratoPagina(corpo: unknown): corpo is Pagina {
  if (!corpo || typeof corpo !== 'object') return false
  const pagina = corpo as Pagina
  if (typeof pagina.page !== 'number' || typeof pagina.pageSize !== 'number' || typeof pagina.total !== 'number') {
    return false
  }
  if (!Array.isArray(pagina.eventos)) return false
  return pagina.eventos.every(
    (evento) =>
      !!evento &&
      typeof evento.recebimentoId === 'string' &&
      typeof evento.efetivadoEm === 'string' &&
      Array.isArray(evento.caixas) &&
      Array.isArray(evento.quantidades) &&
      Array.isArray(evento.itens),
  )
}

function abortado(erro: unknown) {
  return erro instanceof DOMException && erro.name === 'AbortError'
}

function qtd(valor: number | string | null | undefined) {
  if (valor === null || valor === undefined || valor === '') return '—'
  return Number(valor).toLocaleString('pt-BR', { maximumFractionDigits: 4 })
}

function destinoLabel(destinos: Destino[] | null | undefined) {
  if (!Array.isArray(destinos) || !destinos.length) return '—'
  return destinos.map((destino) => rotuloDestinoHistorico(destino)).join(', ')
}

function caixasLabel(caixas: ItemEvento['caixas'] | null | undefined) {
  if (!Array.isArray(caixas)) return '—'
  const codigos = caixas
    .map((caixa) => (typeof caixa === 'string' ? caixa : caixa?.codigo || '')?.trim())
    .filter((caixa): caixa is string => !!caixa)
  return codigos.length ? codigos.join(', ') : '—'
}

type FiltrosConsulta = { caixa: string; sku: string }

function dataHora(iso: string) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return { data: '—', hora: '—' }
  return {
    data: data.toLocaleDateString('pt-BR'),
    hora: data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  }
}

function itemConsulta(item: ItemEvento): ItemConsulta {
  return {
    recebimentoItemId: item.recebimentoItemId,
    pedidoItemId: item.pedidoItemId,
    skuCodigo: item.skuCodigo,
    descricao: item.descricao,
    unidade: item.unidade,
    quantidadeEvento: item.quantidadeEvento,
    destinos: item.destinos,
    alocacao:
      item.alocacao || {
        tipo: 'indisponivel',
        motivo: 'A distribuição por caixa não veio na consulta.',
      },
  }
}

export default function HistoricoRecebimentos({
  pedidoId,
  pedidoNumero,
  podeImprimir,
  podeReverter,
}: {
  pedidoId: string
  pedidoNumero: string
  podeImprimir: boolean
  podeReverter: boolean
}) {
  const router = useRouter()
  const [pagina, setPagina] = useState<Pagina | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [caixa, setCaixa] = useState('')
  const [sku, setSku] = useState('')
  const [filtros, setFiltros] = useState<FiltrosConsulta>({ caixa: '', sku: '' })
  const [selecionado, setSelecionado] = useState<{ evento: Evento; item: ItemEvento | null } | null>(null)
  const [reimpressao, setReimpressao] = useState<LinhaConsulta | null>(null)
  const [avisoEmissao, setAvisoEmissao] = useState<string | null>(null)
  const [emissoesDetalhe, setEmissoesDetalhe] = useState<EmissaoDetalhe[] | null>(null)
  const [detalhes, setDetalhes] = useState<Record<string, Detalhe | { erro: string }>>({})
  const [detalheCarregando, setDetalheCarregando] = useState<string | null>(null)
  const listaControle = useRef<AbortController | null>(null)
  const listaSeq = useRef(0)
  const detalheControle = useRef<AbortController | null>(null)
  const detalheSeq = useRef(0)
  const reversao = useReversaoRecebimento(pedidoId, () => {
    void carregar(pagina?.page || 1, filtros)
    router.refresh()
  })

  async function carregar(page: number, ativos: FiltrosConsulta = filtros) {
    listaControle.current?.abort()
    const controle = new AbortController()
    listaControle.current = controle
    const seq = ++listaSeq.current
    const pedido = pedidoId
    const vigente = () => seq === listaSeq.current && pedido === pedidoId
    setCarregando(true)
    setErro(null)
    try {
      const params = new URLSearchParams({ page: String(page) })
      if (ativos.caixa.trim()) params.set('caixa', ativos.caixa.trim())
      if (ativos.sku.trim()) params.set('sku', ativos.sku.trim())
      const resposta = await fetch(
        `/api/compras/pedidos/${pedido}/historico-recebimentos?${params.toString()}`,
        { signal: controle.signal },
      )
      const corpo: unknown = await resposta.json()
      if (!vigente()) return
      if (!resposta.ok) {
        const mensagem =
          corpo && typeof corpo === 'object' && 'error' in corpo && typeof corpo.error === 'string'
            ? corpo.error
            : 'Não foi possível carregar o histórico de recebimentos.'
        setErro(mensagem)
        setCarregando(false)
        return
      }
      if (!contratoPagina(corpo)) {
        setErro('Não foi possível carregar o histórico de recebimentos.')
        setCarregando(false)
        return
      }
      setErro(null)
      setPagina(corpo)
      setCarregando(false)
    } catch (erro) {
      if (!vigente() || abortado(erro)) return
      setErro('Não foi possível carregar o histórico de recebimentos.')
      setCarregando(false)
    }
  }

  function abrirDetalhe(evento: Evento, item: ItemEvento | null) {
    setSelecionado({ evento, item })
    setEmissoesDetalhe(null)
    if (podeImprimir && item) {
      const params = new URLSearchParams({
        recebimentoId: evento.recebimentoId,
        recebimentoItemId: item.recebimentoItemId,
      })
      void fetch(`/api/compras/pedidos/${pedidoId}/historico-recebimentos/etiquetas?${params.toString()}`)
        .then((resposta) => (resposta.ok ? resposta.json() : null))
        .then((corpo: { etiquetas?: EmissaoDetalhe[] } | null) => {
          setEmissoesDetalhe(corpo?.etiquetas || [])
        })
        .catch(() => setEmissoesDetalhe([]))
    }
    if (detalhes[evento.recebimentoId] || detalheCarregando === evento.recebimentoId) return
    detalheControle.current?.abort()
    const controle = new AbortController()
    detalheControle.current = controle
    const seq = ++detalheSeq.current
    const recebimentoId = evento.recebimentoId
    setDetalheCarregando(recebimentoId)
    void (async () => {
      try {
        const resposta = await fetch(
          `/api/compras/pedidos/${pedidoId}/historico-recebimentos/${recebimentoId}`,
          { signal: controle.signal },
        )
        const corpo: unknown = await resposta.json()
        if (seq !== detalheSeq.current) return
        if (!resposta.ok) {
          const mensagem =
            corpo && typeof corpo === 'object' && 'error' in corpo && typeof corpo.error === 'string'
              ? corpo.error
              : 'Detalhe operacional indisponível.'
          setDetalhes((atual) => ({ ...atual, [recebimentoId]: { erro: mensagem } }))
          return
        }
        if (!corpo || typeof corpo !== 'object' || !('leituras' in corpo) || !Array.isArray(corpo.leituras)) {
          setDetalhes((atual) => ({ ...atual, [recebimentoId]: { erro: 'Detalhe operacional indisponível.' } }))
          return
        }
        setDetalhes((atual) => ({ ...atual, [recebimentoId]: corpo as Detalhe }))
      } catch (erro) {
        if (seq !== detalheSeq.current || abortado(erro)) return
        setDetalhes((atual) => ({
          ...atual,
          [recebimentoId]: { erro: 'Detalhe operacional indisponível.' },
        }))
      } finally {
        if (seq === detalheSeq.current) setDetalheCarregando(null)
      }
    })()
  }

  useEffect(() => {
    setPagina(null)
    setErro(null)
    setCarregando(false)
    setSelecionado(null)
    setDetalhes({})
    setDetalheCarregando(null)
    setCaixa('')
    setSku('')
    setFiltros({ caixa: '', sku: '' })
    void carregar(1, { caixa: '', sku: '' })
    return () => {
      listaSeq.current += 1
      listaControle.current?.abort()
      detalheSeq.current += 1
      detalheControle.current?.abort()
    }
    // carregar lê o pedidoId deste render e o cleanup invalida a sequência.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidoId])

  const eventos = pagina?.eventos || []
  const grupos = agruparConsulta(
    eventos.map((evento) => ({
      recebimentoId: evento.recebimentoId,
      efetivadoEm: evento.efetivadoEm,
      usuarioNome: evento.usuarioNome,
      itens: evento.itens.map((item) => itemConsulta(item)),
    })),
  )
  const total = pagina?.total || 0
  const page = pagina?.page || 1
  const pageSize = pagina?.pageSize || 10
  const paginas = Math.max(1, Math.ceil(total / pageSize))
  const detalheAberto = selecionado ? detalhes[selecionado.evento.recebimentoId] : undefined
  const quando = selecionado ? dataHora(selecionado.evento.efetivadoEm) : null

  return (
    <section className="min-w-0 rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5">
      <div className="sticky top-0 z-20 -mx-5 mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-[#ffffff08] bg-[#111111] px-5 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-white">Recebimentos do pedido {pedidoNumero}</h3>
          <p className="mt-1 text-xs text-gray-500">
            Agrupados por caixa. A paginação percorre os recebimentos do pedido inteiro. Quantidade física, divergência e movimento de estoque aparecem no detalhe.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            className="rounded-xl border border-[#ffffff14] px-3 py-2 text-xs font-semibold text-gray-200"
            onClick={() => void reversao.abrirHistorico()}
          >
            Histórico de reversões
          </button>
          {podeReverter ? (
            <BotaoReversao rotulo="Reverter pedido" onClick={() => void reversao.solicitar({ tipo: 'pedido' })} />
          ) : null}
        </div>
      </div>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]"
        onSubmit={(evento) => {
          evento.preventDefault()
          const ativos = { caixa: caixa.trim(), sku: sku.trim() }
          setFiltros(ativos)
          void carregar(1, ativos)
        }}
      >
        <label className="block text-xs text-gray-400">
          Caixa
          <input
            value={caixa}
            onChange={(evento) => setCaixa(evento.target.value)}
            placeholder="Código da caixa"
            className="mt-1 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white outline-none focus:border-[#2BAADF]/50"
          />
        </label>
        <label className="block text-xs text-gray-400">
          SKU
          <input
            value={sku}
            onChange={(evento) => setSku(evento.target.value)}
            placeholder="Código ou descrição"
            className="mt-1 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white outline-none focus:border-[#2BAADF]/50"
          />
        </label>
        <div className="flex items-end gap-2">
          <button type="submit" className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">
            Filtrar
          </button>
          <button
            type="button"
            className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-300"
            onClick={() => {
              setCaixa('')
              setSku('')
              setFiltros({ caixa: '', sku: '' })
              void carregar(1, { caixa: '', sku: '' })
            }}
          >
            Limpar filtros
          </button>
        </div>
      </form>
      {carregando ? <p className="mt-3 text-sm text-gray-400">Carregando histórico…</p> : null}
      {erro ? <p className="mt-3 text-sm text-red-300">{erro}</p> : null}
      {!carregando && !erro && pagina && eventos.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">Este pedido não tem recebimento comercial.</p>
      ) : null}
      {eventos.some((evento) => evento.itens.length === 0) ? (
        <div className="mt-4 space-y-2">
          {eventos
            .filter((evento) => evento.itens.length === 0)
            .map((evento) => (
              <div key={evento.recebimentoId} className="flex items-center justify-between gap-3 rounded-xl border border-[#ffffff08] px-3 py-2 text-sm text-red-300">
                <span>Os itens deste recebimento não puderam ser carregados por completo. {caixasLabel(evento.caixas)}</span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#ffffff14] px-2 py-1 text-[11px] text-gray-200"
                  onClick={() => abrirDetalhe(evento, null)}
                >
                  <Info className="h-3.5 w-3.5" />
                  Detalhes
                </button>
              </div>
            ))}
        </div>
      ) : null}
      {grupos.length > 0 ? (
        <div className="mt-4 space-y-4">
          {grupos.map((grupo) => (
            <section key={grupo.chave} className="overflow-hidden rounded-xl border border-[#ffffff08]">
              <header className="flex flex-wrap items-center justify-between gap-2 bg-[#0A0A0A] px-3 py-2">
                <h4 className="text-sm font-semibold text-white">{grupo.titulo}</h4>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {grupo.situacao ? (
                    <span className="text-[11px] uppercase tracking-wide text-gray-400">{grupo.situacao}</span>
                  ) : null}
                  {podeReverter && grupo.linhas.some((linha) => linha.caixaId) ? (
                    <BotaoReversao
                      rotulo="Reverter caixa"
                      onClick={() =>
                        void reversao.solicitar({
                          tipo: 'caixa',
                          caixaId: grupo.linhas.find((linha) => linha.caixaId)?.caixaId,
                          caixaCodigo: grupo.titulo,
                        })
                      }
                    />
                  ) : null}
                </div>
              </header>
              {grupo.aviso ? <p className="border-b border-[#ffffff08] px-3 py-2 text-xs text-amber-200">{grupo.aviso}</p> : null}
              <div className="overflow-auto">
                <table className="w-full min-w-[48rem] text-left text-xs">
                  <thead className="text-[10px] uppercase tracking-wide text-gray-500">
                    <tr>
                      {['SKU', 'Descrição', 'Qtd. recebida', 'Unidade', 'Destino', 'Data', 'Operador', ''].map((coluna) => (
                        <th key={coluna || 'detalhe'} className="whitespace-nowrap px-3 py-2">
                          {coluna || 'Detalhe'}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {grupo.linhas.map((linha) => {
                      const evento = eventos.find((item) => item.recebimentoId === linha.recebimentoId)
                      const item = evento?.itens.find((atual) => atual.recebimentoItemId === linha.recebimentoItemId) || null
                      const momento = dataHora(linha.efetivadoEm)
                      return (
                        <tr
                          key={linha.chave}
                          className="border-t border-[#ffffff08]"
                          data-recebimento-id={linha.recebimentoId}
                          data-recebimento-item-id={linha.recebimentoItemId}
                          data-caixa-id={linha.caixaId || ''}
                          data-leitura-ids={linha.leituraIds.join(',')}
                        >
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-gray-200">{linha.skuCodigo || '—'}</td>
                          <td className="max-w-[16rem] px-3 py-2 text-white">
                            {linha.descricao || '—'}
                            {linha.aviso ? <span className="mt-1 block text-[11px] text-amber-200">{linha.aviso}</span> : null}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 tabular-nums text-[#7DDBF5]">
                            {qtd(linha.quantidade)}
                            {linha.quantidadeNaoAtribuida ? (
                              <span className="mt-1 block text-[10px] text-amber-200">não atribuída por caixa</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-gray-300">{linha.unidade || '—'}</td>
                          <td className="max-w-[14rem] px-3 py-2 text-gray-300">{destinoLabel(item?.destinos)}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-300">
                            {momento.data} {momento.hora}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-300">{linha.usuarioNome || '—'}</td>
                          <td className="px-3 py-2 text-right">
                            <span className="inline-flex items-center justify-end gap-1">
                              {podeReverter && evento && item ? (
                                <BotaoReversao
                                  denso
                                  rotulo={`Reverter recebimento de ${linha.skuCodigo || 'SKU'}`}
                                  onClick={() =>
                                    void reversao.solicitar({
                                      tipo: 'sku',
                                      recebimentoItemId: linha.recebimentoItemId,
                                      caixaId: linha.caixaId,
                                      sku: linha.skuCodigo,
                                      descricao: linha.descricao,
                                      caixaCodigo: grupo.titulo,
                                    })
                                  }
                                />
                              ) : null}
                              {podeImprimir && evento && item ? (
                                <button
                                  type="button"
                                  className="inline-flex items-center rounded-lg border border-[#ffffff14] p-1.5 text-gray-200 hover:bg-[#ffffff08]"
                                  title="Reimprimir etiqueta"
                                  aria-label={`Reimprimir etiqueta de ${linha.skuCodigo || 'item'}`}
                                  onClick={() => setReimpressao(linha)}
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                              {evento ? (
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#ffffff14] px-2 py-1 text-[11px] text-gray-200 hover:bg-[#ffffff08]"
                                  onClick={() => abrirDetalhe(evento, item)}
                                  aria-label={`Detalhes do recebimento ${linha.recebimentoId}`}
                                >
                                  <Info className="h-3.5 w-3.5" />
                                  Detalhes
                                </button>
                              ) : null}
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      ) : null}
      {eventos.some((evento) => evento.indisponivel && evento.itens.length > 0) ? (
        <p className="mt-3 text-sm text-red-300">
          Há recebimento nesta página cujos itens não puderam ser carregados por completo. As quantidades exibidas são só as linhas recebidas.
        </p>
      ) : null}
      {pagina && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-xs text-gray-500">
            Página {page} de {paginas} · {total} recebimento(s) deste pedido. Os filtros consideram o pedido inteiro, não só esta página.
          </p>
          {total > pageSize ? (
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="text-gray-300 disabled:text-gray-600"
                disabled={page <= 1 || carregando}
                onClick={() => void carregar(page - 1, filtros)}
              >
                Anterior
              </button>
              <button
                type="button"
                className="text-gray-300 disabled:text-gray-600"
                disabled={page >= paginas || carregando}
                onClick={() => void carregar(page + 1, filtros)}
              >
                Próxima
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {selecionado && quando ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:p-8" role="presentation" onClick={() => setSelecionado(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="detalhe-recebimento-titulo"
            className="my-auto w-full max-w-4xl rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl"
            onClick={(evento) => evento.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#ffffff08] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-widest text-gray-500">Detalhe operacional</p>
                <h4 id="detalhe-recebimento-titulo" className="mt-1 text-base font-semibold text-white">
                  {quando.data} {quando.hora}
                  {selecionado.item?.skuCodigo ? ` · ${selecionado.item.skuCodigo}` : ''}
                </h4>
                <p className="mt-1 break-all font-mono text-[11px] text-gray-500">
                  Recebimento {selecionado.evento.recebimentoId}
                </p>
                {selecionado.item ? (
                  <p className="mt-1 text-xs text-gray-400">
                    Item {selecionado.item.descricao || selecionado.item.skuCodigo || selecionado.item.recebimentoItemId}
                  </p>
                ) : null}
              </div>
              <button type="button" className="text-sm text-gray-400 hover:text-white" onClick={() => setSelecionado(null)}>
                Fechar
              </button>
            </div>
            <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-4 text-xs text-gray-300">
              {detalheCarregando === selecionado.evento.recebimentoId && !detalheAberto ? (
                <p className="text-gray-500">Carregando detalhe operacional…</p>
              ) : null}
              {detalheAberto && 'erro' in detalheAberto ? <p className="text-red-300">{detalheAberto.erro}</p> : null}
              {detalheAberto && !('erro' in detalheAberto) ? (
                <DetalhePainel
                  detalhe={detalheAberto}
                  item={selecionado.item}
                  observacaoEvento={selecionado.evento.observacao}
                  emissoes={emissoesDetalhe}
                />
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {reversao.sucesso ? (
        <p role="status" className="mt-3 rounded-xl border border-emerald-800/50 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-100">
          {reversao.sucesso}
        </p>
      ) : null}
      {reversao.painel}
      {avisoEmissao ? (
        <p role="status" className="mt-3 rounded-xl border border-[#2BAADF]/30 bg-[#2BAADF]/10 px-3 py-2 text-sm text-[#9ad8f2]">
          {avisoEmissao}
        </p>
      ) : null}
      {reimpressao ? (
        <ReimpressaoEtiqueta
          pedidoId={pedidoId}
          pedidoNumero={pedidoNumero}
          linha={reimpressao}
          onFechar={() => setReimpressao(null)}
          onEnviada={() => {
            const atual = reimpressao
            setReimpressao(null)
            setAvisoEmissao('Etiqueta enviada à impressora')
            void carregar(page, filtros)
            if (selecionado?.item && atual && selecionado.item.recebimentoItemId === atual.recebimentoItemId) {
              const params = new URLSearchParams({
                recebimentoId: atual.recebimentoId,
                recebimentoItemId: atual.recebimentoItemId,
              })
              void fetch(`/api/compras/pedidos/${pedidoId}/historico-recebimentos/etiquetas?${params.toString()}`)
                .then((resposta) => (resposta.ok ? resposta.json() : null))
                .then((corpo: { etiquetas?: EmissaoDetalhe[] } | null) => {
                  setEmissoesDetalhe(corpo?.etiquetas || [])
                })
                .catch(() => setEmissoesDetalhe([]))
            }
          }}
        />
      ) : null}
    </section>
  )
}

function EmissaoLinha({
  emissoes,
}: {
  emissoes: EmissaoDetalhe['emissoes'] | null
}) {
  if (!emissoes) return <p className="text-gray-500">Carregando emissões desta etiqueta…</p>
  if (emissoes.length === 0) return <p>Nenhuma emissão de etiqueta registrada para esta leitura.</p>
  return (
    <div className="mt-1 space-y-1">
      <p className="text-[10px] uppercase tracking-widest text-gray-500">Emissões</p>
      {emissoes.map((emissao) => {
        const momento = dataHora(emissao.em)
        return (
          <p key={emissao.trabalhoId}>
            {momento.data} {momento.hora} · {emissao.operador || '—'} · {emissao.estacao || '—'} · {emissao.impressora || '—'} ·{' '}
            {STATUS_ETIQUETA[emissao.status] || emissao.status}
          </p>
        )
      })}
    </div>
  )
}

function DetalhePainel({
  detalhe,
  item,
  observacaoEvento,
  emissoes,
}: {
  detalhe: Detalhe
  item: ItemEvento | null
  observacaoEvento: string | null
  emissoes: EmissaoDetalhe[] | null
}) {
  const observacao = detalhe.observacao ?? observacaoEvento
  const leituras = item
    ? detalhe.leituras.filter((leitura) => leitura.pedidoItemId === item.pedidoItemId)
    : detalhe.leituras

  return (
    <>
      <p>
        <span className="text-gray-500">Observação: </span>
        {observacao?.trim() ? observacao : 'Sem observação neste recebimento.'}
      </p>
      <p className="text-gray-500">
        Quantidade física conferida e quantidade movimentada no estoque não substituem a quantidade comercial da grade.
      </p>
      {detalhe.movimentosIndisponiveis ? (
        <p className="text-red-300">Os movimentos de estoque deste recebimento não puderam ser lidos.</p>
      ) : null}
      <div>
        <p className="mb-1 text-[10px] uppercase tracking-widest text-gray-500">Leituras físicas vinculadas</p>
        {leituras.length === 0 ? (
          <p>{item ? 'Este item não tem leitura de caixa vinculada.' : 'Este recebimento não tem leitura de caixa vinculada.'}</p>
        ) : (
          <ul className="space-y-2">
            {leituras.map((leitura) => {
              const movimento =
                leitura.movimentoSituacao === 'indisponivel'
                  ? 'Movimento vinculado — detalhes indisponíveis'
                  : leitura.movimento
                    ? `${leitura.movimento.tipo} · ${qtd(leitura.movimento.quantidade)} ${leitura.movimento.unidadeEstoque || 'un. estoque'}`.trim()
                    : 'Sem movimento de estoque'
              const destino = rotuloDestinoLeitura(leitura)
              const caixa = leitura.caixaIndisponivel
                ? 'Caixa vinculada — detalhes indisponíveis'
                : leitura.caixaCodigo || '—'
              return (
                <li key={leitura.id} className="rounded-xl border border-[#ffffff08] px-3 py-2">
                  <p>Caixa: {caixa}</p>
                  <p>Quantidade física: {qtd(leitura.quantidadeFisica)}</p>
                  <p>Quantidade comercial aceita: {qtd(leitura.quantidadeRecebida)}</p>
                  <p>Movimento de estoque: {movimento}</p>
                  <p>Destino: {destino}</p>
                  <EmissaoLinha emissoes={emissoes?.find((atual) => atual.leituraId === leitura.id)?.emissoes || null} />
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <div>
        <p className="mb-1 text-[10px] uppercase tracking-widest text-gray-500">Divergências da caixa</p>
        <p className="mb-2 text-gray-500">Estas divergências pertencem à caixa do recebimento, não ao item selecionado.</p>
        {detalhe.divergenciasIndisponiveis ? (
          <p className="text-red-300">As divergências aprovadas não puderam ser lidas.</p>
        ) : detalhe.divergencias.length === 0 ? (
          <p>Nenhuma divergência aprovada neste recebimento.</p>
        ) : (
          <ul className="space-y-1">
            {detalhe.divergencias.map((divergencia, indice) => (
              <li key={`${divergencia.caixaCodigo}-${indice}`}>
                Caixa {divergencia.caixaCodigo || '—'} · {divergencia.tipo} · diferença {qtd(divergencia.diferenca)}
                {divergencia.descricao ? ` · ${divergencia.descricao}` : ''}
                {divergencia.codigoLido ? ` · lido ${divergencia.codigoLido}` : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
