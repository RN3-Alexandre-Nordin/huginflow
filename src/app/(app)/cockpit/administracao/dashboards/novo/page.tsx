import BackTextButton from '@/components/BackTextButton'
import { listarBibliotecaKpisConfiguracao } from '@/lib/dashboard/configuracao'
import { contextoAdminDashboard, listarFamiliasDashboard } from '../contexto'
import DashboardForm from '../DashboardForm'
import { salvarDashboard } from '../actions'

export const metadata = { title: 'Novo dashboard | HuginFlow' }

export default async function NovoDashboardPage() {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) {
    return (
      <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-8 text-sm text-gray-400">
        Configuração de dashboards disponível apenas ao administrador da empresa.
      </div>
    )
  }

  const catalogo = listarBibliotecaKpisConfiguracao(ctx.perfil)
  const familias = await listarFamiliasDashboard(ctx.supabase, ctx.empresaId)

  return (
    <div className="space-y-6 pb-20">
      <BackTextButton
        fallbackHref="/cockpit/administracao/dashboards"
        className="text-xs font-semibold text-gray-500 hover:text-white"
      >
        Voltar
      </BackTextButton>
      <div>
        <h1 className="text-xl font-bold tracking-tight text-white">Novo dashboard</h1>
        <p className="mt-0.5 text-xs text-gray-400">
          A configuração visual é gravada de uma só vez. Os indicadores não são consultados nesta tela.
        </p>
      </div>
      <DashboardForm catalogo={catalogo} familias={familias} onSubmitAction={salvarDashboard} />
    </div>
  )
}
