import { NextResponse } from 'next/server'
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

  const ids = (eventos || []).map((evento) => evento.id)
  if (!ids.length) {
    return NextResponse.json({ page, pageSize: PAGE_SIZE, total: count || 0, eventos: [] })
  }

  const [contagem, leitura] = await Promise.all([
    contarItens(supabase, me.empresa_id, ids),
    buscarLinhas(supabase, me.empresa_id, pedidoId, ids),
  ])
  if (contagem.error || leitura.error) {
    return NextResponse.json(
      { error: 'Não foi possível carregar os itens do histórico de recebimentos.' },
      { status: 500 },
    )
  }

  const porEvento = new Map<string, Linha[]>()
  for (const linha of leitura.linhas) {
    const lista = porEvento.get(linha.recebimento_id) || []
    lista.push(linha)
    porEvento.set(linha.recebimento_id, lista)
  }

  const resposta = (eventos || []).map((evento) => {
    const esperados = contagem.contagem.get(evento.id) || 0
    const itens = (porEvento.get(evento.id) || []).sort((a, b) =>
      (a.sku_codigo || '').localeCompare(b.sku_codigo || '', 'pt-BR'),
    )
    const completo = itens.length === esperados
    if (!completo || !itens.length) {
      return {
        recebimentoId: evento.id,
        efetivadoEm: evento.created_at,
        usuarioNome: null,
        observacao: evento.observacao,
        caixas: [],
        quantidades: [],
        itens: [],
        indisponivel: !completo,
      }
    }
    const cabeca = itens[0]
    const quantidades = new Map<string, number>()
    const caixas = new Map<string, string>()
    for (const item of itens) {
      const unidade = item.unidade || '—'
      quantidades.set(unidade, (quantidades.get(unidade) || 0) + Number(item.quantidade_evento))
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
        quantidadeEvento: item.quantidade_evento,
        quantidadeAcumulada: item.quantidade_acumulada,
        quantidadePendenteApos: item.quantidade_pendente_apos,
        quantidadeFisica: item.quantidade_fisica,
        divergenciaQuantidade: item.divergencia_quantidade,
        divergenciaPreco: item.divergencia_preco,
        caixas: (item.caixas || []).map((caixa) => caixa.codigo).filter(Boolean),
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

  return NextResponse.json({ page, pageSize: PAGE_SIZE, total: count || 0, eventos: resposta })
}
