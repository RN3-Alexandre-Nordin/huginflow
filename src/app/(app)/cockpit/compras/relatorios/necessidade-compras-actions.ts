'use server'

import { revalidatePath } from 'next/cache'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { runNecessidadeGeracaoDados } from '@/lib/compras/relatorios/queries'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

async function gateCreate() {
  const me = await getMyProfile()
  if (!me?.empresa_id) return { error: 'Sessão sem empresa.' as const, me: null }
  const isSuper = me.role_global === 'superadmin'
  if (!isSuper && !(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: 'Addon Compras não está ativo nesta empresa.' as const, me: null }
  }
  if (!isSuper && !hasPermission(me, 'compras_pedidos', 'create')) {
    return { error: 'Sem permissão para criar pedido de compra.' as const, me: null }
  }
  return { error: null, me }
}

export async function carregarDadosGeracaoPedido(skuIds: string[]) {
  const { error, me } = await gateCreate()
  if (error || !me?.empresa_id) return { error: error || 'Sem permissão.' }

  const supabase = await createClient()
  return runNecessidadeGeracaoDados(me.empresa_id, skuIds, supabase)
}

export async function gerarPedidoReposicao(input: {
  chave: string
  fornecedorId: string
  compradorPessoaId: string
  tipo: string
  previsaoChegada: string
  itens: Array<{ sku_id: string; quantidade: number; unidade: string; preco_unitario: number }>
}) {
  const { error, me } = await gateCreate()
  if (error || !me?.empresa_id) return { error: error || 'Sem permissão.' }

  const chave = String(input.chave || '').trim()
  if (!/^[0-9a-f-]{36}$/i.test(chave)) return { error: 'Confirmação inválida. Feche o modal e tente de novo.' }
  if (!input.fornecedorId) return { error: 'Confirme o fornecedor.' }
  if (!input.compradorPessoaId) return { error: 'Selecione o comprador responsável.' }
  if (input.tipo !== 'produtivo' && input.tipo !== 'consumo') {
    return { error: 'Tipo de compra de material inválido.' }
  }
  if (!input.previsaoChegada) return { error: 'Informe a previsão de chegada.' }
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return { error: 'Inclua ao menos um item.' }
  }

  const supabase = await createClient()
  const { data, error: rpcErr } = await supabase.rpc('com_rpc_gerar_pedido_reposicao', {
    p_empresa_id: me.empresa_id,
    p_chave: chave,
    p_fornecedor_id: input.fornecedorId,
    p_comprador_pessoa_id: input.compradorPessoaId,
    p_tipo: input.tipo,
    p_previsao_chegada: input.previsaoChegada,
    p_itens: input.itens,
  })

  if (rpcErr) {
    const message = rpcErr.message || 'Não foi possível gerar o pedido.'
    return { error: message.replace(/^[A-Z_]+:\s*/, '') }
  }

  const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  if (!payload.id || !payload.numero) {
    return { error: 'O pedido não foi confirmado pelo servidor.' }
  }

  revalidatePath('/cockpit/compras/relatorios/necessidade-compras')
  revalidatePath('/cockpit/compras/pedidos')
  return {
    ok: true as const,
    id: String(payload.id),
    numero: String(payload.numero),
    status: String(payload.status || ''),
    idempotente: payload.idempotente === true,
  }
}
