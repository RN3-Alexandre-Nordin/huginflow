'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import {
  desfazerSeparacaoRequisicaoAction,
  retornarAprovacaoRequisicaoAction,
} from '../actions'

const ROTULO: Record<string, string> = {
  pendente_aprovacao: 'Pendente aprovação',
  aprovada: 'Aprovada',
  em_separacao: 'Em separação',
  atendida_parcial: 'Atendida parcial',
}

type TransicaoAdmin = {
  intencao: 'retornar_aprovacao' | 'desfazer_separacao'
  destino: string
  label: string
}

export default function AlterarStatusRequisicao({
  requisicaoId,
  status,
  canRetornarAprovacao,
  canDesfazerSeparacao,
  destinoSeparacao,
}: {
  requisicaoId: string
  status: string
  canRetornarAprovacao: boolean
  canDesfazerSeparacao: boolean
  destinoSeparacao: 'aprovada' | 'atendida_parcial' | null
}) {
  const router = useRouter()
  const [aberto, setAberto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [escolhida, setEscolhida] = useState<TransicaoAdmin | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const transicoes = useMemo(() => {
    const lista: TransicaoAdmin[] = []
    if (status === 'aprovada' && canRetornarAprovacao) {
      lista.push({
        intencao: 'retornar_aprovacao',
        destino: 'pendente_aprovacao',
        label: 'Retornar para pendente aprovação',
      })
    }
    if (status === 'em_separacao' && canDesfazerSeparacao && destinoSeparacao) {
      lista.push({
        intencao: 'desfazer_separacao',
        destino: destinoSeparacao,
        label: 'Desfazer separação',
      })
    }
    return lista
  }, [status, canRetornarAprovacao, canDesfazerSeparacao, destinoSeparacao])

  if (transicoes.length === 0) return null

  function abrir() {
    setErro(null)
    setMotivo('')
    setEscolhida(transicoes[0] || null)
    setAberto(true)
  }

  function confirmar() {
    if (!escolhida || isPending) return
    const motivoLimpo = motivo.trim()
    if (!motivoLimpo) {
      setErro('Informe o motivo do retorno.')
      return
    }
    setErro(null)
    startTransition(async () => {
      const res =
        escolhida.intencao === 'retornar_aprovacao'
          ? await retornarAprovacaoRequisicaoAction(requisicaoId, motivoLimpo)
          : await desfazerSeparacaoRequisicaoAction(requisicaoId, motivoLimpo)
      if ('error' in res && res.error) {
        setErro(res.error)
        return
      }
      setAberto(false)
      router.refresh()
    })
  }

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        disabled={isPending}
        className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:opacity-50"
      >
        Alterar status
      </button>

      {aberto && escolhida ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="alterar-status-titulo"
            className="w-full max-w-md rounded-2xl border border-[#ffffff14] bg-[#111111] p-5 shadow-2xl"
          >
            <h2 id="alterar-status-titulo" className="text-sm font-semibold text-white">
              Alterar status
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-gray-300">
              Status atual: <span className="text-white">{ROTULO[status] || status}</span>
              {' · '}
              Destino: <span className="text-white">{ROTULO[escolhida.destino] || escolhida.destino}</span>
            </p>

            {transicoes.length > 1 ? (
              <div className="mt-3 space-y-2">
                {transicoes.map((item) => (
                  <label key={item.intencao} className="flex items-center gap-2 text-xs text-gray-300">
                    <input
                      type="radio"
                      name="transicao-admin"
                      checked={escolhida.intencao === item.intencao}
                      onChange={() => setEscolhida(item)}
                    />
                    {item.label}
                  </label>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-gray-400">{escolhida.label}</p>
            )}

            <label className="mt-4 block text-xs font-medium text-gray-300 mb-1">
              Motivo <span className="text-red-400">*</span>
            </label>
            <textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              rows={3}
              disabled={isPending}
              className="w-full bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50"
            />

            {erro ? (
              <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-[11px] leading-snug text-red-400">
                {erro}
              </p>
            ) : null}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setAberto(false)}
                disabled={isPending}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmar}
                disabled={isPending}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white transition hover:bg-cyan-500 disabled:opacity-50"
              >
                {isPending ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                {isPending ? 'Processando…' : 'Confirmar retorno'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
