'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { hasPermission } from '@/utils/permissions'
import { validarLoteEntrada } from '@/lib/estoque/validacao-entrada'
import { processarLoteEntrada } from '@/lib/estoque/processar-entrada'
import { parseNfeXml } from '@/lib/estoque/parser-nfe-xml'
import type { ItemEntradaInput, LoteEntradaInput } from '@/lib/estoque/tipos'

const LIST_PATH = '/cockpit/estoque/entradas'

export async function validarEntradaPreviewAction(data: {
  pessoa_id: string
  local_id: string
  origem: 'lote_tela' | 'planilha' | 'nfe_xml'
  documento?: string
  nfe_chave?: string
  observacao?: string
  itens: ItemEntradaInput[]
}) {
  const me = await getMyProfile()
  if (!me?.empresa_id) return { error: 'Usuário não autenticado.' }

  const supabase = await createClient()

  const params: LoteEntradaInput = {
    empresa_id: me.empresa_id,
    origem: data.origem,
    pessoa_id: data.pessoa_id,
    local_id: data.local_id,
    documento: data.documento,
    nfe_chave: data.nfe_chave,
    observacao: data.observacao,
    usuario_id: me.id,
    itens: data.itens,
  }

  const validacao = await validarLoteEntrada(params, supabase)
  return { validacao }
}

export async function criarEntradaLoteTelaAction(data: {
  pessoa_id: string
  local_id: string
  documento?: string
  observacao?: string
  movimento_em?: string
  itens: ItemEntradaInput[]
}) {
  const me = await getMyProfile()
  const isSuperAdmin = me?.role_global === 'superadmin'

  const canCreate =
    isSuperAdmin ||
    hasPermission(me, 'estoque_entradas', 'create') ||
    hasPermission(me, 'estoque', 'edit')

  if (!canCreate) {
    return { error: 'Sem permissão para registrar entradas de estoque.' }
  }

  if (!data.pessoa_id) {
    return { error: 'Selecione o fornecedor em Cadastros → Pessoas.' }
  }

  if (!data.local_id) {
    return { error: 'Selecione o local de estoque de destino.' }
  }

  if (!data.itens || data.itens.length === 0) {
    return { error: 'Adicione ao menos um item para registrar a entrada.' }
  }

  const empresaId = me?.empresa_id ?? ''
  if (!empresaId) return { error: 'Empresa não identificada.' }

  const supabase = await createClient()

  const params: LoteEntradaInput = {
    empresa_id: empresaId,
    origem: 'lote_tela',
    pessoa_id: data.pessoa_id,
    local_id: data.local_id,
    documento: data.documento,
    observacao: data.observacao,
    usuario_id: me.id,
    movimento_em: data.movimento_em,
    itens: data.itens,
  }

  const resultado = await processarLoteEntrada(params, supabase)

  revalidatePath(LIST_PATH)
  revalidatePath('/cockpit/estoque')
  revalidatePath('/cockpit/estoque/cardex')
  revalidatePath('/cockpit/estoque/saldos')

  return resultado
}

export async function criarEntradaPlanilhaAction(data: {
  pessoa_id: string
  local_id: string
  documento?: string
  observacao?: string
  movimento_em?: string
  itens: ItemEntradaInput[]
}) {
  const me = await getMyProfile()
  const isSuperAdmin = me?.role_global === 'superadmin'

  const canCreate =
    isSuperAdmin ||
    hasPermission(me, 'estoque_entradas', 'create') ||
    hasPermission(me, 'estoque', 'edit')

  if (!canCreate) {
    return { error: 'Sem permissão para registrar entradas de estoque.' }
  }

  if (!data.pessoa_id) {
    return { error: 'Selecione o fornecedor em Cadastros → Pessoas.' }
  }

  if (!data.local_id) {
    return { error: 'Selecione o local de estoque de destino.' }
  }

  if (!data.itens || data.itens.length === 0) {
    return { error: 'A planilha não possui itens válidos para entrada.' }
  }

  const empresaId = me?.empresa_id ?? ''
  if (!empresaId) return { error: 'Empresa não identificada.' }

  const supabase = await createClient()

  const params: LoteEntradaInput = {
    empresa_id: empresaId,
    origem: 'planilha',
    pessoa_id: data.pessoa_id,
    local_id: data.local_id,
    documento: data.documento,
    observacao: data.observacao,
    usuario_id: me.id,
    movimento_em: data.movimento_em,
    itens: data.itens,
  }

  const resultado = await processarLoteEntrada(params, supabase)

  revalidatePath(LIST_PATH)
  revalidatePath('/cockpit/estoque')
  revalidatePath('/cockpit/estoque/cardex')
  revalidatePath('/cockpit/estoque/saldos')

  return resultado
}

