import Link from 'next/link'
import { Lock } from 'lucide-react'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import BackTextButton from '@/components/BackTextButton'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { hasPermission } from '@/utils/permissions'
import { interfaceConferenciaCaixa } from '@/lib/compras/conferencia-caixa-importada.mjs'
import { createClient } from '@/utils/supabase/server'
import ConferenciaCaixaImportada from './ConferenciaCaixaImportada'
import LerCaixaForm from './LerCaixaForm'

export const metadata = { title: 'Leitura da caixa | HuginFlow' }

export default async function LerCaixaPage({
  params,
}: {
  params: Promise<{ id: string; caixaId: string }>
}) {
  const { id, caixaId } = await params
  const me = await getMyProfile()
  const isSuper = me?.role_global === 'superadmin'
  const podeConferir =
    !!me &&
    (isSuper ||
      hasPermission(me, 'compras_conferencia', 'create') ||
      hasPermission(me, 'compras_conferencia', 'edit'))
  const permitido =
    !!me &&
    (isSuper ||
      (me.empresa_id &&
        (await empresaHasAddon(me.empresa_id, 'compras')) &&
        (podeConferir ||
          hasPermission(me, 'compras_conferencia', 'view') ||
          hasPermission(me, 'compras_pedidos', 'view'))))

  if (!permitido) {
    return (
      <div className="flex flex-col items-center py-20 text-center">
        <Lock className="mb-4 h-10 w-10 text-red-500" />
        <h2 className="text-2xl font-semibold text-white">Acesso interditado</h2>
        <BackTextButton className="mt-6 text-sm text-[#2BAADF]">Voltar</BackTextButton>
      </div>
    )
  }

  const supabase = await createClient()
  const { data: config } = await supabase
    .from('com_config')
    .select('recebimento_por_caixa, planilha_pedido_modelo')
    .eq('empresa_id', me!.empresa_id)
    .maybeSingle()
  if (!config?.recebimento_por_caixa) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-300">
          O recebimento por caixa está desligado. Ligue em Compras, Configuração, aba Recebimento.
        </p>
        <Link href={`/cockpit/compras/pedidos/${id}`} className="text-sm text-[#2BAADF]">
          Voltar ao pedido
        </Link>
      </div>
    )
  }

  const { data: caixa } = await supabase
    .from('com_caixas')
    .select('id, codigo, status, pedido_id, empresa_id')
    .eq('id', caixaId)
    .eq('pedido_id', id)
    .eq('empresa_id', me!.empresa_id)
    .maybeSingle()
  if (!caixa || caixa.pedido_id !== id || caixa.empresa_id !== me!.empresa_id) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-300">Caixa não encontrada neste pedido.</p>
        <Link href={`/cockpit/compras/pedidos/${id}/caixas`} className="text-sm text-[#2BAADF]">
          Voltar às caixas
        </Link>
      </div>
    )
  }

  const { data: pedido } = await supabase
    .from('com_pedidos')
    .select('numero, status, fornecedor:crm_leads!fornecedor_id(nome)')
    .eq('id', caixa.pedido_id)
    .eq('empresa_id', me!.empresa_id)
    .maybeSingle()

  if (
    interfaceConferenciaCaixa({
      modeloPlanilha: config.planilha_pedido_modelo,
    }) === 'atlas'
  ) {
    if (!pedido || pedido.status == null) {
      return <p className="text-sm text-gray-300">Pedido não encontrado nesta empresa.</p>
    }
    const { data: daCaixa } = await supabase
      .from('com_caixa_itens')
      .select(
        'quantidade, pedido_item_id, pedido_item:com_pedido_itens!pedido_item_id(id, pedido_id, empresa_id, descricao, unidade, sku_id, sku:cad_skus!sku_id(codigo, nome, descricao))',
      )
      .eq('caixa_id', caixa.id)
      .eq('empresa_id', me!.empresa_id)
    const { data: locaisCaixa } = await supabase
      .from('com_vw_conferencia_caixa')
      .select('pedido_item_id, local_padrao')
      .eq('empresa_id', me!.empresa_id)
      .eq('pedido_id', caixa.pedido_id)
      .eq('caixa_id', caixa.id)
    const localPorItem = new Map<string, string>()
    for (const linha of locaisCaixa || []) {
      if (linha.local_padrao && !localPorItem.has(linha.pedido_item_id)) {
        localPorItem.set(linha.pedido_item_id, linha.local_padrao)
      }
    }
    const { data: leiturasCaixa } = await supabase
      .from('com_importado_leituras')
      .select('pedido_item_id, quantidade')
      .eq('empresa_id', me!.empresa_id)
      .eq('pedido_id', caixa.pedido_id)
      .eq('caixa_id', caixa.id)
    const { data: produtosFora } = await supabase
      .from('com_caixa_produtos_fora')
      .select('id, sku_id, codigo_lido, descricao_sku, unidade, quantidade')
      .eq('empresa_id', me!.empresa_id)
      .eq('caixa_id', caixa.id)
      .is('retirada_em', null)
      .order('created_at', { ascending: true })

    const conferido = new Map<string, number>()
    for (const leitura of leiturasCaixa || []) {
      conferido.set(leitura.pedido_item_id, (conferido.get(leitura.pedido_item_id) || 0) + Number(leitura.quantidade))
    }
    const itens = []
    let itensOmitidos = 0
    for (const row of daCaixa || []) {
      const item = Array.isArray(row.pedido_item) ? row.pedido_item[0] : row.pedido_item
      const mesmoPedido = item?.pedido_id === caixa.pedido_id && item?.empresa_id === me!.empresa_id
      if (!item || !mesmoPedido) {
        itensOmitidos += 1
        continue
      }
      const sku = Array.isArray(item.sku) ? item.sku[0] : item.sku
      itens.push({
        pedidoItemId: item.id,
        skuId: item.sku_id || item.id,
        sku: sku?.codigo || '—',
        descricao: item.descricao || sku?.nome || '—',
        descricaoOficial: sku?.descricao || sku?.nome || item.descricao || '—',
        unidade: item.unidade || '',
        quantidade: row.quantidade == null ? null : Number(row.quantidade),
        conferido: conferido.get(row.pedido_item_id) || 0,
        localPadrao: localPorItem.get(item.id) || '',
      })
    }
    const fornecedor = Array.isArray(pedido.fornecedor) ? pedido.fornecedor[0] : pedido.fornecedor
    let fechamentoInicial = null
    if (podeConferir) {
      const { data } = await supabase.rpc('com_obter_fechamento_caixa', { p_caixa_id: caixa.id })
      fechamentoInicial = data
    }
    return (
      <ConferenciaCaixaImportada
        pedidoId={caixa.pedido_id}
        caixaId={caixa.id}
        codigo={caixa.codigo}
        pedidoNumero={pedido.numero || ''}
        fornecedor={fornecedor?.nome || '—'}
        statusCaixa={caixa.status}
        statusPedido={pedido.status}
        itens={itens}
        leituras={(leiturasCaixa || []).map((leitura) => ({ quantidade: Number(leitura.quantidade) }))}
        itensOmitidos={itensOmitidos}
        podeConferir={podeConferir}
        fechamentoInicial={fechamentoInicial}
        produtosFora={(produtosFora || []).map((item) => ({
          id: item.id,
          skuId: item.sku_id,
          codigo: item.codigo_lido,
          descricao: item.descricao_sku,
          unidade: item.unidade,
          quantidade: Number(item.quantidade),
        }))}
      />
    )
  }

  if (caixa.status === 'cancelada') {
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-300">
          Esta caixa foi cancelada. O número não volta a ser usado.
        </p>
        <Link href={`/cockpit/compras/pedidos/${id}/caixas`} className="text-sm text-[#2BAADF]">
          Voltar às caixas
        </Link>
      </div>
    )
  }

  const { data: pedidoItens } = await supabase
    .from('com_pedido_itens')
    .select('id, descricao, unidade, quantidade')
    .eq('pedido_id', caixa.pedido_id)
    .eq('empresa_id', me!.empresa_id)

  const itemIds = (pedidoItens || []).map((item) => item.id)
  const { data: recebidos } = itemIds.length
    ? await supabase
        .from('com_recebimento_itens')
        .select('pedido_item_id, quantidade')
        .eq('empresa_id', me!.empresa_id)
        .in('pedido_item_id', itemIds)
    : { data: [] }

  const { data: daCaixa } = await supabase
    .from('com_caixa_itens')
    .select('pedido_item_id, quantidade')
    .eq('caixa_id', caixa.id)
    .eq('empresa_id', me!.empresa_id)

  const ja = new Map<string, number>()
  for (const row of recebidos || []) {
    ja.set(row.pedido_item_id, (ja.get(row.pedido_item_id) || 0) + Number(row.quantidade))
  }
  const nesta = new Map(
    (daCaixa || []).map((row) => [row.pedido_item_id, row] as const),
  )

  const itens = (pedidoItens || []).map((item) => {
    const lido = nesta.get(item.id)
    const saldo = Number(item.quantidade) - (ja.get(item.id) || 0)
    return {
      id: item.id,
      descricao: item.descricao,
      unidade: item.unidade,
      saldo,
      pedida: Number(item.quantidade),
      quantidade: lido ? String(lido.quantidade) : '',
    }
  })

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <div>
          <p className="text-xs uppercase tracking-widest text-gray-500">Caixa</p>
          <h1 className="font-mono text-xl font-semibold text-white">{caixa.codigo}</h1>
        </div>
        <Link href={`/cockpit/compras/pedidos/${id}/caixas`} className="text-sm text-[#2BAADF]">
          Voltar
        </Link>
      </div>
      <LerCaixaForm
        caixaId={caixa.id}
        codigo={caixa.codigo}
        pedidoNumero={pedido?.numero || ''}
        status={caixa.status}
        itensIniciais={itens}
      />
    </div>
  )
}
