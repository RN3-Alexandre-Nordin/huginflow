'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, ArrowDown, ArrowUp, Loader2, Lock, Plus, Trash2 } from 'lucide-react'
import SearchableSelect from '@/components/SearchableSelect'
import {
  DASH_BIBLIOTECA_MODULOS,
  dashboardExibeFiltroFamilias,
  filtrarBibliotecaKpisConfiguracao,
  modulosPresentesDashboard,
  rotuloModuloBibliotecaDashboard,
  type DashComponenteConfig,
  type DashFamiliasModo,
} from '@/lib/dashboard/configuracao'
import type { DashMetaLimites } from '@/lib/dashboard/metas'
import type {
  DashboardBibliotecaKpi,
  DashboardDisponibilidadeBiblioteca,
  DashboardFormato,
  DashboardMetaDirecao,
} from '@/lib/dashboard/types'
import DashboardUsuariosTab from './DashboardUsuariosTab'

export type DashboardFamiliaOpcao = {
  id: string
  codigo: string
  nome: string
  ativo: boolean
}

export type DashboardCatalogoOpcao = DashboardBibliotecaKpi

type Props = {
  dashboardId?: string
  initialNome?: string
  initialDescricao?: string | null
  initialAtivo?: boolean
  initialComponentes?: DashComponenteConfig[]
  initialFamiliasModo?: DashFamiliasModo
  initialFamiliaIds?: string[]
  catalogo: DashboardCatalogoOpcao[]
  familias: DashboardFamiliaOpcao[]
  onSubmitAction: (
    payload: {
      nome: string
      descricao: string | null
      ativo: boolean
      componentes: DashComponenteConfig[]
      familias_modo: DashFamiliasModo
      familia_ids: string[]
    },
    id?: string,
  ) => Promise<{ error?: string; id?: string }>
}

const SECTIONS_BASE = [
  { id: 'identificacao', label: 'Identificação', hint: 'Nome, descrição e situação' },
  { id: 'macro_filtros', label: 'Macro-filtros', hint: 'Filtros por domínio funcional' },
  { id: 'componentes', label: 'Componentes', hint: 'Biblioteca, formato, ordem e largura' },
  { id: 'metas', label: 'Metas', hint: 'Limites opcionais dos indicadores numéricos' },
] as const

const SECAO_USUARIOS = {
  id: 'usuarios',
  label: 'Usuários',
  hint: 'Associações, perfil e dashboard inicial',
} as const

type SectionId = (typeof SECTIONS_BASE)[number]['id'] | typeof SECAO_USUARIOS.id

type MetaRascunho = {
  valor: string
  limite_atencao: string
  limite_critico: string
  direcao: DashboardMetaDirecao
}

function reordenar(componentes: DashComponenteConfig[]): DashComponenteConfig[] {
  return componentes.map((item, index) => ({ ...item, ordem: index + 1 }))
}

function rascunhoDe(metas?: DashMetaLimites): MetaRascunho {
  return {
    valor: metas ? String(metas.valor) : '',
    limite_atencao: metas ? String(metas.limite_atencao) : '',
    limite_critico: metas ? String(metas.limite_critico) : '',
    direcao: metas?.direcao ?? 'maior_pior',
  }
}

function rotuloDisponibilidade(disponibilidade: DashboardDisponibilidadeBiblioteca): string {
  if (disponibilidade === 'disponivel') return 'Disponível'
  if (disponibilidade === 'addon_nao_contratado') return 'Addon não contratado'
  return 'Sem permissão'
}

function metasDeRascunho(rascunho: MetaRascunho | undefined): DashMetaLimites | undefined {
  if (!rascunho) return undefined
  const vazios = [rascunho.valor, rascunho.limite_atencao, rascunho.limite_critico].every(
    (item) => item.trim() === '',
  )
  if (vazios) return undefined
  return {
    valor: Number(rascunho.valor),
    limite_atencao: Number(rascunho.limite_atencao),
    limite_critico: Number(rascunho.limite_critico),
    direcao: rascunho.direcao,
  }
}

