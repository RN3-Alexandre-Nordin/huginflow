import { NextResponse } from 'next/server'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

const LOTE = 500
const LOTE_IN = 80
const MAX_PAGINAS = 200

type Supabase = Awaited<ReturnType<typeof createClient>>

type Leitura = {
  id: string
  pedido_item_id: string | null
  quantidade: number | string | null
  quantidade_recebida: number | string | null
  local_temporario: string | null
  local_id: string | null
  caixa_id: string | null
  movimento_id: string | null
}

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

function blocos<T>(itens: T[], tamanho: number) {
  const saida: T[][] = []
  for (let i = 0; i < itens.length; i += tamanho) saida.push(itens.slice(i, i + tamanho))
  return saida
}

async function buscarTudo<T>(
  consultar: (offset: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const linhas: T[] = []
  let offset = 0
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
    const { data, error } = await consultar(offset)
    if (error) return { error, linhas: [] as T[] }
    const lote = data || []
    linhas.push(...lote)
    if (lote.length < LOTE) return { error: null, linhas }
    offset += LOTE
  }
  return { error: { message: 'limite' }, linhas: [] as T[] }
}

async function buscarPorIds<T extends { id: string }>(
  supabase: Supabase,
  tabela: 'est_movimentos' | 'cad_locais_estoque' | 'com_caixas' | 'cad_skus',
  empresaId: string,
  ids: string[],
  colunas: string,
) {
  const linhas: T[] = []
  for (const loteIds of blocos(ids, LOTE_IN)) {
    const pagina = await buscarTudo<T>(async (offset) => {
      const resultado = await supabase
        .from(tabela)
        .select(colunas)
        .eq('empresa_id', empresaId)
        .in('id', loteIds)
        .order('id', { ascending: true })
        .range(offset, offset + LOTE - 1)
      return { data: (resultado.data || null) as T[] | null, error: resultado.error }
    })
    if (pagina.error) return { error: pagina.error, linhas: [] as T[] }
    linhas.push(...pagina.linhas)
  }
  return { error: null, linhas }
}

