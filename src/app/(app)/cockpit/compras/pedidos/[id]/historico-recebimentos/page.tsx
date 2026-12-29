import Link from 'next/link'
import { Lock } from 'lucide-react'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import BackTextButton from '@/components/BackTextButton'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { PEDIDO_STATUS_LABEL } from '@/lib/compras/pedido-status'
import { percentual } from '@/lib/compras/recebimento-posicao'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'
import HistoricoRecebimentos from '../HistoricoRecebimentos'

export const metadata = { title: 'Consulta de recebimento | HuginFlow' }

const RETORNO = ['fornecedor', 'data', 'solicitante', 'status', 'q', 'tipo'] as const

export default async function HistoricoRecebimentosPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const filtrosLista = await searchParams
  const me = await getMyProfile()
  const isSuper = me?.role_global === 'superadmin'
  const permitido =
    !!me &&
    (isSuper ||
      (me.empresa_id &&
        (await empresaHasAddon(me.empresa_id, 'compras')) &&
        hasPermission(me, 'compras_pedidos', 'view')))
  const podeImprimir =
    !!me &&
    (isSuper ||
      hasPermission(me, 'compras_conferencia', 'create') ||
      hasPermission(me, 'compras_conferencia', 'edit'))
  const podeReverter =
    !!me &&
    (isSuper ||
      hasPermission(me, 'compras_conferencia', 'delete') ||
      hasPermission(me, 'compras_conferencia', 'edit'))

  if (!permitido || !me?.empresa_id) {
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
    .select('id, numero, status, fornecedor:crm_leads!fornecedor_id(nome)')
    .eq('id', id)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()

  if (!pedido) {
    return <p className="text-sm text-gray-400">Pedido não encontrado.</p>
  }

  const { data: itens, error: itensError } = await supabase
    .from('com_vw_pedido_itens_recebimento')
    .select('unidade, quantidade, quantidade_recebida')
    .eq('pedido_id', pedido.id)
    .eq('empresa_id', me.empresa_id)

  const { count: caixasCount, error: caixasError } = await supabase
    .from('com_caixas')
    .select('id', { count: 'exact', head: true })
    .eq('empresa_id', me.empresa_id)
    .eq('pedido_id', pedido.id)
    .neq('status', 'cancelada')

  const lead = pedido.fornecedor as { nome?: string } | { nome?: string }[] | null
  const fornecedor = Array.isArray(lead) ? lead[0]?.nome : lead?.nome
  const retorno = new URLSearchParams()
  for (const chave of RETORNO) {
    const valor = filtrosLista[chave]
    if (typeof valor === 'string' && valor) retorno.set(chave, valor)
  }
  const voltar = `/cockpit/compras/pedidos${retorno.size ? `?${retorno.toString()}` : ''}`
  const totais = (itens || []).reduce<Record<string, { pedido: number; recebido: number }>>((acc, item) => {
    const unidade = item.unidade || '—'
    const atual = acc[unidade] || { pedido: 0, recebido: 0 }
    atual.pedido += Number(item.quantidade)
    atual.recebido += Number(item.quantidade_recebida)
    acc[unidade] = atual
    return acc
  }, {})

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-[#0A0A0A]/95 py-2">
        <div>
          <p className="text-xs uppercase tracking-widest text-gray-500">Recebimento</p>
          <h1 className="text-xl font-semibold text-white">Consulta de recebimento</h1>
          <p className="text-sm text-gray-500">
            {pedido.numero} · {fornecedor || '—'} · {PEDIDO_STATUS_LABEL[pedido.status] || pedido.status}
          </p>
        </div>
        <Link href={voltar} className="text-sm text-[#2BAADF]">
          Voltar à lista de pedidos
        </Link>
      </div>

      {itensError ? (
        <p className="text-sm text-red-300">Não foi possível carregar o resumo comercial.</p>
      ) : (
        <div className="space-y-2">
          {Object.entries(totais).map(([unidade, valores]) => {
            const pct = percentual(valores.pedido, valores.recebido)
            const pendente = valores.pedido - valores.recebido
            const indicadores = [
              { label: 'Quantidade pedida', valor: valores.pedido.toLocaleString('pt-BR') },
              { label: 'Quantidade recebida', valor: valores.recebido.toLocaleString('pt-BR') },
              { label: 'Quantidade pendente', valor: pendente.toLocaleString('pt-BR') },
              {
                label: 'Percentual recebido',
                valor: pct === null ? '—' : `${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`,
              },
            ]
            return (
              <div
                key={unidade}
                className="rounded-2xl border border-[#ffffff0a] bg-[#111111] px-4 py-3"
              >
                <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">
                  {unidade}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                  {indicadores.map((item) => (
                    <div key={item.label} className="min-w-0">
                      <dt className="text-[10px] uppercase tracking-wide text-gray-500">{item.label}</dt>
                      <dd className="text-sm font-semibold tabular-nums text-white">{item.valor}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )
          })}
          {caixasError ? (
            <p className="text-xs text-amber-200">Quantidade de caixas indisponível.</p>
          ) : caixasCount ? (
            <p className="text-xs text-gray-400">
              Caixas: <span className="font-semibold text-white">{caixasCount}</span>
            </p>
          ) : null}
        </div>
      )}

      <HistoricoRecebimentos
        pedidoId={pedido.id}
        pedidoNumero={pedido.numero}
        podeImprimir={podeImprimir}
        podeReverter={podeReverter}
      />
    </div>
  )
}
