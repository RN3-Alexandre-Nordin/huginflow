'use client'

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { AlertCircle, Loader2, Trash2 } from 'lucide-react'
import {
  associarUsuarioDashboard,
  carregarUsuariosDashboard,
  definirDashboardInicialUsuario,
  desassociarUsuarioDashboard,
  pesquisarUsuariosDashboard,
  type DashUsuarioAbaItem,
} from './actions'

type Props = {
  dashboardId: string
  ativo: boolean
}

const BUSCA_MIN_CHARS = 3
const BUSCA_DEBOUNCE_MS = 300
const campoClasse =
  'w-full min-h-[52px] bg-[#0d1218] border border-[#ffffff14] rounded-xl px-3 py-2 text-base text-white placeholder-gray-500 focus:outline-none focus:border-[#2BAADF]/50 focus:ring-2 focus:ring-[#2BAADF]/25'

function rotuloUsuario(item: DashUsuarioAbaItem) {
  return item.email ? `${item.nome} · ${item.email}` : item.nome
}

export default function DashboardUsuariosTab({ dashboardId, ativo }: Props) {
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  const [carregado, setCarregado] = useState(false)
  const [loading, setLoading] = useState(false)
  const [acaoId, setAcaoId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sucesso, setSucesso] = useState<string | null>(null)
  const [associados, setAssociados] = useState<DashUsuarioAbaItem[]>([])
  const [dashboardAtivo, setDashboardAtivo] = useState(true)
  const [dashboardNome, setDashboardNome] = useState('Dashboard')
  const [remocaoPendente, setRemocaoPendente] = useState<DashUsuarioAbaItem | null>(null)
  const [inicialPendente, setInicialPendente] = useState<DashUsuarioAbaItem | null>(null)
  const [texto, setTexto] = useState('')
  const [selecionado, setSelecionado] = useState<DashUsuarioAbaItem | null>(null)
  const [candidatos, setCandidatos] = useState<DashUsuarioAbaItem[]>([])
  const [aviso, setAviso] = useState('')
  const [erroConsulta, setErroConsulta] = useState('')
  const [buscando, setBuscando] = useState(false)
  const [ativoItem, setAtivoItem] = useState(-1)

  const limparPesquisa = useCallback(() => {
    seq.current += 1
    setTexto('')
    setSelecionado(null)
    setCandidatos([])
    setAviso('')
    setErroConsulta('')
    setBuscando(false)
    setAtivoItem(-1)
  }, [])

  const escolher = useCallback((item: DashUsuarioAbaItem) => {
    seq.current += 1
    setSelecionado(item)
    setTexto(rotuloUsuario(item))
    setCandidatos([])
    setAviso('')
    setErroConsulta('')
    setBuscando(false)
    setAtivoItem(-1)
  }, [])

  async function carregarAssociados() {
    setLoading(true)
    setError(null)
    try {
      const result = await carregarUsuariosDashboard({ dashboard_id: dashboardId })
      if ('error' in result) {
        setError(result.error)
        return
      }
      setAssociados(result.associados)
      setDashboardAtivo(result.dashboardAtivo)
      setDashboardNome(result.dashboardNome)
      setCarregado(true)
    } catch {
      setError('Não foi possível carregar os usuários deste dashboard.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!ativo || carregado) return
    void carregarAssociados()
    // A carga ocorre somente na primeira abertura da aba e lista apenas associados.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativo, carregado, dashboardId])

  const buscar = useCallback(
    async (termo: string, atual: number) => {
      setBuscando(true)
      setErroConsulta('')
      try {
        const result = await pesquisarUsuariosDashboard({
          dashboard_id: dashboardId,
          pesquisa: termo,
        })
        if (atual !== seq.current) return
        if ('error' in result) {
          setErroConsulta(result.error)
          setCandidatos([])
          setAviso('')
          return
        }
        const lista = result.candidatos
        if (lista.length > 0) {
          setCandidatos(lista)
          setAtivoItem(0)
          setAviso('')
          return
        }
        setCandidatos([])
        setAtivoItem(-1)
        setAviso('Nenhum usuário ativo e elegível encontrado para esse nome ou e-mail.')
      } catch {
        if (atual !== seq.current) return
        setErroConsulta('Não foi possível pesquisar os usuários.')
        setCandidatos([])
        setAviso('')
      } finally {
        if (atual === seq.current) setBuscando(false)
      }
    },
    [dashboardId],
  )

  useEffect(() => {
    if (!ativo || !carregado || !dashboardAtivo) return
    const termo = texto.trim()
    if (selecionado && termo === rotuloUsuario(selecionado)) return
    if (!termo) {
      seq.current += 1
      setBuscando(false)
      setCandidatos([])
      setAviso('')
      setAtivoItem(-1)
      return
    }
    if (termo.length < BUSCA_MIN_CHARS) {
      seq.current += 1
      setBuscando(false)
      setCandidatos([])
      setAviso('Digite pelo menos 3 caracteres para pesquisar.')
      setAtivoItem(-1)
      return
    }
    const atual = ++seq.current
    const timer = window.setTimeout(() => {
      void buscar(termo, atual)
    }, BUSCA_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [texto, ativo, carregado, dashboardAtivo, selecionado, buscar])

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && candidatos.length > 0) {
      event.preventDefault()
      setAtivoItem((indice) => (indice + 1) % candidatos.length)
    } else if (event.key === 'ArrowUp' && candidatos.length > 0) {
      event.preventDefault()
      setAtivoItem((indice) => (indice <= 0 ? candidatos.length - 1 : indice - 1))
    } else if (event.key === 'Enter' && ativoItem >= 0 && candidatos[ativoItem]) {
      event.preventDefault()
      escolher(candidatos[ativoItem])
    } else if (event.key === 'Escape') {
      setCandidatos([])
      setAtivoItem(-1)
    }
  }

  async function executar(
    usuario: DashUsuarioAbaItem,
    acao: 'associar' | 'desassociar' | 'definir_inicial',
  ) {
    setAcaoId(usuario.id)
    setError(null)
    setSucesso(null)
    try {
      const payload = { dashboard_id: dashboardId, usuario_id: usuario.id }
      const result =
        acao === 'associar'
          ? await associarUsuarioDashboard(payload)
          : acao === 'desassociar'
            ? await desassociarUsuarioDashboard(payload)
            : await definirDashboardInicialUsuario(payload)
      if ('error' in result) {
        setError(result.error)
        return
      }
      setSucesso(
        acao === 'associar'
          ? 'Usuário associado a este dashboard.'
          : acao === 'desassociar'
            ? 'Associação removida deste dashboard.'
            : 'Dashboard definido como inicial. Será aberto ao entrar no cockpit.',
      )
      if (acao === 'associar') limparPesquisa()
      if (acao === 'desassociar') setRemocaoPendente(null)
      if (acao === 'definir_inicial') setInicialPendente(null)
      await carregarAssociados()
    } catch {
      setError('Não foi possível atualizar a associação.')
    } finally {
      setAcaoId(null)
    }
  }

  useEffect(() => {
    if (!remocaoPendente && !inicialPendente) return
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || acaoId) return
      setRemocaoPendente(null)
      setInicialPendente(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [remocaoPendente, inicialPendente, acaoId])

  if (!ativo && !carregado) return null

  const invalido = Boolean(erroConsulta) && !buscando

  return (
    <div className="space-y-5">
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {sucesso && (
        <p className="rounded-xl border border-[#2BAADF]/20 bg-[#2BAADF]/10 px-3 py-2 text-sm text-[#2BAADF]">
          {sucesso}
        </p>
      )}

      {!dashboardAtivo && (
        <p className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
          Novas associações exigem dashboard ativo. Os vínculos atuais podem ser removidos.
        </p>
      )}

      <section className="space-y-3">
        <div>
          <h4 className="text-sm font-semibold text-white">Usuários associados</h4>
          <p className="text-xs text-gray-500">
            Nome, perfil e preferência de dashboard inicial desta empresa.
          </p>
        </div>
        {loading && !carregado ? (
          <p className="flex items-center gap-2 text-sm text-gray-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando usuários...
          </p>
        ) : associados.length === 0 ? (
          <p className="text-sm text-gray-500">Nenhum usuário associado a este dashboard.</p>
        ) : (
          <ul className="space-y-2">
            {associados.map((usuario) => (
              <li
                key={usuario.id}
                className="flex flex-col gap-3 rounded-xl border border-[#ffffff0a] bg-[#0A0A0A] p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-semibold text-white">{usuario.nome}</p>
                  <p className="text-xs text-gray-500">{usuario.perfil}</p>
                  {usuario.motivo ? (
                    <p className="mt-1 text-xs text-amber-200">{usuario.motivo}</p>
                  ) : null}
                </div>
                <div className="flex flex-col items-stretch gap-2 sm:items-end">
                  <div className="flex items-center gap-2">
                    {usuario.inicial ? (
                      <span className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-400">
                        Dashboard inicial
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setError(null)
                          setSucesso(null)
                          setRemocaoPendente(null)
                          setInicialPendente(usuario)
                        }}
                        disabled={acaoId === usuario.id || !usuario.elegivel || !dashboardAtivo}
                        title="Será aberto ao entrar no cockpit."
                        aria-label={`Definir como inicial. Será aberto ao entrar no cockpit.`}
                        className="rounded-lg border border-[#2BAADF]/25 px-3 py-1.5 text-xs font-semibold text-[#2BAADF] disabled:opacity-40"
                      >
                        Definir como inicial
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setError(null)
                        setSucesso(null)
                        setInicialPendente(null)
                        setRemocaoPendente(usuario)
                      }}
                      disabled={acaoId === usuario.id}
                      className="rounded-lg border border-[#ffffff10] p-2 text-gray-400 hover:text-red-300 disabled:opacity-40"
                      aria-label={`Remover associação de ${usuario.nome}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  {!usuario.inicial ? (
                    <p className="text-[11px] text-gray-500">Será aberto ao entrar no cockpit.</p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h4 className="text-sm font-semibold text-white">Associar usuário</h4>
          <p className="text-xs text-gray-500">
            Pesquise por nome ou e-mail. A lista mostra só usuários ativos, elegíveis e ainda não associados.
          </p>
        </div>
        <div className="relative min-w-0">
          <label className="relative block min-w-0">
            <span className="mb-1.5 block text-sm font-semibold text-gray-400">Usuário</span>
            <input
              ref={inputRef}
              type="text"
              value={texto}
              autoComplete="off"
              disabled={!dashboardAtivo || !carregado}
              placeholder="Pesquisar por nome ou e-mail"
              aria-autocomplete="list"
              aria-controls={candidatos.length > 0 ? listId : undefined}
              aria-activedescendant={ativoItem >= 0 ? `${listId}-${ativoItem}` : undefined}
              aria-invalid={invalido ? true : undefined}
              data-buscando={buscando ? '1' : undefined}
              className={`${campoClasse}${invalido ? ' border-red-500' : ''}`}
              onChange={(event) => {
                seq.current += 1
                setTexto(event.target.value)
                setSelecionado(null)
                setCandidatos([])
                setAviso('')
                setErroConsulta('')
                setAtivoItem(-1)
              }}
              onKeyDown={onKeyDown}
            />
            {candidatos.length > 0 ? (
              <ul
                id={listId}
                role="listbox"
                className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[26rem] space-y-1 overflow-y-auto rounded-xl border border-[#ffffff14] bg-[#111111] p-1.5 shadow-2xl"
              >
                {candidatos.map((usuario, index) => {
                  const destacado = index === ativoItem
                  return (
                    <li key={usuario.id} id={`${listId}-${index}`} role="option" aria-selected={destacado}>
                      <button
                        type="button"
                        className={`min-h-[52px] w-full rounded-lg px-3 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2BAADF] ${
                          destacado
                            ? 'bg-[#2BAADF]/20 text-white ring-1 ring-[#2BAADF]/40'
                            : 'text-white hover:bg-[#ffffff08]'
                        }`}
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseEnter={() => setAtivoItem(index)}
                        onClick={() => escolher(usuario)}
                      >
                        <span className="block text-base font-semibold leading-5 text-white">{usuario.nome}</span>
                        <span className="mt-0.5 block text-[15px] font-normal leading-5 text-gray-400">
                          {usuario.email ? `${usuario.email} · ${usuario.perfil}` : usuario.perfil}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </label>
          {invalido ? (
            <p className="mt-1 text-sm text-red-400" role="alert">
              {erroConsulta}
            </p>
          ) : null}
          {buscando ? (
            <p className="mt-1 text-sm text-gray-500" role="status">
              Localizando usuário...
            </p>
          ) : null}
          {selecionado ? (
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-gray-300">
                Usuário selecionado:{' '}
                <span className="font-semibold text-white">{selecionado.nome}</span>
                {selecionado.email ? ` · ${selecionado.email}` : ''}
                <button
                  type="button"
                  className="ml-2 font-semibold text-[#2BAADF] hover:text-white"
                  onClick={() => {
                    limparPesquisa()
                    inputRef.current?.focus()
                  }}
                >
                  Limpar
                </button>
              </p>
              <button
                type="button"
                onClick={() => executar(selecionado, 'associar')}
                disabled={!dashboardAtivo || acaoId === selecionado.id}
                className="rounded-lg border border-[#2BAADF]/25 px-3 py-1.5 text-xs font-semibold text-[#2BAADF] disabled:opacity-40"
              >
                Confirmar associação
              </button>
            </div>
          ) : null}
          {aviso && !buscando ? (
            <p className="mt-1 text-sm text-gray-300" role="status">
              {aviso}
            </p>
          ) : null}
        </div>
      </section>

      {inicialPendente ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="definir-inicial-titulo"
            aria-describedby="definir-inicial-descricao"
            className="w-full max-w-md rounded-2xl border border-[#ffffff14] bg-[#111111] p-5 shadow-2xl"
          >
            <h2 id="definir-inicial-titulo" className="text-sm font-semibold text-white">
              Definir dashboard inicial
            </h2>
            <p id="definir-inicial-descricao" className="mt-2 text-sm leading-relaxed text-gray-300">
              Definir <span className="font-semibold text-white">{dashboardNome}</span> como inicial para{' '}
              <span className="font-semibold text-white">{inicialPendente.nome}</span>?
            </p>
            <p className="mt-2 text-sm leading-relaxed text-gray-300">
              Caso exista outro dashboard inicial, ele será substituído, mantendo todas as demais associações.
            </p>
            {error ? (
              <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs leading-snug text-red-300">
                {error}
              </p>
            ) : null}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setInicialPendente(null)}
                disabled={acaoId === inicialPendente.id}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => executar(inicialPendente, 'definir_inicial')}
                disabled={acaoId === inicialPendente.id}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#2BAADF] px-4 text-xs font-semibold text-white transition hover:bg-[#1A8FBF] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {acaoId === inicialPendente.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {acaoId === inicialPendente.id ? 'Confirmando…' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {remocaoPendente ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="desassociar-usuario-titulo"
            aria-describedby="desassociar-usuario-descricao"
            className="w-full max-w-md rounded-2xl border border-[#ffffff14] bg-[#111111] p-5 shadow-2xl"
          >
            <h2 id="desassociar-usuario-titulo" className="text-sm font-semibold text-white">
              Remover associação
            </h2>
            <p id="desassociar-usuario-descricao" className="mt-2 text-sm leading-relaxed text-gray-300">
              Remover a associação de <span className="font-semibold text-white">{remocaoPendente.nome}</span> com o
              dashboard <span className="font-semibold text-white">{dashboardNome}</span>? Somente o vínculo será
              removido. O usuário e o dashboard permanecem.
            </p>
            {error ? (
              <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs leading-snug text-red-300">
                {error}
              </p>
            ) : null}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setRemocaoPendente(null)}
                disabled={acaoId === remocaoPendente.id}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-[#ffffff14] bg-[#ffffff08] px-4 text-xs font-semibold text-white transition hover:bg-[#ffffff12] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => executar(remocaoPendente, 'desassociar')}
                disabled={acaoId === remocaoPendente.id}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {acaoId === remocaoPendente.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {acaoId === remocaoPendente.id ? 'Removendo…' : 'Confirmar remoção'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
