import { NextResponse } from 'next/server'
import { montarAlocacao, type LeituraAlocacao } from '@/app/(app)/cockpit/compras/pedidos/[id]/consulta-recebimento'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

const PAGE_SIZE = 10
const LOTE = 500
const LOTE_IN = 80
const MAX_PAGINAS = 200

type CaixaRef = { id?: string; codigo?: string }
type DestinoRef = {
  local_id?: string | null
  nome?: string | null
  temporario?: boolean | null
  codigo_temporario?: string | null
  movimentou?: boolean | null
  quantidade_movimentada?: number | string | null
  unidade_estoque?: string | null
}

type Linha = {
  recebimento_id: string
  recebimento_item_id: string
  pedido_item_id: string
  sku_codigo: string | null
  descricao: string | null
  unidade: string | null
  efetivado_em: string
  usuario_nome: string | null
  observacao: string | null
  quantidade_pedido_atual: number | string
  quantidade_evento: number | string
  quantidade_acumulada: number | string
  quantidade_pendente_apos: number | string
  quantidade_fisica: number | string | null
  divergencia_quantidade: number | string | null
  divergencia_preco: number | string | null
  caixas: CaixaRef[] | null
  destinos: DestinoRef[] | null
}

type Supabase = Awaited<ReturnType<typeof createClient>>

async function autorizar() {
  const me = await getMyProfile()
  if (!me?.empresa_id) {
    return { error: NextResponse.json({ error: 'Sessão sem empresa.' }, { status: 401 }) }
  }
  if (!(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: NextResponse.json({ error: 'Addon Compras não está ativo nesta empresa.' }, { status: 403 }) }
  }
  if (!hasPermission(me, 'compras_pedidos', 'view')) {
    return { error: NextResponse.json({ error: 'Sem permissão para ver pedidos.' }, { status: 403 }) }
  }
  return { me }
}

function paginaSolicitada(url: string) {
  const bruto = new URL(url).searchParams.get('page')
  if (bruto == null || bruto === '') return 1
  if (!/^[1-9]\d{0,8}$/.test(bruto)) return null
  const page = Number(bruto)
  if (!Number.isSafeInteger(page)) return null
  return page
}

function termoFiltro(url: string, nome: string) {
  const bruto = new URL(url).searchParams.get(nome)?.trim() || ''
  if (!bruto) return ''
  return bruto.slice(0, 80).replace(/[%_,().:\\]/g, '')
}

function blocos<T>(itens: T[], tamanho: number) {
  const saida: T[][] = []
  for (let i = 0; i < itens.length; i += tamanho) saida.push(itens.slice(i, i + tamanho))
  return saida
}

async function contarItens(supabase: Supabase, empresaId: string, recebimentoIds: string[]) {
  const contagem = new Map<string, number>()
  for (const id of recebimentoIds) contagem.set(id, 0)
  for (const ids of blocos(recebimentoIds, LOTE_IN)) {
    let offset = 0
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
      const { data, error } = await supabase
        .from('com_recebimento_itens')
        .select('recebimento_id')
        .eq('empresa_id', empresaId)
        .in('recebimento_id', ids)
        .order('id', { ascending: true })
        .range(offset, offset + LOTE - 1)
      if (error) return { error }
      const linhas = data || []
      for (const linha of linhas) {
        contagem.set(linha.recebimento_id, (contagem.get(linha.recebimento_id) || 0) + 1)
      }
      if (linhas.length < LOTE) break
      offset += LOTE
      if (pagina === MAX_PAGINAS - 1) return { error: { message: 'limite' } }
    }
  }
  return { contagem }
}

async function buscarLinhas(supabase: Supabase, empresaId: string, pedidoId: string, recebimentoIds: string[]) {
  const linhas: Linha[] = []
  const colunas =
    'recebimento_id, recebimento_item_id, pedido_item_id, sku_codigo, descricao, unidade, efetivado_em, usuario_nome, observacao, quantidade_pedido_atual, quantidade_evento, quantidade_acumulada, quantidade_pendente_apos, quantidade_fisica, divergencia_quantidade, divergencia_preco, caixas, destinos'
  for (const ids of blocos(recebimentoIds, LOTE_IN)) {
    let offset = 0
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
      const { data, error } = await supabase
        .from('com_vw_pedido_historico_recebimentos')
        .select(colunas)
        .eq('empresa_id', empresaId)
        .eq('pedido_id', pedidoId)
        .in('recebimento_id', ids)
        .order('recebimento_item_id', { ascending: true })
        .range(offset, offset + LOTE - 1)
      if (error) return { error }
      const lote = (data || []) as Linha[]
      linhas.push(...lote)
      if (lote.length < LOTE) break
      offset += LOTE
      if (pagina === MAX_PAGINAS - 1) return { error: { message: 'limite' } }
    }
  }
  return { linhas }
}

