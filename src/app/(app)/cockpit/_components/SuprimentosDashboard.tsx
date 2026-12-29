'use client'

import {
  AlertCircle,
  Boxes,
  ClipboardList,
  Loader2,
  PackageSearch,
  ShoppingCart,
  Truck,
} from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getDashboardRefetchInterval } from '@/lib/query/polling'
import {
  getSuprimentosDashboard,
  type SuprimentosPeriodo,
} from '../suprimentos-cockpit-actions'
import { useCockpitPageTitle } from './CockpitPageTitleContext'

const PERIODOS: { id: SuprimentosPeriodo; label: string }[] = [
  { id: 'hoje', label: 'Hoje' },
  { id: 'semana', label: 'Semana' },
  { id: 'mes', label: 'Mês' },
]

function formatDateBr(value: string | null): string {
  if (!value) return 'Sem previsão'
  const [year, month, day] = value.split('-')
  if (!year || !month || !day) return value
  return `${day}/${month}/${year}`
}

function situacaoClass(situacao: string): string {
  if (situacao === 'Atrasado') return 'text-red-400 bg-red-500/10'
  if (situacao === 'Hoje') return 'text-amber-400 bg-amber-500/10'
  if (situacao === 'Previsto') return 'text-[#2BAADF] bg-[#2BAADF]/10'
  return 'text-gray-400 bg-[#ffffff08]'
}