export default function DashboardForm({
  dashboardId,
  initialNome = '',
  initialDescricao = '',
  initialAtivo = false,
  initialComponentes = [],
  initialFamiliasModo = 'todas',
  initialFamiliaIds = [],
  catalogo,
  familias,
  onSubmitAction,
}: Props) {
  const router = useRouter()
  const [section, setSection] = useState<SectionId>('identificacao')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nome, setNome] = useState(initialNome)
  const [descricao, setDescricao] = useState(initialDescricao ?? '')
  const [ativo, setAtivo] = useState(initialAtivo)
  const [componentes, setComponentes] = useState<DashComponenteConfig[]>(
    reordenar(initialComponentes),
  )
  const [moduloKpi, setModuloKpi] = useState('todos')
  const [kpiSelecionado, setKpiSelecionado] = useState('')
  const [familiasModo, setFamiliasModo] = useState<DashFamiliasModo>(initialFamiliasModo)
  const [familiaIds, setFamiliaIds] = useState<string[]>(initialFamiliaIds)
  const [metasPorCodigo, setMetasPorCodigo] = useState<Record<string, MetaRascunho>>(() =>
    Object.fromEntries(initialComponentes.map((item) => [item.codigo, rascunhoDe(item.metas)])),
  )

  const edicao = Boolean(dashboardId)
  const SECTIONS = edicao ? [...SECTIONS_BASE, SECAO_USUARIOS] : [...SECTIONS_BASE]
  const activeMeta = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0]
  const usados = useMemo(() => new Set(componentes.map((item) => item.codigo)), [componentes])
  const catalogoPorCodigo = useMemo(
    () => new Map(catalogo.map((item) => [item.codigo, item])),
    [catalogo],
  )
  const bibliotecaFiltrada = useMemo(
    () => filtrarBibliotecaKpisConfiguracao(catalogo, { modulo: moduloKpi }),
    [catalogo, moduloKpi],
  )
  const opcoesKpi = useMemo(
    () =>
      bibliotecaFiltrada
        .filter((item) => !usados.has(item.codigo))
        .map((item) => {
          const bloqueado = !item.podeAdicionar
          const motivo = item.motivo ?? rotuloDisponibilidade(item.disponibilidade)
          return {
            value: item.codigo,
            label: bloqueado
              ? `🔒 ${item.codigo} — ${item.nome} · ${motivo}`
              : `${item.codigo} — ${item.nome}`,
            searchText: `${item.codigo} ${item.nome} ${item.descricao} ${bloqueado ? motivo : ''}`,
          }
        }),
    [bibliotecaFiltrada, usados],
  )
  const kpiEscolhido = kpiSelecionado ? catalogoPorCodigo.get(kpiSelecionado) : undefined
  const limiteAtingido = componentes.length >= 30
  const podeIncluirSelecionado = Boolean(
    kpiEscolhido &&
      kpiEscolhido.podeAdicionar &&
      !usados.has(kpiEscolhido.codigo) &&
      !limiteAtingido,
  )
  const exibeFiltroFamilias = dashboardExibeFiltroFamilias(componentes)
  const modulosPresentes = useMemo(() => modulosPresentesDashboard(componentes), [componentes])
  function adicionar(codigo: string) {
    const escolhido = catalogoPorCodigo.get(codigo)
    if (
      !escolhido ||
      !escolhido.podeAdicionar ||
      usados.has(escolhido.codigo) ||
      componentes.length >= 30
    ) {
      return
    }
    setComponentes((atual) =>
      reordenar([
        ...atual,
        {
          codigo: escolhido.codigo,
          formato: escolhido.formatoPadrao,
          ordem: atual.length + 1,
          largura: escolhido.larguraPadrao,
        },
      ]),
    )
    setKpiSelecionado('')
  }

  function mover(index: number, delta: number) {
    const destino = index + delta
    if (destino < 0 || destino >= componentes.length) return
    const copia = [...componentes]
    const [item] = copia.splice(index, 1)
    copia.splice(destino, 0, item)
    setComponentes(reordenar(copia))
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const result = await onSubmitAction(
        {
          nome,
          descricao: descricao.trim() ? descricao.trim() : null,
          ativo: edicao ? ativo : false,
          componentes: reordenar(componentes).map((item) => {
            const metas = metasDeRascunho(metasPorCodigo[item.codigo])
            return metas ? { ...item, metas } : { codigo: item.codigo, formato: item.formato, ordem: item.ordem, largura: item.largura }
          }),
          familias_modo: exibeFiltroFamilias ? familiasModo : initialFamiliasModo,
          familia_ids: exibeFiltroFamilias
            ? familiasModo === 'selecionadas'
              ? familiaIds
              : []
            : initialFamiliasModo === 'selecionadas'
              ? initialFamiliaIds
              : [],
        },
        dashboardId,
      )
      if (result?.error) {
        setError(result.error)
        setLoading(false)
        return
      }
      router.push('/cockpit/administracao/dashboards')
      router.refresh()
    } catch {
      setError('Não foi possível gravar o dashboard.')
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
          <nav
            className={`grid grid-cols-2 gap-1.5 ${edicao ? 'sm:grid-cols-3 lg:grid-cols-5' : 'sm:grid-cols-4'}`}
            role="tablist"
          >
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

          <div className={section === 'identificacao' ? 'space-y-5' : 'hidden'} role="tabpanel">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Nome</span>
              <input
                required
                maxLength={120}
                value={nome}
                onChange={(event) => setNome(event.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white focus:border-[#2BAADF] focus:outline-none"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-gray-400">Descrição</span>
              <textarea
                maxLength={500}
                rows={3}
                value={descricao}
                onChange={(event) => setDescricao(event.target.value)}
                className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white focus:border-[#2BAADF] focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input
                type="checkbox"
                checked={edicao ? ativo : false}
                disabled={!edicao}
                onChange={(event) => setAtivo(event.target.checked)}
              />
              Dashboard ativo
            </label>
            {!edicao ? (
              <p className="text-xs text-gray-500">
                Todo dashboard novo nasce inativo. A ativação fica disponível na edição.
              </p>
            ) : null}
          </div>

          <div className={section === 'macro_filtros' ? 'space-y-5' : 'hidden'} role="tabpanel">
            {componentes.length === 0 ? (
              <p className="text-sm text-gray-500">
                Inclua componentes no dashboard para ver os macro-filtros aplicáveis.
              </p>
            ) : (
              <div className="space-y-5">
                {exibeFiltroFamilias ? (
                  <section className="space-y-3 rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] p-4">
                    <div>
                      <h4 className="text-sm font-semibold text-white">Estoque e Compras</h4>
                      <p className="text-xs text-gray-500">Famílias de SKU</p>
                    </div>
                    <fieldset className="space-y-3">
                      <legend className="text-xs font-semibold text-gray-400">Escopo de famílias</legend>
                      <label className="flex items-start gap-2 text-sm text-gray-300">
                        <input
                          type="radio"
                          name="familias_modo"
                          checked={familiasModo === 'todas'}
                          onChange={() => setFamiliasModo('todas')}
                          className="mt-1"
                        />
                        <span>
                          Todas as famílias
                          <span className="mt-0.5 block text-xs text-gray-500">
                            Inclui SKUs sem família e preserva o recorte atual dos indicadores.
                          </span>
                        </span>
                      </label>
                      <label className="flex items-start gap-2 text-sm text-gray-300">
                        <input
                          type="radio"
                          name="familias_modo"
                          checked={familiasModo === 'selecionadas'}
                          onChange={() => setFamiliasModo('selecionadas')}
                          className="mt-1"
                        />
                        <span>
                          Famílias selecionadas
                          <span className="mt-0.5 block text-xs text-gray-500">
                            Os KPIs compatíveis de Estoque e Compras consideram somente SKUs e
                            documentos das famílias marcadas.
                          </span>
                        </span>
                      </label>
                    </fieldset>
                    {familiasModo === 'selecionadas' && (
                      <div className="space-y-2">
                        {familias.length === 0 ? (
                          <p className="text-sm text-gray-500">Nenhuma família ativa nesta empresa.</p>
                        ) : (
                          <ul className="grid gap-2 sm:grid-cols-2">
                            {familias.map((familia) => {
                              const marcada = familiaIds.includes(familia.id)
                              return (
                                <li key={familia.id}>
                                  <label className="flex items-center gap-2 rounded-xl border border-[#ffffff0a] bg-[#111111] px-3 py-2 text-sm text-gray-300">
                                    <input
                                      type="checkbox"
                                      checked={marcada}
                                      disabled={!familia.ativo && !marcada}
                                      onChange={() => {
                                        setFamiliaIds((atual) =>
                                          marcada
                                            ? atual.filter((id) => id !== familia.id)
                                            : [...atual, familia.id],
                                        )
                                      }}
                                    />
                                    <span>
                                      {familia.codigo} — {familia.nome}
                                      {!familia.ativo ? ' (inativa)' : ''}
                                    </span>
                                  </label>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </div>
                    )}
                  </section>
                ) : null}
                {modulosPresentes
                  .filter((modulo) => modulo === 'workflow' || modulo === 'omni')
                  .map((modulo) => (
                    <section
                      key={modulo}
                      className="space-y-2 rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] p-4"
                    >
                      <h4 className="text-sm font-semibold text-white">
                        {rotuloModuloBibliotecaDashboard(modulo)}
                      </h4>
                      <p className="text-sm text-gray-500">
                        Este módulo não possui filtros adicionais nesta versão.
                      </p>
                    </section>
                  ))}
              </div>
            )}
          </div>

          <div className={section === 'componentes' ? 'space-y-5' : 'hidden'} role="tabpanel">
            <div className="space-y-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="block sm:w-52">
                  <span className="mb-1.5 block text-xs font-semibold text-gray-400">Módulo</span>
                  <select
                    value={moduloKpi}
                    onChange={(event) => {
                      setModuloKpi(event.target.value)
                      setKpiSelecionado('')
                    }}
                    className="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] px-3 py-2.5 text-sm text-white focus:border-[#2BAADF] focus:outline-none"
                  >
                    <option value="todos">Todos os módulos</option>
                    {DASH_BIBLIOTECA_MODULOS.map((modulo) => (
                      <option key={modulo} value={modulo}>
                        {rotuloModuloBibliotecaDashboard(modulo)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="block min-w-0 flex-1">
                  <span className="mb-1.5 block text-xs font-semibold text-gray-400">Pesquisar KPI</span>
                  <SearchableSelect
                    key={`kpi-select-${section}-${moduloKpi}`}
                    value={kpiSelecionado}
                    onChange={setKpiSelecionado}
                    options={opcoesKpi}
                    placeholder="Pesquisar por código ou descrição"
                    emptyLabel="Nenhum KPI corresponde à pesquisa."
                    disabled={limiteAtingido}
                    maxVisible={10}
                    className="w-full"
                    inputClassName="w-full rounded-xl border border-[#ffffff10] bg-[#0A0A0A] py-2.5 pl-10 pr-8 text-sm text-white focus:border-[#2BAADF] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => adicionar(kpiSelecionado)}
                  disabled={!podeIncluirSelecionado}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#2BAADF]/25 bg-[#2BAADF]/10 px-4 py-2.5 text-sm font-semibold text-[#2BAADF] disabled:opacity-40"
                >
                  {kpiEscolhido && !kpiEscolhido.podeAdicionar ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Adicionar
                </button>
              </div>
              {limiteAtingido ? (
                <p className="text-xs text-gray-500">Este dashboard já possui o limite de 30 KPIs.</p>
              ) : null}
              {kpiEscolhido ? (
                <div className="rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] p-3">
                  <p className="text-sm font-semibold text-white">
                    {kpiEscolhido.codigo} — {kpiEscolhido.nome}
                  </p>
                  <p className="text-xs text-gray-500">{kpiEscolhido.descricao}</p>
                  <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                    {rotuloModuloBibliotecaDashboard(kpiEscolhido.modulo)}
                  </p>
                  {!kpiEscolhido.podeAdicionar ? (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-200">
                      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        {kpiEscolhido.motivo ?? rotuloDisponibilidade(kpiEscolhido.disponibilidade)}
                      </span>
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-[#2BAADF]">Disponível</p>
                  )}
                </div>
              ) : null}
            </div>

            {componentes.length === 0 ? (
              <p className="text-sm text-gray-500">Nenhum componente neste dashboard.</p>
            ) : (
              <ul className="space-y-3">
                {componentes.map((item, index) => {
                  const meta = catalogoPorCodigo.get(item.codigo)
                  return (
                    <li
                      key={item.codigo}
                      className="rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] p-4"
                    >
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-white">
                            {item.codigo} — {meta?.nome ?? 'Componente'}
                          </p>
                          <p className="text-xs text-gray-500">{meta?.descricao}</p>
                          {meta && !meta.podeAdicionar ? (
                            <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-200">
                              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                {meta.motivo ?? rotuloDisponibilidade(meta.disponibilidade)}
                                {' · '}
                                permanece neste dashboard até ser removido.
                              </span>
                            </p>
                          ) : null}
                        </div>
                        <label className="block space-y-1">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                            Formato
                          </span>
                          <select
                            value={item.formato}
                            onChange={(event) => {
                              const formato = event.target.value as DashboardFormato
                              setComponentes((atual) =>
                                atual.map((atualItem) =>
                                  atualItem.codigo === item.codigo
                                    ? { ...atualItem, formato }
                                    : atualItem,
                                ),
                              )
                            }}
                            className="rounded-xl border border-[#ffffff10] bg-[#111111] px-3 py-2 text-sm text-white"
                          >
                            {(meta?.formatosPermitidos ?? [item.formato]).map((formato) => (
                              <option key={formato} value={formato}>
                                {formato}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                            Largura
                          </span>
                          <select
                            value={item.largura}
                            onChange={(event) => {
                              const largura = Number(event.target.value)
                              setComponentes((atual) =>
                                atual.map((atualItem) =>
                                  atualItem.codigo === item.codigo
                                    ? { ...atualItem, largura }
                                    : atualItem,
                                ),
                              )
                            }}
                            className="rounded-xl border border-[#ffffff10] bg-[#111111] px-3 py-2 text-sm text-white"
                          >
                            {Array.from({ length: 12 }, (_, coluna) => coluna + 1).map((coluna) => (
                              <option key={coluna} value={coluna}>
                                {coluna}/12
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => mover(index, -1)}
                            className="rounded-lg border border-[#ffffff10] p-2 text-gray-400 hover:text-white"
                            aria-label="Mover para cima"
                          >
                            <ArrowUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => mover(index, 1)}
                            className="rounded-lg border border-[#ffffff10] p-2 text-gray-400 hover:text-white"
                            aria-label="Mover para baixo"
                          >
                            <ArrowDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setComponentes((atual) =>
                                reordenar(atual.filter((atualItem) => atualItem.codigo !== item.codigo)),
                              )
                            }
                            className="rounded-lg border border-[#ffffff10] p-2 text-gray-400 hover:text-red-300"
                            aria-label="Remover componente"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className={section === 'metas' ? 'space-y-5' : 'hidden'} role="tabpanel">
            {componentes.filter((item) => catalogoPorCodigo.get(item.codigo)?.suporteMetas).length === 0 ? (
              <p className="text-sm text-gray-500">
                Inclua um indicador numérico para configurar meta e limites. Listagens não recebem metas.
              </p>
            ) : (
              <ul className="space-y-3">
                {componentes
                  .filter((item) => catalogoPorCodigo.get(item.codigo)?.suporteMetas)
                  .map((item) => {
                    const meta = catalogoPorCodigo.get(item.codigo)
                    const rascunho = metasPorCodigo[item.codigo] ?? rascunhoDe()
                    return (
                      <li
                        key={item.codigo}
                        className="rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] p-4"
                      >
                        <p className="text-sm font-semibold text-white">
                          {item.codigo} — {meta?.nome ?? 'Indicador'}
                        </p>
                        <p className="mt-1 text-xs text-gray-500">
                          Deixe os três valores em branco para manter a apresentação neutra.
                        </p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <label className="block space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                              Meta
                            </span>
                            <input
                              type="number"
                              value={rascunho.valor}
                              onChange={(event) =>
                                setMetasPorCodigo((atual) => ({
                                  ...atual,
                                  [item.codigo]: { ...rascunho, valor: event.target.value },
                                }))
                              }
                              className="w-full rounded-xl border border-[#ffffff10] bg-[#111111] px-3 py-2 text-sm text-white"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                              Atenção
                            </span>
                            <input
                              type="number"
                              value={rascunho.limite_atencao}
                              onChange={(event) =>
                                setMetasPorCodigo((atual) => ({
                                  ...atual,
                                  [item.codigo]: { ...rascunho, limite_atencao: event.target.value },
                                }))
                              }
                              className="w-full rounded-xl border border-[#ffffff10] bg-[#111111] px-3 py-2 text-sm text-white"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                              Crítico
                            </span>
                            <input
                              type="number"
                              value={rascunho.limite_critico}
                              onChange={(event) =>
                                setMetasPorCodigo((atual) => ({
                                  ...atual,
                                  [item.codigo]: { ...rascunho, limite_critico: event.target.value },
                                }))
                              }
                              className="w-full rounded-xl border border-[#ffffff10] bg-[#111111] px-3 py-2 text-sm text-white"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                              Direção
                            </span>
                            <select
                              value={rascunho.direcao}
                              onChange={(event) =>
                                setMetasPorCodigo((atual) => ({
                                  ...atual,
                                  [item.codigo]: {
                                    ...rascunho,
                                    direcao: event.target.value as DashboardMetaDirecao,
                                  },
                                }))
                              }
                              className="w-full rounded-xl border border-[#ffffff10] bg-[#111111] px-3 py-2 text-sm text-white"
                            >
                              <option value="maior_pior">Maior é pior</option>
                              <option value="menor_pior">Menor é pior</option>
                            </select>
                          </label>
                        </div>
                      </li>
                    )
                  })}
              </ul>
            )}
          </div>

          {edicao && dashboardId ? (
            <div className={section === 'usuarios' ? 'space-y-5' : 'hidden'} role="tabpanel">
              <DashboardUsuariosTab dashboardId={dashboardId} ativo={section === 'usuarios'} />
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-6 py-4">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#2BAADF]/20 hover:opacity-95 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Salvar
          </button>
        </div>
      </div>
    </form>
  )
}
