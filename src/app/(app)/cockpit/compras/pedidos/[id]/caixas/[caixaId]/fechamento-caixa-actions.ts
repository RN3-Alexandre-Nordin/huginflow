'use server'

import { revalidatePath } from 'next/cache'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

export type FechamentoCaixa = {
  id: string
  caixa_id: string
  pedido_id: string
  status: 'em_analise' | 'aprovada' | 'rejeitada' | 'invalidada'
  solicitada_em: string
  decisao: 'aprovada' | 'rejeitada' | 'sem_divergencia' | null
  decidida_em: string | null
  observacao: string | null
  proxima_etapa: boolean
  itens: {
    id: string
    tipo: 'falta' | 'sobra' | 'produto_diferente'
    pedido_item_id: string | null
    quantidade_prevista: number | null
    quantidade_encontrada: number | null
    diferenca: number | null
    codigo_lido: string | null
    descricao_informada: string | null
    sku_id: string | null
    sku_codigo: string | null
    unidade: string | null
    observacao: string | null
  }[]
}

async function gate() {
  const me = await getMyProfile()
  if (!me?.empresa_id) return { error: 'Sessão sem empresa.' as const, supabase: null }
  const isSuper = me.role_global === 'superadmin'
  if (!isSuper && !(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: 'Addon Compras não está ativo nesta empresa.' as const, supabase: null }
  }
  const pode =
    isSuper ||
    hasPermission(me, 'compras_conferencia', 'create') ||
    hasPermission(me, 'compras_conferencia', 'edit')
  if (!pode) return { error: 'Sem permissão para conferir recebimento.' as const, supabase: null }
  return { error: null, supabase: await createClient(), empresaId: me.empresa_id }
}

function mensagem(error: { message?: string } | null) {
  return error?.message || 'Não foi possível concluir a análise.'
}

export async function obterFechamentoCaixa(caixaId: string) {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase) return { error: acesso.error, fechamento: null as FechamentoCaixa | null }
  const { data, error } = await acesso.supabase.rpc('com_obter_fechamento_caixa', { p_caixa_id: caixaId })
  if (error) return { error: mensagem(error), fechamento: null }
  return { error: null, fechamento: (data || null) as FechamentoCaixa | null }
}

export async function solicitarFechamentoCaixa(pedidoId: string, caixaId: string) {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase) return { error: acesso.error, fechamento: null as FechamentoCaixa | null }
  const { data, error } = await acesso.supabase.rpc('com_solicitar_fechamento_caixa', { p_caixa_id: caixaId })
  if (error) return { error: mensagem(error), fechamento: null }
  revalidatePath(`/cockpit/compras/pedidos/${pedidoId}/caixas/${caixaId}`)
  return { error: null, fechamento: data as FechamentoCaixa }
}

export async function registrarProdutoDiferenteCaixa(input: {
  pedidoId: string
  caixaId: string
  fechamentoId: string
  codigo: string
  descricao: string
  quantidade: number
  observacao: string
}) {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase || !acesso.empresaId) return { error: acesso.error, fechamento: null as FechamentoCaixa | null }
  const codigo = input.codigo.trim()
  let skuId: string | null = null
  if (codigo) {
    const { data: skus, error: erroSku } = await acesso.supabase
      .from('cad_skus')
      .select('id')
      .eq('empresa_id', acesso.empresaId)
      .eq('codigo', codigo)
      .limit(2)
    if (erroSku) return { error: 'Não foi possível validar o SKU nesta empresa.', fechamento: null }
    if ((skus || []).length === 1) skuId = skus![0].id
  }
  const { data, error } = await acesso.supabase.rpc('com_registrar_produto_diferente_caixa', {
    p_fechamento_id: input.fechamentoId,
    p_codigo: codigo,
    p_descricao: input.descricao,
    p_sku_id: skuId,
    p_quantidade: input.quantidade,
    p_observacao: input.observacao,
  })
  if (error) return { error: mensagem(error), fechamento: null }
  revalidatePath(`/cockpit/compras/pedidos/${input.pedidoId}/caixas/${input.caixaId}`)
  return { error: null, fechamento: data as FechamentoCaixa }
}

export async function anotarDivergenciaCaixa(pedidoId: string, caixaId: string, itemId: string, observacao: string) {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase) return { error: acesso.error, fechamento: null as FechamentoCaixa | null }
  const { data, error } = await acesso.supabase.rpc('com_anotar_divergencia_caixa', {
    p_item_id: itemId,
    p_observacao: observacao,
  })
  if (error) return { error: mensagem(error), fechamento: null }
  revalidatePath(`/cockpit/compras/pedidos/${pedidoId}/caixas/${caixaId}`)
  return { error: null, fechamento: data as FechamentoCaixa }
}