export default function SuprimentosDashboard({
  userName,
  userId,
}: {
  userName: string
  userId: string
}) {
  useCockpitPageTitle('Cockpit de Suprimentos', {
    icon: Boxes,
    iconClassName: 'text-orange-500',
  })

  const [periodo, setPeriodo] = useState<SuprimentosPeriodo>('hoje')
  const { data: result, isLoading, isError, error } = useQuery({
    queryKey: ['suprimentos-dashboard', userId, periodo],
    queryFn: () => getSuprimentosDashboard(periodo),
    refetchInterval: getDashboardRefetchInterval(),
  })

  const payload = result?.data
  const falha = result?.error || (isError ? (error instanceof Error ? error.message : 'Falha ao carregar o dashboard.') : null)

  return (
    <div
      data-testid="suprimentos-dashboard"
      className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-20"
    >
      <div className="flex flex-col gap-2">
        <h2 className="text-3xl font-black tracking-tight text-white drop-shadow-sm flex items-center gap-3 italic uppercase text-orange-500">
          Cockpit de Suprimentos
          <span className="text-[10px] font-black py-1 px-3 bg-orange-500/10 text-orange-500 rounded-full border border-orange-500/20 tracking-widest">
            SUPPLY
          </span>
        </h2>
        <p className="text-sm text-gray-400 font-medium">
          Olá, <span className="text-white font-bold">{userName}</span>. Acompanhe requisições, compras e planejamento de materiais.
        </p>
      </div>

      {isLoading && (
        <div
          data-testid="suprimentos-loading"
          className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-10 flex items-center justify-center gap-3 text-gray-400"
        >
          <Loader2 className="w-6 h-6 animate-spin" />
          Carregando indicadores de suprimentos...
        </div>
      )}

      {!isLoading && falha && (
        <div
          data-testid="suprimentos-erro"
          className="rounded-2xl border border-red-500/20 bg-red-500/10 p-6 text-red-300"
        >
          <p className="font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            Não foi possível carregar o dashboard de Suprimentos.
          </p>
          <p className="text-sm mt-2 text-red-200/80">{falha}</p>
        </div>
      )}

      {!isLoading && !falha && payload && (
        <>
          {payload.classes_abc_vazias && (
            <div
              data-testid="suprimentos-abc-vazia"
              className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 text-amber-200 text-sm"
            >
              A configuração de classes ABC da reposição está vazia. O indicador Comprar hoje permanece zerado até habilitar as classes no planejamento.
            </div>
          )}

          <section className="space-y-3">
            <h3 className="text-sm font-black uppercase tracking-widest text-gray-500">
              Operação de estoque
            </h3>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <KpiCard
                testId="kpi-aguardando-separacao"
                icon={ClipboardList}
                value={payload.kpis.requisicoes_aguardando_separacao}
                label="Aguardando separação"
                hint="Aprovadas ou parciais com pendência"
              />
              <KpiCard
                testId="kpi-em-separacao"
                icon={PackageSearch}
                value={payload.kpis.requisicoes_em_separacao}
                label="Em separação"
                href="/cockpit/estoque/requisicoes?status=em_separacao"
              />
              <KpiCard
                testId="kpi-atendidas-parcialmente"
                icon={ClipboardList}
                value={payload.kpis.requisicoes_atendidas_parcialmente}
                label="Atendidas parcialmente"
                hint="Subconjunto das aguardando separação"
                href="/cockpit/estoque/requisicoes?status=atendida_parcial"
              />
              <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4">
                  <div className="w-10 h-10 rounded-xl bg-orange-500/10 flex items-center justify-center text-orange-500">
                    <ClipboardList className="w-5 h-5" />
                  </div>
                  <div className="flex p-1 bg-[#0A0A0A] rounded-xl border border-[#ffffff10]">
                    {PERIODOS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`suprimentos-periodo-${option.id}`}
                        onClick={() => setPeriodo(option.id)}
                        className={`px-2 py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg ${
                          periodo === option.id
                            ? 'bg-orange-500 text-white'
                            : 'text-gray-500 hover:text-gray-300'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
                <p data-testid="kpi-finalizadas" className="text-3xl font-black text-white">
                  {payload.kpis.requisicoes_finalizadas}
                </p>
                <p className="text-sm font-medium text-gray-500 mt-1">Finalizadas / enviadas</p>
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-black uppercase tracking-widest text-gray-500">
              Gestão de compras
            </h3>
            <div className="grid gap-4 md:grid-cols-2">
              <KpiCard
                testId="kpi-pedidos-aberto"
                icon={Truck}
                value={payload.kpis.pedidos_em_aberto}
                label="Pedidos em aberto"
                hint="Aprovados ou recebidos parcialmente com pendência"
              />
              <KpiCard
                testId="kpi-pedidos-atrasados"
                icon={AlertCircle}
                value={payload.kpis.pedidos_atrasados}
                label="Pedidos atrasados"
                hint="Em aberto com previsão anterior a hoje"
                tone="danger"
              />
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-black uppercase tracking-widest text-gray-500">
              Planejamento de materiais
            </h3>
            <div className="grid gap-4 md:grid-cols-2">
              <KpiCard
                testId="kpi-safety-stock"
                icon={Boxes}
                value={payload.kpis.skus_abaixo_safety_stock}
                label="SKUs abaixo do Safety Stock"
                hint="Saldo próprio consolidado inferior ao mínimo"
              />
              <KpiCard
                testId="kpi-comprar-hoje"
                icon={ShoppingCart}
                value={payload.kpis.skus_comprar_hoje}
                label="SKUs a comprar hoje"
                hint="Critério Comprar da Necessidade de Compras"
              />
            </div>
          </section>

          <section className="bg-[#111111] border border-[#ffffff0a] rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4 gap-3">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Truck className="w-5 h-5 text-orange-500" />
                Previsão de recebimentos
              </h3>
              <Link
                href="/cockpit/compras/pedidos"
                className="text-xs text-[#2BAADF] hover:underline font-medium"
              >
                Consulta de Compras
              </Link>
            </div>
            {payload.previsoes.length === 0 ? (
              <p data-testid="suprimentos-previsoes-vazias" className="text-sm text-gray-500">
                Nenhum pedido em aberto com recebimento pendente.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-gray-500">
                      <th className="pb-3 font-bold">Pedido</th>
                      <th className="pb-3 font-bold">Fornecedor</th>
                      <th className="pb-3 font-bold">Previsão</th>
                      <th className="pb-3 font-bold">Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payload.previsoes.map((row) => (
                      <tr key={row.pedido_id} className="border-t border-[#ffffff0a]">
                        <td className="py-3">
                          <Link
                            href={`/cockpit/compras/pedidos/${row.pedido_id}`}
                            className="text-white font-semibold hover:text-orange-400"
                          >
                            {row.numero}
                          </Link>
                        </td>
                        <td className="py-3 text-gray-300">{row.fornecedor || '—'}</td>
                        <td className="py-3 text-gray-300">{formatDateBr(row.previsao_chegada)}</td>
                        <td className="py-3">
                          <span className={`text-[11px] font-bold px-2 py-1 rounded ${situacaoClass(row.situacao)}`}>
                            {row.situacao}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {payload.limitacoes.length > 0 && (
            <section
              data-testid="suprimentos-limitacoes"
              className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5"
            >
              <h3 className="text-sm font-bold text-white mb-2">Limitações das consultas atuais</h3>
              <ul className="space-y-1 text-xs text-gray-500">
                {payload.limitacoes.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function KpiCard({
  testId,
  icon: Icon,
  value,
  label,
  hint,
  href,
  tone,
}: {
  testId: string
  icon: typeof ClipboardList
  value: number
  label: string
  hint?: string
  href?: string
  tone?: 'danger'
}) {
  const content = (
    <>
      <div className="flex items-center justify-between mb-4">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center ${
            tone === 'danger' ? 'bg-red-500/10 text-red-500' : 'bg-orange-500/10 text-orange-500'
          }`}
        >
          <Icon className="w-5 h-5" />
        </div>
      </div>
      <p data-testid={testId} className="text-3xl font-black text-white">
        {value}
      </p>
      <p className="text-sm font-medium text-gray-500 mt-1">{label}</p>
      {hint && <p className="text-[11px] text-gray-600 mt-1">{hint}</p>}
    </>
  )

  const className =
    'rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5 shadow-sm relative overflow-hidden hover:border-orange-500/30 transition-colors'

  if (href) {
    return (
      <Link href={href} className={className}>
        {content}
      </Link>
    )
  }

  return <div className={className}>{content}</div>
}
