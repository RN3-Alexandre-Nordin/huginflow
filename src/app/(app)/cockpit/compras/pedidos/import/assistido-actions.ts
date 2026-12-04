'use server'

import { revalidatePath } from 'next/cache'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { unidadesConfirmadas } from '@/lib/compras/cadastro-assistido.mjs'
import { validarLinhasDepara } from '@/lib/skus/depara-codigo.mjs'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

async function gateSku() {
  const me = await getMyProfile()
  if (!me?.empresa_id) return { error: 'Sessão sem empresa.' as const, me: null, supabase: null }
  const isSuper = me.role_global === 'superadmin'
  if (!isSuper && !(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: 'Addon Compras não está ativo nesta empresa.' as const, me: null, supabase: null }
  }
  if (!isSuper && !hasPermission(me, 'skus', 'create') && !hasPermission(me, 'skus', 'edit')) {
    return { error: 'Sem permissão para manter SKU ou de-para.' as const, me: null, supabase: null }
  }
  return { error: null, me, supabase: await createClient() }
}

async function fornecedorDaEmpresa(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
) {
  const { data: cfg } = await supabase
    .from('com_config')
    .select('fornecedor_importacao_id')
    .eq('empresa_id', empresaId)
    .maybeSingle()
  const id = cfg?.fornecedor_importacao_id as string | null
  if (!id) return { error: 'Configure o fornecedor da importação.' as const, id: null }
  const { data } = await supabase
    .from('crm_leads')
    .select('id')
    .eq('id', id)
    .eq('empresa_id', empresaId)
    .contains('papeis', ['fornecedor'])
    .maybeSingle()
  if (!data) return { error: 'O fornecedor configurado não pertence a esta empresa.' as const, id: null }
  return { error: null, id }
}

export async function confirmarSkuRapidoImportacao(input: {
  codigo: string
  nome: string
  unidadeCompra: string
  unidadeEstoque: string
  fator?: number | null
  conversaoGenerica?: boolean
}) {
  const acesso = await gateSku()
  if (acesso.error || !acesso.me || !acesso.supabase) return { error: acesso.error || 'Sem permissão.' }
  const unidades = unidadesConfirmadas(input.unidadeCompra, input.unidadeEstoque)
  if ('error' in unidades) return { error: unidades.error }
  const codigo = input.codigo.trim()
  const nome = input.nome.trim()
  if (!codigo || !nome) return { error: 'Código e nome são obrigatórios.' }

  const fator = Number(input.fator)
  if (unidades.exigeConversao && !(fator > 0)) {
    return { error: 'Informe o fator de conversão. Ele não é presumido.' }
  }

  const agora = new Date().toISOString()
  const { data: criado, error } = await acesso.supabase
    .from('cad_skus')
    .insert({
      empresa_id: acesso.me.empresa_id,
      codigo,
      nome,
      unidade_venda: unidades.unidade_venda,
      unidade_compra: unidades.unidade_compra,
      unidade_estoque: unidades.unidade_estoque,
      ativo: true,
      updated_at: agora,
    })
    .select('id')
    .single()
  if (error) {
    if (error.code === '23505') return { ok: true as const, jaExistia: true as const }
    return { error: error.message }
  }

  if (unidades.exigeConversao && criado?.id) {
    const { error: convErr } = await acesso.supabase.from('cad_sku_unidade_conversao').insert({
      empresa_id: acesso.me.empresa_id,
      sku_id: input.conversaoGenerica ? null : criado.id,
      unidade_origem: unidades.unidade_compra,
      unidade_destino: unidades.unidade_estoque,
      fator_conversao: fator,
      updated_at: agora,
    })
    if (convErr) return { error: convErr.message, reclassificar: true as const }
  }

  revalidatePath('/cockpit/cadastros/skus')
  return { ok: true as const }
}

export async function associarCodigoImportacao(input: { codigoParceiro: string; skuCodigo: string }) {
  const acesso = await gateSku()
  if (acesso.error || !acesso.me || !acesso.supabase) return { error: acesso.error || 'Sem permissão.' }
  const forn = await fornecedorDaEmpresa(acesso.supabase, acesso.me.empresa_id)
  if (forn.error || !forn.id) return { error: forn.error || 'Fornecedor não configurado.' }

  const { data: sku } = await acesso.supabase
    .from('cad_skus')
    .select('id')
    .eq('empresa_id', acesso.me.empresa_id)
    .eq('codigo', input.skuCodigo.trim())
    .maybeSingle()
  if (!sku) return { error: 'SKU não encontrado nesta empresa. Nenhum cadastro novo foi criado.' }

  const { data: existentes, error: erroLista } = await acesso.supabase
    .from('cad_sku_depara')
    .select('id, sku_id, pessoa_id, codigo_parceiro')
    .eq('empresa_id', acesso.me.empresa_id)
    .eq('pessoa_id', forn.id)
  if (erroLista) return { error: erroLista.message }

  const normalizadas = validarLinhasDepara(
    [{ sku_id: sku.id, pessoa_id: forn.id, codigo_parceiro: input.codigoParceiro, ativo: true }],
    existentes || [],
  )
  if (normalizadas.error) return { error: normalizadas.error }
  if (!normalizadas.rows) return { error: 'Não foi possível validar o de-para.' }

  const { error } = await acesso.supabase.from('cad_sku_depara').insert(
    normalizadas.rows.map((r) => ({
      empresa_id: acesso.me.empresa_id,
      sku_id: r.sku_id,
      pessoa_id: r.pessoa_id,
      codigo_parceiro: r.codigo_parceiro,
      ativo: true,
      updated_at: new Date().toISOString(),
    })),
  )
  if (error) {
    if (error.code === '23505') return { ok: true as const, jaExistia: true as const }
    return { error: error.message }
  }
  revalidatePath('/cockpit/cadastros/sku-depara')
  return { ok: true as const }
}

export async function confirmarConversaoImportacao(input: {
  skuId: string
  origem: string
  destino: string
  fator: number
  generica?: boolean
}) {
  const acesso = await gateSku()
  if (acesso.error || !acesso.me || !acesso.supabase) return { error: acesso.error || 'Sem permissão.' }
  if (!(Number(input.fator) > 0)) return { error: 'Informe o fator de conversão.' }
  const origem = input.origem.trim().toUpperCase()
  const destino = input.destino.trim().toUpperCase()
  if (!origem || !destino || origem === destino) return { error: 'As unidades precisam ser diferentes.' }

  if (!input.generica) {
    const { data: sku } = await acesso.supabase
      .from('cad_skus')
      .select('id')
      .eq('id', input.skuId)
      .eq('empresa_id', acesso.me.empresa_id)
      .maybeSingle()
    if (!sku) return { error: 'SKU inválido para esta empresa.' }
  }

  const { error } = await acesso.supabase.from('cad_sku_unidade_conversao').insert({
    empresa_id: acesso.me.empresa_id,
    sku_id: input.generica ? null : input.skuId,
    unidade_origem: origem,
    unidade_destino: destino,
    fator_conversao: Number(input.fator),
    updated_at: new Date().toISOString(),
  })
  if (error) {
    if (error.code === '23505') return { ok: true as const, jaExistia: true as const }
    return { error: error.message }
  }
  revalidatePath('/cockpit/cadastros/conversoes-um')
  return { ok: true as const }
}
