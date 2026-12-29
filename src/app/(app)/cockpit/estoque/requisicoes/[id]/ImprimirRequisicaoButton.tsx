'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Printer } from 'lucide-react'
import { podeConfirmarInicioSeparacao } from '@/lib/estoque/requisicao-picking'
import { iniciarSeparacaoRequisicaoAction } from '../actions'

const IMPRIMIVEL = new Set([
  'rascunho',
  'pendente_aprovacao',
  'enviada',
  'aprovada',
  'em_separacao',
  'atendida_parcial',
  'parcialmente_atendida',
])

function disponibilizarPdf(url: string) {
  const opened = window.open(url, '_blank', 'noopener')
  if (!opened) {
    const link = document.createElement('a')
    link.href = url
    link.download = 'requisicao.pdf'
    link.click()
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export default function ImprimirRequisicaoButton({
  requisicaoId,
  status,
  canAtender = false,
}: {
  requisicaoId: string
  status: string
  canAtender?: boolean
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [erroModal, setErroModal] = useState<string | null>(null)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [modalAberto, setModalAberto] = useState(false)

  if (!IMPRIMIVEL.has(status)) return null

  const ocupado = pending || confirmando

  async function imprimir() {
    if (ocupado) return
    setPending(true)
    setErro(null)
    setErroModal(null)
    try {
      const response = await fetch(`/api/estoque/requisicoes/${requisicaoId}/picking-list`, {
        method: 'GET',
        cache: 'no-store',
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        setErro(body?.error || 'Não foi possível gerar a lista de separação.')
        return
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      if (canAtender && podeConfirmarInicioSeparacao(status)) {
        setPdfUrl(url)
        setModalAberto(true)
        return
      }
      disponibilizarPdf(url)
    } catch {
      setErro('Falha de comunicação com o servidor.')
    } finally {
      setPending(false)
    }
  }

  function somenteImprimir() {
    if (ocupado || !pdfUrl) return
    disponibilizarPdf(pdfUrl)
    setModalAberto(false)
    setPdfUrl(null)
    setErroModal(null)
  }

  async function confirmarSeparacao() {
    if (ocupado || !pdfUrl) return
    setConfirmando(true)
    setErroModal(null)
    try {
      const res = await iniciarSeparacaoRequisicaoAction(requisicaoId)
      if ('error' in res && res.error) {
        setErroModal(res.error)
        return
      }
      disponibilizarPdf(pdfUrl)
      setModalAberto(false)
      setPdfUrl(null)
      router.refresh()
    } catch {
      setErroModal('Falha de comunicação com o servidor.')
    } finally {
      setConfirmando(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={imprimir}
        disabled={ocupado}
        className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
        {pending ? 'Gerando…' : 'Imprimir requisição'}
      </button>
      {erro ? <p className="max-w-xs text-[11px] leading-snug text-red-400">{erro}</p> : null}

      {modalAberto ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="iniciar-separacao-titulo"
            className="w-full max-w-md rounded-2xl border border-[#ffffff14] bg-[#111111] p-5 shadow-2xl"
          >
            <h2 id="iniciar-separacao-titulo" className="text-sm font-semibold text-white">
              Iniciar separação
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-gray-300">
              Deseja alterar a situação desta requisição para Em separação?
            </p>
            {erroModal ? (
              <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-[11px] leading-snug text-red-400">
                {erroModal}
              </p>
            ) : null}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={somenteImprimir}
                disabled={ocupado}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Somente imprimir
              </button>
              <button
                type="button"
                onClick={confirmarSeparacao}
                disabled={ocupado}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {confirmando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {confirmando ? 'Confirmando…' : 'Confirmar separação'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
