import { NextResponse } from 'next/server'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { codigoErroRpc, mensagemEtiqueta } from '@/lib/compras/etiqueta-consulta'
import { avaliarSessaoPersistida } from '@/lib/print-agent/disponibilidade'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { hasPermission } from '@/utils/permissions'
import { createAdminClient } from '@/utils/supabase/admin'
import { createClient } from '@/utils/supabase/server'

const UUID = /^[0-9a-f-]{36}$/i

async function acesso() {
  const me = await getMyProfile()
  if (!me?.empresa_id || !me.id) return { error: NextResponse.json({ error: 'Sessão sem empresa.' }, { status: 401 }) }
  const isSuper = me.role_global === 'superadmin'
  if (!isSuper && !(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return { error: NextResponse.json({ error: 'Addon Compras não está ativo nesta empresa.' }, { status: 403 }) }
  }
  if (!isSuper && !hasPermission(me, 'compras_pedidos', 'view')) {
    return { error: NextResponse.json({ error: 'Sem permissão para ver pedidos.' }, { status: 403 }) }
  }
  const opera =
    isSuper ||
    hasPermission(me, 'compras_conferencia', 'create') ||
    hasPermission(me, 'compras_conferencia', 'edit')
  if (!opera) return { error: NextResponse.json({ error: 'Sem permissão para operar a conferência.' }, { status: 403 }) }
  return { me }
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await acesso()
  if (gate.error || !gate.me) return gate.error
  const { id: pedidoId } = await context.params
  const url = new URL(request.url)
  const recebimentoId = url.searchParams.get('recebimentoId') || ''
  const recebimentoItemId = url.searchParams.get('recebimentoItemId') || ''
  const caixaId = url.searchParams.get('caixaId') || ''
  if (!UUID.test(pedidoId) || !UUID.test(recebimentoId) || !UUID.test(recebimentoItemId)) {
    return NextResponse.json({ error: 'Consulta inválida.' }, { status: 400 })
  }
  if (caixaId && !UUID.test(caixaId)) return NextResponse.json({ error: 'Consulta inválida.' }, { status: 400 })

  const supabase = await createClient()
  const empresaId = gate.me.empresa_id
  const { data: pedido } = await supabase
    .from('com_pedidos')
    .select('id, numero')
    .eq('id', pedidoId)
    .eq('empresa_id', empresaId)
    .maybeSingle()
  if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 })

  const { data: item } = await supabase
    .from('com_recebimento_itens')
    .select('id, pedido_item_id, quantidade, recebimento_id')
    .eq('id', recebimentoItemId)
    .eq('empresa_id', empresaId)
    .eq('recebimento_id', recebimentoId)
    .maybeSingle()
  if (!item || Number(item.quantidade) <= 0) {
    return NextResponse.json({ error: 'Item de recebimento não encontrado.' }, { status: 404 })
  }

  let leiturasQuery = supabase
    .from('com_importado_leituras')
    .select('id, quantidade, quantidade_recebida, created_at, caixa_id, codigo_lido, pedido_item_id')
    .eq('empresa_id', empresaId)
    .eq('pedido_id', pedidoId)
    .eq('recebimento_id', recebimentoId)
    .eq('pedido_item_id', item.pedido_item_id)
    .order('created_at', { ascending: true })
  if (caixaId) leiturasQuery = leiturasQuery.eq('caixa_id', caixaId)
  const { data: leituras, error: leiturasErro } = await leiturasQuery
  if (leiturasErro) return NextResponse.json({ error: 'Não foi possível ler as etiquetas.' }, { status: 500 })

  const { data: sku } = await supabase
    .from('com_pedido_itens')
    .select('descricao, sku:cad_skus!sku_id(codigo, descricao, nome)')
    .eq('id', item.pedido_item_id)
    .eq('empresa_id', empresaId)
    .eq('pedido_id', pedidoId)
    .maybeSingle()
  const skuRel = sku?.sku as { codigo?: string; descricao?: string; nome?: string } | { codigo?: string; descricao?: string; nome?: string }[] | null
  const skuRow = Array.isArray(skuRel) ? skuRel[0] : skuRel

  const caixaIds = [...new Set((leituras || []).map((linha) => linha.caixa_id).filter((id): id is string => !!id))]
  const { data: caixas } = caixaIds.length
    ? await supabase.from('com_caixas').select('id, codigo, status').eq('empresa_id', empresaId).in('id', caixaIds)
    : { data: [] }
  const caixaPorId = new Map((caixas || []).map((caixa) => [caixa.id, caixa]))

  const leituraIds = (leituras || []).map((linha) => linha.id)
  const admin = createAdminClient()
  const { data: trabalhos } = leituraIds.length
    ? await admin
        .from('zpa_trabalhos_impressao')
        .select('id, leitura_id, status, criado_em, operador_usuario_id, estacao_id, impressora_id, trabalho_origem_id, motivo_falha')
        .eq('empresa_id', empresaId)
        .in('leitura_id', leituraIds)
        .order('criado_em', { ascending: false })
    : { data: [] }

  const operadorIds = [...new Set((trabalhos || []).map((trabalho) => trabalho.operador_usuario_id))]
  const estacaoIds = [...new Set((trabalhos || []).map((trabalho) => trabalho.estacao_id).filter((id): id is string => !!id))]
  const impressoraIds = [...new Set((trabalhos || []).map((trabalho) => trabalho.impressora_id).filter((id): id is string => !!id))]
  const [{ data: operadores }, { data: estacoes }, { data: impressoras }, sessao] = await Promise.all([
    operadorIds.length
      ? supabase.from('usuarios').select('id, nome_completo').eq('empresa_id', empresaId).in('id', operadorIds)
      : Promise.resolve({ data: [] }),
    estacaoIds.length
      ? admin.from('zpa_estacoes').select('id, nome').eq('empresa_id', empresaId).in('id', estacaoIds)
      : Promise.resolve({ data: [] }),
    impressoraIds.length
      ? admin.from('zpa_impressoras').select('id, nome').eq('empresa_id', empresaId).in('id', impressoraIds)
      : Promise.resolve({ data: [] }),
    admin
      .from('zpa_sessoes')
      .select('id, estacao_id, impressora_id, status, reserva_ate, identidade_fisica_ok, lease_renovado_em')
      .eq('empresa_id', empresaId)
      .eq('operador_usuario_id', gate.me.id)
      .eq('status', 'ativa')
      .order('iniciada_em', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])
  const nome = (linhas: Array<{ id: string; nome?: string | null; nome_completo?: string | null }> | null, id: string | null) =>
    linhas?.find((linha) => linha.id === id)?.nome || linhas?.find((linha) => linha.id === id)?.nome_completo || null

  let sessaoAtual: {
    estacao: string | null
    impressora: string | null
    motivo: string | null
    estado: string
    rotulo: string
    impressaoDisponivel: boolean
  } = {
    estacao: null,
    impressora: null,
    motivo: 'sessao_indisponivel',
    estado: 'sem_sessao',
    rotulo: 'Sem sessão de impressão',
    impressaoDisponivel: false,
  }
  const sessaoRow = sessao.data
  if (sessaoRow) {
    const disponibilidade = await avaliarSessaoPersistida(
      admin,
      empresaId,
      {
        id: sessaoRow.id,
        estacao_id: sessaoRow.estacao_id,
        impressora_id: sessaoRow.impressora_id,
        status: 'ativa',
        reserva_ate: sessaoRow.reserva_ate,
        identidade_fisica_ok: sessaoRow.identidade_fisica_ok === true,
        lease_renovado_em: sessaoRow.lease_renovado_em,
      },
      'ativa',
    )
    const [estacaoAtual, impressoraAtual] = await Promise.all([
      admin.from('zpa_estacoes').select('nome').eq('id', sessaoRow.estacao_id).eq('empresa_id', empresaId).maybeSingle(),
      admin.from('zpa_impressoras').select('nome').eq('id', sessaoRow.impressora_id).eq('empresa_id', empresaId).maybeSingle(),
    ])
    sessaoAtual = {
      estacao: estacaoAtual.data?.nome || null,
      impressora: impressoraAtual.data?.nome || null,
      motivo: disponibilidade.impressaoDisponivel ? null : disponibilidade.motivo,
      estado: disponibilidade.codigo,
      rotulo: disponibilidade.rotulo,
      impressaoDisponivel: disponibilidade.impressaoDisponivel,
    }
  }

  const etiquetas = (leituras || []).map((leitura) => {
    const historico = (trabalhos || []).filter((trabalho) => trabalho.leitura_id === leitura.id)
    const ultima = historico[0] || null
    const caixa = leitura.caixa_id ? caixaPorId.get(leitura.caixa_id) : null
    const aceita = leitura.quantidade_recebida == null ? null : Number(leitura.quantidade_recebida)
    const fisica = leitura.quantidade == null ? null : Number(leitura.quantidade)
    let indisponivel: string | null = null
    if (!leitura.caixa_id || !caixa) indisponivel = 'leitura_sem_vinculo'
    else if (caixa.status === 'cancelada') indisponivel = 'caixa_cancelada'
    else if (aceita == null || aceita <= 0) indisponivel = 'quantidade_nao_aceita'
    else if (fisica == null || Math.abs(fisica - aceita) > 0.0001) indisponivel = 'divergencia_quantidade'
    const duplicidade = historico.some((trabalho) => trabalho.status === 'enviado' || trabalho.status === 'indeterminado')
    return {
      leituraId: leitura.id,
      quantidade: fisica,
      quantidadeAceita: aceita,
      data: leitura.created_at,
      caixaCodigo: caixa?.codigo || null,
      caixaStatus: caixa?.status || null,
      modo: indisponivel ? 'indisponivel' : ultima ? 'reimprimir' : 'emitir',
      indisponivel,
      duplicidadePossivel: duplicidade,
      ultima: ultima
        ? {
            trabalhoId: ultima.id,
            status: ultima.status,
            em: ultima.criado_em,
            operador: nome(operadores, ultima.operador_usuario_id),
            estacao: nome(estacoes, ultima.estacao_id),
            impressora: nome(impressoras, ultima.impressora_id),
            motivo: ultima.motivo_falha,
          }
        : null,
      emissoes: historico.map((trabalho) => ({
        trabalhoId: trabalho.id,
        status: trabalho.status,
        em: trabalho.criado_em,
        operador: nome(operadores, trabalho.operador_usuario_id),
        estacao: nome(estacoes, trabalho.estacao_id),
        impressora: nome(impressoras, trabalho.impressora_id),
        motivo: trabalho.motivo_falha,
      })),
    }
  })

  return NextResponse.json({
    pedidoNumero: pedido.numero,
    sku: skuRow?.codigo || null,
    descricao: skuRow?.descricao || skuRow?.nome || sku?.descricao || null,
    sessao: sessaoAtual,
    etiquetas,
  })
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await acesso()
  if (gate.error || !gate.me) return gate.error
  const { id: pedidoId } = await context.params
  const corpo = (await request.json().catch(() => null)) as {
    recebimentoId?: string
    recebimentoItemId?: string
    leituraId?: string
    solicitacaoId?: string
  } | null
  const campos = [pedidoId, corpo?.recebimentoId, corpo?.recebimentoItemId, corpo?.leituraId, corpo?.solicitacaoId]
  if (campos.some((valor) => !valor || !UUID.test(valor))) {
    return NextResponse.json({ error: 'Solicitação inválida.' }, { status: 400 })
  }
  const admin = createAdminClient()
  const { data: leitura } = await admin
    .from('com_importado_leituras')
    .select('quantidade_recebida, quantidade_revertida')
    .eq('empresa_id', gate.me.empresa_id)
    .eq('id', corpo!.leituraId)
    .maybeSingle()
  if (leitura && Number(leitura.quantidade_recebida || 0) - Number(leitura.quantidade_revertida || 0) <= 0.0000001) {
    return NextResponse.json(
      { error: mensagemEtiqueta('recebimento_revertido'), codigo: 'recebimento_revertido' },
      { status: 409 },
    )
  }
  const { data, error } = await admin.rpc('zpa_emitir_etiqueta_consulta', {
    p_empresa_id: gate.me.empresa_id,
    p_operador_usuario_id: gate.me.id,
    p_pedido_id: pedidoId,
    p_recebimento_id: corpo!.recebimentoId,
    p_recebimento_item_id: corpo!.recebimentoItemId,
    p_leitura_id: corpo!.leituraId,
    p_solicitacao_id: corpo!.solicitacaoId,
  })
  if (error || !data?.ok) {
    const codigo = codigoErroRpc(error?.message || '')
    return NextResponse.json({ error: mensagemEtiqueta(codigo), codigo }, { status: 409 })
  }
  return NextResponse.json({
    trabalhoId: data.trabalho_id,
    status: data.status,
    modo: data.modo,
    idempotente: data.idempotente === true,
    motivo: data.motivo_falha || null,
  })
}