type LeituraLinha = {
  id: string
  recebimento_id: string
  pedido_item_id: string | null
  quantidade_recebida: number | string | null
  quantidade_revertida?: number | string | null
  caixa_id: string | null
}

async function buscarLeituras(supabase: Supabase, empresaId: string, pedidoId: string, recebimentoIds: string[]) {
  const linhas: LeituraLinha[] = []
  for (const ids of blocos(recebimentoIds, LOTE_IN)) {
    let offset = 0
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
      const { data, error } = await supabase
        .from('com_importado_leituras')
        .select('id, recebimento_id, pedido_item_id, quantidade_recebida, quantidade_revertida, caixa_id')
        .eq('empresa_id', empresaId)
        .eq('pedido_id', pedidoId)
        .in('recebimento_id', ids)
        .not('quantidade_recebida', 'is', null)
        .order('id', { ascending: true })
        .range(offset, offset + LOTE - 1)
      if (error) return { error, linhas: [] as LeituraLinha[] }
      const lote = (data || []) as LeituraLinha[]
      linhas.push(...lote)
      if (lote.length < LOTE) break
      offset += LOTE
      if (pagina === MAX_PAGINAS - 1) return { error: { message: 'limite' }, linhas: [] as LeituraLinha[] }
    }
  }
  return { error: null, linhas }
}

function caixaCombina(caixas: CaixaRef[] | null, termo: string) {
  if (!termo) return true
  const alvo = termo.toLocaleLowerCase('pt-BR')
  return (caixas || []).some((caixa) => (caixa.codigo || '').toLocaleLowerCase('pt-BR').includes(alvo))
}

function skuCombina(linha: { sku_codigo: string | null; descricao: string | null }, termo: string) {
  if (!termo) return true
  const alvo = termo.toLocaleLowerCase('pt-BR')
  return (
    (linha.sku_codigo || '').toLocaleLowerCase('pt-BR').includes(alvo) ||
    (linha.descricao || '').toLocaleLowerCase('pt-BR').includes(alvo)
  )
}

async function idsDoPedido(
  supabase: Supabase,
  empresaId: string,
  pedidoId: string,
  sku: string,
  caixa: string,
) {
  const ids: string[] = []
  const vistos = new Set<string>()
  let offset = 0
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
    let consulta = supabase
      .from('com_vw_pedido_historico_recebimentos')
      .select('recebimento_id, sku_codigo, descricao, caixas, efetivado_em')
      .eq('empresa_id', empresaId)
      .eq('pedido_id', pedidoId)
      .order('efetivado_em', { ascending: false })
      .order('recebimento_id', { ascending: false })
    if (sku) consulta = consulta.or(`sku_codigo.ilike.%${sku}%,descricao.ilike.%${sku}%`)
    const { data, error } = await consulta.range(offset, offset + LOTE - 1)
    if (error) return { error }
    const lote = (data || []) as Array<{
      recebimento_id: string
      sku_codigo: string | null
      descricao: string | null
      caixas: CaixaRef[] | null
    }>
    for (const linha of lote) {
      if (!skuCombina(linha, sku) || !caixaCombina(linha.caixas, caixa)) continue
      if (vistos.has(linha.recebimento_id)) continue
      vistos.add(linha.recebimento_id)
      ids.push(linha.recebimento_id)
    }
    if (lote.length < LOTE) return { ids }
    offset += LOTE
  }
  return { error: { message: 'limite' } }
}

function alocacaoDoItem(
  item: Linha,
  leiturasPorItem: Map<string, LeituraAlocacao[]>,
  caixa: string,
) {
  const alocacao = montarAlocacao({
    caixas: item.caixas,
    quantidadeEvento: Number(item.quantidade_evento),
    leituras: leiturasPorItem.get(`${item.recebimento_id}:${item.pedido_item_id}`) || [],
    leiturasIndisponiveis: false,
  })
  if (!caixa || alocacao.tipo !== 'por_leitura') return alocacao
  const alvo = caixa.toLocaleLowerCase('pt-BR')
  const partes = alocacao.partes.filter((parte) =>
    (parte.caixaCodigo || '').toLocaleLowerCase('pt-BR').includes(alvo),
  )
  return { ...alocacao, partes }
}

