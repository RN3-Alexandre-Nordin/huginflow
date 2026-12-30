'use server'

import { revalidatePath } from 'next/cache'
import * as XLSX from 'xlsx'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { espelharPedidoFunil } from '@/lib/compras/espelhar-funil'
import { gerarNumeroPedido, gerarNumeroSolicitacao } from '@/lib/compras/numeros'
import { niveisExigidos, tipoCompraValido, type ComConfig, type TipoCompra } from '@/lib/compras/tipos'
import { classificarCodigoPlanilha, conversaoAusente } from '@/lib/compras/cadastro-assistido.mjs'
import {
  agruparLocaisSku,
  avaliarLocaisImportacao,
  fecharPlanoLocal,
  locaisAusentes,
} from '@/lib/compras/local-padrao-sku.mjs'
import {
  caixasCompartilhadasEntreEmbarques,
  codigosCaixaDoPedido,
  planejarComposicaoCaixas,
} from '@/lib/compras/caixas-atlas.mjs'
import {
  agruparLinhasPedido,
  filtrarEmbarquesAtlasJaImportados,
  parsePedidoAtlasLinhas,
  parsePedidoCsv,
  type LinhaPedidoPlanilha,
} from '@/lib/compras/planilha-pedido'
import {
  PLANILHA_PEDIDO_MODELO_PADRAO,
  isModeloPlanilhaPedido,
} from '@/lib/compras/planilha-pedido-modelos'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

async function gate(modulo: string, action: 'view' | 'create' | 'edit' | 'delete') {
  const me = await getMyProfile()
  if (!me?.empresa_id) return { error: 'Sessão sem empresa.' as const, me: null }
  const isSuper = me.role_global === 'superadmin'
  if (!isSuper && !(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: 'Addon Compras não está ativo nesta empresa.' as const, me: null }
  }
  if (!isSuper && !hasPermission(me, modulo, action)) {
    return { error: 'Sem permissão para esta ação.' as const, me: null }
  }
  return { error: null, me }
}

function agrupar(linhas: LinhaPedidoPlanilha[]) {
  return agruparLinhasPedido(linhas) as Map<string, LinhaPedidoPlanilha[]>
}

export async function abrirRascunhoSolicitacao() {
  const { error, me } = await gate('compras_solicitacoes', 'create')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const supabase = await createClient()
  const numero = await gerarNumeroSolicitacao(me.empresa_id, supabase)
  const { data: sol, error: insErr } = await supabase
    .from('com_solicitacoes')
    .insert({
      empresa_id: me.empresa_id,
      numero,
      solicitante_usuario_id: me.id,
      tipo: 'produtivo',
      status: 'rascunho',
    })
    .select('id, numero')
    .single()
  if (insErr || !sol) return { error: insErr?.message || 'Não foi possível abrir a solicitação.' }
  return { ok: true as const, id: sol.id as string, numero: sol.numero as string }
}

