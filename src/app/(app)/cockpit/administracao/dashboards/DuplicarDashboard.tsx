'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { duplicarDashboard } from './actions'

export default function DuplicarDashboard({ id }: { id: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function duplicar() {
    setLoading(true)
    setError(null)
    const result = await duplicarDashboard(id)
    if ('error' in result) {
      setError(result.error)
      setLoading(false)
      return
    }
    router.push(`/cockpit/administracao/dashboards/${result.id}`)
    router.refresh()
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void duplicar()}
        disabled={loading}
        className="rounded-lg border border-[#ffffff10] px-3 py-1.5 text-xs font-semibold text-gray-300 hover:text-white disabled:opacity-50"
      >
        Duplicar
      </button>
      {error && <p className="text-xs text-red-300">{error}</p>}
    </div>
  )
}
