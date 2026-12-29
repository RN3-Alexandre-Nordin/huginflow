'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import {
  salvarDashboardGerencialPreferido,
  type DashboardGerencialPreferido,
} from '../suprimentos-cockpit-actions'

export default function DashboardGerencialSelector({
  visao,
  suprimentosDisponivel,
}: {
  visao: DashboardGerencialPreferido
  suprimentosDisponivel: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [erro, setErro] = useState<string | null>(null)

  function selecionar(proxima: DashboardGerencialPreferido) {
    if (proxima === visao || pending) return
    if (proxima === 'suprimentos' && !suprimentosDisponivel) return
    setErro(null)
    startTransition(async () => {
      const result = await salvarDashboardGerencialPreferido(proxima)
      if (result.error) {
        setErro(result.error)
        return
      }
      router.refresh()
    })
  }

  return (
    <div className="mb-6 space-y-2">
      <div
        role="tablist"
        aria-label="Visão do dashboard gerencial"
        className="inline-flex p-1 bg-[#0A0A0A] rounded-xl border border-[#ffffff10]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={visao === 'geral'}
          data-testid="dashboard-gerencial-geral"
          disabled={pending}
          onClick={() => selecionar('geral')}
          className={`px-4 py-2 text-[11px] font-bold uppercase tracking-wider rounded-lg transition-all ${
            visao === 'geral'
              ? 'bg-orange-500 text-white shadow-lg'
              : 'text-gray-500 hover:text-gray-300'
          }`}
        >
          Visão geral
        </button>
        {suprimentosDisponivel && (
          <button
            type="button"
            role="tab"
            aria-selected={visao === 'suprimentos'}
            data-testid="dashboard-gerencial-suprimentos"
            disabled={pending}
            onClick={() => selecionar('suprimentos')}
            className={`px-4 py-2 text-[11px] font-bold uppercase tracking-wider rounded-lg transition-all ${
              visao === 'suprimentos'
                ? 'bg-orange-500 text-white shadow-lg'
                : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            Suprimentos
          </button>
        )}
      </div>
      {pending && (
        <p className="text-xs text-gray-500 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Salvando preferência...
        </p>
      )}
      {erro && (
        <p data-testid="dashboard-gerencial-erro" className="text-xs text-red-400">
          {erro}
        </p>
      )}
    </div>
  )
}
