'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AlertCircle, Loader2, Printer } from 'lucide-react'

type LocalOption = { id: string; codigo: string; nome: string }

export type ImpressoraFormData = {
  id?: string
  codigo?: string
  nome?: string
  fabricante?: string
  modelo?: string | null
  classe?: 'portatil' | 'mesa' | string
  conexao?: 'bluetooth' | 'usb' | 'rede' | string
  mac_bluetooth?: string | null
  numero_serie?: string | null
  local_estoque_id?: string | null
  ativo?: boolean
  firmware?: string | null
  bloqueio?: string
  monitoramento?: string
}

const SECTIONS = [
  { id: 'cadastro', label: 'Cadastro', hint: 'Identidade, conexão, local e situação' },
  { id: 'operacao', label: 'Operação', hint: 'Firmware e situação ainda sem monitoramento' },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

type Props = {
  initialData?: ImpressoraFormData
  locais: LocalOption[]
  onSubmitAction: (formData: FormData) => Promise<{ error?: string } | void>
  title: string
  subtitle: string
}

export default function ImpressoraForm({ initialData, locais, onSubmitAction, title, subtitle }: Props) {
  const [section, setSection] = useState<SectionId>('cadastro')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nome, setNome] = useState(initialData?.nome || '')
  const [modelo, setModelo] = useState(initialData?.modelo || '')
  const [classe, setClasse] = useState(initialData?.classe || 'portatil')
  const [conexao, setConexao] = useState(initialData?.conexao || 'bluetooth')
  const [mac, setMac] = useState(initialData?.mac_bluetooth || '')
  const [serie, setSerie] = useState(initialData?.numero_serie || '')
  const [localId, setLocalId] = useState(initialData?.local_estoque_id || '')
  const [ativo, setAtivo] = useState(initialData?.ativo !== false)
  const activeMeta = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0]

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const formData = new FormData()
    formData.set('nome', nome)
    formData.set('modelo', modelo)
    formData.set('classe', classe)
    formData.set('conexao', conexao)
    formData.set('mac_bluetooth', conexao === 'bluetooth' ? mac : '')
    formData.set('numero_serie', serie)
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
      setError('Não foi possível gravar a impressora.')
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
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
            {initialData?.id && (
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-gray-400">Identidade interna</span>
                <input
                  readOnly
                  value={initialData.id}
                  className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 font-mono text-xs text-gray-400"
                />
              </label>
            )}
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
              <span className="text-xs font-semibold text-gray-400">Fabricante</span>
              <input
                readOnly
                value="Zebra"
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-gray-300"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Modelo</span>
              <input
                value={modelo}
                onChange={(e) => setModelo(e.target.value)}
                placeholder="Ex.: QLn420"
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white focus:border-[#2BAADF] focus:outline-none"
              />
              <span className="block text-[11px] text-gray-500">
                A baseline física homologada é a QLn420. Outros modelos podem ser cadastrados e ainda não estão homologados.
              </span>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Classe</span>
              <select
                value={classe}
                onChange={(e) => setClasse(e.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white"
              >
                <option value="portatil">Portátil</option>
                <option value="mesa">Mesa</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Tipo de conexão</span>
              <select
                value={conexao}
                onChange={(e) => setConexao(e.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white"
              >
                <option value="bluetooth">Bluetooth</option>
                <option value="usb">USB — não homologado</option>
                <option value="rede">Rede — não homologado</option>
              </select>
            </label>
            {conexao === 'bluetooth' && (
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-gray-400">MAC Bluetooth</span>
                <input
                  required
                  value={mac}
                  onChange={(e) => setMac(e.target.value)}
                  placeholder="AA:BB:CC:DD:EE:FF"
                  className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 font-mono text-sm text-white focus:border-[#2BAADF] focus:outline-none"
                />
                <span className="block text-[11px] text-gray-500">
                  Identidade física do Bluetooth Classic. Não é MAC de rede nem porta COM.
                </span>
              </label>
            )}
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Número de série</span>
              <input
                value={serie}
                onChange={(e) => setSerie(e.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white focus:border-[#2BAADF] focus:outline-none"
              />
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

          <div className={section === 'operacao' ? 'space-y-5' : 'hidden'} role="tabpanel">
            <CampoLeitura label="Firmware" value={initialData?.firmware || '—'} />
            <CampoLeitura label="Bloqueio de envio" value={initialData?.bloqueio || 'Sem bloqueio registrado'} />
            <CampoLeitura label="Monitoramento" value={initialData?.monitoramento || 'Não monitorada'} />
            <p className="text-[11px] leading-relaxed text-gray-500">
              A situação cadastral não indica impressora conectada, disponível ou em uso. Sem integração operacional, o monitoramento permanece não iniciado.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-6 py-4">
          <Link href="/cockpit/configuracoes/impressao/impressoras" className="text-sm text-gray-400 hover:text-white">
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
