'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCircle2, RefreshCw, XCircle } from 'lucide-react'
import { atualizarObservacaoRequisicaoAction } from '../actions'

const STATUS_EDITAVEIS = new Set([
  'pendente_aprovacao',
  'aprovada',
  'em_separacao',
  'atendida_parcial',
])

export default function ObservacaoRequisicao({
  requisicaoId,
  observacao,
  status,
  canEdit,
}: {
  requisicaoId: string
  observacao: string | null
  status: string
  canEdit: boolean
}) {
  const router = useRouter()
  const [valor, setValor] = useState(observacao ?? '')
  const [isPending, startTransition] = useTransition()
  const [feedback, setFeedback] = useState<{ tipo: 'erro' | 'sucesso'; texto: string } | null>(null)
  const editavel = canEdit && STATUS_EDITAVEIS.has(status)

  function salvar() {
    if (!editavel || isPending) return
    setFeedback(null)
    startTransition(async () => {
      const res = await atualizarObservacaoRequisicaoAction(requisicaoId, valor)
      if ('error' in res && res.error) {
        setFeedback({ tipo: 'erro', texto: res.error })
        return
      }
      setFeedback({ tipo: 'sucesso', texto: 'Observação salva.' })
      router.refresh()
    })
  }

  return (
    <div className="bg-[#121820] border border-[#ffffff0a] rounded-2xl p-5 shadow-xl space-y-3">
      <div>
        <label htmlFor="observacao-requisicao" className="block text-xs font-medium text-gray-300 mb-1">
          Observação / Finalidade do Pedido
        </label>
        <textarea
          id="observacao-requisicao"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          readOnly={!editavel}
          rows={4}
          className="w-full bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50 read-only:text-gray-300"
        />
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs flex items-start gap-2 border ${
            feedback.tipo === 'sucesso'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
              : 'bg-red-500/10 border-red-500/20 text-red-400'
          }`}
        >
          {feedback.tipo === 'sucesso' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <div>{feedback.texto}</div>
        </div>
      )}

      {editavel && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={salvar}
            disabled={isPending}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-[#2BAADF]/20 hover:opacity-95 transition disabled:opacity-50"
          >
            {isPending ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
            {isPending ? 'Salvando…' : 'Salvar observação'}
          </button>
        </div>
      )}
    </div>
  )
}
