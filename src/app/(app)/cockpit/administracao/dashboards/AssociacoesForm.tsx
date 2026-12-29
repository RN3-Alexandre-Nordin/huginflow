'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Loader2 } from 'lucide-react'
import type { DashClassificacaoAssociacao } from '@/lib/dashboard/associacoes'

export type AssociacaoUsuarioOpcao = {
  id: string
  nome: string
  email: string
  role: string
}

export type AssociacaoDashboardOpcao = {
  id: string
  nome: string
  ativo: boolean
  classificacao: DashClassificacaoAssociacao
}

type Props = {
  usuario: AssociacaoUsuarioOpcao
  dashboards: AssociacaoDashboardOpcao[]
  associadosIniciais: string[]
  inicialIdInicial: string | null
  onSubmitAction: (payload: {
    usuario_id: string
    dashboard_ids: string[]
    dashboard_inicial_id: string | null
  }) => Promise<{ error?: string; ok?: true }>
}

const SECTIONS = [
  { id: 'usuario', label: 'Usuário', hint: 'Usuário ativo da própria empresa' },
  { id: 'dashboards', label: 'Dashboards', hint: 'Associações, situação e inicial' },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

export default function AssociacoesForm({
  usuario,
  dashboards,
  associadosIniciais,
  inicialIdInicial,
  onSubmitAction,
}: Props) {
  const router = useRouter()
  const [section, setSection] = useState<SectionId>('dashboards')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [associados, setAssociados] = useState<string[]>(associadosIniciais)
  const [inicialId, setInicialId] = useState<string | null>(inicialIdInicial)

  const activeMeta = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0]
  const associadosSet = useMemo(() => new Set(associados), [associados])

  function alternar(dashboard: AssociacaoDashboardOpcao) {
    const jaAssociado = associadosSet.has(dashboard.id)
    if (!jaAssociado && !dashboard.classificacao.elegivel) return
    setAssociados((atual) => {
      const proximo = jaAssociado
        ? atual.filter((id) => id !== dashboard.id)
        : [...atual, dashboard.id]
      if (jaAssociado && inicialId === dashboard.id) setInicialId(null)
      return proximo
    })
  }

  function definirInicial(dashboard: AssociacaoDashboardOpcao) {
    if (!associadosSet.has(dashboard.id) || !dashboard.classificacao.elegivel) return
    setInicialId(dashboard.id)
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const result = await onSubmitAction({
        usuario_id: usuario.id,
        dashboard_ids: associados,
        dashboard_inicial_id: inicialId,
      })
      if (result?.error) {
        setError(result.error)
        setLoading(false)
        return
      }
      router.refresh()
      setLoading(false)
    } catch {
      setError('Não foi possível gravar as associações.')
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-4xl">
      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl">
        <div className="border-b border-[#ffffff0a] bg-[#0A0A0A]/80 px-3 pt-3 pb-2 sm:px-4">
          <p className="mb-2 px-1 text-[10px] font-black uppercase tracking-widest text-gray-600">
            Seções
          </p>
          <nav className="grid grid-cols-2 gap-1.5" role="tablist">
            {SECTIONS.map((item) => {
              const active = item.id === section
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSection(item.id)}
                  className={`rounded-xl px-2.5 py-2.5 text-left transition-all ${
                    active
                      ? 'border border-[#2BAADF]/25 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]'
                      : 'border border-transparent text-gray-400 hover:bg-[#ffffff08] hover:text-white'
                  }`}
                >
                  <span className="block text-sm font-semibold leading-tight tracking-tight">
                    {item.label}
                  </span>
                  <span className="mt-0.5 block line-clamp-2 text-[10px] leading-snug text-gray-500">
                    {item.hint}
                  </span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-[#ffffff08] px-5 py-3.5 sm:px-6">
          <div>
            <h3 className="text-base font-semibold text-white">{activeMeta.label}</h3>
            <p className="text-xs text-gray-500">{activeMeta.hint}</p>
          </div>
        </div>

        <div className="min-h-[20rem] p-5 sm:p-6">
          {error && (
            <div className="mb-5 flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className={section === 'usuario' ? 'space-y-3' : 'hidden'} role="tabpanel">
            <p className="text-sm font-semibold text-white">{usuario.nome}</p>
            <p className="text-xs text-gray-500">
              {usuario.email || 'Sem e-mail'} · {usuario.role}
            </p>
            <p className="text-xs text-gray-500">
              A associação não substitui permissões, addons nem o acesso às fontes de dados.
            </p>
          </div>

          <div className={section === 'dashboards' ? 'space-y-4' : 'hidden'} role="tabpanel">
            {dashboards.length === 0 ? (
              <p className="text-sm text-gray-500">Nenhum dashboard cadastrado nesta empresa.</p>
            ) : (
              <ul className="space-y-3">
                {dashboards.map((dashboard) => {
                  const associado = associadosSet.has(dashboard.id)
                  const bloqueado = !associado && !dashboard.classificacao.elegivel
                  return (
                    <li
                      key={dashboard.id}
                      className="rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] p-4"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="text-sm font-semibold text-white">{dashboard.nome}</p>
                          <p className="text-xs text-gray-500">
                            {dashboard.ativo ? 'Ativo' : 'Inativo'}
                            {associado ? ' · Associado' : ''}
                            {inicialId === dashboard.id ? ' · Inicial' : ''}
                          </p>
                          {dashboard.classificacao.motivos.length > 0 && (
                            <p className="mt-1 text-xs text-amber-200">
                              {dashboard.classificacao.motivos.join(' · ')}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => alternar(dashboard)}
                            disabled={bloqueado}
                            className="rounded-lg border border-[#ffffff10] px-3 py-1.5 text-xs font-semibold text-gray-300 hover:text-white disabled:opacity-40"
                          >
                            {associado ? 'Remover' : 'Associar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => definirInicial(dashboard)}
                            disabled={!associado || !dashboard.classificacao.elegivel}
                            className="rounded-lg border border-[#2BAADF]/25 px-3 py-1.5 text-xs font-semibold text-[#2BAADF] disabled:opacity-40"
                          >
                            Definir inicial
                          </button>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-6 py-4">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#2BAADF]/20 hover:opacity-95 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Salvar associações
          </button>
        </div>
      </div>
    </form>
  )
}
