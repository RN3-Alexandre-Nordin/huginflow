import BackTextButton from '@/components/BackTextButton'
import {
  lerConfiguracaoDashboardParaEdicao,
  listarBibliotecaKpisConfiguracao,
} from '@/lib/dashboard/configuracao'
import { contextoAdminDashboard, listarFamiliasDashboard } from '../contexto'
import DashboardForm from '../DashboardForm'
import { salvarDashboard } from '../actions'

export const metadata = { title: 'Editando dashboard | HuginFlow' }

export default async function EditarDashboardPage(props: { params: Promise<{ id: string }> }) {
  const ctx = await contextoAdminDashboard()
  if ('error' in ctx) {
    return (
      <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-8 text-sm text-gray-400">
        Configuração de dashboards disponível apenas ao administrador da empresa.
      </div>
    )
  }

  const { id } = await props.params
  const { data } = await ctx.supabase
    .from('dash_configuracoes')
    .select('id, empresa_id, nome, descricao, ativo, componentes, familias_modo, familia_ids, created_at, updated_at')
    .eq('id', id)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()

  if (!data) {
    return (
      <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-8 text-sm text-gray-400">
        Dashboard não encontrado nesta empresa.
      </div>
    )
  }

  const lida = lerConfiguracaoDashboardParaEdicao(data, ctx.perfil)
  const catalogo = listarBibliotecaKpisConfiguracao(ctx.perfil)
  const familias = await listarFamiliasDashboard(
    ctx.supabase,
    ctx.empresaId,
    lida.ok ? lida.configuracao.familia_ids : [],
  )
  const nomeDashboard = lida.ok ? lida.configuracao.nome : String(data.nome ?? 'Dashboard')

  return (
    <div className="space-y-6 pb-20">
      <BackTextButton
        fallbackHref="/cockpit/administracao/dashboards"
        className="text-xs font-semibold text-gray-500 hover:text-white"
      >
        Voltar
      </BackTextButton>
      <div>
        <h1 className="text-xl font-bold tracking-tight text-white">{nomeDashboard} (Editando)</h1>
        <p className="mt-0.5 text-xs text-gray-400">
          A configuração visual é gravada de uma só vez. Os indicadores não são consultados nesta tela.
        </p>
      </div>
      {!lida.ok && (
        <p className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          A configuração persistida foi rejeitada e não será executada. Salve uma configuração válida
          para substituí-la.
        </p>
      )}
      <DashboardForm
        dashboardId={String(data.id)}
        initialNome={lida.ok ? lida.configuracao.nome : String(data.nome ?? '')}
        initialDescricao={lida.ok ? lida.configuracao.descricao : (data.descricao as string | null)}
        initialAtivo={lida.ok ? lida.configuracao.ativo : Boolean(data.ativo)}
        initialComponentes={lida.ok ? lida.configuracao.componentes : []}
        initialFamiliasModo={lida.ok ? lida.configuracao.familias_modo : 'todas'}
        initialFamiliaIds={lida.ok ? lida.configuracao.familia_ids : []}
        catalogo={catalogo}
        familias={familias}
        onSubmitAction={salvarDashboard}
      />
    </div>
  )
}
