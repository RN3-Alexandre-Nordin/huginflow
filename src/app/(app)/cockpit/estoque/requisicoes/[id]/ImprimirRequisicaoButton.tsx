'use client'

import { useState } from 'react'
import { Loader2, Printer } from 'lucide-react'

const IMPRIMIVEL = new Set(['rascunho', 'pendente_aprovacao', 'enviada', 'aprovada', 'atendida_parcial', 'parcialmente_atendida'])

export default function ImprimirRequisicaoButton({ requisicaoId, status }: { requisicaoId: string; status: string }) {
  const [pending, setPending] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  if (!IMPRIMIVEL.has(status)) return null

  async function imprimir() {
    if (pending) return
    setPending(true)
    setErro(null)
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
      const opened = window.open(url, '_blank', 'noopener')
      if (!opened) {
        const link = document.createElement('a')
        link.href = url
        link.download = 'requisicao.pdf'
        link.click()
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch {
      setErro('Falha de comunicação com o servidor.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={imprimir}
        disabled={pending}
        className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
        {pending ? 'Gerando…' : 'Imprimir requisição'}
      </button>
      {erro ? <p className="max-w-xs text-[11px] leading-snug text-red-400">{erro}</p> : null}
    </div>
  )
}