export async function parseNfeXmlAction(xmlContent: string) {
  const me = await getMyProfile()
  if (!me?.empresa_id) return { error: 'Usuário não autenticado.' }

  const parsed = parseNfeXml(xmlContent)
  if (!parsed.sucesso) {
    return { error: parsed.erro || 'Falha ao interpretar XML da NF-e.' }
  }

  const supabase = await createClient()

  // 1. Busca emitente/fornecedor por documento em crm_leads (somente leitura)
  let fornecedorEncontrado: { id: string; nome: string; documento: string | null } | null = null
  if (parsed.fornecedorCnpj) {
    const cnpjNumerico = parsed.fornecedorCnpj.replace(/\D/g, '')
    const { data: leads } = await supabase
      .from('crm_leads')
      .select('id, nome, documento')
      .eq('empresa_id', me.empresa_id)
      .eq('ativo', true)
      .contains('papeis', ['fornecedor'])
      .limit(200)

    const match = leads?.find((l: { id: string; nome: string; documento: string | null }) => {
      const c = l.documento ? l.documento.replace(/\D/g, '') : ''
      return c === cnpjNumerico && cnpjNumerico.length > 0
    })

    if (match) {
      fornecedorEncontrado = match
    }
  }

  // 2. Checa duplicidade da chave da NF-e no sistema (§6.4)
  let nfeDuplicada = false
  let loteDuplicado: { id: string; numero: string | null; status: string } | null = null
  if (parsed.chaveNfe) {
    const { data: chaveExistente } = await supabase
      .from('est_entrada_lotes')
      .select('id, numero, status')
      .eq('empresa_id', me.empresa_id)
      .eq('nfe_chave', parsed.chaveNfe)
      .in('status', ['concluido', 'parcial', 'processando'])
      .maybeSingle()

    if (chaveExistente) {
      nfeDuplicada = true
      loteDuplicado = chaveExistente
    }
  }

  return {
    parsed,
    fornecedorEncontrado,
    nfeDuplicada,
    loteDuplicado,
  }
}

export async function criarEntradaNfeXmlAction(data: {
  pessoa_id: string
  local_id: string
  xml_content: string
  documento?: string
  observacao?: string
  justificativaGeral?: string
  nfe_xml_nome?: string
  /** sku_id resolvido na UI (após de-para / cadastro rápido) */
  skuOverrides?: Record<number, string>
  /** Completar rastro ausente no XML quando SKU controla lote */
  loteOverrides?: Record<
    number,
    { numero_lote?: string; data_validade?: string; data_fabricacao?: string }
  >
}) {
  const me = await getMyProfile()
  const isSuperAdmin = me?.role_global === 'superadmin'

  const canCreate =
    isSuperAdmin ||
    hasPermission(me, 'estoque_entradas', 'create') ||
    hasPermission(me, 'estoque', 'edit')

  if (!canCreate) {
    return { error: 'Sem permissão para registrar entradas de estoque.' }
  }

  if (!data.pessoa_id) {
    return { error: 'Confirme ou cadastre o fornecedor emitente da NF-e.' }
  }

  if (!data.local_id) {
    return { error: 'Selecione o local de estoque de destino.' }
  }

  const parsed = parseNfeXml(data.xml_content)
  if (!parsed.sucesso) {
    return { error: parsed.erro || 'Falha ao interpretar XML da NF-e.' }
  }

  const empresaId = me?.empresa_id ?? ''
  if (!empresaId) return { error: 'Empresa não identificada.' }

  const supabase = await createClient()

  const itens: ItemEntradaInput[] = parsed.itens.map((it) => {
    const ov = data.loteOverrides?.[it.linha]
    return {
      linha: it.linha,
      codigo_parceiro: it.codigo_parceiro,
      sku_id: data.skuOverrides?.[it.linha] || null,
      unidade_origem: it.unidade_origem,
      quantidade_origem: it.quantidade_origem,
      justificativa: data.justificativaGeral || 'Entrada importada via XML NF-e',
      numero_lote: ov?.numero_lote?.trim() || it.numero_lote || null,
      data_validade: ov?.data_validade?.trim() || it.data_validade || null,
      data_fabricacao: ov?.data_fabricacao?.trim() || it.data_fabricacao || null,
    }
  })

  const { data: rpcRes, error: rpcErr } = await supabase.rpc('est_processar_entrada_atomica', {
    p_pessoa_id: data.pessoa_id,
    p_local_id: data.local_id,
    p_itens: itens.map((it, idx) => ({
      linha: it.linha,
      codigo_parceiro: it.codigo_parceiro,
      sku_id: it.sku_id,
      unidade_origem: it.unidade_origem,
      quantidade_origem: it.quantidade_origem,
      justificativa: it.justificativa,
      numero_lote: it.numero_lote,
      data_validade: it.data_validade,
      data_fabricacao: it.data_fabricacao,
      numero_serie: parsed.itens[idx]?.n_serie || null,
    })),
    p_documento: data.documento || (parsed.numeroNfe ? `NF-e ${parsed.numeroNfe}` : 'NF-e XML'),
    p_nfe_chave: parsed.chaveNfe || null,
    p_nfe_xml_nome: data.nfe_xml_nome || null,
    p_observacao:
      data.observacao ||
      (parsed.fornecedorNome ? `Emitente: ${parsed.fornecedorNome}` : null),
    p_movimento_em: parsed.emissaoEm || null,
  })

  revalidatePath(LIST_PATH)
  revalidatePath('/cockpit/estoque')
  revalidatePath('/cockpit/estoque/cardex')
  revalidatePath('/cockpit/estoque/saldos')

  if (rpcErr) {
    return {
      sucesso: false,
      itensValidos: 0,
      itensComErro: itens.length,
      mensagem: rpcErr.message || 'Falha ao efetivar a NF-e.',
      erroResumo: rpcErr.message || null,
    }
  }

  const resultado = (rpcRes || {}) as {
    sucesso?: boolean
    loteId?: string
    numero?: string
    status?: string
    itensValidos?: number
    itensComErro?: number
    mensagem?: string
    erroResumo?: string | null
  }

  return {
    sucesso: Boolean(resultado.sucesso && resultado.loteId),
    loteId: resultado.loteId,
    numero: resultado.numero,
    status: resultado.status,
    itensValidos: resultado.itensValidos ?? 0,
    itensComErro: resultado.itensComErro ?? 0,
    mensagem: resultado.mensagem || 'Falha ao efetivar a NF-e.',
    erroResumo: resultado.erroResumo ?? null,
  }
}