/** Página de eventos de recebimento. A empresa vem da sessão. */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const acesso = await autorizar()
  if ('error' in acesso && acesso.error) return acesso.error
  const me = acesso.me!
  const { id: pedidoId } = await context.params
  const page = paginaSolicitada(request.url)
  if (page == null) {
    return NextResponse.json({ error: 'Página inválida.' }, { status: 400 })
  }
  const from = (page - 1) * PAGE_SIZE
  const to = from + PAGE_SIZE - 1

  const supabase = await createClient()
  const { data: pedido, error: pedidoError } = await supabase
    .from('com_pedidos')
    .select('id')
    .eq('id', pedidoId)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (pedidoError) {
    return NextResponse.json({ error: 'Não foi possível validar o pedido.' }, { status: 500 })
  }
  if (!pedido) {
    return NextResponse.json({ error: 'Pedido não encontrado nesta empresa.' }, { status: 404 })
  }

  const sku = termoFiltro(request.url, 'sku')
  const caixa = termoFiltro(request.url, 'caixa')
  const filtrado = Boolean(sku || caixa)

  let ids: string[] = []
  let total = 0
  let eventosCabeca: Array<{ id: string; created_at: string; observacao: string | null }> = []

  if (filtrado) {
    const encontrados = await idsDoPedido(supabase, me.empresa_id, pedidoId, sku, caixa)
    if (encontrados.error) {
      return NextResponse.json(
        { error: 'Não foi possível filtrar os recebimentos deste pedido.' },
        { status: 500 },
      )
    }
    total = encontrados.ids?.length || 0
    ids = (encontrados.ids || []).slice(from, to + 1)
    if (ids.length) {
      const { data, error } = await supabase
        .from('com_recebimentos')
        .select('id, created_at, observacao')
        .eq('empresa_id', me.empresa_id)
        .eq('pedido_id', pedidoId)
        .in('id', ids)
      if (error) {
        return NextResponse.json(
          { error: 'Não foi possível carregar o histórico de recebimentos.' },
          { status: 500 },
        )
      }
      const porId = new Map((data || []).map((evento) => [evento.id, evento]))
      eventosCabeca = ids.flatMap((id) => {
        const evento = porId.get(id)
        return evento ? [evento] : []
      })
    }
  } else {
    const { data: eventos, error: eventosError, count } = await supabase
      .from('com_recebimentos')
      .select('id, created_at, observacao', { count: 'exact' })
      .eq('empresa_id', me.empresa_id)
      .eq('pedido_id', pedidoId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)

    if (eventosError) {
      return NextResponse.json(
        { error: 'Não foi possível carregar o histórico de recebimentos.' },
        { status: 500 },
      )
    }
    eventosCabeca = eventos || []
    ids = eventosCabeca.map((evento) => evento.id)
    total = count || 0
  }

  if (!ids.length) {
    return NextResponse.json({ page, pageSize: PAGE_SIZE, total, eventos: [] })
  }

  const [contagem, leitura, fisicas] = await Promise.all([
    contarItens(supabase, me.empresa_id, ids),
    buscarLinhas(supabase, me.empresa_id, pedidoId, ids),
    buscarLeituras(supabase, me.empresa_id, pedidoId, ids),
  ])
  if (contagem.error || leitura.error || fisicas.error) {
    return NextResponse.json(
      { error: 'Não foi possível carregar os itens do histórico de recebimentos.' },
      { status: 500 },
    )
  }

  const caixaIds = [
    ...new Set(
      [
        ...leitura.linhas.flatMap((linha) => (linha.caixas || []).map((caixaItem) => caixaItem.id || '')),
        ...fisicas.linhas.map((linha) => linha.caixa_id || ''),
      ].filter(Boolean),
    ),
  ]
  const caixasStatus = new Map<string, { codigo: string | null; status: string | null }>()
  if (caixaIds.length) {
    const { data, error } = await supabase
      .from('com_caixas')
      .select('id, codigo, status')
      .eq('empresa_id', me.empresa_id)
      .eq('pedido_id', pedidoId)
      .in('id', caixaIds.slice(0, LOTE_IN))
    if (!error) {
      for (const caixaItem of data || []) {
        caixasStatus.set(caixaItem.id, { codigo: caixaItem.codigo, status: caixaItem.status })
      }
    }
  }

  const leiturasPorItem = new Map<string, LeituraAlocacao[]>()
  for (const leituraFisica of fisicas.linhas) {
    if (!leituraFisica.pedido_item_id || leituraFisica.quantidade_recebida == null) continue
    const liquida = Number(leituraFisica.quantidade_recebida) - Number(leituraFisica.quantidade_revertida || 0)
    if (!(liquida > 0.0000001)) continue
    const chave = `${leituraFisica.recebimento_id}:${leituraFisica.pedido_item_id}`
    const lista = leiturasPorItem.get(chave) || []
    const vinculo = leituraFisica.caixa_id ? caixasStatus.get(leituraFisica.caixa_id) : undefined
    lista.push({
      id: leituraFisica.id,
      caixaId: leituraFisica.caixa_id,
      caixaCodigo: vinculo?.codigo || null,
      caixaStatus: vinculo?.status || null,
      quantidade: liquida,
    })
    leiturasPorItem.set(chave, lista)
  }

  const porEvento = new Map<string, Linha[]>()
  for (const linha of leitura.linhas) {
    const lista = porEvento.get(linha.recebimento_id) || []
    lista.push(linha)
    porEvento.set(linha.recebimento_id, lista)
  }

  const { data: revertidos } = await supabase
    .from('com_recebimento_itens')
    .select('id, quantidade, quantidade_revertida')
    .eq('empresa_id', me.empresa_id)
    .in('recebimento_id', ids)
  const liquidoPorItem = new Map(
    (revertidos || []).map((item) => [item.id, Number(item.quantidade) - Number(item.quantidade_revertida)]),
  )

  const resposta = eventosCabeca.map((evento) => {
    const esperados = contagem.contagem.get(evento.id) || 0
    const carregados = porEvento.get(evento.id) || []
    const itensBrutos = carregados
      .filter((item) => skuCombina(item, sku) && caixaCombina(item.caixas, caixa))
      .sort((a, b) => (a.sku_codigo || '').localeCompare(b.sku_codigo || '', 'pt-BR'))
    const itens = itensBrutos.filter((item) => (liquidoPorItem.get(item.recebimento_item_id) ?? Number(item.quantidade_evento)) > 0.0000001)
    const completo = carregados.length === esperados
    if (!completo) {
      return {
        recebimentoId: evento.id,
        efetivadoEm: evento.created_at,
        usuarioNome: null,
        observacao: evento.observacao,
        caixas: [],
        quantidades: [],
        itens: [],
        indisponivel: true,
      }
    }
    if (!itens.length) return null
    const cabeca = itens[0]
    const quantidades = new Map<string, number>()
    const caixas = new Map<string, string>()
    for (const item of itens) {
      const unidade = item.unidade || '—'
      quantidades.set(unidade, (quantidades.get(unidade) || 0) + Number(liquidoPorItem.get(item.recebimento_item_id) ?? item.quantidade_evento))
      for (const caixa of item.caixas || []) {
        if (caixa.id && caixa.codigo) caixas.set(caixa.id, caixa.codigo)
      }
    }
    return {
      recebimentoId: evento.id,
      efetivadoEm: cabeca.efetivado_em,
      usuarioNome: cabeca.usuario_nome,
      observacao: cabeca.observacao,
      caixas: [...caixas.values()],
      quantidades: [...quantidades.entries()].map(([unidade, quantidade]) => ({ unidade, quantidade })),
      indisponivel: false,
      itens: itens.map((item) => ({
        recebimentoItemId: item.recebimento_item_id,
        pedidoItemId: item.pedido_item_id,
        skuCodigo: item.sku_codigo,
        descricao: item.descricao,
        unidade: item.unidade,
        quantidadePedidoAtual: item.quantidade_pedido_atual,
        quantidadeEvento: liquidoPorItem.get(item.recebimento_item_id) ?? item.quantidade_evento,
        quantidadeAcumulada: item.quantidade_acumulada,
        quantidadePendenteApos: item.quantidade_pendente_apos,
        quantidadeFisica: item.quantidade_fisica,
        divergenciaQuantidade: item.divergencia_quantidade,
        divergenciaPreco: item.divergencia_preco,
        caixas: (item.caixas || []).map((caixaItem) => ({
          id: caixaItem.id || null,
          codigo: caixaItem.codigo || null,
          status: caixaItem.id ? caixasStatus.get(caixaItem.id)?.status || null : null,
        })),
        alocacao: alocacaoDoItem(item, leiturasPorItem, caixa),
        destinos: (item.destinos || []).map((destino) => ({
          local_id: destino.local_id ?? null,
          nome: destino.nome ?? null,
          temporario: destino.temporario ?? null,
          codigo_temporario: destino.codigo_temporario ?? null,
          movimentou: destino.movimentou ?? null,
          quantidade_movimentada: destino.quantidade_movimentada ?? null,
          unidade_estoque: destino.unidade_estoque ?? null,
        })),
      })),
    }
  })

  return NextResponse.json({ page, pageSize: PAGE_SIZE, total, eventos: resposta.filter((evento) => evento != null) })
}
