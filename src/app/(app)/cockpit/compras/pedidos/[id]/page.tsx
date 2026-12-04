import Link from 'next/link'
import { redirect } from 'next/navigation'
import { History, Lock } from 'lucide-react'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import BackTextButton from '@/components/BackTextButton'
import { TIPO_COMPRA_LABEL, type TipoCompra } from '@/lib/compras/tipos'
import {
  PEDIDO_STATUS_LABEL,
  pedidoEditavel,
  pedidoRecebivel,
  pedidoTemPdf,
} from '@/lib/compras/pedido-status'
import { observacaoDoPedido } from '@/lib/compras/pedido-observacao'
import { pedidoPodeNota } from '@/lib/compras/nota-status'
import { pedidoPodeDevolver } from '@/lib/compras/devolucao-status'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import {
  percentual,
  SITUACAO_RECEBIMENTO_LABEL,
  situacaoRecebimento,
} from '@/lib/compras/recebimento-posicao'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'
import AprovarPedidoForm from './AprovarPedidoForm'
import PedidoPdfButton from './PedidoPdfButton'

export const metadata = { title: 'Pedido de compra | HuginFlow' }

export default async function PedidoDetalhePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const me = await getMyProfile()
  const isSuper = me?.role_global === 'superadmin'
  const permitido =
    !!me &&
    (isSuper ||
      (me.empresa_id &&
        (await empresaHasAddon(me.empresa_id, 'compras')) &&
        hasPermission(me, 'compras_pedidos', 'view')))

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
  const { data: pedido } = await supabase
    .from('com_pedidos')
    .select(
      'id, numero, codigo_fornecedor, tipo, status, valor_total, previsao_chegada, origem, observacao, cotacao_id, cancelamento_motivo, cancelado_em, fornecedor:crm_leads!fornecedor_id(nome)',
    )
    .eq('id', id)
    .eq('empresa_id', me!.empresa_id)
    .maybeSingle()

  if (!pedido) {
    return <p className="text-sm text-gray-400">Pedido não encontrado.</p>
  }

  if (pedido.status === 'rascunho') {
    redirect('/cockpit/compras/pedidos')
  }

  const observacao = await observacaoDoPedido(supabase, me!.empresa_id, pedido)

  const { data: itens, error: itensError } = await supabase
    .from('com_vw_pedido_itens_recebimento')
    .select(
      'pedido_item_id, descricao, quantidade, unidade, preco_unitario, quantidade_recebida, quantidade_pendente, sku_codigo',
    )
    .eq('pedido_id', pedido.id)
    .eq('empresa_id', me!.empresa_id)

  const { count: recebimentosCount, error: recebimentosError } = await supabase
    .from('com_recebimentos')
    .select('id, itens:com_recebimento_itens!inner(id)', { count: 'exact', head: true })
    .eq('pedido_id', pedido.id)
    .eq('empresa_id', me!.empresa_id)

  const { data: aprovacoes, error: aprovacoesError } = await supabase
    .from('com_pedido_aprovacoes')
    .select('nivel, decisao, motivo, decidido_em, aprovador:usuarios!usuario_id(nome_completo)')
    .eq('pedido_id', pedido.id)
    .eq('empresa_id', me!.empresa_id)
    .order('nivel')

  const { data: empresa } = await supabase
    .from('empresas')
    .select('nome')
    .eq('id', me!.empresa_id)
    .maybeSingle()

  const { data: configCaixa } = await supabase
    .from('com_config')
    .select('recebimento_por_caixa, recebimento_importados')
    .eq('empresa_id', me!.empresa_id)
    .maybeSingle()
  const porCaixa = Boolean(configCaixa?.recebimento_por_caixa)
  const importados = Boolean(configCaixa?.recebimento_importados)
  const caixasNaoCanceladas = porCaixa
    ? await supabase
        .from('com_caixas')
        .select('id', { count: 'exact', head: true })
        .eq('empresa_id', me!.empresa_id)
        .eq('pedido_id', pedido.id)
        .neq('status', 'cancelada')
    : null
  const caixasEncerradas = porCaixa
    ? await supabase
        .from('com_caixas')
        .select('id', { count: 'exact', head: true })
        .eq('empresa_id', me!.empresa_id)
        .eq('pedido_id', pedido.id)
        .eq('status', 'lida')
    : null

  const podeAprovar =
    pedido.status === 'aguardando_aprovacao' &&
    (isSuper || hasPermission(me, 'compras_aprovacao', 'edit'))

  const temRecebimento = !recebimentosError && (recebimentosCount || 0) > 0
  const podeEditar =
    (isSuper || hasPermission(me, 'compras_pedidos', 'edit')) &&
    pedidoEditavel(pedido.status) &&
    !itensError &&
    !recebimentosError &&
    !temRecebimento
  const podeReceber =
    (isSuper ||
      hasPermission(me, 'compras_conferencia', 'create') ||
      hasPermission(me, 'compras_conferencia', 'edit')) &&
    pedidoRecebivel(pedido.status)

  const lead = pedido.fornecedor as { nome?: string } | { nome?: string }[] | null
  const fornecedor = Array.isArray(lead) ? lead[0]?.nome : lead?.nome
  const empresaNome = empresa?.nome || null

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest text-gray-500">Pedido</p>
          <h1 className="text-xl font-semibold text-white">{pedido.numero}</h1>
          <p className="text-sm text-gray-500">
            {fornecedor || '—'} · {TIPO_COMPRA_LABEL[pedido.tipo as TipoCompra]} ·{' '}
            {PEDIDO_STATUS_LABEL[pedido.status] || pedido.status}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {podeEditar ? (
            <Link
              href={`/cockpit/compras/pedidos/${pedido.id}/editar`}
              className="rounded-xl border border-[#ffffff14] px-3 py-2 text-sm text-gray-200"
            >
              Editar
            </Link>
          ) : null}
          {podeEditar ? (
            <Link
              href={`/cockpit/compras/pedidos/${pedido.id}/cancelar`}
              className="rounded-xl border border-red-500/30 px-3 py-2 text-sm text-red-300"
            >
              Cancelar
            </Link>
          ) : null}
          {podeReceber ? (
            <Link
              href={`/cockpit/compras/pedidos/${pedido.id}/receber`}
              className="rounded-xl bg-emerald-600/80 px-3 py-2 text-sm font-semibold text-white"
            >
              Receber
            </Link>
          ) : null}
          {importados && pedido.codigo_fornecedor && (pedidoRecebivel(pedido.status) || pedido.status === 'recebido') ? (
            <Link
              href={`/cockpit/compras/importados/${pedido.id}`}
              className="rounded-xl border border-emerald-500/40 px-3 py-2 text-sm font-semibold text-emerald-200"
            >
              Importados
            </Link>
          ) : null}
          {(isSuper || hasPermission(me, 'compras_devolucoes', 'create')) &&
          pedidoPodeDevolver(pedido.status) ? (
            <Link
              href={`/cockpit/compras/devolucoes/novo?pedido=${pedido.id}`}
              className="rounded-xl border border-amber-500/40 px-3 py-2 text-sm font-semibold text-amber-200"
            >
              Devolver
            </Link>
          ) : null}
          {(isSuper || hasPermission(me, 'compras_notas', 'create')) &&
          pedidoPodeNota(pedido.status) ? (
            <Link
              href={`/cockpit/compras/notas/novo?pedido=${pedido.id}`}
              className="rounded-xl border border-[#2BAADF]/40 px-3 py-2 text-sm font-semibold text-[#2BAADF]"
            >
              Nota
            </Link>
          ) : null}
          {porCaixa && (pedidoRecebivel(pedido.status) || pedido.status === 'recebido') ? (
            <Link
              href={`/cockpit/compras/pedidos/${pedido.id}/caixas`}
              className="rounded-xl bg-emerald-600/80 px-3 py-2 text-sm font-semibold text-white"
            >
              Caixas
            </Link>
          ) : null}
          <Link
            href={`/cockpit/compras/pedidos/${pedido.id}/historico-recebimentos`}
            className="inline-flex items-center gap-2 rounded-xl border border-[#ffffff14] px-3 py-2 text-sm text-gray-200"
          >
            <History className="h-4 w-4" />
            Histórico de recebimentos
            {recebimentosError ? null : ` (${recebimentosCount || 0})`}
          </Link>
          {pedidoTemPdf(pedido.status) && !itensError ? (
            <PedidoPdfButton
              pedido={{
                numero: pedido.numero,
                fornecedorNome: fornecedor || '—',
                tipoLabel: TIPO_COMPRA_LABEL[pedido.tipo as TipoCompra],
                previsao: pedido.previsao_chegada,
                observacao,
                valorTotal: Number(pedido.valor_total),
                itens: itens || [],
                empresaNome,
              }}
            />
          ) : null}
          <Link href="/cockpit/compras/pedidos" className="text-sm text-[#2BAADF]">
            Voltar à lista
          </Link>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5 text-sm text-gray-300">
          <p>
            Valor:{' '}
            {Number(pedido.valor_total).toLocaleString('pt-BR', {
              style: 'currency',
              currency: 'BRL',
            })}
          </p>
          <p className="mt-2">Previsão: {pedido.previsao_chegada || '—'}</p>
          <p className="mt-2">Origem: {pedido.origem}</p>
          <p className="mt-2">Observação: {observacao || '—'}</p>
          {pedido.status === 'cancelado' ? (
            <p className="mt-2">
              Cancelado
              {pedido.cancelado_em
                ? ` em ${new Date(pedido.cancelado_em).toLocaleString('pt-BR')}`
                : ''}
              : {pedido.cancelamento_motivo || '—'}
            </p>
          ) : null}
        </div>

        <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5">
          <h3 className="mb-3 text-sm font-semibold text-white">Quem liberou</h3>
          {aprovacoesError ? (
            <p className="text-sm text-red-300">Não foi possível carregar as aprovações.</p>
          ) : (aprovacoes || []).length ? (
            <ul className="space-y-2 text-sm text-gray-300">
              {(aprovacoes || []).map((a, i) => {
                const u = a.aprovador as { nome_completo?: string } | { nome_completo?: string }[] | null
                const nome = Array.isArray(u) ? u[0]?.nome_completo : u?.nome_completo
                return (
                  <li key={i}>
                    Nível {a.nivel}: {a.decisao} por {nome || '—'} em{' '}
                    {new Date(a.decidido_em).toLocaleString('pt-BR')}
                    {a.motivo ? ` — ${a.motivo}` : ''}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-sm text-gray-500">Ainda sem decisão de alçada.</p>
          )}
        </div>
      </div>

      {!itensError ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Object.entries(
            (itens || []).reduce<Record<string, { pedido: number; recebido: number }>>((acc, item) => {
              const unidade = item.unidade || '—'
              const atual = acc[unidade] || { pedido: 0, recebido: 0 }
              atual.pedido += Number(item.quantidade)
              atual.recebido += Number(item.quantidade_recebida)
              acc[unidade] = atual
              return acc
            }, {}),
          ).map(([unidade, totais]) => {
            const pct = percentual(totais.pedido, totais.recebido)
            return (
              <div key={unidade} className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-4 text-sm text-gray-300">
                <p className="text-xs uppercase tracking-widest text-gray-500">Comercial · {unidade}</p>
                <p className="mt-2">Pedido: {totais.pedido.toLocaleString('pt-BR')}</p>
                <p>Recebido: {totais.recebido.toLocaleString('pt-BR')}</p>
                <p>Pendente: {(totais.pedido - totais.recebido).toLocaleString('pt-BR')}</p>
                <p>Progresso: {pct === null ? '—' : `${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}</p>
              </div>
            )
          })}
          <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-4 text-sm text-gray-300">
            <p className="text-xs uppercase tracking-widest text-gray-500">Eventos</p>
            {recebimentosError ? (
              <p className="mt-2 text-red-300">Não foi possível contar os recebimentos.</p>
            ) : (
              <p className="mt-2">{recebimentosCount || 0} recebimento(s)</p>
            )}
            {porCaixa ? (
              caixasNaoCanceladas?.error || caixasEncerradas?.error ? (
                <p className="mt-2 text-red-300">Não foi possível contar as caixas.</p>
              ) : (
                <p className="mt-2">
                  Caixas encerradas: {caixasEncerradas?.count || 0} de {caixasNaoCanceladas?.count || 0}
                </p>
              )
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#0A0A0A] text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">SKU</th>
              <th className="px-4 py-3">Item</th>
              <th className="px-4 py-3">Fornecedor</th>
              <th className="px-4 py-3">Previsão</th>
              <th className="px-4 py-3">Qtd</th>
              <th className="px-4 py-3">Preço</th>
              <th className="px-4 py-3">Preço total</th>
              <th className="px-4 py-3">Recebido</th>
              <th className="px-4 py-3">Pendente</th>
              <th className="px-4 py-3">Situação</th>
            </tr>
          </thead>
          <tbody>
            {itensError ? (
              <tr className="border-t border-[#ffffff08]">
                <td colSpan={10} className="px-4 py-3 text-sm text-red-300">
                  Não foi possível carregar as quantidades recebidas.
                </td>
              </tr>
            ) : (
              (itens || []).map((item) => {
                const unitario = Number(item.preco_unitario)
                const total = Number(item.quantidade) * unitario
                const previsao = pedido.previsao_chegada
                  ? new Date(`${pedido.previsao_chegada}T12:00:00`).toLocaleDateString('pt-BR')
                  : '—'
                const situacao = situacaoRecebimento(
                  Number(item.quantidade),
                  Number(item.quantidade_recebida),
                )
                return (
                  <tr key={item.pedido_item_id} className="border-t border-[#ffffff08]">
                    <td className="px-4 py-2 text-gray-300">{item.sku_codigo || '—'}</td>
                    <td className="px-4 py-2 text-white">{item.descricao}</td>
                    <td className="px-4 py-2 text-gray-300">{fornecedor || '—'}</td>
                    <td className="px-4 py-2 text-gray-300">{previsao}</td>
                    <td className="px-4 py-2 text-gray-300">
                      {item.quantidade} {item.unidade}
                    </td>
                    <td className="px-4 py-2 text-gray-300">
                      {unitario.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </td>
                    <td className="px-4 py-2 text-white">
                      {total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </td>
                    <td className="px-4 py-2 text-gray-300">
                      {item.quantidade_recebida} {item.unidade}
                    </td>
                    <td className="px-4 py-2 text-gray-300">
                      {item.quantidade_pendente} {item.unidade}
                    </td>
                    <td className="px-4 py-2 text-gray-300">{SITUACAO_RECEBIMENTO_LABEL[situacao]}</td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {podeAprovar ? <AprovarPedidoForm pedidoId={pedido.id} /> : null}
    </div>
  )
}
