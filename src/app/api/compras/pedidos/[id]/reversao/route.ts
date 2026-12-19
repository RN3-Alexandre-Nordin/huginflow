import { NextResponse } from 'next/server'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { type PlanoReversao, type TipoReversao } from '@/lib/compras/reversao-recebimento'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TIPOS = new Set<TipoReversao>(['sku', 'caixa', 'pedido'])

async function acesso(exigirReversao: boolean) {
  const me = await getMyProfile()
  if (!me?.empresa_id) return { error: NextResponse.json({ error: 'Sessão sem empresa.' }, { status: 401 }) }
  if (!(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: NextResponse.json({ error: 'Addon Compras não está ativo nesta empresa.' }, { status: 403 }) }
  }
  const ver = me.role_global === 'superadmin' || hasPermission(me, 'compras_pedidos', 'view')
  if (!ver) return { error: NextResponse.json({ error: 'Sem permissão para ver pedidos.' }, { status: 403 }) }
  const reverter =
    me.role_global === 'superadmin' ||
    hasPermission(me, 'compras_conferencia', 'delete') ||
    hasPermission(me, 'compras_conferencia', 'edit')
  if (exigirReversao && !reverter) {
    return { error: NextResponse.json({ error: 'Sem permissão para reversão de recebimento.' }, { status: 403 }) }
  }
  return { me }
}

async function enriquecer(empresaId: string, plano: PlanoReversao): Promise<PlanoReversao> {
  const supabase = await createClient()
  const linhas = plano.linhas || []
  const skuIds = [...new Set(linhas.map((linha) => linha.sku_id).filter((id): id is string => !!id))]
  const localIds = [...new Set(linhas.map((linha) => linha.local_id).filter((id): id is string => !!id))]
  const caixaIds = [...new Set(linhas.map((linha) => linha.caixa_id).filter((id): id is string => !!id))]
  const [skus, locais, caixas] = await Promise.all([
    skuIds.length
      ? supabase.from('cad_skus').select('id, codigo, descricao, nome').eq('empresa_id', empresaId).in('id', skuIds)
      : Promise.resolve({ data: [] as Array<{ id: string; codigo: string | null; descricao: string | null; nome: string | null }> }),
    localIds.length
      ? supabase.from('cad_locais_estoque').select('id, nome').eq('empresa_id', empresaId).in('id', localIds)
      : Promise.resolve({ data: [] as Array<{ id: string; nome: string | null }> }),
    caixaIds.length
      ? supabase.from('com_caixas').select('id, codigo').eq('empresa_id', empresaId).in('id', caixaIds)
      : Promise.resolve({ data: [] as Array<{ id: string; codigo: string | null }> }),
  ])
  const skuMap = new Map((skus.data || []).map((sku) => [sku.id, sku]))
  const localMap = new Map((locais.data || []).map((local) => [local.id, local.nome]))
  const caixaMap = new Map((caixas.data || []).map((caixa) => [caixa.id, caixa.codigo]))
  return {
    ...plano,
    linhas: linhas.map((linha) => {
      const sku = linha.sku_id ? skuMap.get(linha.sku_id) : undefined
      return {
        ...linha,
        sku_codigo: sku?.codigo || linha.sku_codigo || null,
        sku_descricao: sku?.descricao || sku?.nome || linha.sku_descricao || null,
        local_nome: (linha.local_id ? localMap.get(linha.local_id) : null) || linha.local_nome || null,
        caixa_codigo: (linha.caixa_id ? caixaMap.get(linha.caixa_id) : null) || linha.caixa_codigo || null,
      }
    }),
  }
}

function corpoValido(corpo: {
  tipo?: string
  recebimentoItemId?: string | null
  caixaId?: string | null
  quantidade?: number | null
  leituraIds?: string[] | null
}) {
  if (!corpo.tipo || !TIPOS.has(corpo.tipo as TipoReversao)) return 'Tipo de reversão inválido.'
  if (corpo.tipo === 'sku' && (!corpo.recebimentoItemId || !UUID.test(corpo.recebimentoItemId))) {
    return 'Informe o recebimento a reverter.'
  }
  if (corpo.tipo === 'caixa' && (!corpo.caixaId || !UUID.test(corpo.caixaId))) {
    return 'Informe a caixa a reverter.'
  }
  if (corpo.tipo !== 'sku' && corpo.quantidade != null) return 'A reversão de caixa ou de pedido é integral.'
  if (corpo.quantidade != null && (!Number.isFinite(corpo.quantidade) || corpo.quantidade <= 0)) {
    return 'A quantidade a reverter deve ser maior que zero.'
  }
  if (corpo.recebimentoItemId && !UUID.test(corpo.recebimentoItemId)) return 'Recebimento inválido.'
  if (corpo.caixaId && !UUID.test(corpo.caixaId)) return 'Caixa inválida.'
  if ((corpo.leituraIds || []).some((id) => !UUID.test(id))) return 'Leitura inválida.'
  return null
}

