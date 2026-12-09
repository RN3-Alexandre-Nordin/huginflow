import { notFound, redirect } from 'next/navigation'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { podeAdministrarEstacoes } from '@/lib/print-agent/admin-auth'
import { createAdminClient } from '@/utils/supabase/admin'
import ImpressoraForm from '../../ImpressoraForm'
import { updateImpressora } from '../../actions'

export const metadata = { title: 'Editar impressora | HuginFlow' }

export default async function EditarImpressoraPage(props: { params: Promise<{ id: string }> }) {
  const me = await getMyProfile()
  if (!podeAdministrarEstacoes(me) || !me?.empresa_id) redirect('/cockpit/acesso-negado')
  const { id } = await props.params
  const admin = createAdminClient()
  const { data: empresa } = await admin.from('empresas').select('ativo').eq('id', me.empresa_id).maybeSingle()
  if (empresa?.ativo !== true) redirect('/cockpit/acesso-negado')

  const { data: impressora } = await admin
    .from('zpa_impressoras')
    .select(
      'id, codigo, nome, fabricante, modelo, classe, conexao, mac_bluetooth, numero_serie, firmware, local_estoque_id, ativo, bloqueio_envio_em',
    )
    .eq('id', id)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (!impressora) notFound()

  const { data: locais } = await admin
    .from('cad_locais_estoque')
    .select('id, codigo, nome')
    .eq('empresa_id', me.empresa_id)
    .order('codigo', { ascending: true })
    .limit(200)

  return (
    <ImpressoraForm
      title="Editar impressora"
      subtitle="A inativação cadastral não apaga a impressora. A alteração de MAC fica registrada."
      locais={locais ?? []}
      initialData={{
        id: impressora.id,
        codigo: impressora.codigo,
        nome: impressora.nome,
        fabricante: impressora.fabricante,
        modelo: impressora.modelo,
        classe: impressora.classe,
        conexao: impressora.conexao,
        mac_bluetooth: impressora.mac_bluetooth,
        numero_serie: impressora.numero_serie,
        local_estoque_id: impressora.local_estoque_id,
        ativo: impressora.ativo,
        firmware: impressora.firmware,
        bloqueio: impressora.bloqueio_envio_em ? 'Bloqueio registrado' : 'Sem bloqueio registrado',
        monitoramento: 'Não monitorada',
      }}
      onSubmitAction={updateImpressora.bind(null, impressora.id)}
    />
  )
}
