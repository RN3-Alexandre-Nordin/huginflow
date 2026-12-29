'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { definirAtivoDashboard } from './actions'

export default function AtivacaoDashboard({
  id,
  ativo,
}: {
  id: string
  ativo: boolean
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)

  async function alternar() {
    setLoading(true)
    await definirAtivoDashboard(id, !ativo)
    setLoading(false)
    router.refresh()
  }

  return (
    <button
      type="button"
      onClick={alternar}
      disabled={loading}
      className="rounded-lg border border-[#ffffff10] px-3 py-1.5 text-xs font-semibold text-gray-300 hover:text-white disabled:opacity-50"
    >
      {ativo ? 'Inativar' : 'Ativar'}
    </button>
  )
}
