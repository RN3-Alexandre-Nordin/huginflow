'use client'

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createClient } from '@/utils/supabase/client'
import {
  BUSCA_LIMITE,
  LOCAL_MIN_CHARS,
  SKU_MIN_CHARS,
  ordenarPorCodigo,
  prioridadeCodigo,
  termoLivre,
} from '@/lib/estoque/busca-cadastro.mjs'

export type BuscaItem = {
  id: string
  codigo: string
  nome: string
  codigo_barras?: string | null
}

const campoClasse =
  'w-full min-h-[52px] bg-[#0d1218] border border-[#ffffff14] rounded-xl px-3 py-2 text-base text-white placeholder-gray-500 focus:outline-none focus:border-[#2BAADF]/50 focus:ring-2 focus:ring-[#2BAADF]/25'

type Consulta = {
  data: BuscaItem[] | null
  error: { message: string } | null
}

function curinga(term: string) {
  return term.replace(/[%_\\]/g, '\\$&')
}

export function rotuloBusca(item: BuscaItem) {
  return `${item.codigo} — ${item.nome}`
}

export function EstoqueBuscaCampo({
  empresaId,
  tipo,
  rotulo,
  placeholder,
  name,
  initialQuery = '',
  initialItem = null,
  initialCandidatos = [],
  initialAviso = '',
  erroInicial = '',
  textoAttr,
  criterio,
  dataModo,
  dataFiltroSku,
  hiddenAttr,
  eventoNome,
}: {
  empresaId: string
  tipo: 'sku' | 'local'
  rotulo: string
  placeholder: string
  name: string
  initialQuery?: string
  initialItem?: BuscaItem | null
  initialCandidatos?: BuscaItem[]
  initialAviso?: string | null
  erroInicial?: string
  textoAttr: string
  criterio?: string
  dataModo?: string
  dataFiltroSku?: boolean
  hiddenAttr?: string
  eventoNome?: string
}) {
  const listId = useId()
  const selecionadoInicial = initialItem ? rotuloBusca(initialItem) : ''
  const [texto, setTexto] = useState(initialQuery || selecionadoInicial)
  const [itemId, setItemId] = useState(initialItem?.id ?? '')
  const [selecionado, setSelecionado] = useState<BuscaItem | null>(initialItem)
  const [candidatos, setCandidatos] = useState<BuscaItem[]>(initialCandidatos)
  const [aviso, setAviso] = useState(initialAviso ?? '')
  const [erroConsulta, setErroConsulta] = useState(erroInicial)
  const [buscando, setBuscando] = useState(false)
  const [ativo, setAtivo] = useState(initialCandidatos.length > 0 ? 0 : -1)
  const seq = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null)
  const minimo = tipo === 'sku' ? SKU_MIN_CHARS : LOCAL_MIN_CHARS

  const supabase = useCallback(() => {
    if (!supabaseRef.current) supabaseRef.current = createClient()
    return supabaseRef.current
  }, [])

  const escolher = useCallback((item: BuscaItem) => {
    abortRef.current?.abort()
    seq.current += 1
    setSelecionado(item)
    setItemId(item.id)
    setTexto(rotuloBusca(item))
    setCandidatos([])
    setAviso('')
    setErroConsulta('')
    setBuscando(false)
    setAtivo(-1)
  }, [])

  const buscar = useCallback(
    async (term: string, atual: number, signal: AbortSignal) => {
      const t = termoLivre(term)
      if (t.length < minimo) return
      setBuscando(true)
      setErroConsulta('')
      const db = supabase()
      const prefixo = `${curinga(t)}%`
      const contem = `%${curinga(t)}%`
      const skuCols = 'id, codigo, nome, codigo_barras'
      const ondas: Array<Array<() => PromiseLike<Consulta>>> =
        tipo === 'sku'
          ? [
              [
                () =>
                  db
                    .from('cad_skus')
                    .select(skuCols)
                    .eq('empresa_id', empresaId)
                    .eq('codigo', t)
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
                () =>
                  db
                    .from('cad_skus')
                    .select(skuCols)
                    .eq('empresa_id', empresaId)
                    .eq('codigo_barras', t)
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
              ],
              [
                () =>
                  db
                    .from('cad_skus')
                    .select(skuCols)
                    .eq('empresa_id', empresaId)
                    .ilike('codigo', prefixo)
                    .order('codigo')
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
                () =>
                  db
                    .from('cad_skus')
                    .select(skuCols)
                    .eq('empresa_id', empresaId)
                    .ilike('codigo_barras', prefixo)
                    .order('codigo')
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
              ],
              [
                () =>
                  db
                    .from('cad_skus')
                    .select(skuCols)
                    .eq('empresa_id', empresaId)
                    .ilike('nome', contem)
                    .order('codigo')
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
              ],
            ]
          : [
              [
                () =>
                  db
                    .from('cad_locais_estoque')
                    .select('id, codigo, nome')
                    .eq('empresa_id', empresaId)
                    .eq('ativo', true)
                    .eq('codigo', t)
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
              ],
              [
                () =>
                  db
                    .from('cad_locais_estoque')
                    .select('id, codigo, nome')
                    .eq('empresa_id', empresaId)
                    .eq('ativo', true)
                    .ilike('codigo', prefixo)
                    .order('codigo')
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
              ],
              [
                () =>
                  db
                    .from('cad_locais_estoque')
                    .select('id, codigo, nome')
                    .eq('empresa_id', empresaId)
                    .eq('ativo', true)
                    .ilike('nome', contem)
                    .order('codigo')
                    .limit(BUSCA_LIMITE)
                    .abortSignal(signal),
              ],
            ]
      try {
        let lista: BuscaItem[] = []
        for (const onda of ondas) {
          const resultados = await Promise.all(onda.map((etapa) => etapa()))
          if (atual !== seq.current || signal.aborted) return
          const falha = resultados.find((res) => res.error)
          if (falha?.error) {
            setErroConsulta(falha.error.message)
            setCandidatos([])
            setAviso('')
            return
          }
          const vistos = new Map<string, BuscaItem>()
          for (const res of resultados) {
            for (const row of (res.data ?? []) as BuscaItem[]) {
              if (!vistos.has(row.id)) vistos.set(row.id, row)
            }
          }
          lista = ordenarPorCodigo([...vistos.values()], term).slice(0, BUSCA_LIMITE)
          if (lista.length > 0) break
        }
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
          setAviso(
            tipo === 'sku'
              ? 'Mais de um produto encontrado. Escolha o SKU.'
              : 'Mais de um local encontrado. Escolha o local.',
          )
          setErroConsulta('')
          return
        }
        setSelecionado(null)
        setItemId('')
        setCandidatos([])
        setErroConsulta('')
        setAviso(
          tipo === 'sku'
            ? 'Nenhum produto encontrado para esse código, código de barras ou descrição.'
            : 'Nenhum local encontrado para esse código ou nome.',
        )
      } catch (err) {
        if (atual !== seq.current || signal.aborted) return
        const nome = err instanceof Error ? err.name : ''
        if (nome === 'AbortError' || nome === 'TimeoutError') return
        setErroConsulta(
          tipo === 'sku'
            ? 'Não foi possível consultar o cadastro de produtos.'
            : 'Não foi possível consultar os locais.',
        )
        setCandidatos([])
        setAviso('')
      } finally {
        if (atual === seq.current) setBuscando(false)
      }
    },
    [escolher, empresaId, minimo, supabase, tipo],
  )

  useEffect(() => {
    setErroConsulta(erroInicial)
  }, [erroInicial])

  useEffect(() => {
    if (!eventoNome) return
    const form = inputRef.current?.form
    if (!form) return
    const onCrit = (ev: Event) => {
      const detail = (ev as CustomEvent<Record<string, string>>).detail
      const msg = detail?.[eventoNome] ?? ''
      setErroConsulta(msg)
      if (msg) inputRef.current?.focus()
    }
    form.addEventListener('saldos-criterio', onCrit)
    return () => form.removeEventListener('saldos-criterio', onCrit)
  }, [eventoNome])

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
    if (selecionado && term === rotuloBusca(selecionado)) return
    if (termoLivre(term).length < minimo) {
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
    }, 300)
    return () => window.clearTimeout(timer)
  }, [texto, empresaId, selecionado, buscar, minimo])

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
          {...(dataModo ? { 'data-modo': dataModo } : {})}
          {...(dataFiltroSku ? { 'data-filtro-sku': '1' } : {})}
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
        <input
          type="hidden"
          name={name}
          value={itemId}
          {...(hiddenAttr ? { [hiddenAttr]: '1' } : {})}
          {...(dataModo ? { 'data-modo': dataModo } : {})}
          {...(dataFiltroSku ? { 'data-filtro-sku': '1' } : {})}
        />
      ) : null}
      {buscando ? (
        <p className="mt-1 text-sm text-gray-500" role="status">
          {tipo === 'sku' ? 'Localizando produto...' : 'Localizando local...'}
        </p>
      ) : null}
      {selecionado ? (
        <p className="mt-1 text-sm text-gray-300">
          {tipo === 'sku' ? 'Produto selecionado' : 'Local selecionado'}:{' '}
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