export async function registrarSolicitacao(formData: FormData) {
  const { error, me } = await gate('compras_solicitacoes', 'create')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const solicitacaoId = String(formData.get('solicitacao_id') || '').trim()
  const tipoRaw = String(formData.get('tipo') || '')
  const dataNecessidade = String(formData.get('data_necessidade') || '') || null
  const observacao = String(formData.get('observacao') || '').trim() || null
  const solicitantePessoaId = String(formData.get('solicitante_pessoa_id') || '').trim()
  if (!solicitacaoId) return { error: 'Solicitação sem número associado. Recarregue a página.' }
  if (!tipoCompraValido(tipoRaw)) return { error: 'Tipo de compra inválido.' }
  if (!solicitantePessoaId) return { error: 'Selecione o solicitante.' }

  const ehServico = tipoRaw === 'servico'
  let itens: Array<{
    descricao: string
    quantidade: number
    unidade: string
    sku_id?: string
    servico_id?: string
  }> = []
  try {
    itens = JSON.parse(String(formData.get('itens_json') || '[]'))
  } catch {
    return { error: 'Itens inválidos.' }
  }
  if (!itens.length) return { error: 'Inclua ao menos um item.' }
  if (ehServico && itens.some((i) => !i.servico_id)) {
    return { error: 'Em compra de serviço, selecione o serviço do cadastro em cada item.' }
  }
  if (!ehServico && itens.some((i) => !i.sku_id && !i.descricao?.trim())) {
    return { error: 'Inclua SKU ou descrição em cada item.' }
  }

  const supabase = await createClient()
  const { data: sol } = await supabase
    .from('com_solicitacoes')
    .select('id, numero, status')
    .eq('id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (!sol) return { error: 'Solicitação não encontrada.' }
  if (sol.status !== 'rascunho') return { error: 'Esta solicitação já foi registrada.' }

  const { data: pessoa } = await supabase
    .from('crm_leads')
    .select('id')
    .eq('empresa_id', me.empresa_id)
    .eq('id', solicitantePessoaId)
    .contains('papeis', ['funcionario'])
    .maybeSingle()
  if (!pessoa) return { error: 'Solicitante não encontrado em Pessoas (papel Funcionário).' }

  const skuIds = [...new Set(itens.map((i) => i.sku_id).filter(Boolean))] as string[]
  const servicoIds = [...new Set(itens.map((i) => i.servico_id).filter(Boolean))] as string[]
  const skuMap = new Map<string, { id: string; nome: string }>()
  const servicoMap = new Map<string, { id: string; nome: string; codigo: string }>()

  if (!ehServico && skuIds.length) {
    const { data: skus } = await supabase
      .from('cad_skus')
      .select('id, nome')
      .eq('empresa_id', me.empresa_id)
      .in('id', skuIds)
    for (const sku of skus || []) skuMap.set(sku.id, { id: sku.id, nome: sku.nome })
  }
  if (ehServico && servicoIds.length) {
    const { data: servicos } = await supabase
      .from('cad_servicos')
      .select('id, nome, codigo')
      .eq('empresa_id', me.empresa_id)
      .eq('ativo', true)
      .in('id', servicoIds)
    for (const s of servicos || []) servicoMap.set(s.id, { id: s.id, nome: s.nome, codigo: s.codigo })
  }
  if (ehServico && itens.some((i) => !i.servico_id || !servicoMap.has(i.servico_id))) {
    return { error: 'Serviço inválido ou inativo. Selecione um serviço ativo do cadastro.' }
  }

  const { data: updated, error: upErr } = await supabase
    .from('com_solicitacoes')
    .update({
      solicitante_pessoa_id: solicitantePessoaId,
      data_necessidade: dataNecessidade,
      tipo: tipoRaw as TipoCompra,
      observacao,
      status: 'registrada',
    })
    .eq('id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)
    .eq('status', 'rascunho')
    .select('id')
    .maybeSingle()
  if (upErr) return { error: upErr.message }
  if (!updated) {
    return {
      error:
        'Não foi possível registrar a solicitação (sem permissão de atualização ou já registrada).',
    }
  }

  await supabase
    .from('com_solicitacao_itens')
    .delete()
    .eq('solicitacao_id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)

  const rows = itens.map((item) => {
    const sku = item.sku_id ? skuMap.get(item.sku_id) : null
    const servico = item.servico_id ? servicoMap.get(item.servico_id) : null
    return {
      empresa_id: me.empresa_id,
      solicitacao_id: solicitacaoId,
      sku_id: ehServico ? null : sku?.id || null,
      servico_id: ehServico ? servico?.id || null : null,
      descricao:
        item.descricao.trim() ||
        (servico ? `${servico.codigo} — ${servico.nome}` : null) ||
        sku?.nome ||
        'Item',
      quantidade: item.quantidade,
      unidade: item.unidade || 'UN',
    }
  })
  const { error: itemErr } = await supabase.from('com_solicitacao_itens').insert(rows)
  if (itemErr) return { error: itemErr.message }

  revalidatePath('/cockpit/compras/solicitacoes')
  return { ok: true, id: solicitacaoId, numero: sol.numero as string }
}

async function solicitacaoTemCotacao(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
  solicitacaoId: string,
) {
  const { count } = await supabase
    .from('com_cotacoes')
    .select('*', { count: 'exact', head: true })
    .eq('empresa_id', empresaId)
    .eq('solicitacao_id', solicitacaoId)
  return (count || 0) > 0
}

/** Atualiza solicitação registrada sem cotação vinculada. */
export async function atualizarSolicitacao(formData: FormData) {
  const { error, me } = await gate('compras_solicitacoes', 'edit')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const solicitacaoId = String(formData.get('solicitacao_id') || '').trim()
  const tipoRaw = String(formData.get('tipo') || '')
  const dataNecessidade = String(formData.get('data_necessidade') || '') || null
  const observacao = String(formData.get('observacao') || '').trim() || null
  const solicitantePessoaId = String(formData.get('solicitante_pessoa_id') || '').trim()
  if (!solicitacaoId) return { error: 'Solicitação inválida.' }
  if (!tipoCompraValido(tipoRaw)) return { error: 'Tipo de compra inválido.' }
  if (!solicitantePessoaId) return { error: 'Selecione o solicitante.' }

  const ehServico = tipoRaw === 'servico'
  let itens: Array<{
    descricao: string
    quantidade: number
    unidade: string
    sku_id?: string
    servico_id?: string
  }> = []
  try {
    itens = JSON.parse(String(formData.get('itens_json') || '[]'))
  } catch {
    return { error: 'Itens inválidos.' }
  }
  if (!itens.length) return { error: 'Inclua ao menos um item.' }
  if (ehServico && itens.some((i) => !i.servico_id)) {
    return { error: 'Em compra de serviço, selecione o serviço do cadastro em cada item.' }
  }
  if (!ehServico && itens.some((i) => !i.sku_id && !i.descricao?.trim())) {
    return { error: 'Inclua SKU ou descrição em cada item.' }
  }

  const supabase = await createClient()
  const { data: sol } = await supabase
    .from('com_solicitacoes')
    .select('id, numero, status')
    .eq('id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (!sol) return { error: 'Solicitação não encontrada.' }
  if (sol.status !== 'registrada') return { error: 'Só solicitações registradas podem ser editadas.' }
  if (await solicitacaoTemCotacao(supabase, me.empresa_id, solicitacaoId)) {
    return { error: 'Solicitação com cotação não pode ser editada.' }
  }

  const { data: pessoa } = await supabase
    .from('crm_leads')
    .select('id')
    .eq('empresa_id', me.empresa_id)
    .eq('id', solicitantePessoaId)
    .contains('papeis', ['funcionario'])
    .maybeSingle()
  if (!pessoa) return { error: 'Solicitante não encontrado em Pessoas (papel Funcionário).' }

  const skuIds = [...new Set(itens.map((i) => i.sku_id).filter(Boolean))] as string[]
  const servicoIds = [...new Set(itens.map((i) => i.servico_id).filter(Boolean))] as string[]
  const skuMap = new Map<string, { id: string; nome: string }>()
  const servicoMap = new Map<string, { id: string; nome: string; codigo: string }>()

  if (!ehServico && skuIds.length) {
    const { data: skus } = await supabase
      .from('cad_skus')
      .select('id, nome')
      .eq('empresa_id', me.empresa_id)
      .in('id', skuIds)
    for (const sku of skus || []) skuMap.set(sku.id, { id: sku.id, nome: sku.nome })
  }
  if (ehServico && servicoIds.length) {
    const { data: servicos } = await supabase
      .from('cad_servicos')
      .select('id, nome, codigo')
      .eq('empresa_id', me.empresa_id)
      .eq('ativo', true)
      .in('id', servicoIds)
    for (const s of servicos || []) servicoMap.set(s.id, { id: s.id, nome: s.nome, codigo: s.codigo })
  }
  if (ehServico && itens.some((i) => !i.servico_id || !servicoMap.has(i.servico_id))) {
    return { error: 'Serviço inválido ou inativo. Selecione um serviço ativo do cadastro.' }
  }

  const { data: updated, error: upErr } = await supabase
    .from('com_solicitacoes')
    .update({
      solicitante_pessoa_id: solicitantePessoaId,
      data_necessidade: dataNecessidade,
      tipo: tipoRaw as TipoCompra,
      observacao,
    })
    .eq('id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)
    .select('id')
    .maybeSingle()
  if (upErr) return { error: upErr.message }
  if (!updated) return { error: 'Não foi possível atualizar a solicitação.' }

  await supabase
    .from('com_solicitacao_itens')
    .delete()
    .eq('solicitacao_id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)

  const rows = itens.map((item) => {
    const sku = item.sku_id ? skuMap.get(item.sku_id) : null
    const servico = item.servico_id ? servicoMap.get(item.servico_id) : null
    return {
      empresa_id: me.empresa_id,
      solicitacao_id: solicitacaoId,
      sku_id: ehServico ? null : sku?.id || null,
      servico_id: ehServico ? servico?.id || null : null,
      descricao:
        item.descricao.trim() ||
        (servico ? `${servico.codigo} — ${servico.nome}` : null) ||
        sku?.nome ||
        'Item',
      quantidade: item.quantidade,
      unidade: item.unidade || 'UN',
    }
  })
  const { error: itemErr } = await supabase.from('com_solicitacao_itens').insert(rows)
  if (itemErr) return { error: itemErr.message }

  revalidatePath('/cockpit/compras/solicitacoes')
  revalidatePath(`/cockpit/compras/solicitacoes/${solicitacaoId}`)
  return { ok: true, id: solicitacaoId, numero: sol.numero as string }
}

/** Exclui solicitação sem cotação vinculada. */
export async function excluirSolicitacao(solicitacaoId: string) {
  const { error, me } = await gate('compras_solicitacoes', 'delete')
  if (error || !me) return { error: error || 'Sem permissão.' }
  if (!solicitacaoId) return { error: 'Solicitação inválida.' }

  const supabase = await createClient()
  const { data: sol } = await supabase
    .from('com_solicitacoes')
    .select('id, status')
    .eq('id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (!sol) return { error: 'Solicitação não encontrada.' }
  if (await solicitacaoTemCotacao(supabase, me.empresa_id, solicitacaoId)) {
    return { error: 'Não é possível excluir: já existe cotação para esta solicitação.' }
  }

  const { error: delErr } = await supabase
    .from('com_solicitacoes')
    .delete()
    .eq('id', solicitacaoId)
    .eq('empresa_id', me.empresa_id)
  if (delErr) return { error: delErr.message }

  revalidatePath('/cockpit/compras/solicitacoes')
  return { ok: true }
}

export async function abrirRascunhoPedido() {
  const { error, me } = await gate('compras_pedidos', 'create')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const supabase = await createClient()
  const numero = await gerarNumeroPedido(me.empresa_id, supabase)
  const { data: pedido, error: pedErr } = await supabase
    .from('com_pedidos')
    .insert({
      empresa_id: me.empresa_id,
      numero,
      tipo: 'produtivo',
      status: 'rascunho',
      valor_total: 0,
      origem: 'direto',
      criador_usuario_id: me.id,
    })
    .select('id, numero')
    .single()
  if (pedErr || !pedido) return { error: pedErr?.message || 'Não foi possível abrir o pedido.' }
  return { ok: true as const, id: pedido.id as string, numero: pedido.numero as string }
}

export async function registrarPedido(formData: FormData) {
  const { error, me } = await gate('compras_pedidos', 'create')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const pedidoId = String(formData.get('pedido_id') || '').trim()
  const fornecedorId = String(formData.get('fornecedor_id') || '').trim()
  const compradorPessoaId = String(formData.get('comprador_pessoa_id') || '').trim()
  const tipoRaw = String(formData.get('tipo') || '')
  const previsao = String(formData.get('previsao_chegada') || '') || null
  const observacao = String(formData.get('observacao') || '').trim() || null
  if (!pedidoId) return { error: 'Pedido sem número associado. Recarregue a página.' }
  if (!fornecedorId) return { error: 'Selecione o fornecedor.' }
  if (!compradorPessoaId) return { error: 'Selecione o comprador/responsável.' }
  if (!tipoCompraValido(tipoRaw)) return { error: 'Tipo de compra inválido.' }

  const ehServico = tipoRaw === 'servico'
  let itens: Array<{
    descricao: string
    quantidade: number
    unidade: string
    preco_unitario: number
    sku_id?: string
    servico_id?: string
  }> = []
  try {
    itens = JSON.parse(String(formData.get('itens_json') || '[]'))
  } catch {
    return { error: 'Itens inválidos.' }
  }
  if (!itens.length) return { error: 'Inclua ao menos um item.' }
  if (ehServico && itens.some((i) => !i.servico_id)) {
    return { error: 'Em compra de serviço, selecione o serviço do cadastro em cada item.' }
  }

  const supabase = await createClient()
  const { data: pedido } = await supabase
    .from('com_pedidos')
    .select('id, numero, status')
    .eq('id', pedidoId)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (!pedido) return { error: 'Pedido não encontrado.' }
  if (pedido.status !== 'rascunho') return { error: 'Este pedido já foi registrado.' }

  const { data: fornecedor } = await supabase
    .from('crm_leads')
    .select('id')
    .eq('empresa_id', me.empresa_id)
    .eq('id', fornecedorId)
    .contains('papeis', ['fornecedor'])
    .maybeSingle()
  if (!fornecedor) return { error: 'Fornecedor não encontrado.' }

  const { data: comprador } = await supabase
    .from('crm_leads')
    .select('id')
    .eq('empresa_id', me.empresa_id)
    .eq('id', compradorPessoaId)
    .contains('papeis', ['funcionario'])
    .maybeSingle()
  if (!comprador) return { error: 'Comprador não encontrado em Pessoas (papel Funcionário).' }

  const valor = itens.reduce((s, i) => s + i.quantidade * i.preco_unitario, 0)
  const config = await lerConfig(supabase, me.empresa_id)
  const exigidos = niveisExigidos(config, valor)
  const status = exigidos === 0 ? 'aprovado' : 'aguardando_aprovacao'

  const skuIds = [...new Set(itens.map((i) => i.sku_id).filter(Boolean))] as string[]
  const servicoIds = [...new Set(itens.map((i) => i.servico_id).filter(Boolean))] as string[]
  const skuMap = new Map<string, { id: string; nome: string }>()
  const servicoMap = new Map<string, { id: string; nome: string; codigo: string }>()

  if (!ehServico && skuIds.length) {
    const { data: skus } = await supabase
      .from('cad_skus')
      .select('id, nome')
      .eq('empresa_id', me.empresa_id)
      .in('id', skuIds)
    for (const sku of skus || []) skuMap.set(sku.id, { id: sku.id, nome: sku.nome })
  }
  if (ehServico && servicoIds.length) {
    const { data: servicos } = await supabase
      .from('cad_servicos')
      .select('id, nome, codigo')
      .eq('empresa_id', me.empresa_id)
      .eq('ativo', true)
      .in('id', servicoIds)
    for (const s of servicos || []) servicoMap.set(s.id, { id: s.id, nome: s.nome, codigo: s.codigo })
  }
  if (ehServico && itens.some((i) => !i.servico_id || !servicoMap.has(i.servico_id))) {
    return { error: 'Serviço inválido ou inativo. Selecione um serviço ativo do cadastro.' }
  }

  const { error: upErr } = await supabase
    .from('com_pedidos')
    .update({
      fornecedor_id: fornecedorId,
      comprador_pessoa_id: compradorPessoaId,
      previsao_chegada: previsao,
      tipo: tipoRaw as TipoCompra,
      observacao,
      status,
      valor_total: valor,
    })
    .eq('id', pedidoId)
    .eq('empresa_id', me.empresa_id)
  if (upErr) return { error: upErr.message }

  await supabase.from('com_pedido_itens').delete().eq('pedido_id', pedidoId).eq('empresa_id', me.empresa_id)

  const rows = itens.map((item) => {
    const sku = item.sku_id ? skuMap.get(item.sku_id) : null
    const servico = item.servico_id ? servicoMap.get(item.servico_id) : null
    return {
      empresa_id: me.empresa_id,
      pedido_id: pedidoId,
      sku_id: ehServico ? null : sku?.id || null,
      servico_id: ehServico ? servico?.id || null : null,
      descricao:
        item.descricao.trim() ||
        (servico ? `${servico.codigo} — ${servico.nome}` : null) ||
        sku?.nome ||
        'Item',
      quantidade: item.quantidade,
      unidade: item.unidade || 'UN',
      preco_unitario: item.preco_unitario,
    }
  })
  const { error: itemErr } = await supabase.from('com_pedido_itens').insert(rows)
  if (itemErr) return { error: itemErr.message }

  await espelharPedidoFunil(supabase, pedidoId)
  revalidatePath('/cockpit/compras/pedidos')
  return { ok: true, id: pedidoId, numero: pedido.numero as string }
}

type SkuResumo = { id: string; codigo: string; nome: string; unidade_estoque: string }

type PendenciaImportacao = {
  codigo: string
  descricao: string
  unidade: string
  situacao: 'inexistente' | 'sem_conversao'
  skuId?: string
  skuCodigo?: string
  unidadeEstoque?: string
}

/** PostgREST devolve no máximo 1000 linhas se a query não paginar. */
const BLOCO_IN = 100
const PAGINA_POSTGREST = 1000

type DiagnosticoImportacao = {
  etapa: (nome: string) => void
  chamada: (n?: number) => void
  finalizar: () => {
    etapas: Record<string, { ms: number; chamadas: number }>
    chamadas: number
    totalMs: number
  }
}

function criarDiagnostico(): DiagnosticoImportacao {
  const marcas = new Map<string, { ms: number; chamadas: number }>()
  let atual: string | null = null
  let inicioAtual = 0
  const totalInicio = performance.now()
  const fechar = () => {
    if (!atual) return
    const slot = marcas.get(atual) || { ms: 0, chamadas: 0 }
    slot.ms += performance.now() - inicioAtual
    marcas.set(atual, slot)
  }
  return {
    etapa(nome) {
      fechar()
      atual = nome
      inicioAtual = performance.now()
      if (!marcas.has(nome)) marcas.set(nome, { ms: 0, chamadas: 0 })
    },
    chamada(n = 1) {
      if (!atual) return
      marcas.get(atual)!.chamadas += n
    },
    finalizar() {
      fechar()
      atual = null
      const etapas: Record<string, { ms: number; chamadas: number }> = {}
      let chamadas = 0
      for (const [nome, slot] of marcas) {
        etapas[nome] = { ms: Math.round(slot.ms * 100) / 100, chamadas: slot.chamadas }
        chamadas += slot.chamadas
      }
      return {
        etapas,
        chamadas,
        totalMs: Math.round((performance.now() - totalInicio) * 100) / 100,
      }
    },
  }
}

async function buscarEmBlocos<T>(
  chaves: string[],
  consultar: (
    bloco: string[],
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  diag?: DiagnosticoImportacao,
): Promise<{ rows: T[]; error?: string }> {
  const rows: T[] = []
  for (let i = 0; i < chaves.length; i += BLOCO_IN) {
    const bloco = chaves.slice(i, i + BLOCO_IN)
    let from = 0
    for (;;) {
      diag?.chamada()
      const { data, error } = await consultar(bloco, from, from + PAGINA_POSTGREST - 1)
      if (error) return { rows: [], error: error.message }
      const pagina = data ?? []
      rows.push(...pagina)
      if (pagina.length < PAGINA_POSTGREST) break
      from += PAGINA_POSTGREST
    }
  }
  return { rows }
}

async function buscarPaginado<T>(
  consultar: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  diag?: DiagnosticoImportacao,
): Promise<{ rows: T[]; error?: string }> {
  const rows: T[] = []
  let from = 0
  for (;;) {
    diag?.chamada()
    const { data, error } = await consultar(from, from + PAGINA_POSTGREST - 1)
    if (error) return { rows: [], error: error.message }
    const pagina = data ?? []
    rows.push(...pagina)
    if (pagina.length < PAGINA_POSTGREST) break
    from += PAGINA_POSTGREST
  }
  return { rows }
}

async function pendenciasSkuImportacao(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
  fornecedorId: string,
  linhas: LinhaPedidoPlanilha[],
  diag?: DiagnosticoImportacao,
) {
  const codigos = [...new Set(linhas.map((l) => l.item.trim()).filter(Boolean))]
  const skuPorCodigo = new Map<string, string>()
  const unidadePorCodigo = new Map<string, string>()
  if (!codigos.length) return { itens: [] as PendenciaImportacao[], skuPorCodigo, unidadePorCodigo }
  const [oficiaisBusca, deparasBusca] = await Promise.all([
    buscarEmBlocos(codigos, (bloco, from, to) =>
      supabase
        .from('cad_skus')
        .select('id, codigo, nome, unidade_estoque')
        .eq('empresa_id', empresaId)
        .in('codigo', bloco)
        .range(from, to),
      diag,
    ),
    buscarEmBlocos(codigos, (bloco, from, to) =>
      supabase
        .from('cad_sku_depara')
        .select('sku_id, codigo_parceiro')
        .eq('empresa_id', empresaId)
        .eq('pessoa_id', fornecedorId)
        .eq('ativo', true)
        .in('codigo_parceiro', bloco)
        .range(from, to),
      diag,
    ),
  ])
  if (oficiaisBusca.error) return { error: oficiaisBusca.error }
  if (deparasBusca.error) return { error: deparasBusca.error }
  const oficiais = oficiaisBusca.rows
  const deparas = deparasBusca.rows

  const porCodigo = new Map<string, SkuResumo>()
  for (const sku of oficiais || []) {
    porCodigo.set(String(sku.codigo).trim().toUpperCase(), {
      id: sku.id as string,
      codigo: sku.codigo as string,
      nome: sku.nome as string,
      unidade_estoque: String(sku.unidade_estoque || 'UN'),
    })
  }
  const idsDepara = [...new Set(deparas.map((d) => d.sku_id as string))]
  const porId = new Map<string, SkuResumo>()
  if (idsDepara.length) {
    const ligadosBusca = await buscarEmBlocos(idsDepara, (bloco, from, to) =>
      supabase
        .from('cad_skus')
        .select('id, codigo, nome, unidade_estoque')
        .eq('empresa_id', empresaId)
        .in('id', bloco)
        .range(from, to),
      diag,
    )
    if (ligadosBusca.error) return { error: ligadosBusca.error }
    for (const sku of ligadosBusca.rows) {
      porId.set(sku.id as string, {
        id: sku.id as string,
        codigo: sku.codigo as string,
        nome: sku.nome as string,
        unidade_estoque: String(sku.unidade_estoque || 'UN'),
      })
    }
  }
  const deparaPorCodigo = new Map<string, SkuResumo>()
  for (const row of deparas || []) {
    const sku = porId.get(row.sku_id as string)
    if (sku) deparaPorCodigo.set(String(row.codigo_parceiro).trim().toUpperCase(), sku)
  }

  const resolvidos: { sku: SkuResumo; unidade: string; codigo: string; descricao: string }[] = []
  const abertos = new Map<string, { codigo: string; descricao: string; unidade: string; situacao: 'inexistente' }>()
  for (const linha of linhas) {
    const codigo = linha.item.trim()
    const chave = codigo.toUpperCase()
    const classe = classificarCodigoPlanilha({
      codigo,
      descricao: linha.descricao || '',
      skuOficial: porCodigo.get(chave) || null,
      skuDepara: deparaPorCodigo.get(chave) || null,
    })
    if (classe.situacao === 'inexistente') {
      if (!abertos.has(chave)) {
        abertos.set(chave, { codigo, descricao: linha.descricao || '', unidade: linha.unidade || 'UN', situacao: 'inexistente' })
      }
      continue
    }
    if (classe.situacao === 'oficial' || classe.situacao === 'depara') {
      skuPorCodigo.set(codigo, classe.sku.id as string)
      unidadePorCodigo.set(codigo, classe.sku.unidade_estoque as string)
      resolvidos.push({
        sku: classe.sku as SkuResumo,
        unidade: linha.unidade.trim(),
        codigo,
        descricao: linha.descricao || classe.sku.nome,
      })
    }
  }

  const comUnidadeNaPlanilha = resolvidos.filter((r) => r.unidade)
  const skuIds = [...new Set(comUnidadeNaPlanilha.map((r) => r.sku.id))]
  const fatores = new Set<string>()
  if (skuIds.length) {
    const [especificasBusca, genericasBusca] = await Promise.all([
      buscarEmBlocos(skuIds, (bloco, from, to) =>
        supabase
          .from('cad_sku_unidade_conversao')
          .select('sku_id, unidade_origem, unidade_destino, fator_conversao')
          .eq('empresa_id', empresaId)
          .in('sku_id', bloco)
          .range(from, to),
        diag,
      ),
      buscarPaginado((from, to) =>
        supabase
          .from('cad_sku_unidade_conversao')
          .select('sku_id, unidade_origem, unidade_destino, fator_conversao')
          .eq('empresa_id', empresaId)
          .is('sku_id', null)
          .range(from, to),
        diag,
      ),
    ])
    if (especificasBusca.error) return { error: especificasBusca.error }
    if (genericasBusca.error) return { error: genericasBusca.error }
    const convs = [...especificasBusca.rows, ...genericasBusca.rows]
    for (const c of convs) {
      if (!(Number(c.fator_conversao) > 0)) continue
      const par = `${String(c.unidade_origem).toUpperCase()}>${String(c.unidade_destino).toUpperCase()}`
      fatores.add(c.sku_id ? `${c.sku_id}:${par}` : `*:${par}`)
    }
  }

  const itens: PendenciaImportacao[] = [...abertos.values()]
  const vistosConv = new Set<string>()
  for (const row of comUnidadeNaPlanilha) {
    const origem = row.unidade.trim().toUpperCase()
    const destino = row.sku.unidade_estoque.trim().toUpperCase()
    const tem = fatores.has(`${row.sku.id}:${origem}>${destino}`) || fatores.has(`*:${origem}>${destino}`)
    if (!conversaoAusente(origem, destino, tem)) continue
    const chave = `${row.sku.id}:${origem}`
    if (vistosConv.has(chave)) continue
    vistosConv.add(chave)
    itens.push({
      codigo: row.codigo,
      descricao: row.descricao,
      unidade: origem,
      situacao: 'sem_conversao',
      skuId: row.sku.id,
      skuCodigo: row.sku.codigo,
      unidadeEstoque: destino,
    })
  }
  return { itens, skuPorCodigo, unidadePorCodigo }
}

async function montarImportacaoPlanilha(formData: FormData, diag?: DiagnosticoImportacao) {
  diag?.etapa('autenticacao')
  diag?.chamada()
  const { error, me } = await gate('compras_pedidos', 'create')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const file = formData.get('arquivo')
  if (!(file instanceof File) || file.size === 0) return { error: 'Selecione a planilha.' }

  diag?.etapa('planilha')
  const buffer = await file.arrayBuffer()
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true })
  const supabase = await createClient()
  diag?.etapa('configuracao')
  diag?.chamada()
  const { data: cfgRow, error: cfgErr } = await supabase
    .from('com_config')
    .select(
      'planilha_pedido_modelo, recebimento_importados, fornecedor_importacao_id, empresa_id, aprovacao_ativa, nivel1_grupo_id, nivel1_teto, nivel2_grupo_id, nivel2_a_partir',
    )
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (cfgErr) return { error: cfgErr.message }
  const modelo = String(cfgRow?.planilha_pedido_modelo || PLANILHA_PEDIDO_MODELO_PADRAO)
  if (!isModeloPlanilhaPedido(modelo)) {
    return { error: 'O modelo de planilha configurado em Compras não é reconhecido.' }
  }
  const nomeAba =
    modelo === 'atlas'
      ? wb.SheetNames.find((nome) => nome.trim().toLowerCase() === 'export')
      : wb.SheetNames[0]
  const sheet = nomeAba ? wb.Sheets[nomeAba] : undefined
  if (!sheet) {
    return {
      error:
        modelo === 'atlas'
          ? 'A planilha Atlas precisa da aba Export.'
          : 'Planilha sem abas.',
    }
  }
  const parsed =
    modelo === 'atlas'
      ? parsePedidoAtlasLinhas(XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false }))
      : parsePedidoCsv(XLSX.utils.sheet_to_csv(sheet, { blankrows: false }))
  if (parsed.erros.length && parsed.linhas.length === 0) return { error: parsed.erros[0] }

  let linhasImportacao = parsed.linhas
  let avisosEmbarques: string[] = []
  if (modelo === 'atlas' && linhasImportacao.length) {
    diag?.etapa('pedidos_existentes')
    const numeros = [...new Set(linhasImportacao.map((linha) => linha.numero.trim()).filter(Boolean))]
    const existentesBusca = await buscarEmBlocos<{ numero: string }>(
      numeros,
      (bloco, from, to) =>
        supabase
          .from('com_pedidos')
          .select('numero')
          .eq('empresa_id', me.empresa_id)
          .in('numero', bloco)
          .range(from, to),
      diag,
    )
    if (existentesBusca.error) return { error: existentesBusca.error }
    const numerosExistentes = [
      ...new Set(existentesBusca.rows.map((row) => String(row.numero || '').trim()).filter(Boolean)),
    ]
    const filtrados = filtrarEmbarquesAtlasJaImportados(linhasImportacao, numerosExistentes)
    linhasImportacao = filtrados.linhas
    avisosEmbarques = filtrados.ignorados
  }

  if (!linhasImportacao.length && !avisosEmbarques.length) {
    return { error: 'Nenhuma linha válida.' }
  }

  const config = (cfgRow as ComConfig | null) ?? null
  const exigeCodigoFornecedor = Boolean(cfgRow?.recebimento_importados)

  if (modelo === 'atlas' && !exigeCodigoFornecedor) {
    return {
      error:
        'O layout Atlas usa o fornecedor da importação. Ligue o recebimento de importados em Compras → Configuração e escolha o fornecedor.',
    }
  }

  let fornecedorFixo: { id: string; nome: string } | null = null
  let pendencias: PendenciaImportacao[] = []
  let skuPorCodigo = new Map<string, string>()
  let unidadePorCodigo = new Map<string, string>()
  if (exigeCodigoFornecedor) {
    const fornecedorId = (cfgRow?.fornecedor_importacao_id as string | null) ?? null
    if (!fornecedorId) {
      return {
        error:
          'Configure o fornecedor da importação em Compras. A planilha não pede essa seleção.',
      }
    }
    diag?.chamada()
    const { data: forn } = await supabase
      .from('crm_leads')
      .select('id, nome')
      .eq('id', fornecedorId)
      .eq('empresa_id', me.empresa_id)
      .contains('papeis', ['fornecedor'])
      .maybeSingle()
    if (!forn) {
      return { error: 'O fornecedor configurado não pertence a esta empresa.' }
    }
    fornecedorFixo = { id: forn.id as string, nome: forn.nome as string }
    diag?.etapa('classificacao_sku')
    const classificadas = await pendenciasSkuImportacao(
      supabase,
      me.empresa_id,
      fornecedorFixo.id,
      linhasImportacao.filter((l) => l.tipo !== 'servico'),
      diag,
    )
    if ('error' in classificadas && classificadas.error) return { error: classificadas.error }
    pendencias = classificadas.itens ? [...classificadas.itens] : []
    if (classificadas.skuPorCodigo) skuPorCodigo = classificadas.skuPorCodigo
    if (classificadas.unidadePorCodigo) unidadePorCodigo = classificadas.unidadePorCodigo
  }

  return {
    supabase,
    me,
    modelo,
    parsed,
    linhasImportacao,
    avisosEmbarques,
    config,
    exigeCodigoFornecedor,
    fornecedorFixo,
    pendencias,
    skuPorCodigo,
    unidadePorCodigo,
  }
}

export async function reclassificarPendenciasImportacao(formData: FormData) {
  const montado = await montarImportacaoPlanilha(formData)
  if ('error' in montado) return { error: montado.error }
  return {
    ok: true as const,
    pendencias: montado.pendencias,
    fornecedor: montado.fornecedorFixo?.nome,
  }
}

type ErroImportacao = {
  numero: string | null
  linha: number | null
  sku: string | null
  caixa: string | null
  motivo: string
  etapa: string
  gravado: string
}

type DetalhePedidoImportacao = {
  numero: string
  situacao: 'importado' | 'existente' | 'parcial' | 'rejeitado'
  caixasCadastradas: number
  caixasExistentes: number
  caixasRejeitadas: number
  vinculosCadastrados: number
  vinculosExistentes: number
  vinculosRejeitados: number
  avisos: string[]
  erros: string[]
}

function detalhePedido(mapa: Map<string, DetalhePedidoImportacao>, numero: string) {
  const chave = numero.trim()
  let atual = mapa.get(chave)
  if (!atual) {
    atual = {
      numero: chave,
      situacao: 'existente',
      caixasCadastradas: 0,
      caixasExistentes: 0,
      caixasRejeitadas: 0,
      vinculosCadastrados: 0,
      vinculosExistentes: 0,
      vinculosRejeitados: 0,
      avisos: [],
      erros: [],
    }
    mapa.set(chave, atual)
  }
  return atual
}

async function resolverLocaisAtlas(
  montado: {
    modelo: string
    linhasImportacao: LinhaPedidoPlanilha[]
    supabase: Awaited<ReturnType<typeof createClient>>
    me: { empresa_id: string }
    skuPorCodigo: Map<string, string>
  },
  formData: FormData,
  diag: DiagnosticoImportacao,
) {
  if (montado.modelo !== 'atlas' || !montado.linhasImportacao.length) {
    return { updates: [] as { skuId: string; localId: string }[], avisos: [] as string[] }
  }
  const grupos = agruparLocaisSku(montado.linhasImportacao)
  diag.etapa('local_padrao_sku')
  diag.chamada()
  const { data: locais, error: locaisErr } = await montado.supabase
    .from('cad_locais_estoque')
    .select('id, codigo')
    .eq('empresa_id', montado.me.empresa_id)
    .limit(2000)
  if (locaisErr) return { error: locaisErr.message }
  const cadastro = new Map<string, { descricao: string; localPadraoCodigo: string }>()
  const ids = [...new Set([...montado.skuPorCodigo.values()])]
  const localPorId = new Map((locais || []).map((local) => [local.id as string, String(local.codigo || '')]))
  if (ids.length) {
    const skusBusca = await buscarEmBlocos<{
      id: string
      nome: string | null
      descricao: string | null
      local_padrao_id: string | null
    }>(
      ids,
      (bloco, from, to) =>
        montado.supabase
          .from('cad_skus')
          .select('id, nome, descricao, local_padrao_id')
          .eq('empresa_id', montado.me.empresa_id)
          .in('id', bloco)
          .range(from, to),
      diag,
    )
    if (skusBusca.error) return { error: skusBusca.error }
    const porId = new Map(skusBusca.rows.map((row) => [row.id, row]))
    for (const [item, skuId] of montado.skuPorCodigo) {
      const row = porId.get(skuId)
      cadastro.set(item, {
        descricao: row?.descricao || row?.nome || '',
        localPadraoCodigo: row?.local_padrao_id ? localPorId.get(row.local_padrao_id) || '' : '',
      })
    }
  }
  const avaliacao = avaliarLocaisImportacao({ grupos, cadastro })
  const ausentes = locaisAusentes(grupos, (locais || []).map((local) => local.codigo))
  if (ausentes.length) {
    return { bloqueio: { ausentes, divergencias: avaliacao.divergencias } }
  }
  let decisoes: Record<string, string> = {}
  const bruto = String(formData.get('decisoes_local') || '').trim()
  if (bruto) {
    try {
      const lido = JSON.parse(bruto) as Record<string, string>
      if (!lido || typeof lido !== 'object' || Array.isArray(lido)) {
        return { error: 'As decisões de local estão ilegíveis.' }
      }
      decisoes = lido
    } catch {
      return { error: 'As decisões de local estão ilegíveis.' }
    }
  }
  const plano = fecharPlanoLocal({ ...avaliacao, decisoes })
  if (plano.error) {
    return { bloqueio: { ausentes: [], divergencias: avaliacao.divergencias }, error: plano.error }
  }
  const porCodigo = new Map((locais || []).map((local) => [String(local.codigo).trim().toUpperCase(), local.id as string]))
  const updates: { skuId: string; localId: string }[] = []
  for (const item of plano.updates || []) {
    const skuId = montado.skuPorCodigo.get(item.codigo)
    const localId = porCodigo.get(item.local)
    if (!skuId || !localId) return { error: `Não foi possível localizar o SKU ${item.codigo} ou o local ${item.local}.` }
    updates.push({ skuId, localId })
  }
  return { updates, avisos: plano.avisos || [] }
}

export async function importarPedidosPlanilha(formData: FormData) {
  const diag = criarDiagnostico()
  const montado = await montarImportacaoPlanilha(formData, diag)
  if ('error' in montado) return { error: montado.error, diagnostico: diag.finalizar() }
  if (montado.pendencias.length) {
    return {
      ok: false as const,
      pendencias: montado.pendencias,
      fornecedor: montado.fornecedorFixo?.nome,
      diagnostico: diag.finalizar(),
    }
  }

  const locaisAtlas = await resolverLocaisAtlas(montado, formData, diag)
  if ('error' in locaisAtlas && locaisAtlas.error && !('bloqueio' in locaisAtlas)) {
    return { error: locaisAtlas.error, diagnostico: diag.finalizar() }
  }
  if ('bloqueio' in locaisAtlas && locaisAtlas.bloqueio) {
    return {
      ok: false as const,
      locais: locaisAtlas.bloqueio,
      error: 'error' in locaisAtlas ? locaisAtlas.error : undefined,
      diagnostico: diag.finalizar(),
    }
  }

  const {
    supabase,
    me,
    modelo,
    parsed,
    linhasImportacao,
    avisosEmbarques,
    config,
    exigeCodigoFornecedor,
    fornecedorFixo,
    skuPorCodigo: skuJaClassificados,
    unidadePorCodigo,
  } = montado
  const grupos = agrupar(linhasImportacao)
  let criados = 0
  const pedidosImportados: { numero: string; skus: number; valor: number }[] = []
  const embarquesIgnorados = [...avisosEmbarques]
  const avisos = [...parsed.erros]
  const avisosLocais = 'avisos' in locaisAtlas ? locaisAtlas.avisos ?? [] : []
  if ('updates' in locaisAtlas) {
    diag.etapa('local_padrao_sku')
    for (const item of locaisAtlas.updates ?? []) {
      diag.chamada()
      const { error: localErr } = await supabase
        .from('cad_skus')
        .update({ local_padrao_id: item.localId, updated_at: new Date().toISOString() })
        .eq('id', item.skuId)
        .eq('empresa_id', me.empresa_id)
      if (localErr) return { error: localErr.message, diagnostico: diag.finalizar() }
    }
  }
  const detalhes = new Map<string, DetalhePedidoImportacao>()
  const parciais: string[] = []
  const rejeitados: string[] = []
  const erros: ErroImportacao[] = []
  for (const numero of avisosEmbarques) detalhePedido(detalhes, numero).situacao = 'existente'

  for (const [numero, linhas] of grupos) {
    const ficha = detalhePedido(detalhes, numero)
    let fornecedor = fornecedorFixo
    if (!fornecedor) {
      const fornecedorNome = linhas[0].fornecedor
      const doc = fornecedorNome.replace(/\D/g, '')
      let busca = supabase
        .from('crm_leads')
        .select('id, nome, documento')
        .eq('empresa_id', me.empresa_id)
        .contains('papeis', ['fornecedor'])
      busca = doc.length >= 11 ? busca.eq('documento', doc) : busca.ilike('nome', fornecedorNome)
      const { data: fornecedores } = await busca.limit(1)
      fornecedor = fornecedores?.[0] ? { id: fornecedores[0].id, nome: fornecedores[0].nome } : null
      if (!fornecedor) {
        return { error: `Fornecedor não encontrado para o pedido ${numero}: ${fornecedorNome}` }
      }
    }

    const codigosFornecedor = new Set(
      linhas.map((l) => (l.codigoFornecedor || '').trim()).filter(Boolean),
    )
    if (codigosFornecedor.size > 1 && modelo !== 'atlas') {
      return { error: `Pedido ${numero} tem códigos de fornecedor diferentes.` }
    }
    const codigoFornecedor = codigosFornecedor.size === 1 ? [...codigosFornecedor][0] : null
    if (exigeCodigoFornecedor && modelo !== 'atlas' && !codigoFornecedor) {
      return {
        error: `Pedido ${numero}: informe codigo_fornecedor. É o código impresso na caixa.`,
      }
    }

    const tipo = linhas[0].tipo
    const valor = linhas.reduce((s, l) => s + l.quantidade * l.preco, 0)
    // Atlas já chega aprovado na origem: não abre alçada nem funil.
    const aprovadoNaOrigem = modelo === 'atlas'
    const exigidos = aprovadoNaOrigem ? 0 : niveisExigidos(config, valor)
    const status = exigidos === 0 ? 'aprovado' : 'aguardando_aprovacao'

    diag.etapa('gravacao_pedidos')
    diag.chamada()
    const { data: pedido, error: pedErr } = await supabase
      .from('com_pedidos')
      .insert({
        empresa_id: me.empresa_id,
        numero,
        codigo_fornecedor: codigoFornecedor,
        fornecedor_id: fornecedor.id,
        previsao_chegada: linhas[0].previsao,
        tipo,
        status,
        valor_total: valor,
        origem: 'planilha',
        criador_usuario_id: me.id,
      })
      .select('id')
      .single()
    if (pedErr || !pedido) {
      const textoConflito = `${pedErr?.message || ''} ${pedErr?.details || ''}`
      if (
        modelo === 'atlas' &&
        pedErr?.code === '23505' &&
        textoConflito.includes('com_pedidos_empresa_numero_uq')
      ) {
        if (!embarquesIgnorados.includes(numero)) embarquesIgnorados.push(numero)
        ficha.situacao = 'existente'
        continue
      }
      ficha.situacao = 'rejeitado'
      rejeitados.push(numero)
      erros.push({
        numero,
        linha: linhas[0]?.linha ?? null,
        sku: null,
        caixa: null,
        motivo: pedErr?.message || `Falha ao gravar ${numero}`,
        etapa: 'gravacao_pedidos',
        gravado: 'Este pedido não foi gravado.',
      })
      break
    }

    const skuPorCodigo = new Map(skuJaClassificados)
    if (tipo !== 'servico') {
      const codigos = [...new Set(linhas.map((l) => l.item.trim()).filter(Boolean))]
      const faltantes = codigos.filter((codigo) => !skuPorCodigo.has(codigo))
      if (faltantes.length && skuJaClassificados.size === 0) {
      diag.etapa('classificacao_sku')
        const skusBusca = await buscarEmBlocos<{ id: string; codigo: string }>(
          faltantes,
          (bloco, from, to) =>
            supabase
              .from('cad_skus')
              .select('id, codigo')
              .eq('empresa_id', me.empresa_id)
              .in('codigo', bloco)
              .range(from, to),
          diag,
        )
        if (skusBusca.error) return { error: skusBusca.error }
        for (const sku of skusBusca.rows) skuPorCodigo.set(String(sku.codigo), sku.id)
        if (fornecedorFixo) {
          const deparasBusca = await buscarEmBlocos<{ sku_id: string; codigo_parceiro: string }>(
            faltantes,
            (bloco, from, to) =>
              supabase
                .from('cad_sku_depara')
                .select('sku_id, codigo_parceiro')
                .eq('empresa_id', me.empresa_id)
                .eq('pessoa_id', fornecedorFixo.id)
                .eq('ativo', true)
                .in('codigo_parceiro', bloco)
                .range(from, to),
            diag,
          )
          if (deparasBusca.error) return { error: deparasBusca.error }
          for (const row of deparasBusca.rows) {
            if (!skuPorCodigo.has(String(row.codigo_parceiro))) {
              skuPorCodigo.set(String(row.codigo_parceiro), row.sku_id as string)
            }
          }
        }
      }
    }
    const itens = []
    for (const linha of linhas) {
      const skuId = tipo === 'servico' ? null : skuPorCodigo.get(linha.item.trim()) || null
      if (exigeCodigoFornecedor && tipo !== 'servico' && !skuId) {
        ficha.situacao = 'parcial'
        parciais.push(numero)
        erros.push({
          numero,
          linha: linha.linha ?? null,
          sku: linha.item,
          caixa: null,
          motivo: `O item ${linha.item} ainda não tem SKU confirmado.`,
          etapa: 'gravacao_itens',
          gravado: 'O pedido foi gravado. Os itens desta tentativa não foram.',
        })
        break
      }
      itens.push({
        empresa_id: me.empresa_id,
        pedido_id: pedido.id,
        sku_id: skuId,
        descricao: linha.descricao || linha.item,
        quantidade: linha.quantidade,
        unidade: linha.unidade.trim() || unidadePorCodigo.get(linha.item.trim()) || 'UN',
        preco_unitario: linha.preco,
      })
    }
    if (ficha.situacao === 'parcial') break
    diag.etapa('gravacao_itens')
    diag.chamada()
    const { error: itemErr } = await supabase.from('com_pedido_itens').insert(itens)
    if (itemErr) {
      ficha.situacao = 'parcial'
      parciais.push(numero)
      erros.push({
        numero,
        linha: null,
        sku: null,
        caixa: null,
        motivo: itemErr.message,
        etapa: 'gravacao_itens',
        gravado: 'O pedido foi gravado. Os itens desta tentativa não foram.',
      })
      break
    }
    if (!aprovadoNaOrigem) {
      diag.etapa('gravacao_pedidos')
      diag.chamada()
      await espelharPedidoFunil(supabase, pedido.id)
    }
    ficha.situacao = 'importado'
    criados += 1
    pedidosImportados.push({ numero, skus: itens.length, valor })
  }

  let caixas = {
    criadas: 0,
    vinculadas: 0,
    conflitos: [] as string[],
    falhas: [] as string[],
    composicaoCriada: 0,
    composicaoReutilizada: 0,
    linhasQtdDesconhecida: 0,
    vinculosQtdIndefinida: 0,
    linhasDistribuicao: [] as Array<number | null>,
    pedidosSemCaixa: [] as string[],
    erros: [] as ErroImportacao[],
  }
  if (modelo === 'atlas' && parciais.length === 0 && rejeitados.length === 0) {
    caixas = await complementarCaixasAtlas(
      supabase,
      me.empresa_id,
      parsed.linhas,
      diag,
      skuJaClassificados,
      detalhes,
    )
    avisos.push(...caixas.falhas, ...caixas.conflitos)
    erros.push(...caixas.erros)
  } else if (modelo === 'atlas' && (parciais.length || rejeitados.length)) {
    erros.push({
      numero: null,
      linha: null,
      sku: null,
      caixa: null,
      motivo: 'Caixas e composições não foram processadas nesta tentativa porque a gravação dos pedidos parou.',
      etapa: 'cadastro_caixas',
      gravado: 'Pedidos e itens já gravados antes da falha permanecem. Uma nova tentativa retoma o que falta.',
    })
  }

  diag.etapa('revalidacao')
  revalidatePath('/cockpit/compras/pedidos')
  const listaDetalhes = [...detalhes.values()]
  const relatorio = {
    pedidos: {
      importados: pedidosImportados.length,
      existentes: embarquesIgnorados.length,
      parciais: parciais.length,
      rejeitados: rejeitados.length,
    },
    caixas: {
      cadastradas: caixas.criadas,
      existentes: caixas.vinculadas,
      rejeitadas: caixas.conflitos.length,
    },
    composicao: {
      cadastrados: caixas.composicaoCriada,
      existentes: caixas.composicaoReutilizada,
      rejeitados: listaDetalhes.reduce((soma, item) => soma + item.vinculosRejeitados, 0),
    },
    avisos: {
      linhasQtdDesconhecida: caixas.linhasQtdDesconhecida,
      linhasDistribuicao: caixas.linhasDistribuicao,
      vinculosQtdIndefinida: caixas.vinculosQtdIndefinida,
      pedidosSemCaixa: caixas.pedidosSemCaixa,
      outros: [...(parsed.erros ?? []), ...avisosLocais],
    },
    erros,
    detalhes: listaDetalhes,
  }
  const integral = parciais.length === 0 && rejeitados.length === 0 && erros.length === 0
  return {
    ok: integral,
    parcial: !integral,
    criados,
    pedidosImportados,
    avisos,
    embarquesIgnorados,
    caixas,
    relatorio,
    diagnostico: diag.finalizar(),
  }
}

async function complementarCaixasAtlas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
  linhas: LinhaPedidoPlanilha[],
  diag: DiagnosticoImportacao,
  skuPorCodigo: Map<string, string>,
  detalhes: Map<string, DetalhePedidoImportacao>,
) {
  const caixas = {
    criadas: 0,
    vinculadas: 0,
    conflitos: [] as string[],
    falhas: [] as string[],
    composicaoCriada: 0,
    composicaoReutilizada: 0,
    linhasQtdDesconhecida: 0,
    vinculosQtdIndefinida: 0,
    linhasDistribuicao: [] as Array<number | null>,
    pedidosSemCaixa: [] as string[],
    erros: [] as ErroImportacao[],
  }
  const porNumero = new Map<string, LinhaPedidoPlanilha[]>()
  for (const linha of linhas) {
    const numero = linha.numero.trim()
    if (!numero) continue
    const grupo = porNumero.get(numero) || []
    grupo.push(linha)
    porNumero.set(numero, grupo)
  }
  const numeros = [...porNumero.keys()]
  if (!numeros.length) return caixas

  const leitura = caixasCompartilhadasEntreEmbarques(linhas)
  for (const ambigua of leitura.ambiguas) {
    const texto = ambigua.numero ? `Pedido ${ambigua.numero}: ${ambigua.erro}` : ambigua.erro
    caixas.falhas.push(texto)
    caixas.erros.push({
      numero: ambigua.numero || null,
      linha: null,
      sku: null,
      caixa: ambigua.bruto || null,
      motivo: ambigua.erro,
      etapa: 'leitura_caixa',
      gravado: 'Nenhuma caixa foi gravada a partir desta célula.',
    })
    if (ambigua.numero) detalhePedido(detalhes, ambigua.numero).erros.push(texto)
  }
  const bloqueadas = new Set<string>()
  for (const compartilhada of leitura.compartilhadas) {
    bloqueadas.add(compartilhada.codigo)
    const texto = `A caixa ${compartilhada.codigo} aparece nos embarques ${compartilhada.numeros.join(', ')}. Ela não foi cadastrada.`
    caixas.conflitos.push(texto)
    caixas.erros.push({
      numero: compartilhada.numeros[0] || null,
      linha: null,
      sku: null,
      caixa: compartilhada.codigo,
      motivo: texto,
      etapa: 'cadastro_caixas',
      gravado: 'A caixa não foi cadastrada.',
    })
    for (const numero of compartilhada.numeros) {
      const ficha = detalhePedido(detalhes, numero)
      ficha.caixasRejeitadas += 1
      ficha.erros.push(texto)
    }
  }
  for (const [numero, linhasPedido] of porNumero) {
    const temCodigo = codigosCaixaDoPedido(linhasPedido).length > 0
    const temErro = linhasPedido.some((linha) => {
      const bruto = String(linha.codigoFornecedor || '').trim()
      return Boolean(bruto) && !codigosCaixaDoPedido([linha]).length
    })
    if (!temCodigo && !temErro) {
      caixas.pedidosSemCaixa.push(numero)
      detalhePedido(detalhes, numero).avisos.push('Pedido importado sem caixa física identificada.')
    }
  }

  diag.etapa('cadastro_caixas')
  const pedidosBusca = await buscarEmBlocos<{ id: string; numero: string; fornecedor_id: string | null }>(
    numeros,
    (bloco, from, to) =>
      supabase
        .from('com_pedidos')
        .select('id, numero, fornecedor_id')
        .eq('empresa_id', empresaId)
        .in('numero', bloco)
        .range(from, to),
    diag,
  )
  if (pedidosBusca.error) {
    const texto = `As caixas não foram cadastradas (${pedidosBusca.error}). Pedidos e itens permanecem. Importe de novo para retomar só as caixas.`
    caixas.falhas.push(texto)
    caixas.erros.push({
      numero: null,
      linha: null,
      sku: null,
      caixa: null,
      motivo: texto,
      etapa: 'cadastro_caixas',
      gravado: 'Pedidos e itens permanecem. Caixas desta tentativa não foram cadastradas.',
    })
    return caixas
  }

  diag.etapa('planejamento_composicao')
  const idsPedidos = pedidosBusca.rows.map((pedido) => pedido.id)
  const itensBusca = await buscarEmBlocos<{
    id: string
    sku_id: string | null
    quantidade: number
    pedido_id: string
  }>(
    idsPedidos,
    (bloco, from, to) =>
      supabase
        .from('com_pedido_itens')
        .select('id, sku_id, quantidade, pedido_id')
        .eq('empresa_id', empresaId)
        .in('pedido_id', bloco)
        .range(from, to),
    diag,
  )
  if (itensBusca.error) {
    const texto = `A composição das caixas não foi gravada (${itensBusca.error}). Pedidos e itens permanecem.`
    caixas.falhas.push(texto)
    caixas.erros.push({
      numero: null,
      linha: null,
      sku: null,
      caixa: null,
      motivo: texto,
      etapa: 'planejamento_composicao',
      gravado: 'Pedidos e itens permanecem.',
    })
    return caixas
  }
  const itensPorPedido = new Map<string, { id: string; sku_id: string | null; quantidade: number }[]>()
  for (const item of itensBusca.rows) {
    const grupo = itensPorPedido.get(item.pedido_id) || []
    grupo.push(item)
    itensPorPedido.set(item.pedido_id, grupo)
  }

  for (const pedido of pedidosBusca.rows) {
    const numero = String(pedido.numero || '').trim()
    const linhasPedido = porNumero.get(numero) || []
    const ficha = detalhePedido(detalhes, numero)
    const codigos = codigosCaixaDoPedido(linhasPedido).filter((codigo) => !bloqueadas.has(codigo))
    if (codigos.length) {
      diag.etapa('cadastro_caixas')
      diag.chamada()
      const { data, error } = await supabase.rpc('com_registrar_caixas_fisicas', {
        p_pedido: pedido.id,
        p_codigos: codigos,
      })
      if (error) {
        const texto = `Pedido ${numero}: as caixas não foram cadastradas (${error.message}). O pedido e os itens permanecem. Importe de novo para retomar só as caixas.`
        caixas.falhas.push(texto)
        caixas.erros.push({
          numero,
          linha: null,
          sku: null,
          caixa: null,
          motivo: error.message,
          etapa: 'cadastro_caixas',
          gravado: 'O pedido e os itens permanecem. As caixas deste pedido não foram cadastradas nesta tentativa.',
        })
        ficha.erros.push(texto)
        continue
      }
      for (const row of (data || []) as { codigo: string; resultado: string; detalhe: string | null }[]) {
        if (row.resultado === 'criada') {
          caixas.criadas += 1
          ficha.caixasCadastradas += 1
        } else if (row.resultado === 'vinculada') {
          caixas.vinculadas += 1
          ficha.caixasExistentes += 1
        } else if (row.resultado === 'conflito') {
          const texto = `Pedido ${numero}: a caixa ${row.codigo} já está no pedido ${row.detalhe || 'outro'}. A associação parou nessa caixa e ela não foi transferida.`
          caixas.conflitos.push(texto)
          caixas.erros.push({
            numero,
            linha: null,
            sku: null,
            caixa: row.codigo,
            motivo: texto,
            etapa: 'cadastro_caixas',
            gravado: 'A caixa não foi transferida.',
          })
          ficha.caixasRejeitadas += 1
          ficha.erros.push(texto)
        }
      }
    }
    await complementarComposicaoCaixa(
      supabase,
      empresaId,
      pedido,
      linhasPedido,
      caixas,
      bloqueadas,
      diag,
      skuPorCodigo,
      itensPorPedido.get(pedido.id) || [],
      ficha,
    )
  }
  return caixas
}

async function complementarComposicaoCaixa(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
  pedido: { id: string; numero: string; fornecedor_id: string | null },
  linhas: LinhaPedidoPlanilha[],
  caixas: {
    conflitos: string[]
    falhas: string[]
    composicaoCriada: number
    composicaoReutilizada: number
    linhasQtdDesconhecida: number
    vinculosQtdIndefinida: number
    linhasDistribuicao: Array<number | null>
    erros: ErroImportacao[]
  },
  bloqueadas: Set<string>,
  diag: DiagnosticoImportacao,
  skuJaClassificados: Map<string, string>,
  itens: { id: string; sku_id: string | null; quantidade: number }[],
  ficha: DetalhePedidoImportacao,
) {
  const numero = String(pedido.numero || '').trim()
  const skuPorCodigo = new Map(skuJaClassificados)
  if (skuPorCodigo.size === 0) {
    const skuIds = [...new Set(itens.map((item) => item.sku_id).filter(Boolean))] as string[]
    const skuPorId = new Map<string, string>()
    if (skuIds.length) {
      const skus = await buscarEmBlocos<{ id: string; codigo: string }>(
        skuIds,
        (bloco, from, to) =>
          supabase.from('cad_skus').select('id, codigo').eq('empresa_id', empresaId).in('id', bloco).range(from, to),
        diag,
      )
      if (skus.error) {
        const texto = `Pedido ${numero}: a composição das caixas não foi gravada (${skus.error}).`
        caixas.falhas.push(texto)
        caixas.erros.push({
          numero,
          linha: null,
          sku: null,
          caixa: null,
          motivo: skus.error,
          etapa: 'planejamento_composicao',
          gravado: 'Pedido e itens permanecem. A composição deste pedido não foi gravada.',
        })
        return
      }
      for (const sku of skus.rows) skuPorId.set(sku.id, String(sku.codigo))
    }
    for (const [id, codigo] of skuPorId) skuPorCodigo.set(codigo, id)
    const codigosLinha = [...new Set(linhas.map((linha) => linha.item.trim()).filter(Boolean))]
    if (pedido.fornecedor_id && codigosLinha.length) {
      const deparas = await buscarEmBlocos<{ sku_id: string; codigo_parceiro: string }>(
        codigosLinha,
        (bloco, from, to) =>
          supabase
            .from('cad_sku_depara')
            .select('sku_id, codigo_parceiro')
            .eq('empresa_id', empresaId)
            .eq('pessoa_id', pedido.fornecedor_id)
            .eq('ativo', true)
            .in('codigo_parceiro', bloco)
            .range(from, to),
        diag,
      )
      if (deparas.error) {
        const texto = `Pedido ${numero}: a composição das caixas não foi gravada (${deparas.error}).`
        caixas.falhas.push(texto)
        caixas.erros.push({
          numero,
          linha: null,
          sku: null,
          caixa: null,
          motivo: deparas.error,
          etapa: 'planejamento_composicao',
          gravado: 'Pedido e itens permanecem. A composição deste pedido não foi gravada.',
        })
        return
      }
      for (const row of deparas.rows) {
        if (!skuPorCodigo.has(String(row.codigo_parceiro))) {
          skuPorCodigo.set(String(row.codigo_parceiro), row.sku_id)
        }
      }
    }
  }
  diag.etapa('planejamento_composicao')
  const plano = planejarComposicaoCaixas(
    linhas.map((linha) => ({
      item: linha.item,
      quantidade: linha.quantidade,
      codigoFornecedor: linha.codigoFornecedor,
      skuId: skuPorCodigo.get(linha.item.trim()) || null,
    })),
    itens
      .filter((item) => item.sku_id)
      .map((item) => ({
        id: item.id as string,
        skuId: item.sku_id as string,
        quantidade: Number(item.quantidade),
      })),
  )
  caixas.linhasQtdDesconhecida += plano.linhasQtdDesconhecida
  caixas.linhasDistribuicao.push(...(plano.linhasDistribuicao || []))
  caixas.vinculosQtdIndefinida += plano.vinculosQtdIndefinida || 0
  if (plano.linhasQtdDesconhecida) {
    ficha.avisos.push(
      `${plano.linhasQtdDesconhecida} linha(s) com distribuição de quantidade por caixa desconhecida.`,
    )
  }
  for (const erro of plano.erros) {
    const texto = `Pedido ${numero}: ${erro}`
    caixas.falhas.push(texto)
    caixas.erros.push({
      numero,
      linha: null,
      sku: null,
      caixa: null,
      motivo: erro,
      etapa: 'planejamento_composicao',
      gravado: 'O vínculo desta linha não foi gravado.',
    })
    ficha.erros.push(texto)
  }
  const vinculos = plano.vinculos.filter((vinculo) => !bloqueadas.has(vinculo.codigo))
  if (!vinculos.length) return
  diag.etapa('gravacao_composicao')
  diag.chamada()
  const { data, error } = await supabase.rpc('com_registrar_composicao_caixas', {
    p_pedido: pedido.id,
    p_itens: vinculos.map((vinculo) => ({
      codigo: vinculo.codigo,
      pedido_item_id: vinculo.pedidoItemId,
      quantidade: vinculo.quantidade,
    })),
  })
  if (error) {
    const texto = `Pedido ${numero}: a composição das caixas não foi gravada (${error.message}). Pedido, itens e caixas permanecem.`
    caixas.falhas.push(texto)
    caixas.erros.push({
      numero,
      linha: null,
      sku: null,
      caixa: null,
      motivo: error.message,
      etapa: 'gravacao_composicao',
      gravado: 'Pedido, itens e caixas permanecem. A composição deste pedido não foi gravada nesta tentativa.',
    })
    ficha.erros.push(texto)
    return
  }
  for (const row of (data || []) as { codigo: string; resultado: string; detalhe: string | null }[]) {
    if (row.resultado === 'criada') {
      caixas.composicaoCriada += 1
      ficha.vinculosCadastrados += 1
    } else if (row.resultado === 'reutilizada') {
      caixas.composicaoReutilizada += 1
      ficha.vinculosExistentes += 1
    } else if (row.resultado === 'conflito') {
      const texto = `Pedido ${numero}: caixa ${row.codigo}: ${row.detalhe || 'composição divergente'}. O vínculo existente foi mantido.`
      caixas.conflitos.push(texto)
      caixas.erros.push({
        numero,
        linha: null,
        sku: null,
        caixa: row.codigo,
        motivo: texto,
        etapa: 'gravacao_composicao',
        gravado: 'O vínculo existente foi mantido.',
      })
      ficha.vinculosRejeitados += 1
      ficha.erros.push(texto)
    }
  }
}

async function lerConfig(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
): Promise<ComConfig | null> {
  const { data } = await supabase
    .from('com_config')
    .select('empresa_id, aprovacao_ativa, nivel1_grupo_id, nivel1_teto, nivel2_grupo_id, nivel2_a_partir')
    .eq('empresa_id', empresaId)
    .maybeSingle()
  return (data as ComConfig | null) ?? null
}

export async function decidirPedido(formData: FormData) {
  const { error, me } = await gate('compras_aprovacao', 'edit')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const pedidoId = String(formData.get('pedido_id') || '')
  const decisao = String(formData.get('decisao') || '')
  const motivo = String(formData.get('motivo') || '').trim() || null
  if (!pedidoId || (decisao !== 'aprovado' && decisao !== 'recusado')) {
    return { error: 'Decisão inválida.' }
  }
  if (decisao === 'recusado' && !motivo) return { error: 'Informe o motivo da recusa.' }

  const supabase = await createClient()
  const { data: pedido } = await supabase
    .from('com_pedidos')
    .select('id, empresa_id, status, valor_total, criador_usuario_id')
    .eq('id', pedidoId)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (!pedido) return { error: 'Pedido não encontrado.' }
  if (pedido.status !== 'aguardando_aprovacao') return { error: 'Este pedido não está aguardando aprovação.' }

  const isAdmin = me.role_global === 'superadmin' || me.role_global === 'admin'
  if (!isAdmin && pedido.criador_usuario_id && pedido.criador_usuario_id === me.id) {
    return { error: 'Quem lançou o pedido não aprova a própria compra.' }
  }

  const config = await lerConfig(supabase, me.empresa_id)
  const exigidos = niveisExigidos(config, Number(pedido.valor_total))
  if (exigidos === 0) return { error: 'A alçada está desligada para esta empresa.' }

  const { data: feitas } = await supabase
    .from('com_pedido_aprovacoes')
    .select('nivel')
    .eq('pedido_id', pedidoId)
    .eq('empresa_id', me.empresa_id)
  const niveisFeitos = new Set((feitas || []).map((f) => f.nivel))
  const nivel = !niveisFeitos.has(1) ? 1 : 2
  if (nivel > exigidos) return { error: 'Este pedido já cumpriu a alçada.' }

  const grupoEsperado = nivel === 1 ? config?.nivel1_grupo_id : config?.nivel2_grupo_id
  if (!isAdmin && grupoEsperado && me.grupo_id !== grupoEsperado) {
    return { error: `Seu grupo não é o aprovador do nível ${nivel}.` }
  }

  const { error: aprErr } = await supabase.from('com_pedido_aprovacoes').insert({
    empresa_id: me.empresa_id,
    pedido_id: pedidoId,
    nivel,
    usuario_id: me.id,
    decisao,
    motivo,
  })
  if (aprErr) return { error: aprErr.message }

  const novoStatus =
    decisao === 'recusado' || nivel >= exigidos ? (decisao === 'recusado' ? 'recusado' : 'aprovado') : 'aguardando_aprovacao'

  const { error: upErr } = await supabase
    .from('com_pedidos')
    .update({ status: novoStatus })
    .eq('id', pedidoId)
    .eq('empresa_id', me.empresa_id)
  if (upErr) return { error: upErr.message }

  await espelharPedidoFunil(supabase, pedidoId)
  revalidatePath(`/cockpit/compras/pedidos/${pedidoId}`)
  revalidatePath('/cockpit/compras/pedidos')
  return { ok: true }
}

function parseValorAlcada(raw: string): number | null | 'invalido' {
  const texto = raw.trim()
  if (!texto) return null
  const n = Number(texto.replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) return 'invalido'
  return n
}

export async function salvarConfigCompras(formData: FormData) {
  const { error, me } = await gate('compras_config', 'edit')
  if (error || !me) return { error: error || 'Sem permissão.' }

  const supabase = await createClient()
  const piso1 = parseValorAlcada(String(formData.get('nivel1_teto') || ''))
  const piso2 = parseValorAlcada(String(formData.get('nivel2_a_partir') || ''))
  const pctRaw = parseValorAlcada(String(formData.get('discrepancia_valor_pct') || ''))
  if (piso1 === 'invalido' || piso2 === 'invalido' || pctRaw === 'invalido') {
    return { error: 'Informe valores numéricos válidos.' }
  }
  if (pctRaw != null && pctRaw > 100) return { error: 'O percentual de discrepância vai de 0 a 100.' }

  const nivel1Grupo = String(formData.get('nivel1_grupo_id') || '') || null
  const nivel2Grupo = String(formData.get('nivel2_grupo_id') || '') || null
  const grupoDiscrepancia = String(formData.get('discrepancia_grupo_id') || '') || null
  const aprovacaoAtiva = formData.get('aprovacao_ativa') === 'on'
  const base1 = piso1 ?? 0

  if (piso2 != null && piso2 <= base1) {
    return { error: 'O valor da 2ª alçada precisa ser maior que o da 1ª.' }
  }
  if (nivel2Grupo && piso2 == null) return { error: 'Informe o valor da 2ª alçada.' }

  const limpezas = ['transferencia', 'baixa_manual', 'baixa_agendada']
  const agendas = ['diaria', 'semanal', 'mensal']
  const limpezaImportados = limpezas.includes(String(formData.get('importados_limpeza') || ''))
    ? String(formData.get('importados_limpeza'))
    : 'baixa_manual'
  const agendaRaw = String(formData.get('importados_agenda') || '')
  const agendaImportados = agendas.includes(agendaRaw) ? agendaRaw : null
  if (limpezaImportados === 'baixa_agendada' && !agendaImportados) {
    return { error: 'Escolha a agenda da baixa automática: diária, semanal ou mensal.' }
  }

  const importadosLigados = formData.get('recebimento_importados') === 'on'
  const fornecedorImportacao = String(formData.get('fornecedor_importacao_id') || '') || null
  if (importadosLigados && !fornecedorImportacao) {
    return { error: 'Selecione o fornecedor usado na importação desta empresa.' }
  }
  if (fornecedorImportacao) {
    const { data: forn } = await supabase
      .from('crm_leads')
      .select('id')
      .eq('id', fornecedorImportacao)
      .eq('empresa_id', me.empresa_id)
      .contains('papeis', ['fornecedor'])
      .maybeSingle()
    if (!forn) return { error: 'O fornecedor precisa estar cadastrado nesta empresa.' }
  }

  const minutosTexto = String(formData.get('inatividade_operador_minutos') || '').trim()
  const minutosInatividade = minutosTexto ? Number(minutosTexto) : 120
  if (!Number.isInteger(minutosInatividade) || minutosInatividade < 15 || minutosInatividade > 480) {
    return { error: 'O tempo de inatividade do operador vai de 15 a 480 minutos.' }
  }

  const modeloPlanilha = String(formData.get('planilha_pedido_modelo') || PLANILHA_PEDIDO_MODELO_PADRAO)
  if (!isModeloPlanilhaPedido(modeloPlanilha)) {
    return { error: 'Escolha um modelo de planilha de pedidos.' }
  }

  const payload: Record<string, unknown> = {
    empresa_id: me.empresa_id,
    aprovacao_ativa: aprovacaoAtiva,
    nivel1_grupo_id: nivel1Grupo,
    nivel1_teto: piso1,
    nivel2_grupo_id: nivel2Grupo,
    nivel2_a_partir: piso2,
    recebimento_por_caixa: formData.get('recebimento_por_caixa') === 'on',
    recebimento_importados: importadosLigados,
    fornecedor_importacao_id: fornecedorImportacao,
    importados_limpeza: limpezaImportados,
    importados_agenda: limpezaImportados === 'baixa_agendada' ? agendaImportados : null,
    impressora_etiqueta: 'prevista',
    local_entrada_id: String(formData.get('local_entrada_id') || '') || null,
    discrepancia_valor_pct: pctRaw,
    discrepancia_grupo_id: pctRaw == null ? null : grupoDiscrepancia,
    planilha_pedido_modelo: modeloPlanilha,
    inatividade_operador_minutos: minutosInatividade,
    updated_at: new Date().toISOString(),
  }

  if (formData.has('classes_abc_reposicao_enviado')) {
    const permitidas = new Set(['A', 'B', 'C'])
    const vistas = new Set<string>()
    const classesAbc: string[] = []
    for (const bruto of formData.getAll('classes_abc_reposicao')) {
      const classe = String(bruto).trim().toUpperCase()
      if (!permitidas.has(classe)) {
        return { error: 'Informe apenas as classes A, B e C no planejamento de reposição.' }
      }
      if (vistas.has(classe)) continue
      vistas.add(classe)
      classesAbc.push(classe)
    }
    payload.classes_abc_reposicao = classesAbc
  }
  const { error: upErr } = await supabase.from('com_config').upsert(payload, { onConflict: 'empresa_id' })
  if (upErr) return { error: upErr.message }
  revalidatePath('/cockpit/compras/configuracao')
  return { ok: true }
}
