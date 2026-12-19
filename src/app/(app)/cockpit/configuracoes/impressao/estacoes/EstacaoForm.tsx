'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AlertCircle, Loader2, Printer } from 'lucide-react'
import type { LinhaImpressoraEstacao } from '@/lib/print-agent/autorizacao-estacao'
import EstacaoImpressoras from './EstacaoImpressoras'

type LocalOption = { id: string; codigo: string; nome: string }

export type EstacaoFormData = {
  id?: string
  codigo?: string
  nome?: string
  plataforma?: 'windows' | 'android' | string
  local_estoque_id?: string | null
  ativo?: boolean
  situacao_ativacao?: string
  conectividade?: string
  ultima_comunicacao?: string
  agente_versao?: string | null
  sistema_operacional?: string | null
  bloqueia_plataforma?: boolean
}

const SECTIONS = [
  { id: 'cadastro', label: 'Cadastro', hint: 'Nome, plataforma, local e situação' },
  { id: 'operacao', label: 'Operação', hint: 'Ativação, comunicação e versão do agente' },
  { id: 'impressoras', label: 'Impressoras', hint: 'Autorizar e revogar impressoras desta estação' },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

type Props = {
  initialData?: EstacaoFormData
  locais: LocalOption[]
  onSubmitAction: (formData: FormData) => Promise<{ error?: string } | void>
  title: string
  subtitle: string
  ativacao?: React.ReactNode
  impressoras?: LinhaImpressoraEstacao[]
  onAutorizarImpressora?: (impressoraId: string) => Promise<{ error?: string; impressoras?: LinhaImpressoraEstacao[] }>
  onRevogarImpressora?: (impressoraId: string) => Promise<{ error?: string; impressoras?: LinhaImpressoraEstacao[] }>
}

export default function EstacaoForm({
  initialData,
  locais,
  onSubmitAction,
  title,
  subtitle,
  ativacao,
  impressoras,
  onAutorizarImpressora,
  onRevogarImpressora,
}: Props) {
  const sections = initialData?.id ? SECTIONS : SECTIONS.filter((item) => item.id !== 'impressoras')
  const [section, setSection] = useState<SectionId>('cadastro')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nome, setNome] = useState(initialData?.nome || '')
  const [plataforma, setPlataforma] = useState(initialData?.plataforma || 'windows')
  const [localId, setLocalId] = useState(initialData?.local_estoque_id || '')
  const [ativo, setAtivo] = useState(initialData?.ativo !== false)
  const activeMeta = sections.find((item) => item.id === section) ?? sections[0]
  const bloqueiaPlataforma = initialData?.bloqueia_plataforma === true

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const formData = new FormData()
    formData.set('nome', nome)
    formData.set('plataforma', plataforma)
    formData.set('local_estoque_id', localId)
    formData.set('ativo', ativo ? 'true' : 'false')
    try {
      const result = await onSubmitAction(formData)
      if (result?.error) {
        setError(result.error)
        setLoading(false)
      }
    } catch (err) {
      const digest = err && typeof err === 'object' && 'digest' in err ? String(err.digest) : ''
      if (digest.startsWith('NEXT_REDIRECT')) return
      setError('Não foi possível gravar a estação.')
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-6xl">
      <div className="mb-6 flex items-start gap-3">
        <Printer className="mt-0.5 h-5 w-5 text-[#2BAADF]" />
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white">{title}</h1>
          <p className="mt-0.5 text-xs text-gray-400">{subtitle}</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl">
        <div className="border-b border-[#ffffff0a] bg-[#0A0A0A]/80 px-3 pt-3 pb-2 sm:px-4">
          <p className="mb-2 px-1 text-[10px] font-black uppercase tracking-widest text-gray-600">Seções</p>
          <nav className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="tablist">
            {sections.map((item) => {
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
                  <span className="block text-sm font-semibold leading-tight tracking-tight">{item.label}</span>
                  <span className="mt-0.5 block line-clamp-2 text-[10px] leading-snug text-gray-500">{item.hint}</span>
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

          <div className={section === 'cadastro' ? 'space-y-5' : 'hidden'} role="tabpanel">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Código</span>
              <input
                readOnly
                value={initialData?.codigo || 'Gerado ao salvar'}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 font-mono text-sm text-[#2BAADF]"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Nome</span>
              <input
                required
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white focus:border-[#2BAADF] focus:outline-none"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Plataforma</span>
              <select
                value={plataforma}
                disabled={bloqueiaPlataforma}
                onChange={(e) => setPlataforma(e.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white disabled:text-gray-500"
              >
                <option value="windows">Windows</option>
                <option value="android">Android</option>
              </select>
              {bloqueiaPlataforma && (
                <span className="block text-[11px] text-gray-500">
                  Há credencial ativa. A plataforma só muda depois de revogação e nova ativação.
                </span>
              )}
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Local de estoque</span>
              <select
                value={localId}
                onChange={(e) => setLocalId(e.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white"
              >
                <option value="">Nenhum</option>
                {locais.map((local) => (
                  <option key={local.id} value={local.id}>
                    {local.codigo} — {local.nome}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Situação cadastral</span>
              <select
                value={ativo ? 'true' : 'false'}
                onChange={(e) => setAtivo(e.target.value === 'true')}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white"
              >
                <option value="true">Ativa</option>
                <option value="false">Inativa</option>
              </select>
            </label>
          </div>

          <div className={section === 'impressoras' ? 'space-y-5' : 'hidden'} role="tabpanel">
            {impressoras && onAutorizarImpressora && onRevogarImpressora ? (
              <EstacaoImpressoras
                iniciais={impressoras}
                onAutorizar={onAutorizarImpressora}
                onRevogar={onRevogarImpressora}
              />
            ) : (
              <p className="text-sm text-gray-500">Salve a estação para autorizar impressoras.</p>
            )}
          </div>

          <div className={section === 'operacao' ? 'space-y-5' : 'hidden'} role="tabpanel">
            {ativacao ?? <CampoLeitura label="Situação da ativação" value={initialData?.situacao_ativacao || 'Não ativada'} />}
            <CampoLeitura label="Conectividade" value={initialData?.conectividade || 'Sem comunicação'} />
            <CampoLeitura label="Última comunicação" value={initialData?.ultima_comunicacao || 'Sem registro'} />
            <CampoLeitura label="Versão do agente" value={initialData?.agente_versao || '—'} />
            <CampoLeitura label="Sistema operacional" value={initialData?.sistema_operacional || '—'} />
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-6 py-4">
          <Link href="/cockpit/configuracoes/impressao/estacoes" className="text-sm text-gray-400 hover:text-white">
            Cancelar
          </Link>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#2BAADF]/20 transition hover:opacity-95 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Salvar
          </button>
        </div>
      </div>
    </form>
  )
}

function CampoLeitura({ label, value }: { label: string; value: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold text-gray-400">{label}</span>
      <input readOnly value={value} className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-gray-300" />
    </label>
  )
}
