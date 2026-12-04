'use client'

import { Info } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { rotuloDestinoHistorico, rotuloDestinoLeitura, type DestinoRecebimento } from '@/lib/compras/destino-recebimento'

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
  caixas: Array<string | undefined>
  destinos: Destino[]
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

type Linha = { evento: Evento; item: ItemEvento | null }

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

function caixasLabel(caixas: Array<string | undefined> | null | undefined) {
  if (!Array.isArray(caixas)) return '—'
  const codigos = caixas.map((caixa) => caixa?.trim()).filter((caixa): caixa is string => !!caixa)
  return codigos.length ? codigos.join(', ') : '—'
}

function dataHora(iso: string) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return { data: '—', hora: '—' }
  return {
    data: data.toLocaleDateString('pt-BR'),
    hora: data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  }
}

const COLUNAS = [
  'Data',
  'Hora',
  'Caixa',
  'SKU',
  'Descrição',
  'Qtd. pedido',
  'Recebido na etapa',
  'Acumulado',
  'Saldo pendente',
  'Unidade',
  'Destino',
  'Operador',
  '',
] as const

export default function HistoricoRecebimentos({ pedidoId }: { pedidoId: string }) {
  const [pagina, setPagina] = useState<Pagina | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [selecionado, setSelecionado] = useState<{ evento: Evento; item: ItemEvento | null } | null>(null)
  const [detalhes, setDetalhes] = useState<Record<string, Detalhe | { erro: string }>>({})
  const [detalheCarregando, setDetalheCarregando] = useState<string | null>(null)
  const listaControle = useRef<AbortController | null>(null)
  const listaSeq = useRef(0)
  const detalheControle = useRef<AbortController | null>(null)
  const detalheSeq = useRef(0)

  async function carregar(page: number) {
    listaControle.current?.abort()
    const controle = new AbortController()
    listaControle.current = controle
    const seq = ++listaSeq.current
    const pedido = pedidoId
    const vigente = () => seq === listaSeq.current && pedido === pedidoId
    setCarregando(true)
    setErro(null)
    try {
      const resposta = await fetch(
        `/api/compras/pedidos/${pedido}/historico-recebimentos?page=${page}`,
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
    void carregar(1)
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
  const linhas: Linha[] = []
  for (const evento of eventos) {
    if (evento.itens.length === 0) {
      linhas.push({ evento, item: null })
      continue
    }
    for (const item of evento.itens) linhas.push({ evento, item })
  }
  const total = pagina?.total || 0
  const page = pagina?.page || 1
  const pageSize = pagina?.pageSize || 10
  const paginas = Math.max(1, Math.ceil(total / pageSize))
  const detalheAberto = selecionado ? detalhes[selecionado.evento.recebimentoId] : undefined
  const quando = selecionado ? dataHora(selecionado.evento.efetivadoEm) : null

  return (
    <section className="min-w-0 rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5">
      <h3 className="text-sm font-semibold text-white">Histórico de recebimentos</h3>
      <p className="mt-1 text-xs text-gray-500">
        Uma linha por item de recebimento. A paginação avança por evento de recebimento e mantém todos os itens do evento na mesma página. Quantidade física e movimento de estoque aparecem só no detalhe.
      </p>
      {carregando ? <p className="mt-3 text-sm text-gray-400">Carregando histórico…</p> : null}
      {erro ? <p className="mt-3 text-sm text-red-300">{erro}</p> : null}
      {!carregando && !erro && pagina && eventos.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">Este pedido não tem recebimento comercial.</p>
      ) : null}
      {eventos.length > 0 ? (
        <div className="mt-4 max-w-full overflow-auto rounded-xl border border-[#ffffff08]" style={{ maxHeight: 'min(70vh, 42rem)' }}>
          <table className="w-full min-w-[72rem] border-separate border-spacing-0 text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-gray-500">
              <tr>
                {COLUNAS.map((coluna, indice) => (
                  <th
                    key={`${coluna}-${indice}`}
                    className={`sticky top-0 z-10 whitespace-nowrap border-b border-[#ffffff08] bg-[#0A0A0A] px-3 py-2.5 ${
                      indice >= 5 && indice <= 8 ? 'text-right' : indice === 12 ? 'text-right' : ''
                    }`}
                  >
                    {coluna === '' ? 'Detalhe' : coluna}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {linhas.map(({ evento, item }) => {
                const momento = dataHora(evento.efetivadoEm)
                if (!item) {
                  return (
                    <tr key={evento.recebimentoId} className="border-t border-[#ffffff08]">
                      <td className="whitespace-nowrap px-3 py-2.5 text-gray-300">{momento.data}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-gray-300">{momento.hora}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-gray-300">{caixasLabel(evento.caixas)}</td>
                      <td className="px-3 py-2.5 text-red-300" colSpan={9}>
                        Os itens deste recebimento não puderam ser carregados por completo.
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-lg border border-[#ffffff14] px-2 py-1 text-[11px] text-gray-200 hover:bg-[#ffffff08]"
                          onClick={() => abrirDetalhe(evento, null)}
                        >
                          <Info className="h-3.5 w-3.5" />
                          Detalhes
                        </button>
                      </td>
                    </tr>
                  )
                }
                const pendente = Number(item.quantidadePendenteApos)
                return (
                  <tr key={item.recebimentoItemId} className="hover:bg-[#ffffff04]">
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-gray-300">{momento.data}</td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 tabular-nums text-gray-300">{momento.hora}</td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-gray-300">{caixasLabel(item.caixas)}</td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 font-mono text-gray-200">{item.skuCodigo || '—'}</td>
                    <td className="max-w-[16rem] border-t border-[#ffffff08] px-3 py-2.5 text-white">{item.descricao || '—'}</td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-right tabular-nums text-gray-300">{qtd(item.quantidadePedidoAtual)}</td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-right tabular-nums font-medium text-[#7DDBF5]">{qtd(item.quantidadeEvento)}</td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-right tabular-nums text-gray-300">{qtd(item.quantidadeAcumulada)}</td>
                    <td className={`whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-right tabular-nums ${pendente > 0 ? 'text-amber-200' : 'text-gray-400'}`}>
                      {qtd(item.quantidadePendenteApos)}
                    </td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-gray-300">{item.unidade || '—'}</td>
                    <td className="max-w-[18rem] border-t border-[#ffffff08] px-3 py-2.5 text-gray-300">{destinoLabel(item.destinos)}</td>
                    <td className="whitespace-nowrap border-t border-[#ffffff08] px-3 py-2.5 text-gray-300">{evento.usuarioNome || '—'}</td>
                    <td className="border-t border-[#ffffff08] px-3 py-2.5 text-right">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#ffffff14] px-2 py-1 text-[11px] text-gray-200 hover:bg-[#ffffff08]"
                        onClick={() => abrirDetalhe(evento, item)}
                        aria-label={`Detalhes do recebimento ${evento.recebimentoId}`}
                      >
                        <Info className="h-3.5 w-3.5" />
                        Detalhes
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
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
            Página {page} de {paginas} · {total} evento(s) de recebimento. Os itens de um evento permanecem juntos.
          </p>
          {total > pageSize ? (
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="text-gray-300 disabled:text-gray-600"
                disabled={page <= 1 || carregando}
                onClick={() => void carregar(page - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                className="text-gray-300 disabled:text-gray-600"
                disabled={page >= paginas || carregando}
                onClick={() => void carregar(page + 1)}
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
                <DetalhePainel detalhe={detalheAberto} item={selecionado.item} observacaoEvento={selecionado.evento.observacao} />
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}

function DetalhePainel({
  detalhe,
  item,
  observacaoEvento,
}: {
  detalhe: Detalhe
  item: ItemEvento | null
  observacaoEvento: string | null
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
