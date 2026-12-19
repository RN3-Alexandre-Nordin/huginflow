import { notFound, redirect } from 'next/navigation'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import {
  podeAdministrarEstacoes,
  rotuloConectividade,
  situacaoAtivacao,
} from '@/lib/print-agent/admin-auth'
import { createAdminClient } from '@/utils/supabase/admin'
import AtivacaoEstacao from '../../AtivacaoEstacao'
import EstacaoForm from '../../EstacaoForm'
import { consultarImpressorasDaEstacao } from '@/lib/print-agent/autorizacao-estacao'
import {
  autorizarImpressoraEstacao,
  emitirCodigoAtivacao,
  reativarAgenteEstacao,
  revogarCredencialEstacao,
  revogarImpressoraEstacao,
  updateEstacao,
} from '../../actions'

export const metadata = { title: 'Editar estação | HuginFlow' }

function formatarData(valor: string | null) {
  if (!valor) return 'Sem registro'
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(valor))
}

export default async function EditarEstacaoPage(props: { params: Promise<{ id: string }> }) {
  const me = await getMyProfile()
  if (!podeAdministrarEstacoes(me) || !me?.empresa_id) redirect('/cockpit/acesso-negado')
  const { id } = await props.params
  const admin = createAdminClient()
  const { data: empresa } = await admin.from('empresas').select('ativo').eq('id', me.empresa_id).maybeSingle()
  if (empresa?.ativo !== true) redirect('/cockpit/acesso-negado')

  const { data: estacao } = await admin
    .from('zpa_estacoes')
    .select('id, codigo, nome, plataforma, local_estoque_id, ativo, revogada_em, ultimo_heartbeat_em, agente_versao, sistema_operacional')
    .eq('id', id)
    .eq('empresa_id', me.empresa_id)
    .maybeSingle()
  if (!estacao) notFound()

  const [{ data: credenciais }, { data: codigo }, { data: locais }] = await Promise.all([
    admin
      .from('zpa_credenciais')
      .select('ativa, revogada_em')
      .eq('empresa_id', me.empresa_id)
      .eq('estacao_id', estacao.id)
      .limit(50),
    admin
      .from('zpa_codigos_ativacao')
      .select('expira_em, usado_em, revogado_em')
      .eq('empresa_id', me.empresa_id)
      .eq('estacao_id', estacao.id)
      .is('usado_em', null)
      .is('revogado_em', null)
      .limit(1),
    admin
      .from('cad_locais_estoque')
      .select('id, codigo, nome')
      .eq('empresa_id', me.empresa_id)
      .order('codigo', { ascending: true })
      .limit(200),
  ])

  const credencialAtiva = (credenciais ?? []).some((item) => item.ativa)
  const credencialRevogada = (credenciais ?? []).some((item) => !item.ativa && item.revogada_em)
  const codigoAberto = codigo?.[0] ?? null
  const ativacao = situacaoAtivacao({
    revogadaEm: estacao.revogada_em,
    credencialAtiva,
    codigoAberto,
  })
  const rotuloAtivacao = estacao.revogada_em
    ? 'Estação revogada'
    : estacao.ativo !== true
      ? 'Estação inativa'
      : ativacao.codigo === 'codigo_vigente'
        ? 'Aguardando ativação'
        : ativacao.codigo === 'ativada'
          ? 'Ativada'
          : ativacao.codigo === 'codigo_expirado'
            ? 'Código expirado'
            : credencialRevogada
              ? 'Credencial revogada'
              : 'Não ativada'
  const codigoVigente = ativacao.codigo === 'codigo_vigente' ? codigoAberto?.expira_em ?? null : null
  const impressoras = await consultarImpressorasDaEstacao(admin, me.empresa_id, estacao.id)

  return (
    <EstacaoForm
      title="Editar estação"
      subtitle="A inativação cadastral não revoga a credencial nem emite outra ao reativar."
      locais={locais ?? []}
      initialData={{
        id: estacao.id,
        codigo: estacao.codigo,
        nome: estacao.nome,
        plataforma: estacao.plataforma,
        local_estoque_id: estacao.local_estoque_id,
        ativo: estacao.ativo,
        situacao_ativacao: rotuloAtivacao,
        conectividade: rotuloConectividade(estacao.ultimo_heartbeat_em),
        ultima_comunicacao: formatarData(estacao.ultimo_heartbeat_em),
        agente_versao: estacao.agente_versao,
        sistema_operacional: estacao.sistema_operacional,
        bloqueia_plataforma: credencialAtiva,
      }}
      onSubmitAction={updateEstacao.bind(null, estacao.id)}
      ativacao={
        <AtivacaoEstacao
          ativo={estacao.ativo === true}
          estacaoRevogada={estacao.revogada_em != null}
          credencialAtiva={credencialAtiva}
          credencialRevogada={credencialRevogada}
          codigoExpiraEm={codigoVigente}
          rotulo={rotuloAtivacao}
          onEmitir={emitirCodigoAtivacao.bind(null, estacao.id)}
          onRevogar={revogarCredencialEstacao.bind(null, estacao.id)}
          onReativar={reativarAgenteEstacao.bind(null, estacao.id)}
        />
      }
      impressoras={impressoras}
      onAutorizarImpressora={autorizarImpressoraEstacao.bind(null, estacao.id)}
      onRevogarImpressora={revogarImpressoraEstacao.bind(null, estacao.id)}
    />
  )
}
