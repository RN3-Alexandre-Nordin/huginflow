'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Trash2 } from 'lucide-react'
import { contarAssociacoesDashboard, excluirDashboard } from './actions'

export default function ExcluirDashboardButton({
  id,
  nome,
  ativo,
  page,
  quantidadeNaPagina,
}: {
  id: string
  nome: string
  ativo: boolean
  page: number
  quantidadeNaPagina: number
}) {
  const router = useRouter()
  const [aberto, setAberto] = useState(false)
  const [carregandoContagem, setCarregandoContagem] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  const [quantidade, setQuantidade] = useState<number | null>(null)
  const [nomeConfirmacao, setNomeConfirmacao] = useState(nome)
  const [error, setError] = useState<string | null>(null)

  const ocupado = carregandoContagem || excluindo

  async function abrir() {
    if (ativo || ocupado) return
    setAberto(true)
    setError(null)
    setQuantidade(null)
    setNomeConfirmacao(nome)
    setCarregandoContagem(true)
    const result = await contarAssociacoesDashboard(id)
    setCarregandoContagem(false)
    if ('error' in result) {
      setError(result.error)
      return
    }
    setQuantidade(result.quantidade)
    setNomeConfirmacao(result.nome)
  }

  function fechar() {
    if (excluindo) return
    setAberto(false)
    setError(null)
    setQuantidade(null)
  }

  async function confirmar() {
    if (excluindo || quantidade == null) return
    setExcluindo(true)
    setError(null)
    const result = await excluirDashboard(id)
    if ('error' in result) {
      setError(result.error)
      setExcluindo(false)
      return
    }

    const paginaDestino = quantidadeNaPagina <= 1 && page > 1 ? page - 1 : page
    const params = new URLSearchParams()
    if (paginaDestino > 1) params.set('page', String(paginaDestino))
    params.set('excluido', '1')
    setAberto(false)
    router.push(`/cockpit/administracao/dashboards?${params.toString()}`)
    router.refresh()
  }

  if (ativo) {
    return (
      <button
        type="button"
        disabled
        title="Inative o dashboard antes de excluir."
        aria-label={`Excluir ${nome}. Inative o dashboard antes de excluir.`}
        className="rounded-lg border border-[#ffffff10] p-2 text-red-400/40 disabled:cursor-not-allowed"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void abrir()}
        disabled={ocupado}
        title={`Excluir ${nome}`}
        aria-label={`Excluir ${nome}`}
        className="rounded-lg border border-red-500/25 p-2 text-red-400 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
      >
        <Trash2 className="h-4 w-4" />
      </button>

      {aberto ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`excluir-dashboard-titulo-${id}`}
            aria-describedby={`excluir-dashboard-descricao-${id}`}
            className="w-full max-w-md rounded-2xl border border-[#ffffff14] bg-[#111111] p-5 shadow-2xl"
          >
            <h2 id={`excluir-dashboard-titulo-${id}`} className="text-sm font-semibold text-white">
              Excluir dashboard
            </h2>
            <div id={`excluir-dashboard-descricao-${id}`} className="mt-2 space-y-2 text-sm leading-relaxed text-gray-300">
              <p>
                Excluir o dashboard <span className="font-semibold text-white">{nomeConfirmacao}</span>?
              </p>
              {carregandoContagem ? (
                <p className="flex items-center gap-2 text-xs text-gray-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Consultando usuários associados…
                </p>
              ) : quantidade != null ? (
                <p>
                  {quantidade === 0
                    ? 'Nenhum usuário está associado a este dashboard.'
                    : quantidade === 1
                      ? '1 usuário associado. O vínculo será removido.'
                      : `${quantidade} usuários associados. Os vínculos serão removidos.`}
                </p>
              ) : null}
            </div>
            {error ? (
              <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs leading-snug text-red-300">
                {error}
              </p>
            ) : null}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={fechar}
                disabled={excluindo}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void confirmar()}
                disabled={excluindo || carregandoContagem || quantidade == null}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {excluindo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {excluindo ? 'Excluindo…' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
