import Link from "next/link"
import { redirect } from "next/navigation"
import { getMyProfile } from "@/app/(app)/cockpit/actions"
import { isRn3SuperAdmin } from "@/utils/permissions"
import { Plus, List, FileText } from "lucide-react"
import { getFinanceDashboard } from "./actions"
import { createClient } from "@/utils/supabase/server"
import EmpresaSearchSelect from "@/components/EmpresaSearchSelect"
import DashboardCardNumerico from "@/components/dashboard/DashboardCardNumerico"
import DashboardListagemTabular from "@/components/dashboard/DashboardListagemTabular"
import { listarMetadadosCatalogoFinanceiroDashboard } from "@/lib/dashboard/catalog"
import { mapearPayloadFinanceiro } from "@/lib/dashboard/providers"
import { formatBRL } from "@/lib/finance/format"

export const metadata = { title: "Financeiro | HuginFlow" }

export default async function FinanceiroPage(props: {
  searchParams: Promise<{ empresa?: string }>
}) {
  const me = await getMyProfile()
  const searchParams = await props.searchParams

  if (!isRn3SuperAdmin(me)) redirect("/cockpit/acesso-negado")

  const canCreate = true
  const canViewContratos = true
  const canCreateContrato = true
  const isSuperAdmin = true
  const empresaFilter = isSuperAdmin ? searchParams.empresa : undefined

  const supabase = await createClient()
  const { data: empresas } = isSuperAdmin
    ? await supabase.from("empresas").select("id, nome").eq("ativo", true).order("nome")
    : { data: null }

  const consulta = empresaFilter ? await getFinanceDashboard(empresaFilter) : null
  const mapeado =
    consulta?.ok === true
      ? mapearPayloadFinanceiro(consulta.data, listarMetadadosCatalogoFinanceiroDashboard())
      : null
  const indicadores =
    mapeado && !("error" in mapeado) ? mapeado.componentes : null
  const erroIndicadores =
    consulta && consulta.ok === false
      ? consulta.error
      : mapeado && "error" in mapeado
        ? mapeado.error
        : null
  const catalogoFinanceiro = listarMetadadosCatalogoFinanceiroDashboard()

  const contasHref = empresaFilter
    ? `/cockpit/financeiro/contas?empresa=${empresaFilter}`
    : "/cockpit/financeiro/contas"

  return (
    <div data-testid="finance-page" className="space-y-8 pb-20 font-sans">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <p className="text-sm text-gray-400 font-medium">
          Visão consolidada de recebíveis, vencimentos e baixas.
        </p>
        <div className="flex items-center gap-3">
          {canCreate && (
            <Link
              href="/cockpit/financeiro/contas/nova"
              className="bg-gradient-to-r from-[#E8A317] to-[#C48A10] hover:shadow-[0_4px_24px_rgba(232,163,23,0.35)] text-white px-5 py-2.5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-all"
            >
              <Plus className="w-4 h-4" /> Nova conta
            </Link>
          )}
          <Link
            href={contasHref}
            className="bg-[#ffffff05] hover:bg-[#ffffff0a] border border-[#ffffff10] text-white px-5 py-2.5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-all"
          >
            <List className="w-4 h-4" /> Contas a receber
          </Link>
          {canViewContratos && (
            <Link
              href="/cockpit/financeiro/contratos"
              className="bg-[#ffffff05] hover:bg-[#ffffff0a] border border-[#ffffff10] text-white px-5 py-2.5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-all"
            >
              <FileText className="w-4 h-4" /> Contratos
            </Link>
          )}
          {canCreateContrato && (
            <Link
              href="/cockpit/financeiro/contratos/novo"
              className="bg-[#ffffff08] hover:bg-[#ffffff12] border border-[#E8A317]/30 text-[#E8A317] px-5 py-2.5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-all"
            >
              <Plus className="w-4 h-4" /> Novo contrato
            </Link>
          )}
        </div>
      </div>

      {isSuperAdmin && !empresaFilter && (
        <div className="bg-[#E8A317]/10 border border-[#E8A317]/30 rounded-xl px-4 py-3 text-sm text-[#E8A317]">
          Selecione uma empresa abaixo para carregar os indicadores do dashboard.
        </div>
      )}

      {isSuperAdmin && empresas && empresas.length > 0 && (
        <div className="bg-[#111111] border border-[#ffffff0a] rounded-xl p-4 flex flex-wrap gap-3 items-center">
          <span className="text-xs font-bold text-gray-500 uppercase tracking-widest shrink-0">Empresa:</span>
          <div className="flex-1 min-w-[280px] max-w-lg">
            <EmpresaSearchSelect empresas={empresas} value={empresaFilter ?? ""} />
          </div>
        </div>
      )}

      {empresaFilter && (
        <div className="space-y-4" data-testid="finance-indicadores">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {catalogoFinanceiro
              .filter((item) => item.codigo !== "FIN-08")
              .map((item) => {
                const resultado = indicadores?.find((atual) => atual.codigo === item.codigo)
                const valor =
                  resultado?.tipo === "indicador" && typeof resultado.valor === "number"
                    ? resultado.valor
                    : undefined
                const estado = erroIndicadores
                  ? "indisponivel"
                  : valor == null
                    ? "indisponivel"
                    : "ok"
                return (
                  <div
                    key={item.codigo}
                    data-testid={
                      {
                        "FIN-01": "finance-kpi-total-open",
                        "FIN-02": "finance-kpi-overdue",
                        "FIN-03": "finance-kpi-due-seven-days",
                        "FIN-04": "finance-kpi-received",
                        "FIN-05": "finance-kpi-open-count",
                        "FIN-06": "finance-kpi-overdue-count",
                        "FIN-07": "finance-kpi-paid-count",
                      }[item.codigo]
                    }
                  >
                    <DashboardCardNumerico
                      codigo={item.codigo}
                      nome={item.nome}
                      descricao={item.descricao}
                      estado={estado}
                      valor={estado === "ok" ? valor : undefined}
                      formatoValor={item.formatoValor}
                      error={erroIndicadores ?? undefined}
                    />
                  </div>
                )
              })}
          </div>
          {(() => {
            const fin08 = catalogoFinanceiro.find((item) => item.codigo === "FIN-08")
            const resultado = indicadores?.find((atual) => atual.codigo === "FIN-08")
            const registros =
              resultado?.tipo === "lista"
                ? resultado.registros.map((registro) => ({
                    tipo: registro.tipo,
                    saldo_aberto:
                      typeof registro.saldo_aberto === "number"
                        ? formatBRL(registro.saldo_aberto)
                        : registro.saldo_aberto,
                  }))
                : undefined
            return (
              <DashboardListagemTabular
                codigo="FIN-08"
                nome={fin08?.nome ?? "Saldo em aberto por tipo de conta"}
                estado={
                  erroIndicadores
                    ? "indisponivel"
                    : registros
                      ? registros.length
                        ? "ok"
                        : "vazio"
                      : "indisponivel"
                }
                registros={registros}
                error={erroIndicadores ?? undefined}
                limiteRegistros={fin08?.limiteRegistros}
              />
            )
          })()}
        </div>
      )}
    </div>
  )
}
