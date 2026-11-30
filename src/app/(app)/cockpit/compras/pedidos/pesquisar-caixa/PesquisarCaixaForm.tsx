'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { rotaDetalheCaixa } from '@/lib/compras/conferencia-caixa-importada.mjs'

export default function PesquisarCaixaForm() {
  const router = useRouter()
  const campo = useRef<HTMLInputElement>(null)
  const emCurso = useRef(false)
  const [codigo, setCodigo] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [buscando, setBuscando] = useState(false)

  useEffect(() => {
    campo.current?.focus()
  }, [])

  async function pesquisar(event: React.FormEvent) {
    event.preventDefault()
    if (emCurso.current) return
    const texto = codigo.trim()
    if (!texto) {
      campo.current?.focus()
      return
    }
    emCurso.current = true
    setErro(null)
    setBuscando(true)
    try {
      const res = await fetch(`/api/compras/caixas/localizar?codigo=${encodeURIComponent(texto)}`)
      const body = (await res.json()) as { error?: string; pedidoId?: string; caixaId?: string }
      if (!res.ok || !body.pedidoId || !body.caixaId) {
        setErro(body.error || 'Caixa não encontrada.')
        setBuscando(false)
        emCurso.current = false
        campo.current?.focus()
        campo.current?.select()
        return
      }
      router.push(rotaDetalheCaixa(body.pedidoId, body.caixaId))
    } catch {
      setErro('Não foi possível pesquisar a caixa.')
      setBuscando(false)
      emCurso.current = false
      campo.current?.focus()
    }
  }

  return (
    <form onSubmit={pesquisar} className="space-y-4">
      <label className="block text-sm text-gray-300" htmlFor="codigo-caixa">
        Bipar o código da caixa
      </label>
      <input
        id="codigo-caixa"
        ref={campo}
        autoFocus
        value={codigo}
        onChange={(e) => setCodigo(e.target.value)}
        disabled={buscando}
        autoComplete="off"
        placeholder="Código da caixa"
        className="h-12 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-4 font-mono text-lg text-white outline-none focus:border-[#2BAADF]/50 disabled:opacity-60"
      />
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={buscando || !codigo.trim()}
          className="rounded-xl bg-[#2BAADF] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
        >
          {buscando ? 'Pesquisando…' : 'Pesquisar'}
        </button>
        {buscando ? <p className="text-sm text-gray-400">Processando a leitura.</p> : null}
      </div>
      {erro ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200" role="alert">
          {erro}
        </p>
      ) : null}
    </form>
  )
}
