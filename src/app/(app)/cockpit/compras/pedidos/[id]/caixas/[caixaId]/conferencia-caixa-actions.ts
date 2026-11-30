'use server'

import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { normalizarCodigoEtiqueta, resolverCodigosEtiqueta } from '@/lib/compras/codigo-etiqueta.mjs'
import { itemIntegralmenteConferido, quantidadeLeituraValida } from '@/lib/compras/conferencia-caixa-importada.mjs'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

function marcar(inicio: number) {
  return Math.round(performance.now() - inicio)
}

function logFluxo(fluxo: string, tempos: Record<string, number>, consultas: number) {
  console.info(JSON.stringify({ fluxo, consultas, ...tempos }))
}

async function gate() {
  const inicio = performance.now()
  const me = await getMyProfile()
  const perfilMs = marcar(inicio)
  if (!me?.empresa_id) return { error: 'Sessão sem empresa.' as const, me: null, supabase: null, perfilMs, addonMs: 0 }
  const isSuper = me.role_global === 'superadmin'
  const addonInicio = performance.now()
  if (!isSuper && !(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: 'Addon Compras não está ativo nesta empresa.' as const, me: null, supabase: null, perfilMs, addonMs: marcar(addonInicio) }
  }
  const addonMs = isSuper ? 0 : marcar(addonInicio)
  const pode =
    isSuper ||
    hasPermission(me, 'compras_conferencia', 'create') ||
    hasPermission(me, 'compras_conferencia', 'edit')
  if (!pode) return { error: 'Sem permissão para conferir recebimento.' as const, me: null, supabase: null, perfilMs, addonMs }
  const supabase = await createClient()
  return { error: null, me, supabase, perfilMs, addonMs }
}

async function caixaAberta(supabase: Awaited<ReturnType<typeof createClient>>, empresaId: string, pedidoId: string, caixaId: string) {
  const { data: caixa } = await supabase
    .from('com_caixas')
    .select('id, status, pedido_id, empresa_id, pedido:com_pedidos!pedido_id(id, status, fornecedor_id, empresa_id)')
    .eq('id', caixaId)
    .eq('pedido_id', pedidoId)
    .eq('empresa_id', empresaId)
    .maybeSingle()
  const pedidoBruto = caixa && (Array.isArray(caixa.pedido) ? caixa.pedido[0] : caixa.pedido)
  if (!caixa || caixa.pedido_id !== pedidoId || caixa.empresa_id !== empresaId || !pedidoBruto || pedidoBruto.empresa_id !== empresaId) {
    return { error: 'A caixa não pertence a este pedido nesta empresa.' as const, caixa: null, pedido: null }
  }
  if (caixa.status !== 'aberta') return { error: 'Esta caixa não está aberta para conferência.' as const, caixa: null, pedido: null }
  if (!['aprovado', 'recebido_parcial'].includes(pedidoBruto.status)) {
    return { error: 'Este pedido não está para conferência.' as const, caixa: null, pedido: null }
  }
  if (!pedidoBruto.fornecedor_id) return { error: 'O pedido não tem fornecedor.' as const, caixa: null, pedido: null }
  return { error: null, caixa, pedido: pedidoBruto }
}

type LinhaView = {
  pedido_item_id: string
  sku_id: string
  codigo_sku: string
  descricao: string
  descricao_fornecedor: string
  unidade: string
  quantidade_prevista: number | null
  quantidade_conferida: number
  local_padrao: string | null
  caixa_id: string
}

function deduplicar(linhas: LinhaView[]) {
  const mapa = new Map<string, LinhaView>()
  for (const linha of linhas) {
    if (!mapa.has(linha.pedido_item_id)) mapa.set(linha.pedido_item_id, linha)
  }
  return [...mapa.values()]
}

function respostaLinha(linha: LinhaView, origem: 'alternativo' | 'ocr' | 'sku' | 'manual', status: 'unico' | 'integral') {
  return {
    ok: true as const,
    status,
    origem,
    pedidoItemId: linha.pedido_item_id,
    skuId: linha.sku_id,
    codigo: linha.codigo_sku,
    descricaoOficial: linha.descricao || '',
    descricaoFornecedor: linha.descricao_fornecedor || '',
    unidade: linha.unidade || '',
    quantidadePrevista: linha.quantidade_prevista == null ? null : Number(linha.quantidade_prevista),
    quantidadeConferida: Number(linha.quantidade_conferida || 0),
    localPadrao: linha.local_padrao || '',
  }
}

function mensagemIdentificacao(message: string | undefined) {
  const texto = String(message || '').replace(/^PGRST\d+:\s*/i, '').split('\n')[0].trim()
  if (!texto || texto.length > 220) return 'Não foi possível identificar o item.'
  if (/relation |syntax error|duplicate key|SQLSTATE|stack|permission denied|pg_|column |operator does not|invalid input/i.test(texto)) {
    return 'Não foi possível identificar o item.'
  }
  return texto
}