export type TotalFechamento = {
  unidade: string
  quantidade_fisica: number
  quantidade_recebivel: number
  quantidade_excedente: number
  quantidade_nao_recebida_saldo: number
  quantidade_faltante: number | null
  quantidade_movimentar: number | null
}

export type PreviaFechamento = {
  pedido: string
  caixa: string
  tentativa_id: string | null
  assinatura_previa: string
  modalidade: 'padrao' | 'temporario' | 'nenhum'
  local_temporario: string | null
  local_id: string | null
  quantidade_recebivel: number | null
  excedente_nao_recebido: number | null
  quantidade_nao_recebida_saldo: number | null
  totais: TotalFechamento[]
  linhas: {
    sku: string
    descricao: string
    quantidade_fisica: number
    quantidade: number
    quantidade_excedente: number
    quantidade_nao_recebida_saldo: number
    quantidade_faltante: number | null
    unidade_compra: string | null
    unidade_estoque: string | null
    fator_conversao: number | null
    quantidade_movimentar: number | null
    local_codigo: string | null
    local_nome: string | null
    controla_lote: boolean
    controla_serie: boolean
  }[]
  bloqueios: string[]
  divergencias: { tipo: string; diferenca: number | null; codigo: string | null }[]
}

export type ResultadoEfetivacao = {
  ok: boolean
  erro?: string
  idempotente?: boolean
  recebimento_id?: string
  pedido?: string
  pedido_status?: string
  caixa?: string
  modalidade?: string
  destino?: string
  quantidade_recebida?: number | null
  excedente_nao_recebido?: number | null
  quantidade_nao_recebida_saldo?: number | null
  totais?: TotalFechamento[]
  sem_recebimento?: boolean
  tentativa_id?: string
  entradas?: string[]
  movimentos?: number
}

export async function listarLocaisDestinoCaixa() {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase || !acesso.empresaId) return { error: acesso.error, locais: [] as { id: string; codigo: string; nome: string }[] }
  const { data, error } = await acesso.supabase
    .from('cad_locais_estoque')
    .select('id, codigo, nome')
    .eq('empresa_id', acesso.empresaId)
    .eq('ativo', true)
    .eq('temporario', true)
    .order('codigo')
    .limit(200)
  if (error) return { error: mensagem(error), locais: [] }
  return { error: null, locais: data || [] }
}

export async function preverFechamentoCaixa(caixaId: string, tentativaId: string, modalidade: 'padrao' | 'temporario' | 'nenhum', localId: string | null) {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase) return { error: acesso.error, previa: null as PreviaFechamento | null }
  const { data, error } = await acesso.supabase.rpc('com_prever_fechamento_caixa', {
    p_caixa_id: caixaId,
    p_tentativa_id: tentativaId,
    p_modalidade: modalidade,
    p_local_id: localId,
  })
  if (error) return { error: mensagem(error), previa: null }
  return { error: null, previa: data as PreviaFechamento }
}

export async function efetivarFechamentoCaixa(
  pedidoId: string,
  caixaId: string,
  tentativaId: string,
  modalidade: 'padrao' | 'temporario' | 'nenhum',
  localId: string | null,
  requisicaoId: string,
  assinaturaPrevia: string,
) {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase) return { error: acesso.error, resultado: null as ResultadoEfetivacao | null }
  const { data, error } = await acesso.supabase.rpc('com_efetivar_fechamento_caixa', {
    p_caixa_id: caixaId,
    p_tentativa_id: tentativaId,
    p_modalidade: modalidade,
    p_local_id: localId,
    p_requisicao_id: requisicaoId,
    p_assinatura_previa: assinaturaPrevia,
  })
  if (error) return { error: mensagem(error), resultado: null }
  const resultado = data as ResultadoEfetivacao
  if (!resultado?.ok) return { error: resultado?.erro || 'O fechamento não foi efetivado.', resultado }
  revalidatePath(`/cockpit/compras/pedidos/${pedidoId}/caixas/${caixaId}`)
  return { error: null, resultado }
}

export async function decidirFechamentoCaixa(pedidoId: string, caixaId: string, fechamentoId: string, decisao: 'aprovar' | 'rejeitar', observacao: string) {
  const acesso = await gate()
  if (acesso.error || !acesso.supabase) return { error: acesso.error, fechamento: null as FechamentoCaixa | null }
  const { data, error } = await acesso.supabase.rpc('com_decidir_fechamento_caixa', {
    p_fechamento_id: fechamentoId,
    p_decisao: decisao,
    p_observacao: observacao,
  })
  if (error) return { error: mensagem(error), fechamento: null }
  revalidatePath(`/cockpit/compras/pedidos/${pedidoId}/caixas/${caixaId}`)
  return { error: null, fechamento: data as FechamentoCaixa }
}
