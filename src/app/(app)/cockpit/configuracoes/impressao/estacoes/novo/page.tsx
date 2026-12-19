import { redirect } from 'next/navigation'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { podeAdministrarEstacoes } from '@/lib/print-agent/admin-auth'
import { createAdminClient } from '@/utils/supabase/admin'
import EstacaoForm from '../EstacaoForm'
import { createEstacao } from '../actions'

export const metadata = { title: 'Nova estação | HuginFlow' }

export default async function NovaEstacaoPage() {
  const me = await getMyProfile()
  if (!podeAdministrarEstacoes(me) || !me?.empresa_id) redirect('/cockpit/acesso-negado')

  const admin = createAdminClient()
  const { data: empresa } = await admin.from('empresas').select('ativo').eq('id', me.empresa_id).maybeSingle()
  if (empresa?.ativo !== true) redirect('/cockpit/acesso-negado')

  const { data: locais } = await admin
    .from('cad_locais_estoque')
    .select('id, codigo, nome')
    .eq('empresa_id', me.empresa_id)
    .eq('ativo', true)
    .order('codigo', { ascending: true })
    .limit(200)

  return (
    <EstacaoForm
      title="Nova estação"
      subtitle="O código EST é gerado ao salvar e não muda depois."
      locais={locais ?? []}
      onSubmitAction={createEstacao}
    />
  )
}