function classificar(linhas: LinhaView[], origem: 'alternativo' | 'ocr' | 'sku' | 'manual') {
  const skus = [...new Set(linhas.map((linha) => linha.sku_id))]
  if (skus.length > 1) return { error: 'O código corresponde a mais de um SKU deste fornecedor.' as const }
  const itens = [...new Set(linhas.map((linha) => linha.pedido_item_id))]
  if (itens.length > 1) return { error: 'O código corresponde a mais de um item desta caixa.' as const }
  const linha = linhas[0]
  const status = itemIntegralmenteConferido(linha.quantidade_prevista, linha.quantidade_conferida) ? 'integral' as const : 'unico' as const
  return respostaLinha(linha, origem, status)
}

export async function identificarItemCaixa(input: { pedidoId: string; caixaId: string; codigo: string }) {
  const total = performance.now()
  const acesso = await gate()
  if (acesso.error || !acesso.me || !acesso.supabase) return { error: acesso.error || 'Sem permissão.' }
  const codigo = String(input.codigo ?? '').trim()
  const norm = normalizarCodigoEtiqueta(codigo)
  if (!norm) return { error: 'Informe o código do item.' }
  const contextoInicio = performance.now()
  const contexto = await caixaAberta(acesso.supabase, acesso.me.empresa_id, input.pedidoId, input.caixaId)
  const contextoMs = marcar(contextoInicio)
  if (contexto.error || !contexto.pedido) return { error: contexto.error || 'Caixa indisponível.' }

  const viewInicio = performance.now()
  const busca = await acesso.supabase.rpc('com_identificar_codigo_caixa', {
    p_pedido_id: input.pedidoId,
    p_caixa_id: input.caixaId,
    p_codigo: codigo,
  })
  const viewMs = marcar(viewInicio)
  logFluxo('identificar_caixa', {
    perfil_ms: acesso.perfilMs,
    addon_ms: acesso.addonMs,
    contexto_ms: contextoMs,
    view_ms: viewMs,
    total_ms: marcar(total),
  }, 2)
  if (busca.error) return { error: mensagemIdentificacao(busca.error.message) }
  const decisao = busca.data as {
    status?: string
    mensagem?: string
    origem?: 'alternativo' | 'sku'
    pedido_item_id?: string
    sku_id?: string
    codigo_sku?: string
    descricao?: string
    descricao_fornecedor?: string
    unidade?: string
    quantidade_prevista?: number | null
    quantidade_conferida?: number
    local_padrao?: string | null
  } | null
  if (!decisao?.status) return { error: 'Não foi possível identificar o item.' }
  if (decisao.status === 'desconhecido') return { ok: true as const, status: 'desconhecido' as const, codigo }
  if (decisao.status !== 'unico' && decisao.status !== 'integral') {
    return { error: decisao.mensagem || 'Não foi possível identificar o item.' }
  }
  if (!decisao.pedido_item_id || !decisao.sku_id || !decisao.origem) {
    return { error: 'Não foi possível identificar o item.' }
  }
  return respostaLinha({
    pedido_item_id: decisao.pedido_item_id,
    sku_id: decisao.sku_id,
    codigo_sku: decisao.codigo_sku || '',
    descricao: decisao.descricao || '',
    descricao_fornecedor: decisao.descricao_fornecedor || '',
    unidade: decisao.unidade || '',
    quantidade_prevista: decisao.quantidade_prevista ?? null,
    quantidade_conferida: Number(decisao.quantidade_conferida || 0),
    local_padrao: decisao.local_padrao || null,
    caixa_id: input.caixaId,
  }, decisao.origem, decisao.status)
}

export async function identificarFotoCaixa(input: { pedidoId: string; caixaId: string; codigos: string[] }) {
  const acesso = await gate()
  if (acesso.error || !acesso.me || !acesso.supabase) return { error: acesso.error || 'Sem permissão.' }
  const contexto = await caixaAberta(acesso.supabase, acesso.me.empresa_id, input.pedidoId, input.caixaId)
  if (contexto.error || !contexto.pedido) return { error: contexto.error || 'Caixa indisponível.' }
  const { data: linhas, error } = await acesso.supabase
    .from('com_vw_conferencia_caixa')
    .select('pedido_item_id, sku_id, codigo_sku, codigo_barras, descricao, descricao_fornecedor, unidade, quantidade_prevista, quantidade_conferida, local_padrao, codigo_parceiro')
    .eq('empresa_id', acesso.me.empresa_id)
    .eq('pedido_id', input.pedidoId)
    .eq('caixa_id', input.caixaId)
  if (error) return { error: 'Não foi possível identificar o item.' }
  const daCaixa = deduplicar((linhas || []) as Array<LinhaView & { codigo_parceiro: string | null; codigo_barras: string | null }>) as Array<LinhaView & { codigo_parceiro: string | null; codigo_barras: string | null }>
  const skus = [...new Map(daCaixa.map((linha) => [linha.sku_id, { id: linha.sku_id, codigo: linha.codigo_sku, codigo_barras: linha.codigo_barras, nome: linha.descricao }])).values()]
  const deparas = daCaixa
    .filter((linha) => linha.codigo_parceiro)
    .map((linha) => ({ sku_id: linha.sku_id, codigo_parceiro: linha.codigo_parceiro as string }))
  const resultado = resolverCodigosEtiqueta({
    codigos: input.codigos || [],
    skus,
    deparas,
    itens: daCaixa.map((item) => ({ id: item.pedido_item_id, sku_id: item.sku_id, descricao: item.descricao, saldo: null })),
    porOcr: true,
  })
  if (resultado.status === 'ambiguo') return { error: 'A identificação do código é ambígua.' }
  if (resultado.status === 'fora_do_pedido') return { error: 'O SKU não pertence a esta caixa.' }
  if (resultado.status !== 'unico' || !('pedido_item_id' in resultado) || !resultado.pedido_item_id) {
    return { ok: true as const, status: 'nenhum' as const }
  }
  const pedidoItemId = resultado.pedido_item_id
  const item = daCaixa.find((linha) => linha.pedido_item_id === pedidoItemId)
  if (!item) return { error: 'O SKU não pertence a esta caixa.' }
  const classificado = classificar([item], 'ocr')
  if ('error' in classificado) return classificado
  return { ...classificado, codigosOcr: (input.codigos || []).map((codigo) => String(codigo).trim()).filter(Boolean) }
}

