import type { SupabaseClient } from '@supabase/supabase-js'

export type LinhaImpressoraEstacao = {
  id: string
  codigo: string
  nome: string
  fabricante: string
  modelo: string
  classe: string
  conexao: string
  macBluetooth: string | null
  cadastral: 'ativa' | 'inativa'
  autorizacao: 'autorizada' | 'nao_autorizada'
  sessaoAtiva: boolean
  reservaVigente: boolean
  reservaAte: string | null
}

type ImpressoraRow = {
  id: string
  codigo: string
  nome: string
  fabricante: string | null
  modelo: string | null
  classe: string
  conexao: string
  mac_bluetooth: string | null
  ativo: boolean
}

type VinculoRow = { impressora_id: string; ativa: boolean }
type SessaoRow = { impressora_id: string; status: string; reserva_ate: string | null }

const LIMITE = 200

export function erroAutorizacao(message: string) {
  if (message.includes('empresa_inativa')) return 'Empresa inativa.'
  if (message.includes('ator_invalido')) return 'Usuário inválido para esta empresa.'
  if (message.includes('estacao_inexistente')) return 'Estação não encontrada nesta empresa.'
  if (message.includes('impressora_inexistente')) return 'Impressora não encontrada nesta empresa.'
  if (message.includes('autorizacao_inexistente')) return 'Não há autorização para revogar.'
  return 'Não foi possível atualizar a autorização.'
}

export function montarLinhas(
  impressoras: ImpressoraRow[],
  vinculos: VinculoRow[],
  sessoes: SessaoRow[],
  agora = new Date(),
): LinhaImpressoraEstacao[] {
  const autorizadas = new Set(vinculos.filter((item) => item.ativa).map((item) => item.impressora_id))
  const sessaoPorImpressora = new Map(sessoes.map((item) => [item.impressora_id, item]))
  return impressoras.map((item) => {
    const sessao = sessaoPorImpressora.get(item.id)
    const reservaAte = sessao?.reserva_ate ?? null
    const sessaoAtiva = sessao?.status === 'ativa'
    const reservaVigente = sessaoAtiva && reservaAte != null && new Date(reservaAte).getTime() > agora.getTime()
    return {
      id: item.id,
      codigo: item.codigo,
      nome: item.nome,
      fabricante: item.fabricante || '—',
      modelo: item.modelo || '—',
      classe: item.classe,
      conexao: item.conexao,
      macBluetooth: item.conexao === 'bluetooth' ? item.mac_bluetooth : null,
      cadastral: item.ativo ? 'ativa' : 'inativa',
      autorizacao: autorizadas.has(item.id) ? 'autorizada' : 'nao_autorizada',
      sessaoAtiva,
      reservaVigente,
      reservaAte: reservaVigente ? reservaAte : null,
    }
  })
}

export async function consultarImpressorasDaEstacao(
  db: SupabaseClient,
  empresaId: string,
  estacaoId: string,
): Promise<LinhaImpressoraEstacao[]> {
  const estacao = await db
    .from('zpa_estacoes')
    .select('id')
    .eq('id', estacaoId)
    .eq('empresa_id', empresaId)
    .maybeSingle()
  if (estacao.error || !estacao.data) throw new Error('estacao_inexistente')

  const impressoras = await db
    .from('zpa_impressoras')
    .select('id, codigo, nome, fabricante, modelo, classe, conexao, mac_bluetooth, ativo')
    .eq('empresa_id', empresaId)
    .order('codigo', { ascending: true })
    .limit(LIMITE)
  if (impressoras.error) throw new Error('consulta_impressoras')

  const ids = (impressoras.data ?? []).map((item) => item.id as string)
  const [vinculos, sessoes] = await Promise.all([
    db
      .from('zpa_estacao_impressoras')
      .select('impressora_id, ativa')
      .eq('empresa_id', empresaId)
      .eq('estacao_id', estacaoId)
      .limit(LIMITE),
    ids.length
      ? db
          .from('zpa_sessoes')
          .select('impressora_id, status, reserva_ate')
          .eq('empresa_id', empresaId)
          .eq('status', 'ativa')
          .in('impressora_id', ids)
          .limit(LIMITE)
      : Promise.resolve({ data: [] as SessaoRow[], error: null }),
  ])
  if (vinculos.error || sessoes.error) throw new Error('consulta_autorizacoes')

  return montarLinhas(
    (impressoras.data ?? []) as ImpressoraRow[],
    (vinculos.data ?? []) as VinculoRow[],
    (sessoes.data ?? []) as SessaoRow[],
  )
}

async function impressoraDaEmpresa(db: SupabaseClient, empresaId: string, impressoraId: string) {
  const { data, error } = await db
    .from('zpa_impressoras')
    .select('id, ativo')
    .eq('id', impressoraId)
    .eq('empresa_id', empresaId)
    .maybeSingle()
  if (error || !data) throw new Error('impressora_inexistente')
  return data as { id: string; ativo: boolean }
}

export async function autorizarImpressoraNaEstacao(
  db: SupabaseClient,
  input: { empresaId: string; usuarioId: string; estacaoId: string; impressoraId: string },
) {
  const estacao = await db
    .from('zpa_estacoes')
    .select('id')
    .eq('id', input.estacaoId)
    .eq('empresa_id', input.empresaId)
    .maybeSingle()
  if (estacao.error || !estacao.data) throw new Error('estacao_inexistente')

  const impressora = await impressoraDaEmpresa(db, input.empresaId, input.impressoraId)
  if (impressora.ativo !== true) throw new Error('impressora_inativa')

  const vigente = await db
    .from('zpa_estacao_impressoras')
    .select('id, ativa')
    .eq('empresa_id', input.empresaId)
    .eq('estacao_id', input.estacaoId)
    .eq('impressora_id', input.impressoraId)
    .maybeSingle()
  if (vigente.error) throw new Error('consulta_autorizacoes')
  if (vigente.data?.ativa === true) throw new Error('autorizacao_duplicada')

  const { error } = await db.rpc('zpa_autorizar_impressora_estacao', {
    p_empresa_id: input.empresaId,
    p_estacao_id: input.estacaoId,
    p_impressora_id: input.impressoraId,
    p_autorizada_por: input.usuarioId,
  })
  if (error) throw new Error(error.message)
}

export async function revogarImpressoraNaEstacao(
  db: SupabaseClient,
  input: { empresaId: string; usuarioId: string; estacaoId: string; impressoraId: string },
) {
  const estacao = await db
    .from('zpa_estacoes')
    .select('id')
    .eq('id', input.estacaoId)
    .eq('empresa_id', input.empresaId)
    .maybeSingle()
  if (estacao.error || !estacao.data) throw new Error('estacao_inexistente')
  await impressoraDaEmpresa(db, input.empresaId, input.impressoraId)

  const { error } = await db.rpc('zpa_revogar_autorizacao_impressora', {
    p_empresa_id: input.empresaId,
    p_estacao_id: input.estacaoId,
    p_impressora_id: input.impressoraId,
    p_revogada_por: input.usuarioId,
  })
  if (error) throw new Error(error.message)
}