/** Detalhe operacional de um recebimento. Falha aqui não altera a posição comercial. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; recebimentoId: string }> },
) {
  const acesso = await autorizar()
  if ('error' in acesso && acesso.error) return acesso.error
  const me = acesso.me!
  const { id: pedidoId, recebimentoId } = await context.params
  const supabase = await createClient()

  const { data: recebimento, error: recebimentoError } = await supabase
    .from('com_recebimentos')
    .select('id, observacao')
    .eq('id', recebimentoId)
    .eq('pedido_id', pedidoId)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()

  if (recebimentoError || !recebimento) {
    return NextResponse.json(
      { error: 'Não foi possível carregar o detalhe deste recebimento.' },
      { status: recebimentoError ? 500 : 404 },
    )
  }

  const leiturasPagina = await buscarTudo<Leitura>((offset) =>
    supabase
      .from('com_importado_leituras')
      .select('id, pedido_item_id, quantidade, quantidade_recebida, local_temporario, local_id, caixa_id, movimento_id')
      .eq('empresa_id', me.empresa_id)
      .eq('pedido_id', pedidoId)
      .eq('recebimento_id', recebimentoId)
      .not('quantidade_recebida', 'is', null)
      .order('id', { ascending: true })
      .range(offset, offset + LOTE - 1),
  )

  if (leiturasPagina.error) {
    return NextResponse.json(
      { error: 'Não foi possível carregar as leituras deste recebimento.', observacao: recebimento.observacao },
      { status: 500 },
    )
  }

  const linhas = leiturasPagina.linhas
  const movimentoIds = [...new Set(linhas.map((linha) => linha.movimento_id).filter(Boolean))] as string[]
  const localIds = [...new Set(linhas.map((linha) => linha.local_id).filter(Boolean))] as string[]
  const caixaIds = [...new Set(linhas.map((linha) => linha.caixa_id).filter(Boolean))] as string[]

  const efetivacoes = await buscarTudo<{ id: string; fechamento_id: string | null; caixa_id: string }>((offset) =>
    supabase
      .from('com_caixa_efetivacoes')
      .select('id, fechamento_id, caixa_id')
      .eq('empresa_id', me.empresa_id)
      .eq('recebimento_id', recebimentoId)
      .order('id', { ascending: true })
      .range(offset, offset + LOTE - 1),
  )

  const fechamentoIds = [
    ...new Set((efetivacoes.linhas || []).map((linha) => linha.fechamento_id).filter(Boolean)),
  ] as string[]

  const [movimentos, locais, caixas, fechamentos] = await Promise.all([
    movimentoIds.length
      ? buscarPorIds<{ id: string; quantidade: number | string; tipo: string; sku_id: string | null }>(
          supabase,
          'est_movimentos',
          me.empresa_id,
          movimentoIds,
          'id, quantidade, tipo, sku_id',
        )
      : Promise.resolve({ linhas: [], error: null }),
    localIds.length
      ? buscarPorIds<{ id: string; nome: string | null }>(
          supabase,
          'cad_locais_estoque',
          me.empresa_id,
          localIds,
          'id, nome',
        )
      : Promise.resolve({ linhas: [], error: null }),
    caixaIds.length
      ? buscarPorIds<{ id: string; codigo: string | null }>(supabase, 'com_caixas', me.empresa_id, caixaIds, 'id, codigo')
      : Promise.resolve({ linhas: [], error: null }),
    fechamentoIds.length && !efetivacoes.error
      ? (async () => {
          const linhas: Array<{
            id: string
            caixa_id: string
            pedido_id: string
            status: string
            decisao: string | null
          }> = []
          for (const loteIds of blocos(fechamentoIds, LOTE_IN)) {
            const pagina = await buscarTudo<(typeof linhas)[number]>((offset) =>
              supabase
                .from('com_caixa_fechamentos')
                .select('id, caixa_id, pedido_id, status, decisao')
                .eq('empresa_id', me.empresa_id)
                .eq('pedido_id', pedidoId)
                .in('id', loteIds)
                .order('id', { ascending: true })
                .range(offset, offset + LOTE - 1),
            )
            if (pagina.error) return { linhas: [], error: pagina.error }
            linhas.push(...pagina.linhas)
          }
          return { linhas, error: null }
        })()
      : Promise.resolve({
          linhas: [] as Array<{
            id: string
            caixa_id: string
            pedido_id: string
            status: string
            decisao: string | null
          }>,
          error: efetivacoes.error,
        }),
  ])

  const aprovados = (fechamentos.linhas || []).filter(
    (fechamento) =>
      fechamento.status === 'aprovada' &&
      (fechamento.decisao === 'aprovada' || fechamento.decisao === 'sem_divergencia'),
  )
  const itensDivergencia = aprovados.length
    ? await buscarTudo<{
        id: string
        fechamento_id: string
        tipo: string
        diferenca: number | string | null
        descricao_informada: string | null
        codigo_lido: string | null
      }>((offset) =>
        supabase
          .from('com_caixa_fechamento_itens')
          .select('id, fechamento_id, tipo, diferenca, descricao_informada, codigo_lido')
          .eq('empresa_id', me.empresa_id)
          .in(
            'fechamento_id',
            aprovados.map((fechamento) => fechamento.id),
          )
          .order('id', { ascending: true })
          .range(offset, offset + LOTE - 1),
      )
    : { linhas: [], error: null }

  const skuIds = [...new Set((movimentos.linhas || []).map((movimento) => movimento.sku_id).filter(Boolean))] as string[]
  const skus = skuIds.length
    ? await buscarPorIds<{ id: string; unidade_estoque: string | null }>(
        supabase,
        'cad_skus',
        me.empresa_id,
        skuIds,
        'id, unidade_estoque',
      )
    : { linhas: [], error: null }

  const unidadePorSku = new Map((skus.linhas || []).map((sku) => [sku.id, sku.unidade_estoque]))
  const movimentoPorId = new Map((movimentos.linhas || []).map((movimento) => [movimento.id, movimento]))
  const localPorId = new Map((locais.linhas || []).map((local) => [local.id, local.nome]))
  const caixaPorId = new Map((caixas.linhas || []).map((caixa) => [caixa.id, caixa.codigo]))
  const caixaCodigoPorFechamento = new Map<string, string | null>()
  for (const efetivacao of efetivacoes.linhas || []) {
    if (!efetivacao.fechamento_id) continue
    const codigo = caixaPorId.get(efetivacao.caixa_id)
    if (!caixaCodigoPorFechamento.has(efetivacao.fechamento_id)) {
      caixaCodigoPorFechamento.set(efetivacao.fechamento_id, codigo || null)
    }
  }

  const divergenciasIndisponiveis = Boolean(
    efetivacoes.error ||
      fechamentos.error ||
      itensDivergencia.error ||
      fechamentoIds.some((id) => !(fechamentos.linhas || []).some((fechamento) => fechamento.id === id)),
  )

  return NextResponse.json({
    observacao: recebimento.observacao,
    leiturasErro: null,
    movimentosIndisponiveis: Boolean(movimentos.error),
    locaisIndisponiveis: Boolean(locais.error),
    caixasIndisponiveis: Boolean(caixas.error),
    divergenciasIndisponiveis,
    leituras: linhas.map((linha) => {
      const movimentoId = linha.movimento_id
      const localId = linha.local_id
      const caixaId = linha.caixa_id
      const movimento = movimentoId ? movimentoPorId.get(movimentoId) : undefined
      const movimentoSituacao = !movimentoId
        ? 'ausente'
        : movimentos.error || !movimento
          ? 'indisponivel'
          : 'disponivel'
      return {
        id: linha.id,
        pedidoItemId: linha.pedido_item_id,
        quantidadeFisica: linha.quantidade,
        quantidadeRecebida: linha.quantidade_recebida,
        temporario: linha.local_temporario != null,
        codigoTemporario: linha.local_temporario,
        localNome: localId && !locais.error ? localPorId.get(localId) || null : null,
        localIndisponivel: localId != null && (Boolean(locais.error) || !localPorId.has(localId)),
        caixaCodigo: caixaId && !caixas.error ? caixaPorId.get(caixaId) || null : null,
        caixaIndisponivel: caixaId != null && (Boolean(caixas.error) || !caixaPorId.has(caixaId)),
        movimentoSituacao,
        movimento:
          movimentoSituacao === 'disponivel' && movimento
            ? {
                id: movimento.id,
                tipo: movimento.tipo,
                quantidade: movimento.quantidade,
                unidadeEstoque: movimento.sku_id ? unidadePorSku.get(movimento.sku_id) || null : null,
              }
            : null,
      }
    }),
    divergencias: divergenciasIndisponiveis
      ? []
      : aprovados.flatMap((fechamento) =>
          (itensDivergencia.linhas || [])
            .filter((item) => item.fechamento_id === fechamento.id)
            .map((item) => ({
              caixaCodigo: caixaCodigoPorFechamento.get(fechamento.id) || null,
              tipo: item.tipo,
              diferenca: item.diferenca,
              descricao: item.descricao_informada,
              codigoLido: item.codigo_lido,
            })),
        ),
  })
}