async function simular(
  pedidoId: string,
  tipo: TipoReversao,
  recebimentoItemId: string | null,
  caixaId: string | null,
  quantidade: number | null,
  leituraIds: string[] | null,
) {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('com_simular_reversao_recebimento', {
    p_tipo: tipo,
    p_pedido_id: pedidoId,
    p_recebimento_item_id: recebimentoItemId,
    p_caixa_id: caixaId,
    p_quantidade: quantidade,
    p_leitura_ids: leituraIds && leituraIds.length ? leituraIds : null,
  })
  return { data: (data || null) as PlanoReversao | null, error }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await acesso(true)
  if (gate.error || !gate.me) return gate.error
  const { id: pedidoId } = await context.params
  if (!UUID.test(pedidoId)) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 })
  const url = new URL(request.url)
  const corpo = (await request.json().catch(() => null)) as {
    tipo?: string
    recebimentoItemId?: string | null
    caixaId?: string | null
    quantidade?: number | null
    leituraIds?: string[] | null
    solicitacaoId?: string
    motivo?: string
    assinatura?: string
  } | null
  if (!corpo) return NextResponse.json({ error: 'Solicitação inválida.' }, { status: 400 })
  const invalido = corpoValido(corpo)
  if (invalido) return NextResponse.json({ error: invalido }, { status: 400 })
  const tipo = corpo.tipo as TipoReversao
  const recebimentoItemId = tipo === 'sku' ? corpo.recebimentoItemId || null : null
  const caixaId = tipo === 'sku' || tipo === 'caixa' ? corpo.caixaId || null : null
  const quantidade = tipo === 'sku' && corpo.quantidade != null ? Number(corpo.quantidade) : null
  const leituraIds = tipo === 'sku' ? corpo.leituraIds || null : null

  if (url.searchParams.get('acao') === 'simular') {
    const { data, error } = await simular(pedidoId, tipo, recebimentoItemId, caixaId, quantidade, leituraIds)
    if (error) return NextResponse.json({ error: error.message }, { status: 409 })
    const plano = await enriquecer(gate.me.empresa_id, data || {})
    return NextResponse.json({ plano, assinatura: plano.assinatura || '' })
  }

  if (!corpo.solicitacaoId || !UUID.test(corpo.solicitacaoId)) {
    return NextResponse.json({ error: 'Informe o identificador da solicitação.' }, { status: 400 })
  }
  if (!corpo.motivo?.trim()) {
    return NextResponse.json({ error: 'Informe o motivo da reversão de recebimento.' }, { status: 400 })
  }
  const previa = await simular(pedidoId, tipo, recebimentoItemId, caixaId, quantidade, leituraIds)
  if (previa.error) return NextResponse.json({ error: previa.error.message }, { status: 409 })
  const planoAtual = await enriquecer(gate.me.empresa_id, previa.data || {})
  if (corpo.assinatura && corpo.assinatura !== (planoAtual.assinatura || '')) {
    return NextResponse.json(
      {
        error: 'Os dados mudaram desde a simulação. Confira o novo impacto antes de confirmar.',
        codigo: 'impacto_alterado',
        plano: planoAtual,
        assinatura: planoAtual.assinatura || '',
      },
      { status: 409 },
    )
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('com_reverter_recebimento', {
    p_tipo: tipo,
    p_pedido_id: pedidoId,
    p_solicitacao_id: corpo.solicitacaoId,
    p_motivo: corpo.motivo.trim(),
    p_recebimento_item_id: recebimentoItemId,
    p_caixa_id: caixaId,
    p_quantidade: quantidade,
    p_leitura_ids: leituraIds && leituraIds.length ? leituraIds : null,
    p_assinatura: corpo.assinatura || null,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 409 })
  return NextResponse.json({ resultado: data })
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await acesso(false)
  if (gate.error || !gate.me) return gate.error
  const { id: pedidoId } = await context.params
  if (!UUID.test(pedidoId)) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 })
  const supabase = await createClient()
  const { data: pedido } = await supabase
    .from('com_pedidos')
    .select('id')
    .eq('id', pedidoId)
    .eq('empresa_id', gate.me.empresa_id)
    .maybeSingle()
  if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado nesta empresa.' }, { status: 404 })

  const { data: reversoes, error } = await supabase
    .from('com_recebimento_reversoes')
    .select('id, created_at, tipo, motivo, caixa_id, operador_usuario_id, status_anterior, status_posterior')
    .eq('empresa_id', gate.me.empresa_id)
    .eq('pedido_id', pedidoId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) return NextResponse.json({ error: 'Não foi possível consultar o histórico de reversões.' }, { status: 500 })
  const ids = (reversoes || []).map((item) => item.id)
  if (!ids.length) return NextResponse.json({ reversoes: [] })

  const { data: itens, error: itensError } = await supabase
    .from('com_recebimento_reversao_itens')
    .select(
      'reversao_id, recebimento_item_id, pedido_item_id, caixa_id, quantidade_comercial, quantidade_estoque, unidade_estoque, local_id, movimento_original_id, movimento_compensatorio_id, cenario',
    )
    .eq('empresa_id', gate.me.empresa_id)
    .in('reversao_id', ids)
  if (itensError) return NextResponse.json({ error: 'Não foi possível consultar os itens revertidos.' }, { status: 500 })

  const pedidoItemIds = [...new Set((itens || []).map((item) => item.pedido_item_id))]
  const caixaIds = [...new Set((itens || []).map((item) => item.caixa_id).filter((id): id is string => !!id))]
  const localIds = [...new Set((itens || []).map((item) => item.local_id).filter((id): id is string => !!id))]
  const operadores = [...new Set((reversoes || []).map((item) => item.operador_usuario_id).filter((id): id is string => !!id))]
  const [skus, caixas, locais, usuarios, recebidos] = await Promise.all([
    pedidoItemIds.length
      ? supabase
          .from('com_pedido_itens')
          .select('id, unidade, sku:cad_skus!sku_id(codigo, descricao, nome)')
          .eq('empresa_id', gate.me.empresa_id)
          .in('id', pedidoItemIds)
      : Promise.resolve({ data: [] }),
    caixaIds.length
      ? supabase.from('com_caixas').select('id, codigo').eq('empresa_id', gate.me.empresa_id).in('id', caixaIds)
      : Promise.resolve({ data: [] }),
    localIds.length
      ? supabase.from('cad_locais_estoque').select('id, nome').eq('empresa_id', gate.me.empresa_id).in('id', localIds)
      : Promise.resolve({ data: [] }),
    operadores.length
      ? supabase.from('usuarios').select('id, nome_completo').eq('empresa_id', gate.me.empresa_id).in('id', operadores)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase
          .from('com_recebimento_itens')
          .select('id, quantidade, quantidade_revertida')
          .eq('empresa_id', gate.me.empresa_id)
          .in(
            'id',
            [...new Set((itens || []).map((item) => item.recebimento_item_id))],
          )
      : Promise.resolve({ data: [] }),
  ])
  const skuMap = new Map(
    ((skus.data || []) as Array<{ id: string; unidade: string | null; sku: { codigo?: string; descricao?: string; nome?: string } | { codigo?: string; descricao?: string; nome?: string }[] | null }>).map(
      (item) => [item.id, item],
    ),
  )
  const caixaMap = new Map(((caixas.data || []) as Array<{ id: string; codigo: string | null }>).map((item) => [item.id, item.codigo]))
  const localMap = new Map(((locais.data || []) as Array<{ id: string; nome: string | null }>).map((item) => [item.id, item.nome]))
  const usuarioMap = new Map(
    ((usuarios.data || []) as Array<{ id: string; nome_completo: string | null }>).map((item) => [item.id, item.nome_completo]),
  )
  const recebidoMap = new Map(
    ((recebidos.data || []) as Array<{ id: string; quantidade: number; quantidade_revertida: number }>).map((item) => [item.id, item]),
  )

  return NextResponse.json({
    reversoes: (reversoes || []).map((reversao) => ({
      id: reversao.id,
      em: reversao.created_at,
      tipo: reversao.tipo,
      motivo: reversao.motivo,
      operador: reversao.operador_usuario_id ? usuarioMap.get(reversao.operador_usuario_id) || null : null,
      statusAnterior: reversao.status_anterior,
      statusPosterior: reversao.status_posterior,
      itens: (itens || [])
        .filter((item) => item.reversao_id === reversao.id)
        .map((item) => {
          const pedidoItem = skuMap.get(item.pedido_item_id)
          const sku = Array.isArray(pedidoItem?.sku) ? pedidoItem?.sku[0] : pedidoItem?.sku
          const original = recebidoMap.get(item.recebimento_item_id)
          const recebido = original ? Number(original.quantidade) : null
          const liquida = original ? Number(original.quantidade) - Number(original.quantidade_revertida) : null
          return {
            sku: sku?.codigo || null,
            descricao: sku?.descricao || sku?.nome || null,
            caixa: item.caixa_id ? caixaMap.get(item.caixa_id) || null : null,
            quantidadeRecebida: recebido,
            quantidadeRevertida: Number(item.quantidade_comercial),
            quantidadeLiquida: liquida,
            unidade: pedidoItem?.unidade || null,
            quantidadeEstoque: item.quantidade_estoque,
            unidadeEstoque: item.unidade_estoque,
            local: item.local_id ? localMap.get(item.local_id) || null : null,
            movimentoOriginalId: item.movimento_original_id,
            movimentoCompensatorioId: item.movimento_compensatorio_id,
            cenario: item.cenario,
          }
        }),
    })),
  })
}
