'use client'

import { useEffect, useState } from 'react'
import { Undo2 } from 'lucide-react'
import {
  houveEntradaEstoque,
  ROTULO_TIPO,
  semEntradaEstoque,
  totaisPorUnidade,
  type PlanoReversao,
  type TipoReversao,
} from '@/lib/compras/reversao-recebimento'

type Alvo = {
  tipo: TipoReversao
  recebimentoItemId?: string | null
  caixaId?: string | null
  sku?: string | null
  descricao?: string | null
  caixaCodigo?: string | null
  quantidade?: number | null
  leituraIds?: string[]
}

type Pendente = Alvo & { solicitacaoId: string; motivo: string; assinatura: string }

const ROTULO_STATUS: Record<string, string> = {
  aprovado: 'Aprovado',
  recebido_parcial: 'Recebido parcial',
  recebido: 'Recebido',
}

function qtd(valor: number) {
  return valor.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
}

function chavePendente(pedidoId: string) {
  return `huginflow:reversao-recebimento:${pedidoId}`
}

export function useReversaoRecebimento(pedidoId: string, aoConcluir: () => void) {
  const [alvo, setAlvo] = useState<Alvo | null>(null)
  const [plano, setPlano] = useState<PlanoReversao | null>(null)
  const [assinatura, setAssinatura] = useState('')
  const [motivo, setMotivo] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [processando, setProcessando] = useState(false)
  const [sucesso, setSucesso] = useState<string | null>(null)
  const [pendente, setPendente] = useState<Pendente | null>(null)
  const [historico, setHistorico] = useState(false)
  const [linhasHistorico, setLinhasHistorico] = useState<Array<Record<string, unknown>> | null>(null)

  useEffect(() => {
    const bruto = sessionStorage.getItem(chavePendente(pedidoId))
    if (!bruto) return
    try {
      setPendente(JSON.parse(bruto) as Pendente)
    } catch {
      sessionStorage.removeItem(chavePendente(pedidoId))
    }
  }, [pedidoId])

  function guardarPendente(valor: Pendente | null) {
    setPendente(valor)
    if (!valor) sessionStorage.removeItem(chavePendente(pedidoId))
    else sessionStorage.setItem(chavePendente(pedidoId), JSON.stringify(valor))
  }

  async function solicitar(proximo: Alvo) {
    const efetivo = pendente
      ? { tipo: pendente.tipo, recebimentoItemId: pendente.recebimentoItemId, caixaId: pendente.caixaId, sku: pendente.sku, descricao: pendente.descricao, caixaCodigo: pendente.caixaCodigo }
      : proximo
    if (pendente && (proximo.tipo !== pendente.tipo || proximo.recebimentoItemId !== pendente.recebimentoItemId || proximo.caixaId !== pendente.caixaId)) {
      setErro('Há uma reversão de recebimento com resultado desconhecido. Reconcile a solicitação original antes de iniciar outra.')
    }
    setAlvo(efetivo)
    setPlano(null)
    if (pendente) setMotivo(pendente.motivo)
    else setMotivo('')
    if (!pendente) setErro(null)
    setProcessando(true)
    try {
      const resposta = await fetch(`/api/compras/pedidos/${pedidoId}/reversao?acao=simular`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: efetivo.tipo,
          recebimentoItemId: efetivo.recebimentoItemId || null,
          caixaId: efetivo.caixaId || null,
          quantidade: efetivo.tipo === 'sku' ? efetivo.quantidade ?? null : null,
          leituraIds: efetivo.leituraIds || [],
        }),
      })
      const corpo = (await resposta.json()) as { error?: string; plano?: PlanoReversao; assinatura?: string }
      if (!resposta.ok || !corpo.plano) {
        setErro(corpo.error || 'Não foi possível simular a reversão de recebimento.')
        setPlano({ ok: false, impedimentos: [corpo.error || 'Não foi possível simular a reversão de recebimento.'] })
        return
      }
      setPlano(corpo.plano)
      setAssinatura(corpo.assinatura || '')
    } catch {
      setErro('Não foi possível simular a reversão de recebimento.')
    } finally {
      setProcessando(false)
    }
  }

  async function confirmar(solicitacaoId: string) {
    if (!alvo || processando) return
    if (!motivo.trim()) {
      setErro('Informe o motivo da reversão de recebimento.')
      return
    }
    const registro: Pendente = { ...alvo, solicitacaoId, motivo: motivo.trim(), assinatura }
    guardarPendente(registro)
    setProcessando(true)
    setErro(null)
    const controle = new AbortController()
    const prazo = window.setTimeout(() => controle.abort(), 25000)
    try {
      const resposta = await fetch(`/api/compras/pedidos/${pedidoId}/reversao`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: alvo.tipo,
          recebimentoItemId: alvo.recebimentoItemId || null,
          caixaId: alvo.caixaId || null,
          quantidade: alvo.tipo === 'sku' ? alvo.quantidade ?? null : null,
          leituraIds: alvo.leituraIds || [],
          solicitacaoId,
          motivo: motivo.trim(),
          assinatura,
        }),
        signal: controle.signal,
      })
      const corpo = (await resposta.json()) as {
        error?: string
        codigo?: string
        plano?: PlanoReversao
        assinatura?: string
        resultado?: { etiquetas?: Array<{ status?: string }> }
      }
      if (corpo.codigo === 'impacto_alterado' && corpo.plano) {
        guardarPendente(null)
        setPlano(corpo.plano)
        setAssinatura(corpo.assinatura || '')
        setErro(corpo.error || 'Os dados mudaram. Confira o novo impacto.')
        return
      }
      if (!resposta.ok) {
        guardarPendente(null)
        setErro(corpo.error || 'A reversão de recebimento não foi concluída.')
        return
      }
      guardarPendente(null)
      const etiquetas = (plano?.etiquetas || []).length
      setAlvo(null)
      setPlano(null)
      setSucesso(
        etiquetas
          ? 'Reversão de recebimento concluída. Inutilize as etiquetas físicas das quantidades revertidas.'
          : 'Reversão de recebimento concluída.',
      )
      aoConcluir()
    } catch {
      setErro('O resultado da reversão de recebimento é desconhecido. Reconcile esta solicitação antes de tentar de novo. O mesmo identificador será reenviado.')
    } finally {
      window.clearTimeout(prazo)
      setProcessando(false)
    }
  }

  async function abrirHistorico() {
    setHistorico(true)
    setLinhasHistorico(null)
    try {
      const resposta = await fetch(`/api/compras/pedidos/${pedidoId}/reversao`)
      const corpo = (await resposta.json()) as { reversoes?: Array<Record<string, unknown>>; error?: string }
      setLinhasHistorico(corpo.reversoes || [])
      if (!resposta.ok) setLinhasHistorico([{ erro: corpo.error || 'Histórico indisponível.' }])
    } catch {
      setLinhasHistorico([{ erro: 'Histórico indisponível.' }])
    }
  }

  return {
    sucesso,
    limparSucesso: () => setSucesso(null),
    solicitar,
    abrirHistorico,
    painel: (
      <>
        {alvo ? (
          <Dialogo
            alvo={alvo}
            plano={plano}
            motivo={motivo}
            erro={erro}
            processando={processando}
            pendente={pendente}
            onMotivo={setMotivo}
            onQuantidade={(valor) => {
              if (!alvo || alvo.tipo !== 'sku') return
              const proximo = { ...alvo, quantidade: valor }
              setAlvo(proximo)
              void solicitar(proximo)
            }}
            onOrigens={(ids) => {
              if (!alvo || alvo.tipo !== 'sku') return
              const proximo = { ...alvo, leituraIds: ids }
              setAlvo(proximo)
              void solicitar(proximo)
            }}
            onFechar={() => {
              if (processando) return
              setAlvo(null)
            }}
            onConfirmar={() => void confirmar(pendente?.solicitacaoId || crypto.randomUUID())}
          />
        ) : null}
        {historico ? (
          <Historico reversoes={linhasHistorico} onFechar={() => setHistorico(false)} />
        ) : null}
      </>
    ),
  }
}

