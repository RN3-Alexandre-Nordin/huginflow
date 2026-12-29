'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Copy, Loader2, Lock } from 'lucide-react'
import {
  rotuloFormatoModeloDashboard,
  rotuloModuloModeloDashboard,
  type DashBibliotecaModelo,
} from '@/lib/dashboard/modelos'
import { copiarModeloDashboard } from './actions'

export default function CriarModeloButton({
  modelos,
}: {
  modelos: readonly DashBibliotecaModelo[]
}) {
  const router = useRouter()
  const [selecionado, setSelecionado] = useState<string | null>(modelos[0]?.codigo ?? null)
  const [confirmarParcial, setConfirmarParcial] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const modelo = useMemo(
    () => modelos.find((item) => item.codigo === selecionado) ?? modelos[0] ?? null,
    [modelos, selecionado],
  )
  const excluidos = modelo?.componentes.filter((item) => !item.podeAdicionar) ?? []

  async function copiar() {
    if (!modelo || loading) return
    if (!modelo.podeCopiar) {
      setError('Nenhum KPI deste modelo está autorizado para esta empresa.')
      return
    }
    if (modelo.requerConfirmacaoParcial && !confirmarParcial) {
      setError('Confirme a cópia apenas dos KPIs disponíveis.')
      return
    }

    setLoading(true)
    setError(null)
    const result = await copiarModeloDashboard({
      codigo: modelo.codigo,
      confirmarParcial: modelo.requerConfirmacaoParcial ? confirmarParcial : false,
    })
    if ('error' in result) {
      setError(result.error)
      setLoading(false)
      return
    }
    router.push(`/cockpit/administracao/dashboards/${result.id}`)
    router.refresh()
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111]">
      <div className="border-b border-[#ffffff08] px-5 py-4">
        <h2 className="text-base font-semibold text-white">Modelos HuginFlow</h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Modelos globais e imutáveis. A cópia nasce inativa, sem associações e editável.
        </p>
      </div>

      <div className="grid min-h-0 gap-0 overflow-hidden lg:grid-cols-[16rem_1fr]">
        <ul className="max-h-56 overflow-y-auto border-b border-[#ffffff08] lg:max-h-none lg:border-b-0 lg:border-r">
          {modelos.map((item) => {
            const ativo = item.codigo === modelo?.codigo
            return (
              <li key={item.codigo}>
                <button
                  type="button"
                  onClick={() => {
                    if (loading) return
                    setSelecionado(item.codigo)
                    setConfirmarParcial(false)
                    setError(null)
                  }}
                  disabled={loading}
                  className={`w-full px-4 py-3 text-left disabled:opacity-50 ${
                    ativo ? 'bg-[#2BAADF]/10 text-[#2BAADF]' : 'text-gray-300 hover:bg-[#ffffff08]'
                  }`}
                >
                  <span className="block text-sm font-semibold">{item.nome}</span>
                  <span className="mt-0.5 block text-[10px] uppercase tracking-wider text-gray-500">
                    {rotuloModuloModeloDashboard(item.modulo)} · {item.finalidade}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-gray-500">
                    Modelo imutável · Inativo
                  </span>
                </button>
              </li>
            )
          })}
        </ul>

        <div className="min-h-0 overflow-y-auto p-5">
          {modelo ? (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-semibold text-white">{modelo.nome}</p>
                <p className="mt-1 text-xs text-gray-500">
                  {rotuloModuloModeloDashboard(modelo.modulo)} · {modelo.finalidade} ·{' '}
                  {modelo.componentes.length} componente(s)
                </p>
                <p className="mt-1 text-xs text-gray-500">Modelo imutável · Inativo</p>
                <p className="mt-2 text-xs text-gray-400">{modelo.descricao}</p>
              </div>

              <ul className="space-y-2">
                {modelo.componentes.map((item) => (
                  <li
                    key={`${modelo.codigo}-${item.codigo}`}
                    className="rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] px-3 py-2"
                  >
                    <p className="text-sm font-semibold text-white">
                      {item.codigo} — {item.nome}
                    </p>
                    <p className="text-[10px] uppercase tracking-wider text-gray-500">
                      {rotuloFormatoModeloDashboard(item.formato)} · ordem {item.ordem} ·{' '}
                      {item.largura} colunas
                    </p>
                    {item.podeAdicionar ? (
                      <p className="mt-1 text-xs text-[#2BAADF]">Disponível</p>
                    ) : (
                      <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-200">
                        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{item.motivo ?? 'Indisponível'}</span>
                      </p>
                    )}
                  </li>
                ))}
              </ul>

              {excluidos.length > 0 && (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 py-3 text-xs text-amber-100">
                  <p>
                    {modelo.podeCopiar
                      ? 'Estes KPIs serão excluídos da cópia:'
                      : 'Nenhum KPI deste modelo está autorizado para esta empresa:'}
                  </p>
                  <p className="mt-1 font-semibold">
                    {excluidos.map((item) => item.codigo).join(', ')}
                  </p>
                  {modelo.requerConfirmacaoParcial && (
                    <label className="mt-3 flex items-start gap-2 text-amber-50">
                      <input
                        type="checkbox"
                        checked={confirmarParcial}
                        disabled={loading}
                        onChange={(event) => setConfirmarParcial(event.target.checked)}
                        className="mt-0.5"
                      />
                      <span>Confirmo copiar somente os KPIs disponíveis.</span>
                    </label>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-gray-500">Nenhum modelo disponível.</p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-5 py-4">
        {error ? <p className="text-xs text-red-300">{error}</p> : <span />}
        <button
          type="button"
          onClick={() => void copiar()}
          disabled={
            loading ||
            !modelo?.podeCopiar ||
            (modelo.requerConfirmacaoParcial && !confirmarParcial)
          }
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
          Copiar modelo
        </button>
      </div>
    </div>
  )
}
