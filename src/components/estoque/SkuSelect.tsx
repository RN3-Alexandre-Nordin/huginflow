'use client'

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { SKU_MIN_CHARS, prioridadeCodigo, termoLivre } from '@/lib/estoque/busca-cadastro.mjs'

export type SkuSelectItem = {
  id: string
  codigo: string
  nome: string
  codigo_barras?: string | null
}

const campoClasse =
  'w-full min-h-[52px] bg-[#0d1218] border border-[#ffffff14] rounded-xl px-3 py-2 text-base text-white placeholder-gray-500 focus:outline-none focus:border-[#2BAADF]/50 focus:ring-2 focus:ring-[#2BAADF]/25'

const BUSCA_TIMEOUT_MS = 8000
const BUSCA_DEBOUNCE_MS = 300

export function rotuloSku(item: SkuSelectItem) {
  return `${item.codigo} — ${item.nome}`
}

export function SkuSelect({
  empresaId,
  rotulo = 'Produto',
  placeholder = 'Código oficial, código de barras ou descrição',
  name = 'sku_id',
  initialQuery = '',
  initialItem = null,
  initialCandidatos = [],
  initialAviso = '',
  erroInicial = '',
  textoAttr = 'data-produto-texto',
  criterio = 'sku',
  hiddenAttr = 'data-sku-hidden',
  eventoNome = 'produto',
  eventoCriterio = 'saldos-criterio',
}: {
  empresaId: string
  rotulo?: string
  placeholder?: string
  name?: string
  initialQuery?: string
  initialItem?: SkuSelectItem | null
  initialCandidatos?: SkuSelectItem[]
  initialAviso?: string | null
  erroInicial?: string
  textoAttr?: string
  criterio?: string
  hiddenAttr?: string
  eventoNome?: string
  eventoCriterio?: string
}) {
  const listId = useId()
  const selecionadoInicial = initialItem ? rotuloSku(initialItem) : ''
  const [texto, setTexto] = useState(initialQuery || selecionadoInicial)
  const [itemId, setItemId] = useState(initialItem?.id ?? '')
  const [selecionado, setSelecionado] = useState<SkuSelectItem | null>(initialItem)
  const [candidatos, setCandidatos] = useState<SkuSelectItem[]>(initialCandidatos)
  const [aviso, setAviso] = useState(initialAviso ?? '')
  const [erroConsulta, setErroConsulta] = useState(erroInicial)
  const [buscando, setBuscando] = useState(false)
  const [ativo, setAtivo] = useState(initialCandidatos.length > 0 ? 0 : -1)
  const seq = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const escolher = useCallback((item: SkuSelectItem) => {
    abortRef.current?.abort()
    seq.current += 1
    setSelecionado(item)
    setItemId(item.id)
    setTexto(rotuloSku(item))
    setCandidatos([])
    setAviso('')
    setErroConsulta('')
    setBuscando(false)
    setAtivo(-1)
  }, [])

  const buscar = useCallback(
    async (term: string, atual: number, signal: AbortSignal) => {
      const t = termoLivre(term)
      if (t.length < SKU_MIN_CHARS) return
      setBuscando(true)
      setErroConsulta('')
      try {
        const params = new URLSearchParams({
          tipo: 'sku',
          q: t,
          estrategia: 'sku-otimizada',
        })
        const timeout = new AbortController()
        const timer = window.setTimeout(() => timeout.abort(), BUSCA_TIMEOUT_MS)
        const onAbort = () => timeout.abort()
        signal.addEventListener('abort', onAbort)
        let resposta: Response
        try {
          resposta = await fetch(`/api/estoque/busca-cadastro?${params.toString()}`, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            signal: timeout.signal,
          })
        } finally {
          window.clearTimeout(timer)
          signal.removeEventListener('abort', onAbort)
        }
        if (atual !== seq.current || signal.aborted) return
        if (resposta.status === 401 || (resposta.redirected && resposta.url.includes('/login'))) {
          setErroConsulta('Sessão expirada. Entre novamente para pesquisar.')
          setCandidatos([])
          setAviso('')
          return
        }
        if (resposta.status === 403) {
          setErroConsulta('Sem permissão para pesquisar o cadastro de estoque.')
          setCandidatos([])
          setAviso('')
          return
        }
        const corpo = (await resposta.json().catch(() => null)) as
          | { itens?: SkuSelectItem[]; error?: string }
          | null
        if (atual !== seq.current || signal.aborted) return
        if (!resposta.ok) {
          setErroConsulta(corpo?.error || 'Não foi possível consultar o cadastro de produtos.')
          setCandidatos([])
          setAviso('')
          return
        }
        if (!corpo || !Array.isArray(corpo.itens)) {
          setErroConsulta('Não foi possível consultar o cadastro de produtos.')
          setCandidatos([])
          setAviso('')
          return
        }
        const lista = corpo.itens
        if (atual !== seq.current || signal.aborted) return
        if (lista.length === 1) {
          escolher(lista[0])
          return
        }
        if (lista.length > 1) {
          setSelecionado(null)
          setItemId('')
          setCandidatos(lista)
          setAtivo(0)
          setAviso('Mais de um produto encontrado. Escolha o SKU.')
          setErroConsulta('')
          return
        }
        setSelecionado(null)
        setItemId('')
        setCandidatos([])
        setErroConsulta('')
        setAviso('Nenhum produto encontrado para esse código, código de barras ou descrição.')
      } catch (err) {
        if (atual !== seq.current || signal.aborted) return
        const nome = err instanceof Error ? err.name : ''
        if (nome === 'AbortError' && signal.aborted) return
        setErroConsulta('Não foi possível consultar o cadastro de produtos.')
        setCandidatos([])
        setAviso('')
      } finally {
        if (atual === seq.current) setBuscando(false)
      }
    },
    [escolher],
  )

  useEffect(() => {
    setErroConsulta(erroInicial)
  }, [erroInicial])

  useEffect(() => {
    if (!eventoNome || !eventoCriterio) return
    const form = inputRef.current?.form
    if (!form) return
    const onCrit = (ev: Event) => {
      const detail = (ev as CustomEvent<Record<string, string>>).detail
      const msg = detail?.[eventoNome] ?? ''
      setErroConsulta(msg)
      if (msg) inputRef.current?.focus()
    }
    form.addEventListener(eventoCriterio, onCrit)
    return () => form.removeEventListener(eventoCriterio, onCrit)
  }, [eventoCriterio, eventoNome])

  useEffect(() => {
    const term = texto.trim()
    if (!term) {
      abortRef.current?.abort()
      seq.current += 1
      setBuscando(false)
      setCandidatos([])
      setAviso('')
      setAtivo(-1)
      return
    }
    if (selecionado && term === rotuloSku(selecionado)) return
    if (termoLivre(term).length < SKU_MIN_CHARS) {
      abortRef.current?.abort()
      seq.current += 1
      setBuscando(false)
      setCandidatos([])
      setAviso('')
      setAtivo(-1)
      return
    }
    if (!empresaId) {
      setAviso('Empresa da sessão não identificada. A pesquisa foi interrompida.')
      setCandidatos([])
      return
    }
    const atual = ++seq.current
    const timer = window.setTimeout(() => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      void buscar(term, atual, controller.signal)
    }, BUSCA_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [texto, empresaId, selecionado, buscar])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' && candidatos.length > 0) {
      e.preventDefault()
      setAtivo((i) => (i + 1) % candidatos.length)
    } else if (e.key === 'ArrowUp' && candidatos.length > 0) {
      e.preventDefault()
      setAtivo((i) => (i <= 0 ? candidatos.length - 1 : i - 1))
    } else if (e.key === 'Enter' && ativo >= 0 && candidatos[ativo]) {
      e.preventDefault()
      escolher(candidatos[ativo])
    } else if (e.key === 'Escape') {
      setCandidatos([])
      setAtivo(-1)
    }
  }

  const invalido = Boolean(erroConsulta) && !buscando
  const termoAtual = texto.trim()

  return (
    <div className="min-w-0">
      <label className="relative block min-w-0">
        <span className="mb-1.5 block text-sm font-semibold text-gray-400">{rotulo}</span>
        <input
          ref={inputRef}
          type="text"
          value={texto}
          autoComplete="off"
          placeholder={placeholder}
          aria-autocomplete="list"
          aria-controls={candidatos.length > 0 ? listId : undefined}
          aria-activedescendant={ativo >= 0 ? `${listId}-${ativo}` : undefined}
          aria-invalid={invalido ? true : undefined}
          data-buscando={buscando ? '1' : undefined}
          {...{ [textoAttr]: '1' }}
          {...(criterio ? { 'data-criterio': criterio } : {})}
          data-invalid={invalido ? '1' : undefined}
          className={`${campoClasse}${invalido ? ' border-red-500' : ''}`}
          onChange={(e) => {
            abortRef.current?.abort()
            seq.current += 1
            setTexto(e.target.value)
            setItemId('')
            setSelecionado(null)
            setCandidatos([])
            setAviso('')
            setErroConsulta('')
            setAtivo(-1)
          }}
          onKeyDown={onKeyDown}
        />
        {candidatos.length > 0 ? (
          <ul
            id={listId}
            role="listbox"
            className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[26rem] space-y-1 overflow-y-auto rounded-xl border border-[#ffffff14] bg-[#111111] p-1.5 shadow-2xl"
          >
            {candidatos.map((item, index) => {
              const ativoItem = index === ativo
              const exato = prioridadeCodigo(item, termoAtual) <= 1
              return (
                <li key={item.id} id={`${listId}-${index}`} role="option" aria-selected={ativoItem}>
                  <button
                    type="button"
                    className={`min-h-[52px] w-full rounded-lg px-3 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2BAADF] ${
                      ativoItem
                        ? 'bg-[#2BAADF]/20 text-white ring-1 ring-[#2BAADF]/40'
                        : 'text-white hover:bg-[#ffffff08]'
                    }`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setAtivo(index)}
                    onClick={() => escolher(item)}
                  >
                    <span className="block text-base font-semibold leading-5 text-white">{item.codigo}</span>
                    <span className="mt-0.5 block text-[15px] font-normal leading-5 text-gray-400">
                      {item.nome}
                      {item.codigo_barras ? ` · ${item.codigo_barras}` : ''}
                    </span>
                    {exato ? (
                      <span className="mt-0.5 block text-sm font-semibold text-[#2BAADF]">
                        Correspondência exata
                      </span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}
      </label>
      {invalido ? (
        <p className="mt-1 text-sm text-red-400" role="alert" data-erro-for={criterio}>
          {erroConsulta}
        </p>
      ) : (
        <span data-erro-for={criterio} role="alert" className="mt-1 hidden text-sm text-red-400" />
      )}
      {itemId ? (
        <input type="hidden" name={name} value={itemId} {...(hiddenAttr ? { [hiddenAttr]: '1' } : {})} />
      ) : null}
      {buscando ? (
        <p className="mt-1 text-sm text-gray-500" role="status">
          Localizando produto...
        </p>
      ) : null}
      {selecionado ? (
        <p className="mt-1 text-sm text-gray-300">
          Produto selecionado:{' '}
          <span className="font-semibold text-white">{selecionado.codigo}</span>
          {' — '}
          {selecionado.nome}
          <button
            type="button"
            className="ml-2 font-semibold text-[#2BAADF] hover:text-white"
            onClick={() => {
              abortRef.current?.abort()
              seq.current += 1
              setTexto('')
              setItemId('')
              setSelecionado(null)
              setCandidatos([])
              setAviso('')
              setErroConsulta('')
              inputRef.current?.focus()
            }}
          >
            Limpar
          </button>
        </p>
      ) : null}
      {aviso && !buscando ? (
        <p className="mt-1 text-sm text-gray-300" role="status">
          {aviso}
        </p>
      ) : null}
    </div>
  )
}
