import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import {
  BookOpen,
  Lock,
  ArrowDownLeft,
  ArrowUpRight,
  RefreshCw,
  SlidersHorizontal,
  ArrowRight,
  Boxes,
  Truck,
} from 'lucide-react'
import BackTextButton from '@/components/BackTextButton'
import EstoqueAreaNav from '@/components/estoque/EstoqueAreaNav'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { hasPermission } from '@/utils/permissions'
import { ESTOQUE_PAGE_SIZE } from '@/lib/estoque/listagem'
import {
  cardexDateBounds,
  cardexKeysetOr,
  cardexCamposPendentes,
  cardexLocalFiltroOr,
  planCardexConsulta,
} from '@/lib/estoque/cardex-filters.mjs'
import { BUSCA_LIMITE, filtroCodigosSku, filtroNomeSku, ordenarPorCodigo } from '@/lib/estoque/busca-cadastro.mjs'
import { EstoqueBuscaCampo } from '../busca-campo'

export const metadata = { title: 'Cardex / Livro Razão | HuginFlow' }

interface PageProps {
  searchParams: Promise<{
    tipo?: string
    sku_id?: string
    local_id?: string
    pessoa_id?: string
    movimento_id?: string
    lote_remessa_id?: string
    lote?: string
    modo?: string
    de?: string
    ate?: string
    pedido?: string
    caixa?: string
    cursor_em?: string
    cursor_id?: string
    sku_q?: string
  }>
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MODOS = ['periodo', 'produto', 'pedido', 'caixa'] as const

type SkuCandidato = {
  id: string
  codigo: string
  nome: string
  codigo_barras: string | null
}

export default async function EstoqueCardexPage({ searchParams }: PageProps) {
  const me = await getMyProfile()
  const isSuperAdmin = me?.role_global === 'superadmin'

  const canView =
    isSuperAdmin ||
    hasPermission(me, 'estoque_relatorios', 'view') ||
    hasPermission(me, 'estoque', 'view')

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center animate-in fade-in duration-700">
        <div className="w-20 h-20 rounded-full bg-red-500/10 flex items-center justify-center mb-6 border border-red-500/20">
          <Lock className="w-10 h-10 text-red-500" />
        </div>
        <h2 className="text-3xl font-extrabold text-white mb-2 tracking-tight">Acesso Interditado</h2>
        <p className="text-gray-400 max-w-md mx-auto mb-8 text-lg">
          Seu grupo de acesso não possui permissão para visualizar o Cardex de movimentações.
        </p>
        <BackTextButton className="px-6 py-3 bg-[#ffffff05] hover:bg-[#ffffff10] border border-[#ffffff10] rounded-xl text-white font-semibold transition-all">
          Voltar ao Início
        </BackTextButton>
      </div>
    )
  }

  const {
    tipo,
    sku_id,
    local_id,
    pessoa_id,
    movimento_id,
    lote_remessa_id,
    lote: loteParam,
    modo,
    de,
    ate,
    pedido,
    caixa,
    cursor_em,
    cursor_id,
    sku_q,
  } = await searchParams
  const pageSize = ESTOQUE_PAGE_SIZE
  const empresaId = me?.empresa_id ?? ''
  const modoAtivo = MODOS.includes(modo as (typeof MODOS)[number])
    ? (modo as (typeof MODOS)[number])
    : 'produto'
  const skuBusca = (sku_q ?? '').trim()
  const skuIdUrl = UUID_RE.test(sku_id ?? '') ? (sku_id as string) : ''
  const pedidoAtivo = modoAtivo === 'pedido' ? (pedido ?? '').trim() : ''
  const caixaAtiva = modoAtivo === 'caixa' ? (caixa ?? '').trim() : ''
  const skuBuscaAtiva = modoAtivo === 'produto' ? skuBusca : ''

  const extrasModalidade =
    (modoAtivo !== 'pedido' && (pedido ?? '').trim()) ||
    (modoAtivo !== 'caixa' && (caixa ?? '').trim()) ||
    (modoAtivo !== 'produto' && skuBusca) ||
    (modoAtivo === 'produto' && skuBusca && skuIdUrl) ||
    (sku_id && !skuIdUrl)
  if (extrasModalidade) {
    const limpo = new URLSearchParams()
    if (modoAtivo) limpo.set('modo', modoAtivo)
    if (de) limpo.set('de', de)
    if (ate) limpo.set('ate', ate)
    if (pedidoAtivo) limpo.set('pedido', pedidoAtivo)
    if (caixaAtiva) limpo.set('caixa', caixaAtiva)
    if (skuBuscaAtiva) limpo.set('sku_q', skuBuscaAtiva)
    if (skuIdUrl && !(modoAtivo === 'produto' && skuBuscaAtiva)) limpo.set('sku_id', skuIdUrl)
    if (tipo && tipo !== 'todos') limpo.set('tipo', tipo)
    if (local_id) limpo.set('local_id', local_id)
    if (pessoa_id) limpo.set('pessoa_id', pessoa_id)
    if (loteParam) limpo.set('lote', loteParam)
    if (lote_remessa_id) limpo.set('lote_remessa_id', lote_remessa_id)
    if (movimento_id) limpo.set('movimento_id', movimento_id)
    if (cursor_em) limpo.set('cursor_em', cursor_em)
    if (cursor_id) limpo.set('cursor_id', cursor_id)
    redirect(`/cockpit/estoque/cardex?${limpo.toString()}`)
  }

  const supabase = await createClient()
  let error: { message: string } | null = null
  let skuResolvido: SkuCandidato | null = null
  let skuCandidatos: SkuCandidato[] = []
  let avisoProduto: string | null = null
  let skuFiltro = modoAtivo === 'produto' ? '' : skuIdUrl

  if (modoAtivo === 'produto' && skuBuscaAtiva) {
    if (!empresaId) {
      avisoProduto = 'Empresa não identificada. A pesquisa de produto foi interrompida.'
    } else {
      const filtroCodigo = filtroCodigosSku(skuBuscaAtiva)
      const filtroNome = filtroNomeSku(skuBuscaAtiva)
      const { data: exatos, error: erroExato } = filtroCodigo
        ? await supabase
            .from('cad_skus')
            .select('id, codigo, nome, codigo_barras')
            .eq('empresa_id', empresaId)
            .or(filtroCodigo)
            .order('codigo')
            .limit(BUSCA_LIMITE)
        : { data: [], error: null }
      if (erroExato) {
        error = { message: erroExato.message }
      } else {
        let lista = ordenarPorCodigo((exatos ?? []) as SkuCandidato[], skuBuscaAtiva)
        if (lista.length === 0 && filtroNome) {
          const { data: parciais, error: erroParcial } = await supabase
            .from('cad_skus')
            .select('id, codigo, nome, codigo_barras')
            .eq('empresa_id', empresaId)
            .ilike('nome', filtroNome)
            .order('codigo')
            .limit(BUSCA_LIMITE)
          if (erroParcial) error = { message: erroParcial.message }
          else lista = (parciais ?? []) as SkuCandidato[]
        }
        if (!error && lista.length === 1) {
          skuResolvido = lista[0]
          skuFiltro = skuResolvido.id
        } else if (!error && lista.length > 1) {
          skuCandidatos = lista
          avisoProduto = 'Mais de um produto encontrado. Escolha o SKU para consultar o Cardex.'
        } else if (!error) {
          avisoProduto = 'Nenhum produto encontrado para esse código, código de barras ou descrição.'
        }
      }
    }
  } else if (modoAtivo === 'produto' && skuIdUrl) {
    skuFiltro = skuIdUrl
  }

  if (skuFiltro && !skuResolvido && empresaId && !error) {
    const { data: skuRow, error: erroSku } = await supabase
      .from('cad_skus')
      .select('id, codigo, nome, codigo_barras')
      .eq('empresa_id', empresaId)
      .eq('id', skuFiltro)
      .maybeSingle()
    if (erroSku) error = { message: erroSku.message }
    else if (skuRow) skuResolvido = skuRow as SkuCandidato
    else if (modoAtivo === 'produto') {
      skuFiltro = ''
      avisoProduto = 'Nenhum produto encontrado nesta empresa.'
    }
  }

  const consulta = planCardexConsulta({
    modo: modoAtivo,
    de,
    ate,
    skuId: modoAtivo === 'produto' ? skuFiltro : skuIdUrl,
    skuTexto: modoAtivo === 'produto' ? skuBuscaAtiva : '',
    pedido: pedidoAtivo,
    caixa: caixaAtiva,
    movimentoId: movimento_id,
    loteRemessaId: lote_remessa_id,
  })
  const consultaSolicitada = Boolean(
    modo || de || ate || (pedido ?? '').trim() || (caixa ?? '').trim() || skuBusca || skuIdUrl,
  )
  const errosCampo: Record<string, string> =
    consulta.run || !consultaSolicitada
      ? {}
      : cardexCamposPendentes({
          modo: modoAtivo,
          de,
          ate,
          skuId: modoAtivo === 'produto' ? skuFiltro : skuIdUrl,
          skuTexto: modoAtivo === 'produto' ? skuBuscaAtiva : '',
          pedido: pedidoAtivo,
          caixa: caixaAtiva,
          movimentoId: movimento_id,
          loteRemessaId: lote_remessa_id,
        })
  const bounds = consulta.run && consulta.reason !== 'pinpoint' ? cardexDateBounds(de ?? '', ate ?? '') : null

  let loteProdutoIdsFromLote: string[] = []
  const loteFilter = (loteParam ?? '').trim()
  let movimentos: Array<Record<string, unknown>> | null = null
  let hasMore = false
  let avisoConsulta: string | null = null

  if (avisoProduto) {
    avisoConsulta = avisoProduto
  } else if (!consulta.run) {
    const primeiroErro = Object.values(errosCampo)[0]
    if (primeiroErro) {
      avisoConsulta = primeiroErro
    } else if (modoAtivo === 'produto' && skuBuscaAtiva) {
      avisoConsulta = 'Informe o produto pelo código oficial, código de barras ou descrição.'
    } else if (!de || !ate || !cardexDateBounds(de ?? '', ate ?? '')) {
      avisoConsulta =
        modoAtivo === 'pedido' || modoAtivo === 'caixa'
          ? null
          : 'Informe a data inicial e a data final. O Cardex não consulta o histórico ao abrir.'
    } else if (modoAtivo === 'produto') {
      avisoConsulta = 'Informe o produto pelo código oficial, código de barras ou descrição.'
    } else if (modoAtivo === 'pedido') {
      avisoConsulta = 'Informe o número do pedido.'
    } else if (modoAtivo === 'caixa') {
      avisoConsulta = 'Informe o código da caixa.'
    } else {
      avisoConsulta = 'Selecione a modalidade. O Cardex não consulta o histórico ao abrir.'
    }
  }

  if (consulta.run && loteFilter) {
    const clean = loteFilter.replace(/%/g, '').replace(/"/g, '')
    let loteQ = supabase
      .from('est_lotes_produto')
      .select('id')
      .ilike('numero_lote', `%${clean}%`)
      .limit(100)
    if (empresaId) loteQ = loteQ.eq('empresa_id', empresaId)
    const { data: lotesMatch } = await loteQ
    loteProdutoIdsFromLote = (lotesMatch || []).map((l) => l.id)
  }

  let vinculoIds: string[] | null = null
  if (consulta.run && !avisoProduto && (consulta.modo === 'pedido' || consulta.modo === 'caixa')) {
    const identificacao = (consulta.modo === 'pedido' ? pedidoAtivo : caixaAtiva)
    const tabela = consulta.modo === 'pedido' ? 'com_pedidos' : 'com_caixas'
    const coluna = consulta.modo === 'pedido' ? 'numero' : 'codigo'
    const { data: doc, error: docError } = await supabase
      .from(tabela)
      .select('id')
      .eq('empresa_id', empresaId)
      .eq(coluna, identificacao)
      .maybeSingle()
    if (docError) {
      error = { message: docError.message }
    } else if (!doc?.id) {
      avisoConsulta =
        consulta.modo === 'pedido'
          ? 'Pedido não encontrado nesta empresa.'
          : 'Caixa não encontrada nesta empresa.'
      movimentos = []
    } else {
      const fk = consulta.modo === 'pedido' ? 'pedido_id' : 'caixa_id'
      const { data: leituras, error: leituraError } = await supabase
        .from('com_importado_leituras')
        .select('movimento_id')
        .eq('empresa_id', empresaId)
        .eq(fk, doc.id)
        .not('movimento_id', 'is', null)
        .limit(500)
      if (leituraError) {
        error = { message: leituraError.message }
      } else {
        vinculoIds = [...new Set((leituras ?? []).map((l) => l.movimento_id).filter(Boolean))] as string[]
        if (vinculoIds.length === 0) {
          avisoConsulta = 'Nenhum movimento de estoque vinculado a essa identificação.'
          movimentos = []
        }
      }
    }
  }

  if (consulta.run && !avisoProduto && !error && movimentos === null) {
  let movQuery = supabase
    .from('est_movimentos')
    .select(
      `
      id,
      tipo,
      quantidade,
      documento,
      motivo,
      motivo_codigo,
      origem,
      ajuste_sinal,
      sku_poder_id,
      quantidade_poder,
      lote_entrada_id,
      lote_retirada_id,
      lote_ajuste_id,
      lote_remessa_id,
      lote_transferencia_id,
      lote_produto_id,
      requisicao_id,
      movimento_em,
      created_at,
      cad_skus!est_movimentos_sku_id_fkey (id, codigo, nome, unidade_estoque),
      sku_poder:cad_skus!est_movimentos_sku_poder_id_fkey (id, codigo, nome, unidade_estoque),
      local:cad_locais_estoque!est_movimentos_local_id_fkey (id, codigo, nome),
      local_destino:cad_locais_estoque!est_movimentos_local_destino_id_fkey (id, codigo, nome),
      crm_leads!est_movimentos_pessoa_id_fkey (id, nome),
      usuarios!est_movimentos_usuario_id_fkey (id, nome_completo),
      est_lotes_produto (id, numero_lote, data_validade)
    `,
    )
    .order('movimento_em', { ascending: false })
    .order('id', { ascending: false })
    .limit(pageSize + 1)

  if (empresaId) {
    movQuery = movQuery.eq('empresa_id', empresaId)
  }

  if (bounds) {
    movQuery = movQuery.gte('movimento_em', bounds.start).lt('movimento_em', bounds.end)
  }

  const keyset = cardexKeysetOr(cursor_em, cursor_id)
  if (keyset) movQuery = movQuery.or(keyset)

  if (vinculoIds) {
    movQuery = movQuery.in('id', vinculoIds)
  }

  if (movimento_id) {
    movQuery = movQuery.eq('id', movimento_id)
  }

  if (lote_remessa_id) {
    movQuery = movQuery.eq('lote_remessa_id', lote_remessa_id)
  }

  if (tipo && tipo !== 'todos') {
    movQuery = movQuery.eq('tipo', tipo)
  }

  if (skuFiltro) {
    movQuery = movQuery.eq('sku_id', skuFiltro)
  } else if (modoAtivo !== 'produto' && skuIdUrl) {
    movQuery = movQuery.eq('sku_id', skuIdUrl)
  }

  if (local_id) {
    const localOr = cardexLocalFiltroOr(local_id)
    if (localOr) movQuery = movQuery.or(localOr)
  }

  if (pessoa_id) {
    movQuery = movQuery.eq('pessoa_id', pessoa_id)
  }

  if (loteFilter && loteProdutoIdsFromLote.length > 0) {
    movQuery = movQuery.in('lote_produto_id', loteProdutoIdsFromLote)
  } else if (loteFilter && loteProdutoIdsFromLote.length === 0) {
    movQuery = movQuery.eq('lote_produto_id', '00000000-0000-0000-0000-000000000000')
  }

  const loaded = await movQuery
  error = loaded.error ? { message: loaded.error.message } : null
  const rows = (loaded.data ?? []) as Array<Record<string, unknown>>
  hasMore = rows.length > pageSize
  movimentos = rows.slice(0, pageSize)
  }

  const { data: fornecedoresFilter } = await supabase
    .from('crm_leads')
    .select('id, nome, documento')
    .eq('empresa_id', empresaId)
    .contains('papeis', ['fornecedor'])
    .order('nome')
    .limit(150)

  let localInicial: { id: string; codigo: string; nome: string } | null = null
  if (UUID_RE.test(local_id ?? '') && empresaId) {
    const { data: localRow } = await supabase
      .from('cad_locais_estoque')
      .select('id, codigo, nome')
      .eq('empresa_id', empresaId)
      .eq('id', local_id!)
      .maybeSingle()
    if (localRow) localInicial = localRow
  }

  const paramsPreservados = {
    modo: modoAtivo || undefined,
    de,
    ate,
    ...(pedidoAtivo ? { pedido: pedidoAtivo } : {}),
    ...(caixaAtiva ? { caixa: caixaAtiva } : {}),
    ...(skuBuscaAtiva ? { sku_q: skuBuscaAtiva } : {}),
    tipo: tipo && tipo !== 'todos' ? tipo : undefined,
    sku_id:
      modoAtivo === 'produto'
        ? skuBuscaAtiva
          ? undefined
          : skuFiltro || undefined
        : skuIdUrl || undefined,
    local_id,
    pessoa_id,
    lote_remessa_id,
    movimento_id,
    lote: loteFilter || undefined,
  }

  const cardexQuery = (extra?: Record<string, string | null>) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(paramsPreservados)) {
      if (value) params.set(key, value)
    }
    for (const [key, value] of Object.entries(extra ?? {})) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    return params.toString()
  }

  return (
    <div className="space-y-6 pb-20 font-sans">
      <EstoqueAreaNav />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-amber-400" />
            Cardex — Livro Razão de Estoque
          </h1>
        </div>

        <Link
          href="/cockpit/estoque/saldos"
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-gray-300 bg-[#ffffff05] hover:bg-[#ffffff10] border border-[#ffffff15] rounded-xl transition-all"
        >
          <Boxes className="h-3.5 w-3.5 text-emerald-400" />
          Ver Saldos Atuais
        </Link>
      </div>

      {/* Filtros (somente leitura do Cardex — não altera saldos) */}
      <div className="bg-[#121820] border border-[#ffffff0a] rounded-2xl p-3 sm:p-4 space-y-3 [&_.modo-produto]:hidden [&_.modo-pedido]:hidden [&_.modo-caixa]:hidden [&:has(input[name=modo][value=produto]:checked)_.modo-produto]:block [&:has(input[name=modo][value=pedido]:checked)_.modo-pedido]:block [&:has(input[name=modo][value=caixa]:checked)_.modo-caixa]:block [&:has(input[name=modo][value=produto]:checked)_.filtro-sku-complementar]:hidden">
        {(movimento_id || lote_remessa_id) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
            <span>
              {lote_remessa_id
                ? 'Filtro ativo: todos os lançamentos deste lote de remessa (saída, TERCEIROS, retorno/baixa).'
                : 'Filtro ativo: um único movimento do Cardex.'}
            </span>
            <Link
              href="/cockpit/estoque/cardex"
              className="font-semibold uppercase tracking-wider text-amber-300 hover:text-white"
            >
              Limpar filtro
            </Link>
          </div>
        )}
        <form id="cardex-filtros" method="get" className="space-y-2">
          <div
            className="flex flex-wrap gap-1 rounded-xl border border-[#ffffff10] bg-[#0A0A0A] p-1"
            role="radiogroup"
            aria-label="Modalidade do Cardex"
          >
            {(
              [
                ['periodo', 'Período'],
                ['produto', 'Produto'],
                ['pedido', 'Pedido'],
                ['caixa', 'Caixa'],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className="inline-flex min-h-10 min-w-[7.5rem] flex-1 cursor-pointer items-center justify-center"
              >
                <input
                  type="radio"
                  name="modo"
                  value={value}
                  defaultChecked={modoAtivo === value}
                  className="peer sr-only"
                />
                <span className="inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-transparent px-2.5 py-2 text-xs font-semibold text-gray-400 transition-all peer-checked:border-[#2BAADF]/30 peer-checked:bg-gradient-to-r peer-checked:from-[#2BAADF]/20 peer-checked:to-[#2BAADF]/5 peer-checked:text-[#2BAADF] peer-focus-visible:ring-2 peer-focus-visible:ring-[#2BAADF]/40 hover:bg-[#ffffff08] hover:text-white peer-checked:hover:text-[#2BAADF]">
                  {label}
                </span>
              </label>
            ))}
          </div>
          <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs font-semibold text-gray-400">
            Data inicial
            <input
              type="date"
              name="de"
              data-criterio="de"
              data-invalid={errosCampo.de ? '1' : undefined}
              defaultValue={de || ''}
              aria-invalid={errosCampo.de ? true : undefined}
              className="cardex-data mt-1.5 w-full min-h-11 bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#2BAADF]/50 [color-scheme:dark]"
            />
            <span data-erro-for="de" role="alert" className={`mt-1 block text-[11px] text-red-400 ${errosCampo.de ? '' : 'hidden'}`}>
              {errosCampo.de || ''}
            </span>
          </label>
          <label className="block text-xs font-semibold text-gray-400">
            Data final
            <input
              type="date"
              name="ate"
              data-criterio="ate"
              data-invalid={errosCampo.ate ? '1' : undefined}
              defaultValue={ate || ''}
              aria-invalid={errosCampo.ate ? true : undefined}
              className="cardex-data mt-1.5 w-full min-h-11 bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#2BAADF]/50 [color-scheme:dark]"
            />
            <span data-erro-for="ate" role="alert" className={`mt-1 block text-[11px] text-red-400 ${errosCampo.ate ? '' : 'hidden'}`}>
              {errosCampo.ate || ''}
            </span>
          </label>
          <div className="modo-produto min-w-0">
            <EstoqueBuscaCampo
              empresaId={empresaId}
              tipo="sku"
              rotulo="Produto"
              placeholder="Código oficial, código de barras ou descrição"
              name="sku_id"
              initialQuery={modoAtivo === 'produto' ? skuBuscaAtiva : ''}
              initialItem={modoAtivo === 'produto' ? skuResolvido : null}
              initialCandidatos={modoAtivo === 'produto' ? skuCandidatos : []}
              initialAviso={modoAtivo === 'produto' ? avisoProduto : ''}
              erroInicial={errosCampo.sku || ''}
              textoAttr="data-produto-texto"
              criterio="sku"
              dataModo="produto"
              hiddenAttr="data-sku-hidden"
            />
          </div>
          <label className="modo-pedido text-xs font-semibold text-gray-400">
            Pedido
            <input
              type="text"
              name="pedido"
              data-modo="pedido"
              data-criterio="pedido"
              data-invalid={errosCampo.pedido ? '1' : undefined}
              defaultValue={pedidoAtivo}
              placeholder="Número do pedido"
              aria-invalid={errosCampo.pedido ? true : undefined}
              className="mt-1.5 w-full min-h-11 bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#2BAADF]/50"
            />
            <span data-erro-for="pedido" role="alert" className={`mt-1 block text-[11px] text-red-400 ${errosCampo.pedido ? '' : 'hidden'}`}>
              {errosCampo.pedido || ''}
            </span>
          </label>
          <label className="modo-caixa text-xs font-semibold text-gray-400">
            Caixa
            <input
              type="text"
              name="caixa"
              data-modo="caixa"
              data-criterio="caixa"
              data-invalid={errosCampo.caixa ? '1' : undefined}
              defaultValue={caixaAtiva}
              placeholder="Código da caixa"
              aria-invalid={errosCampo.caixa ? true : undefined}
              className="mt-1.5 w-full min-h-11 bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#2BAADF]/50"
            />
            <span data-erro-for="caixa" role="alert" className={`mt-1 block text-[11px] text-red-400 ${errosCampo.caixa ? '' : 'hidden'}`}>
              {errosCampo.caixa || ''}
            </span>
          </label>
          <div className="flex items-start pt-[22px]">
            <button
              type="submit"
              data-consultar="1"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#2BAADF]/30 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 px-3 py-2 text-sm font-semibold text-[#2BAADF] hover:from-[#2BAADF]/30 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span
                data-spin
                className="hidden h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent"
                aria-hidden="true"
              />
              <span data-label>Consultar</span>
            </button>
          </div>
          </div>
          {loteFilter ? <input type="hidden" name="lote" value={loteFilter} /> : null}
          {lote_remessa_id ? <input type="hidden" name="lote_remessa_id" value={lote_remessa_id} /> : null}
          {movimento_id ? <input type="hidden" name="movimento_id" value={movimento_id} /> : null}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block text-xs font-semibold text-gray-400">
              Tipo de movimento
              <select
                name="tipo"
                defaultValue={tipo && tipo !== 'todos' ? tipo : ''}
                className="mt-1.5 w-full min-h-11 bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#2BAADF]/50"
              >
                <option value="">Todos os Tipos</option>
                <option value="entrada">Entradas</option>
                <option value="saida">Saídas / Consumo</option>
                <option value="ajuste">Ajustes (+/-)</option>
                <option value="remessa_saida">Remessa — saída próprio</option>
                <option value="remessa_entrada_terceiros">Remessa — entrada TERCEIROS</option>
                <option value="remessa_saida_terceiros">Remessa — saída TERCEIROS</option>
                <option value="remessa_retorno">Retorno — entrada próprio</option>
                <option value="remessa_baixa">Baixa definitiva (TERCEIROS)</option>
                <option value="transferencia">Transferências</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-gray-400">
              Fornecedor
              <select
                name="pessoa_id"
                defaultValue={pessoa_id || ''}
                className="mt-1.5 w-full min-h-11 bg-[#0d1218] border border-[#ffffff10] rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#2BAADF]/50"
              >
                <option value="">Todos os Fornecedores</option>
                {(fornecedoresFilter || []).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.documento ? `${f.nome} (${f.documento})` : f.nome}
                  </option>
                ))}
              </select>
            </label>
            <div className="filtro-sku-complementar min-w-0">
              <EstoqueBuscaCampo
                empresaId={empresaId}
                tipo="sku"
                rotulo="SKU"
                placeholder="Todos os SKUs — código, barras ou descrição"
                name="sku_id"
                initialItem={modoAtivo === 'produto' ? null : skuResolvido}
                textoAttr="data-sku-comp-texto"
                criterio="sku_comp"
                dataFiltroSku
                hiddenAttr="data-sku-comp"
              />
            </div>
            <div className="min-w-0">
              <EstoqueBuscaCampo
                empresaId={empresaId}
                tipo="local"
                rotulo="Local"
                placeholder="Todos os locais — código ou nome"
                name="local_id"
                initialItem={localInicial}
                textoAttr="data-local-texto"
                criterio="local"
              />
            </div>
          </div>
        </form>
        <style>{`#cardex-filtros input.cardex-data{color-scheme:dark}#cardex-filtros input.cardex-data::-webkit-calendar-picker-indicator{cursor:pointer;opacity:1;filter:invert(1)}@supports (color-scheme:dark){#cardex-filtros input.cardex-data::-webkit-calendar-picker-indicator{filter:none}}#cardex-filtros [data-invalid="1"]{border-color:#ef4444 !important}`}</style>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var form=document.getElementById('cardex-filtros');if(!form)return;var btn=form.querySelector('[data-consultar]');function restaurar(){if(!btn)return;btn.removeAttribute('data-busy');btn.removeAttribute('aria-busy');btn.disabled=false;var spin=btn.querySelector('[data-spin]');var label=btn.querySelector('[data-label]');if(spin){spin.classList.add('hidden');spin.style.display='';}if(label)label.textContent='Consultar';}function preparar(){var checked=form.querySelector('input[name="modo"]:checked');var modo=checked?checked.value:'';form.querySelectorAll('[data-modo]').forEach(function(el){el.disabled=el.getAttribute('data-modo')!==modo;});form.querySelectorAll('[data-filtro-sku]').forEach(function(el){el.disabled=modo==='produto';});}function limparCampo(c){var el=form.querySelector('[data-criterio="'+c+'"]');var box=form.querySelector('[data-erro-for="'+c+'"]');if(el){el.removeAttribute('data-invalid');el.removeAttribute('aria-invalid');}if(box){box.textContent='';box.classList.add('hidden');}}function mostrar(c,msg){var el=form.querySelector('[data-criterio="'+c+'"]');var box=form.querySelector('[data-erro-for="'+c+'"]');if(el){el.setAttribute('data-invalid','1');el.setAttribute('aria-invalid','true');}if(box){box.textContent=msg;box.classList.remove('hidden');}return el;}function validar(){['de','ate','sku','pedido','caixa','sku_comp','local'].forEach(limparCampo);var modo=(form.querySelector('input[name="modo"]:checked')||{}).value||'produto';var dv=(form.querySelector('[name="de"]')||{}).value||'';var av=(form.querySelector('[name="ate"]')||{}).value||'';var iso=/^\\d{4}-\\d{2}-\\d{2}$/;var fields={};var obrigaData=modo==='periodo'||modo==='produto';var parOk=iso.test(dv)&&iso.test(av)&&dv<=av;if(obrigaData||((dv||av)&&!parOk)){if(!dv&&!av){var both=modo==='produto'?'Informe o produto e o período da consulta.':'Informe a data inicial e a data final.';fields.de=both;fields.ate=both;}else{if(!iso.test(dv))fields.de='Informe a data inicial.';if(!iso.test(av))fields.ate='Informe a data final.';if(!fields.de&&!fields.ate&&dv>av){fields.de='A data inicial não pode ser posterior à data final.';fields.ate='A data final não pode ser anterior à data inicial.';}}}if(modo==='produto'){var skuQ=form.querySelector('[data-criterio="sku"]');var hidden=form.querySelector('input[data-sku-hidden]');var texto=skuQ&&skuQ.value.trim();var id=hidden&&hidden.value;if(skuQ&&skuQ.getAttribute('data-buscando')==='1')return false;if(texto&&!id)fields.sku='Selecione um produto válido na lista de resultados.';else if(!texto&&!id)fields.sku='Informe o produto e o período da consulta.';}else{var comp=form.querySelector('[data-criterio="sku_comp"]');var compId=form.querySelector('input[data-sku-comp]');if(comp&&comp.getAttribute('data-buscando')==='1')return false;if(comp&&comp.value.trim()&&!(compId&&compId.value))fields.sku_comp='Selecione um produto válido na lista de resultados.';}var loc=form.querySelector('[data-criterio="local"]');var locId=form.querySelector('input[name="local_id"]');if(loc&&loc.getAttribute('data-buscando')==='1')return false;if(loc&&loc.value.trim()&&!(locId&&locId.value))fields.local='Selecione um local válido na lista de resultados.';if(modo==='pedido'&&!((form.querySelector('[name="pedido"]')||{}).value||'').trim())fields.pedido='Informe o número do pedido.';if(modo==='caixa'&&!((form.querySelector('[name="caixa"]')||{}).value||'').trim())fields.caixa='Informe o código da caixa.';var first=null;['de','ate','sku','pedido','caixa','sku_comp','local'].forEach(function(k){if(!fields[k])return;var el=mostrar(k,fields[k]);if(!first)first=el;});if(first&&first.focus)first.focus();return !first;}form.addEventListener('input',function(ev){var t=ev.target;var c=t&&t.getAttribute&&t.getAttribute('data-criterio');if(c)limparCampo(c);});form.addEventListener('change',function(ev){var t=ev.target;if(t&&t.name==='modo'){['de','ate','sku','pedido','caixa'].forEach(limparCampo);return;}var c=t&&t.getAttribute&&t.getAttribute('data-criterio');if(c)limparCampo(c);});form.addEventListener('submit',function(ev){if(btn&&btn.getAttribute('data-busy')==='1'){ev.preventDefault();return;}if(!validar()){ev.preventDefault();return;}ev.preventDefault();preparar();if(!btn){HTMLFormElement.prototype.submit.call(form);return;}btn.setAttribute('data-busy','1');btn.setAttribute('aria-busy','true');btn.disabled=true;var spin=btn.querySelector('[data-spin]');var label=btn.querySelector('[data-label]');if(spin){spin.classList.remove('hidden');spin.style.display='inline-block';}if(label)label.textContent='Consultando...';var href=location.href;var timer=setTimeout(function(){if(location.href===href)restaurar();},45000);window.addEventListener('pagehide',function(){clearTimeout(timer);},{once:true});requestAnimationFrame(function(){requestAnimationFrame(function(){setTimeout(function(){try{HTMLFormElement.prototype.submit.call(form);}catch(e){clearTimeout(timer);restaurar();}},60);});});});window.addEventListener('pageshow',restaurar);})();`,
          }}
        />
        {loteFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
            <span>
              Filtro de lote produto: <span className="font-mono font-semibold">{loteFilter}</span>
            </span>
            <Link
              href={`/cockpit/estoque/cardex?${cardexQuery({ lote: null })}`}
              className="font-semibold uppercase tracking-wider text-amber-300 hover:text-white"
            >
              Limpar lote
            </Link>
          </div>
        )}
      </div>

      {/* Tabela do Cardex */}
      <div
        className="bg-[#121820] border border-[#ffffff0a] rounded-2xl overflow-hidden shadow-xl"
        data-testid="estoque-cardex-panel"
      >
        {error ? (
          <div
            className="p-8 text-center text-red-400 text-xs"
            data-testid="estoque-cardex-error"
            role="alert"
          >
            Erro ao carregar Cardex: {error.message}
          </div>
        ) : !movimentos || movimentos.length === 0 ? (
          <div className="p-12 text-center" data-testid="estoque-cardex-empty">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mx-auto mb-3">
              <BookOpen className="h-7 w-7 text-amber-400" />
            </div>
            <h3 className="text-sm font-semibold text-white">
              {consulta.run
                ? 'Nenhum lançamento encontrado'
                : skuCandidatos.length > 0
                  ? 'Escolha o produto'
                  : 'Consulta sob demanda'}
            </h3>
            <p className="text-xs text-gray-400 max-w-md mx-auto mt-1">
              {avisoConsulta ||
                'Nenhum lançamento encontrado para os critérios informados.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto" data-testid="estoque-cardex-table">
            <table className="w-full text-left text-xs text-gray-300">
              <thead className="bg-[#0e1319] text-gray-400 font-semibold uppercase tracking-wider text-[10px] border-b border-[#ffffff08]">
                <tr>
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4">SKU / Produto</th>
                  <th className="py-3 px-4">Lote</th>
                  <th className="py-3 px-4">Validade</th>
                  <th className="py-3 px-4">Local</th>
                  <th className="py-3 px-4 text-right">Impacto</th>
                  <th className="py-3 px-4">Documento / Motivo</th>
                  <th className="py-3 px-4 text-right">Origem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ffffff05]">
                {movimentos.map((movRaw) => {
                  const mov = movRaw as {
                    id: string
                    tipo: string
                    quantidade: number
                    documento?: string | null
                    motivo?: string | null
                    origem?: string | null
                    ajuste_sinal?: string | null
                    sku_poder_id?: string | null
                    quantidade_poder?: number | null
                    lote_entrada_id?: string | null
                    lote_retirada_id?: string | null
                    lote_ajuste_id?: string | null
                    lote_remessa_id?: string | null
                    lote_transferencia_id?: string | null
                    requisicao_id?: string | null
                    movimento_em?: string | null
                    created_at: string
                    cad_skus?: { id?: string; codigo?: string; nome?: string; unidade_estoque?: string } | null
                    sku_poder?: { id?: string; codigo?: string; nome?: string; unidade_estoque?: string } | null
                    local?: { id?: string; codigo?: string; nome?: string } | null
                    local_destino?: { id?: string; codigo?: string; nome?: string } | null
                    crm_leads?: { id?: string; nome?: string } | null
                    est_lotes_produto?:
                      | { numero_lote?: string; data_validade?: string | null }
                      | { numero_lote?: string; data_validade?: string | null }[]
                      | null
                  }
                  const sku = mov.cad_skus ?? null
                  const local = mov.local ?? null
                  const localDestino = mov.local_destino ?? null
                  const pessoa = mov.crm_leads ?? null
                  const skuPoder = mov.sku_poder ?? null
                  const loteRaw = mov.est_lotes_produto ?? null
                  const loteEmbed = Array.isArray(loteRaw) ? loteRaw[0] : loteRaw
                  const isRemessa =
                    mov.tipo === 'remessa_baixa' ||
                    mov.tipo === 'remessa_saida' ||
                    mov.tipo === 'remessa_entrada_terceiros' ||
                    mov.tipo === 'remessa_saida_terceiros' ||
                    mov.tipo === 'remessa_retorno'
                  const isEntrada =
                    mov.tipo === 'entrada' ||
                    mov.tipo === 'remessa_retorno' ||
                    mov.tipo === 'remessa_entrada_terceiros' ||
                    (mov.tipo === 'ajuste' && mov.ajuste_sinal === 'positivo')
                  const um = sku?.unidade_estoque || 'UN'
                  const isTerceirosLocal =
                    local?.codigo === 'TERCEIROS' ||
                    mov.tipo === 'remessa_entrada_terceiros' ||
                    mov.tipo === 'remessa_saida_terceiros' ||
                    mov.tipo === 'remessa_baixa'

                  return (
                    <tr key={mov.id} className="hover:bg-[#ffffff03] transition-colors">
                      <td className="py-3 px-4 text-gray-400 whitespace-nowrap">
                        <div className="text-[11px] font-mono">
                          {new Date(mov.movimento_em || mov.created_at).toLocaleString('pt-BR')}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <TipoMovimentoBadge tipo={mov.tipo} ajusteSinal={mov.ajuste_sinal} />
                      </td>
                      <td className="py-3 px-4">
                        {sku ? (
                          <div>
                            <span className="font-mono font-bold text-white block">
                              {sku.codigo}
                            </span>
                            <span className="text-[10px] text-gray-400 block truncate max-w-xs">
                              {sku.nome}
                            </span>
                            {mov.tipo === 'remessa_retorno' &&
                              skuPoder?.codigo &&
                              skuPoder.codigo !== sku.codigo && (
                                <span className="text-[10px] text-amber-400/90 block mt-0.5">
                                  fecha poder: {skuPoder.codigo}
                                </span>
                              )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {loteEmbed?.numero_lote ? (
                          <span className="font-mono text-white text-[11px]">
                            {loteEmbed.numero_lote}
                          </span>
                        ) : (
                          <span className="text-gray-600">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-gray-400 whitespace-nowrap">
                        {loteEmbed?.data_validade
                          ? (() => {
                              const iso = loteEmbed.data_validade as string
                              const [y, m, d] = iso.split('-')
                              return y && m && d ? `${d}/${m}/${y}` : iso
                            })()
                          : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-gray-300">
                        {local && localDestino ? (
                          <span>
                            {local.codigo}
                            <ArrowRight className="inline h-2.5 w-2.5 mx-0.5 text-gray-500" />
                            {localDestino.codigo}
                          </span>
                        ) : local ? (
                          <div>
                            <span className={isTerceirosLocal ? 'text-purple-300' : undefined}>
                              {local.codigo}
                            </span>
                            {pessoa?.nome && isRemessa && (
                              <span className="block text-[10px] text-purple-400/80 truncate max-w-[9rem]">
                                {pessoa.nome}
                              </span>
                            )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            isEntrada ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {isEntrada ? '+' : '−'}
                          {mov.quantidade} {um}
                        </span>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className="truncate text-white font-medium">
                          {mov.motivo || '—'}
                        </div>
                        {mov.documento && (
                          <span className="text-[10px] text-gray-500 font-mono block">
                            Doc: {mov.documento}
                          </span>
                        )}
                        {pessoa && !isRemessa && (
                          <span className="text-[10px] text-purple-400 block truncate">
                            {pessoa.nome}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {mov.lote_entrada_id && (
                          <Link
                            href={`/cockpit/estoque/entradas/${mov.lote_entrada_id}`}
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-400 hover:underline"
                          >
                            Entrada
                            <ArrowRight className="h-2.5 w-2.5" />
                          </Link>
                        )}
                        {mov.lote_retirada_id && (
                          <Link
                            href={`/cockpit/estoque/retiradas/${mov.lote_retirada_id}`}
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-red-400 hover:underline"
                          >
                            Retirada
                            <ArrowRight className="h-2.5 w-2.5" />
                          </Link>
                        )}
                        {mov.lote_ajuste_id && (
                          <Link
                            href={`/cockpit/estoque/ajustes/${mov.lote_ajuste_id}`}
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-blue-400 hover:underline"
                          >
                            Ajuste
                            <ArrowRight className="h-2.5 w-2.5" />
                          </Link>
                        )}
                        {mov.lote_transferencia_id && (
                          <Link
                            href={`/cockpit/estoque/transferencias/${mov.lote_transferencia_id}`}
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-cyan-400 hover:underline"
                          >
                            Transferência
                            <ArrowRight className="h-2.5 w-2.5" />
                          </Link>
                        )}
                        {mov.requisicao_id && (
                          <Link
                            href={`/cockpit/estoque/requisicoes/${mov.requisicao_id}`}
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-purple-400 hover:underline"
                          >
                            Requisição
                            <ArrowRight className="h-2.5 w-2.5" />
                          </Link>
                        )}
                        {mov.lote_remessa_id && (
                          <Link
                            href={`/cockpit/estoque/remessas/${mov.lote_remessa_id}`}
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-blue-400 hover:underline"
                          >
                            Remessa
                            <ArrowRight className="h-2.5 w-2.5" />
                          </Link>
                        )}
                        {!mov.lote_entrada_id &&
                          !mov.lote_retirada_id &&
                          !mov.lote_ajuste_id &&
                          !mov.lote_transferencia_id &&
                          !mov.requisicao_id &&
                          !mov.lote_remessa_id && (
                          <span className="text-[10px] text-gray-500 font-mono">
                            {mov.origem || 'manual'}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="px-4 pb-4">
          {consulta.run && movimentos && movimentos.length > 0 ? (
            <div className="flex items-center justify-between gap-3 pt-4 border-t border-[#ffffff08]">
              <p className="text-[11px] text-gray-500 font-mono">
                {movimentos.length} nesta página
                {hasMore ? ' · há movimentos mais antigos' : ''}
              </p>
              <div className="flex items-center gap-2">
                {(cursor_em || cursor_id) && (
                  <Link
                    href={`/cockpit/estoque/cardex?${cardexQuery()}`}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#ffffff15] text-gray-300 hover:bg-[#ffffff08]"
                  >
                    Início
                  </Link>
                )}
                {hasMore ? (
                  <Link
                    href={`/cockpit/estoque/cardex?${cardexQuery({
                      cursor_em: String(movimentos[movimentos.length - 1].movimento_em ?? movimentos[movimentos.length - 1].created_at),
                      cursor_id: String(movimentos[movimentos.length - 1].id),
                    })}`}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#ffffff15] text-gray-300 hover:bg-[#ffffff08]"
                  >
                    Mais antigos
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function TipoMovimentoBadge({
  tipo,
  ajusteSinal,
}: {
  tipo: string
  ajusteSinal?: string | null
}) {
  if (tipo === 'entrada') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
        <ArrowDownLeft className="h-3 w-3" />
        Entrada
      </span>
    )
  }
  if (tipo === 'saida') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-500/10 text-red-400 border border-red-500/20">
        <ArrowUpRight className="h-3 w-3" />
        Saída
      </span>
    )
  }
  if (tipo === 'ajuste') {
    const isPos = ajusteSinal === 'positivo'
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
          isPos
            ? 'bg-blue-500/10 text-blue-400 border-blue-500/20'
            : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
        }`}
      >
        <SlidersHorizontal className="h-3 w-3" />
        Ajuste ({isPos ? '+' : '-'})
      </span>
    )
  }
  if (tipo === 'remessa_saida') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-500/10 text-red-400 border border-red-500/20">
        <Truck className="h-3 w-3" />
        Saída remessa
      </span>
    )
  }
  if (tipo === 'remessa_entrada_terceiros') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/10 text-purple-400 border border-purple-500/20">
        <Truck className="h-3 w-3" />
        Entrada TERCEIROS
      </span>
    )
  }
  if (tipo === 'remessa_saida_terceiros') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/10 text-purple-300 border border-purple-500/20">
        <Truck className="h-3 w-3" />
        Saída TERCEIROS
      </span>
    )
  }
  if (tipo === 'remessa_retorno') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
        <Truck className="h-3 w-3" />
        Retorno remessa
      </span>
    )
  }
  if (tipo === 'remessa_baixa') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20">
        <Truck className="h-3 w-3" />
        Baixa TERCEIROS
      </span>
    )
  }
  if (tipo === 'transferencia') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
        <RefreshCw className="h-3 w-3" />
        Transferência
      </span>
    )
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-500/10 text-gray-400 border border-gray-500/20">
      {tipo}
    </span>
  )
}