export async function selecionarItemCaixa(input: { pedidoId: string; caixaId: string; pedidoItemId: string }) {
  const acesso = await gate()
  if (acesso.error || !acesso.me || !acesso.supabase) return { error: acesso.error || 'Sem permissão.' }
  const contexto = await caixaAberta(acesso.supabase, acesso.me.empresa_id, input.pedidoId, input.caixaId)
  if (contexto.error) return { error: contexto.error || 'Caixa indisponível.' }
  const { data: linhas, error } = await acesso.supabase
    .from('com_vw_conferencia_caixa')
    .select('pedido_item_id, sku_id, codigo_sku, descricao, descricao_fornecedor, unidade, quantidade_prevista, quantidade_conferida, local_padrao, caixa_id')
    .eq('empresa_id', acesso.me.empresa_id)
    .eq('pedido_id', input.pedidoId)
    .eq('caixa_id', input.caixaId)
    .eq('pedido_item_id', input.pedidoItemId)
  if (error) return { error: 'Não foi possível identificar o item.' }
  const unicas = deduplicar((linhas || []) as LinhaView[])
  if (!unicas.length) return { error: 'O SKU não pertence a esta caixa.' }
  return classificar(unicas, 'manual')
}

export async function confirmarLeituraCaixa(input: {
  pedidoId: string
  caixaId: string
  pedidoItemId: string
  codigoLido: string
  quantidade: number
  requisicaoId: string
  aprender: boolean
  codigosOcr: string[]
  origem: 'sku' | 'alternativo' | 'ocr' | 'manual'
  excedenteFisico?: boolean
}) {
  const acesso = await gate()
  if (acesso.error || !acesso.me || !acesso.supabase) return { error: acesso.error || 'Sem permissão.' }
  const codigoLido = String(input.codigoLido ?? '').trim()
  if (!normalizarCodigoEtiqueta(codigoLido)) return { error: 'Informe o código do item.' }
  if (!quantidadeLeituraValida(input.quantidade)) return { error: 'Informe a quantidade.' }
  const { data, error } = await acesso.supabase.rpc('com_confirmar_leitura_caixa_importada', {
    p_pedido_id: input.pedidoId,
    p_caixa_id: input.caixaId,
    p_pedido_item_id: input.pedidoItemId,
    p_codigo_lido: codigoLido,
    p_quantidade: input.quantidade,
    p_requisicao_id: input.requisicaoId,
    p_aprender: input.aprender,
    p_codigos_ocr: input.aprender ? input.codigosOcr : [],
    p_origem: input.origem,
    p_excedente_fisico: input.excedenteFisico === true,
  })
  if (error) return { error: error.message }
  const gravado = data as {
    ok?: boolean
    idempotente?: boolean
    codigo_sku?: string
    descricao?: string
    quantidade?: number
    created_at?: string
    codigo_lido?: string
    pedido_item_id?: string
    quantidade_conferida?: number
    quantidade_prevista?: number | null
    itens_conferidos?: number
    unidades_conferidas?: number
  } | null
  if (!gravado?.ok || !gravado.codigo_sku) return { error: 'Não foi possível gravar a conferência.' }
  return {
    ok: true as const,
    idempotente: gravado.idempotente === true,
    codigoSku: gravado.codigo_sku,
    descricao: gravado.descricao || '',
    quantidade: Number(gravado.quantidade),
    createdAt: gravado.created_at || new Date().toISOString(),
    codigoLido: gravado.codigo_lido || codigoLido,
    pedidoItemId: gravado.pedido_item_id || input.pedidoItemId,
    quantidadeConferida: Number(gravado.quantidade_conferida || 0),
    quantidadePrevista: gravado.quantidade_prevista == null ? null : Number(gravado.quantidade_prevista),
    itensConferidos: Number(gravado.itens_conferidos || 0),
    unidadesConferidas: Number(gravado.unidades_conferidas || 0),
  }
}
