import { redirect } from 'next/navigation'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { podeAdministrarEstacoes } from '@/lib/print-agent/admin-auth'
import { createAdminClient } from '@/utils/supabase/admin'
import ImpressoraForm from '../ImpressoraForm'
import { createImpressora } from '../actions'

export const metadata = { title: 'Nova impressora | HuginFlow' }

export default async function NovaImpressoraPage() {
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
    <ImpressoraForm
      title="Nova impressora"
      subtitle="O código IMP é gerado ao salvar. O UUID interno não muda."
      locais={locais ?? []}
      onSubmitAction={createImpressora}
    />
  )
}