function Dialogo({
  alvo,
  plano,
  motivo,
  erro,
  processando,
  pendente,
  onMotivo,
  onQuantidade,
  onOrigens,
  onFechar,
  onConfirmar,
}: {
  alvo: Alvo
  plano: PlanoReversao | null
  motivo: string
  erro: string | null
  processando: boolean
  pendente: Pendente | null
  onMotivo: (valor: string) => void
  onQuantidade: (valor: number) => void
  onOrigens: (ids: string[]) => void
  onFechar: () => void
  onConfirmar: () => void
}) {
  const linhas = plano?.linhas || []
  const impedimentos = plano?.impedimentos || []
  const bloqueado = !plano || plano.ok === false || impedimentos.length > 0 || processando
  const comerciais = totaisPorUnidade(linhas, 'quantidade_comercial', 'unidade_comercial')
  const estoque = totaisPorUnidade(linhas, 'quantidade_estoque', 'unidade_estoque')
  const locais = [...new Set(linhas.map((linha) => linha.local_nome || linha.local_id).filter(Boolean))]
  const caixas = [...new Set(linhas.map((linha) => linha.caixa_codigo).filter(Boolean))]
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:p-8" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reversao-recebimento-titulo"
        className="my-auto w-full max-w-3xl rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl"
      >
        <div className="border-b border-[#ffffff08] px-5 py-4">
          <h4 id="reversao-recebimento-titulo" className="text-base font-semibold text-white">
            Confirmar reversão de recebimento
          </h4>
          <p className="mt-1 text-xs text-gray-400">
            {ROTULO_TIPO[alvo.tipo]}
            {alvo.tipo === 'pedido' ? ' — esta operação afeta o pedido inteiro.' : null}
            {alvo.tipo === 'caixa' ? ' — esta operação afeta a caixa inteira.' : null}
            {alvo.tipo === 'sku' ? ' — esta operação afeta somente o recebimento selecionado.' : null}
          </p>
        </div>
        <div className="max-h-[70vh] space-y-3 overflow-y-auto px-5 py-4 text-sm text-gray-300">
          {processando && !plano ? <p>Simulando reversão de recebimento…</p> : null}
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Item termo="Tipo de reversão" valor={ROTULO_TIPO[alvo.tipo]} />
            <Item termo="Pedido" valor={plano?.pedido || '—'} />
            {alvo.tipo !== 'pedido' ? <Item termo="Caixa" valor={alvo.caixaCodigo || caixas.join(', ') || '—'} /> : null}
            {alvo.tipo === 'sku' ? (
              <Item termo="SKU" valor={[alvo.sku, alvo.descricao].filter(Boolean).join(' · ') || '—'} />
            ) : null}
            {alvo.tipo === 'sku' ? (
              <>
                <Item termo="Quantidade recebida" valor={`${qtd(Number(plano?.quantidade_recebida || 0))} ${plano?.unidade || ''}`} />
                <Item termo="Quantidade revertida" valor={`${qtd(Number(plano?.quantidade_revertida || 0))} ${plano?.unidade || ''}`} />
                <Item termo="Quantidade líquida" valor={`${qtd(Number(plano?.quantidade_liquida || 0))} ${plano?.unidade || ''}`} />
                <Item termo="Permanecerá recebida" valor={`${qtd(Math.max(0, Number(plano?.quantidade_liquida || 0) - Number(plano?.quantidade_solicitada || plano?.quantidade_liquida || 0)))} ${plano?.unidade || ''}`} />
              </>
            ) : null}
            <Item termo="Caixas afetadas" valor={String(new Set(linhas.map((linha) => linha.caixa_id).filter(Boolean)).size || caixas.length)} />
            <Item termo="Itens afetados" valor={String(new Set(linhas.map((linha) => linha.recebimento_item_id)).size)} />
            <Item termo="Etiquetas afetadas" valor={String(plano?.etiquetas?.length || 0)} />
            <Item termo="Situação atual" valor={ROTULO_STATUS[plano?.status_anterior || ''] || plano?.status_anterior || '—'} />
            <Item termo="Situação prevista" valor={ROTULO_STATUS[plano?.status_previsto || ''] || plano?.status_previsto || '—'} />
          </dl>
          {alvo.tipo === 'sku' ? (
            <label className="block text-xs text-gray-400">
              Quantidade a reverter
              <input
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={alvo.quantidade ?? plano?.quantidade_solicitada ?? plano?.quantidade_liquida ?? ''}
                onChange={(evento) => {
                  const valor = Number(evento.target.value.replace(',', '.'))
                  if (Number.isFinite(valor)) onQuantidade(valor)
                }}
                className="mt-1 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white outline-none"
              />
            </label>
          ) : null}
          {(plano?.origens || []).length > 1 && alvo.tipo === 'sku' ? (
            <fieldset className="space-y-1 rounded-xl border border-[#ffffff08] p-3">
              <legend className="px-1 text-xs text-gray-400">Origens com localização, lote ou conversão diferentes</legend>
              {(plano?.origens || []).map((origem) => {
                const id = origem.leitura_id || ''
                const marcado = (alvo.leituraIds || []).includes(id)
                return (
                  <label key={id} className="flex items-center gap-2 text-xs text-gray-200">
                    <input
                      type="checkbox"
                      checked={marcado}
                      onChange={() => {
                        const atual = new Set(alvo.leituraIds || [])
                        if (marcado) atual.delete(id)
                        else atual.add(id)
                        onOrigens([...atual])
                      }}
                    />
                    <span>{qtd(Number(origem.disponivel || 0))} {origem.unidade_comercial || ''} · {origem.local_id || 'sem localização'}</span>
                  </label>
                )
              })}
            </fieldset>
          ) : null}
          <p>Quantidades comerciais a reverter: {comerciais.length ? comerciais.map((item) => `${qtd(item.quantidade)} ${item.unidade}`).join(' · ') : '—'}</p>
          <p>Quantidades de estoque a retirar: {estoque.length ? estoque.map((item) => `${qtd(item.quantidade)} ${item.unidade}`).join(' · ') : '—'}</p>
          <p>Localizações: {locais.length ? locais.join(', ') : '—'}</p>
          {semEntradaEstoque(linhas) ? <p className="text-[#9ad8f2]">Esta operação não alterará o estoque.</p> : null}
          {houveEntradaEstoque(linhas) ? (
            <p className="text-amber-100">
              Esta operação gerará movimentações compensatórias de estoque, preservando o histórico das entradas originais.
            </p>
          ) : null}
          {linhas.length > 1 || alvo.tipo !== 'sku' ? (
            <div className="overflow-auto rounded-xl border border-[#ffffff08]">
              <table className="w-full min-w-[36rem] text-left text-xs">
                <thead className="text-[10px] uppercase tracking-wide text-gray-500">
                  <tr>
                    {['SKU', 'Caixa', 'Comercial', 'Estoque', 'Local'].map((coluna) => (
                      <th key={coluna} className="px-2 py-2">{coluna}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((linha) => (
                    <tr key={`${linha.recebimento_item_id}:${linha.leitura_id || 'sem'}`} className="border-t border-[#ffffff08]">
                      <td className="px-2 py-2">{linha.sku_codigo || '—'} {linha.sku_descricao || ''}</td>
                      <td className="px-2 py-2">{linha.caixa_codigo || '—'}</td>
                      <td className="px-2 py-2 tabular-nums">{qtd(Number(linha.quantidade_comercial))} {linha.unidade_comercial || ''}</td>
                      <td className="px-2 py-2 tabular-nums">
                        {linha.quantidade_estoque == null ? '—' : `${qtd(Number(linha.quantidade_estoque))} ${linha.unidade_estoque || ''}`}
                      </td>
                      <td className="px-2 py-2">{linha.local_nome || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {impedimentos.length ? (
            <ul className="space-y-1 text-red-300">
              {impedimentos.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          {erro ? <p className="text-red-300">{erro}</p> : null}
          {pendente ? (
            <p className="text-amber-200">Solicitação {pendente.solicitacaoId} aguarda reconciliação. A confirmação reenvia o mesmo identificador.</p>
          ) : null}
          <label className="block text-xs text-gray-400">
            Motivo da reversão
            <textarea
              required
              value={motivo}
              onChange={(evento) => onMotivo(evento.target.value)}
              className="mt-1 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white outline-none"
              rows={3}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#ffffff08] px-5 py-4">
          <button type="button" className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200" onClick={onFechar} disabled={processando}>
            Cancelar
          </button>
          <button
            type="button"
            className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            disabled={bloqueado || !motivo.trim()}
            onClick={onConfirmar}
          >
            {processando ? 'Processando…' : 'Confirmar reversão'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Item({ termo, valor }: { termo: string; valor: string }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wide text-gray-500">{termo}</dt>
      <dd className="text-white">{valor}</dd>
    </div>
  )
}

function Historico({
  reversoes,
  onFechar,
}: {
  reversoes: Array<Record<string, unknown>> | null
  onFechar: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4" role="presentation" onClick={onFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="historico-reversao-titulo"
        className="my-auto w-full max-w-5xl rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl"
        onClick={(evento) => evento.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#ffffff08] px-5 py-4">
          <h4 id="historico-reversao-titulo" className="text-base font-semibold text-white">Histórico de reversões de recebimento</h4>
          <button type="button" className="text-sm text-gray-400" onClick={onFechar}>Fechar</button>
        </div>
        <div className="max-h-[75vh] overflow-auto px-5 py-4 text-xs text-gray-300">
          {!reversoes ? <p>Carregando histórico…</p> : null}
          {reversoes && reversoes.length === 0 ? <p>Não há reversão de recebimento neste pedido.</p> : null}
          {reversoes?.map((reversao) => {
            if (typeof reversao.erro === 'string') return <p key="erro" className="text-red-300">{reversao.erro}</p>
            const itens = Array.isArray(reversao.itens) ? reversao.itens as Array<Record<string, unknown>> : []
            return (
              <section key={String(reversao.id)} className="mb-4 rounded-xl border border-[#ffffff08] p-3">
                <p className="text-white">
                  {String(reversao.em || '')} · {String(reversao.operador || '—')} · {ROTULO_TIPO[reversao.tipo as TipoReversao] || String(reversao.tipo)}
                </p>
                <p className="mt-1">Motivo: {String(reversao.motivo || '—')}</p>
                <div className="mt-2 overflow-auto">
                  <table className="w-full min-w-[48rem] text-left">
                    <thead className="text-[10px] uppercase text-gray-500">
                      <tr>
                        {['Caixa', 'SKU', 'Recebida', 'Revertida', 'Líquida', 'Estoque', 'Movimentos'].map((coluna) => (
                          <th key={coluna} className="px-2 py-1">{coluna}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {itens.map((item, indice) => (
                        <tr key={indice} className="border-t border-[#ffffff08]">
                          <td className="px-2 py-1">{String(item.caixa || '—')}</td>
                          <td className="px-2 py-1">{String(item.sku || '—')} {String(item.descricao || '')}</td>
                          <td className="px-2 py-1">{String(item.quantidadeRecebida ?? '—')} {String(item.unidade || '')}</td>
                          <td className="px-2 py-1">{String(item.quantidadeRevertida ?? '—')}</td>
                          <td className="px-2 py-1">{String(item.quantidadeLiquida ?? '—')}</td>
                          <td className="px-2 py-1">{item.local ? `${String(item.quantidadeEstoque ?? '—')} ${String(item.unidadeEstoque || '')} · ${String(item.local)}` : 'Sem entrada de estoque'}</td>
                          <td className="px-2 py-1 font-mono">
                            {item.movimentoOriginalId ? `entrada ${String(item.movimentoOriginalId)}` : '—'}
                            {item.movimentoCompensatorioId ? ` · reversão ${String(item.movimentoCompensatorioId)}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function BotaoReversao({
  rotulo,
  denso,
  onClick,
}: {
  rotulo: string
  denso?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      title={rotulo}
      aria-label={rotulo}
      className={
        denso
          ? 'inline-flex items-center rounded-lg border border-[#ffffff14] p-1.5 text-gray-200 hover:bg-[#ffffff08]'
          : 'inline-flex items-center gap-1 rounded-xl border border-red-900/60 px-3 py-2 text-xs font-semibold text-red-200'
      }
      onClick={onClick}
    >
      <Undo2 className="h-3.5 w-3.5" />
      {denso ? null : rotulo}
    </button>
  )
}
