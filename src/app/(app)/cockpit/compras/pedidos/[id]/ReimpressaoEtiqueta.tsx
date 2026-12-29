'use client'

import { useEffect, useRef, useState } from 'react'
import { mensagemEtiqueta, STATUS_ETIQUETA } from '@/lib/compras/etiqueta-consulta'
import { deveFecharModalEmissao, type DisponibilidadeImpressao } from '@/lib/print-agent/disponibilidade'
import type { LinhaConsulta } from './consulta-recebimento'

type Etiqueta = {
  leituraId: string
  quantidade: number | null
  quantidadeAceita: number | null
  data: string
  caixaCodigo: string | null
  modo: 'emitir' | 'reimprimir' | 'indisponivel'
  indisponivel: string | null
  duplicidadePossivel: boolean
  ultima: { status: string; em: string } | null
}

type Preview = {
  pedidoNumero: string
  sku: string | null
  descricao: string | null
  sessao: {
    estacao: string | null
    impressora: string | null
    motivo: string | null
    estado?: string
    rotulo?: string
    impressaoDisponivel?: boolean
  }
  etiquetas: Etiqueta[]
}

const TERMINAIS = new Set(['enviado', 'falha_segura', 'indeterminado'])

export default function ReimpressaoEtiqueta({
  pedidoId,
  pedidoNumero,
  linha,
  onFechar,
  onEnviada,
}: {
  pedidoId: string
  pedidoNumero: string
  linha: LinhaConsulta
  onFechar: () => void
  onEnviada: () => void
}) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [leituraId, setLeituraId] = useState(linha.leituraIds.length === 1 ? linha.leituraIds[0] : '')
  const [trabalhoId, setTrabalhoId] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [avisoTimeout, setAvisoTimeout] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [disponibilidade, setDisponibilidade] = useState<DisponibilidadeImpressao | null>(null)
  const [navegadorOffline, setNavegadorOffline] = useState(false)
  const solicitacao = useRef<string | null>(null)
  const encerrou = useRef(false)
  const enviadaRef = useRef(onEnviada)
  enviadaRef.current = onEnviada

  useEffect(() => {
    const controle = new AbortController()
    const params = new URLSearchParams({
      recebimentoId: linha.recebimentoId,
      recebimentoItemId: linha.recebimentoItemId,
    })
    if (linha.caixaId) params.set('caixaId', linha.caixaId)
    void fetch(`/api/compras/pedidos/${pedidoId}/historico-recebimentos/etiquetas?${params.toString()}`, {
      signal: controle.signal,
    })
      .then(async (resposta) => {
        const corpo = await resposta.json()
        if (!resposta.ok) {
          setErro(typeof corpo?.error === 'string' ? corpo.error : 'Não foi possível consultar a etiqueta.')
          return
        }
        setPreview(corpo as Preview)
      })
      .catch(() => {
        if (!controle.signal.aborted) setErro('Não foi possível consultar a etiqueta.')
      })
    return () => controle.abort()
  }, [pedidoId, linha])

  useEffect(() => {
    const controle = new AbortController()
    const inicio = Date.now()
    let timer = 0
    let consultas = 0
    const consultar = async () => {
      if (controle.signal.aborted || encerrou.current) return
      consultas += 1
      const acompanhandoTrabalho = Boolean(trabalhoId && !(status && TERMINAIS.has(status)))
      if (!acompanhandoTrabalho || consultas === 1 || consultas % 5 === 0) {
        try {
          const sessao = await fetch('/api/print-agent/session', { cache: 'no-store', signal: controle.signal })
          if (sessao.ok) {
            const corpo = (await sessao.json()) as { disponibilidade?: DisponibilidadeImpressao }
            setDisponibilidade(corpo.disponibilidade ?? null)
            setNavegadorOffline(false)
          } else {
            setNavegadorOffline(true)
          }
        } catch {
          if (controle.signal.aborted) return
          setNavegadorOffline(true)
        }
      }
      if (acompanhandoTrabalho) {
        try {
          const resposta = await fetch(`/api/compras/conferencia-caixa/impressao/${trabalhoId}`, { signal: controle.signal })
          if (resposta.ok) {
            const corpo = (await resposta.json()) as { status?: string }
            if (corpo.status) {
              if (deveFecharModalEmissao(corpo.status)) {
                encerrou.current = true
                enviadaRef.current()
                return
              }
              setStatus(corpo.status)
              if (TERMINAIS.has(corpo.status)) return
            }
          }
        } catch {
          if (controle.signal.aborted) return
        }
        if (Date.now() - inicio > 12000) {
          setAvisoTimeout('A consulta de status expirou. A emissão não foi repetida.')
          return
        }
      }
      const espera = acompanhandoTrabalho ? 1000 : 5000
      timer = window.setTimeout(() => void consultar(), espera)
    }
    void consultar()
    return () => {
      controle.abort()
      window.clearTimeout(timer)
    }
  }, [trabalhoId, status])

  const etiqueta = preview?.etiquetas.find((item) => item.leituraId === leituraId) || null
  const varias = (preview?.etiquetas.length || 0) > 1
  const acao = etiqueta?.modo === 'emitir' ? 'Emitir etiqueta' : 'Reimprimir etiqueta'
  const semLeitura = linha.leituraIds.length === 0

  async function confirmar() {
    if (!etiqueta || etiqueta.modo === 'indisponivel' || enviando || trabalhoId) return
    if (!solicitacao.current) solicitacao.current = crypto.randomUUID()
    setEnviando(true)
    setErro(null)
    try {
      const resposta = await fetch(`/api/compras/pedidos/${pedidoId}/historico-recebimentos/etiquetas`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          recebimentoId: linha.recebimentoId,
          recebimentoItemId: linha.recebimentoItemId,
          leituraId: etiqueta.leituraId,
          solicitacaoId: solicitacao.current,
        }),
      })
      const corpo = await resposta.json()
      if (!resposta.ok || !corpo?.trabalhoId) {
        setErro(typeof corpo?.error === 'string' ? corpo.error : 'Não foi possível emitir a etiqueta.')
        return
      }
      setTrabalhoId(corpo.trabalhoId)
      setStatus(corpo.status || 'disponivel')
    } catch {
      setErro('Não foi possível emitir a etiqueta. A solicitação pode ser repetida com a mesma confirmação.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:p-8" role="presentation" onClick={onFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reimpressao-etiqueta-titulo"
        className="my-auto w-full max-w-lg rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl"
        onClick={(evento) => evento.stopPropagation()}
      >
        <div className="border-b border-[#ffffff08] px-5 py-4">
          <p className="text-[10px] uppercase tracking-widest text-gray-500">Etiqueta</p>
          <h4 id="reimpressao-etiqueta-titulo" className="mt-1 text-base font-semibold text-white">
            {etiqueta?.modo === 'emitir' ? 'Emitir etiqueta' : 'Reimprimir etiqueta'}
          </h4>
        </div>
        <div className="space-y-3 px-5 py-4 text-sm text-gray-300">
          <p>Pedido {pedidoNumero}</p>
          <p>Caixa {etiqueta?.caixaCodigo || '—'}</p>
          <p>
            {preview?.sku || linha.skuCodigo || '—'} · {preview?.descricao || linha.descricao || '—'}
          </p>
          {semLeitura ? (
            <p className="text-amber-200">Não há leitura física rastreável para emitir esta etiqueta.</p>
          ) : null}
          {varias ? (
            <fieldset className="space-y-2">
              <legend className="text-xs text-gray-500">Etiquetas desta linha</legend>
              {preview?.etiquetas.map((item) => (
                <label key={item.leituraId} className="flex items-start gap-2 rounded-xl border border-[#ffffff08] px-3 py-2">
                  <input
                    type="radio"
                    name="leitura"
                    className="mt-1"
                    checked={leituraId === item.leituraId}
                    onChange={() => {
                      setLeituraId(item.leituraId)
                      solicitacao.current = null
                    }}
                  />
                  <span>
                    Quantidade {formatar(item.quantidade)} · {formatarData(item.data)}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p>Quantidade da etiqueta {formatar(etiqueta?.quantidade ?? null)}</p>
          )}
          <p>
            Estação {preview?.sessao.estacao || '—'} · Impressora {preview?.sessao.impressora || '—'}
          </p>
          {navegadorOffline ? (
            <p className="text-amber-200">Sem comunicação do navegador com o HuginFlow. A disponibilidade da impressão não foi confirmada.</p>
          ) : disponibilidade ? (
            <p className={disponibilidade.impressaoDisponivel ? 'text-gray-300' : 'text-amber-200'}>
              {disponibilidade.rotulo}
              {disponibilidade.codigo === 'impressao_bloqueada' ? ` ${mensagemEtiqueta(disponibilidade.motivo)}` : ''}
              {disponibilidade.codigo === 'impressora_disponivel'
                ? ' O envio não confirma a saída física da etiqueta.'
                : ''}
            </p>
          ) : preview?.sessao.rotulo || preview?.sessao.motivo ? (
            <p className="text-amber-200">
              {preview.sessao.rotulo || mensagemEtiqueta(preview.sessao.motivo)}
            </p>
          ) : (
            <p className="text-gray-500">Consultando disponibilidade da impressão.</p>
          )}
          <p>
            Última emissão:{' '}
            {etiqueta?.ultima ? STATUS_ETIQUETA[etiqueta.ultima.status] || etiqueta.ultima.status : 'Nenhuma emissão anterior.'}
          </p>
          {etiqueta?.duplicidadePossivel ? (
            <p className="text-amber-200">
              Esta etiqueta já foi enviada ou ficou com resultado indeterminado. Uma nova emissão pode gerar uma etiqueta física duplicada.
            </p>
          ) : null}
          {etiqueta?.indisponivel ? <p className="text-amber-200">{mensagemEtiqueta(etiqueta.indisponivel)}</p> : null}
          {status ? (
            <p className="text-white">
              {STATUS_ETIQUETA[status] || status}
              {status === 'enviado' ? ' O envio não confirma a saída física da etiqueta.' : ''}
            </p>
          ) : null}
          {avisoTimeout ? <p className="text-amber-200">{avisoTimeout}</p> : null}
          {erro ? <p className="text-red-300">{erro}</p> : null}
          {!preview && !erro ? <p className="text-gray-500">Carregando…</p> : null}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-[#ffffff08] px-5 py-4">
          <button type="button" className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-300" onClick={onFechar}>
            Cancelar
          </button>
          <button
            type="button"
            className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            disabled={
              !etiqueta ||
              etiqueta.modo === 'indisponivel' ||
              enviando ||
              !!trabalhoId ||
              semLeitura ||
              navegadorOffline ||
              !disponibilidade?.impressaoDisponivel
            }
            onClick={() => void confirmar()}
          >
            {acao}
          </button>
        </div>
      </div>
    </div>
  )
}

function formatar(valor: number | null) {
  if (valor == null || Number.isNaN(valor)) return '—'
  return valor.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
}

function formatarData(iso: string) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return '—'
  return `${data.toLocaleDateString('pt-BR')} ${data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
}
