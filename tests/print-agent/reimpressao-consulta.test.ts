import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { GET as nextJob } from '../../src/app/api/v1/print-agent/jobs/next/route.ts'
import { POST as startJob } from '../../src/app/api/v1/print-agent/jobs/[id]/start/route.ts'
import { POST as sentJob } from '../../src/app/api/v1/print-agent/jobs/[id]/sent/route.ts'
import { POST as failJob } from '../../src/app/api/v1/print-agent/jobs/[id]/fail/route.ts'
import { POST as indeterminateJob } from '../../src/app/api/v1/print-agent/jobs/[id]/indeterminate/route.ts'
import { generateCredentialSecret, hashCredentialSecret } from '../../src/lib/print-agent/crypto.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

describe('reimpressão na consulta de recebimentos B05.9.2', { concurrency: false }, () => {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B05.9.2 exigem o Supabase DEV')
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const empresas: string[] = []
  const authUsers: string[] = []
  let caixaNumero = 0

  after(async () => {
    if (empresas.length) {
      await db.from('zpa_etiquetas_decisoes').delete().in('empresa_id', empresas)
      await db.from('zpa_trabalhos_impressao_tentativas').delete().in('empresa_id', empresas)
      await db.from('zpa_trabalhos_impressao').delete().in('empresa_id', empresas).not('trabalho_origem_id', 'is', null)
      await db.from('zpa_trabalhos_impressao').delete().in('empresa_id', empresas)
      await db.from('com_importado_leituras').delete().in('empresa_id', empresas)
      await db.from('com_recebimento_itens').delete().in('empresa_id', empresas)
      await db.from('com_recebimentos').delete().in('empresa_id', empresas)
      await db.from('com_caixas').delete().in('empresa_id', empresas)
      await db.from('com_pedido_itens').delete().in('empresa_id', empresas)
      await db.from('com_pedidos').delete().in('empresa_id', empresas)
      await db.from('cad_skus').delete().in('empresa_id', empresas)
      await db.from('cad_locais_estoque').delete().in('empresa_id', empresas)
      await db.from('crm_leads').delete().in('empresa_id', empresas)
      await db.from('zpa_trocas').delete().in('empresa_id', empresas)
      await db.from('zpa_sessoes').delete().in('empresa_id', empresas)
      await db.from('zpa_estacao_impressoras').delete().in('empresa_id', empresas)
      await db.from('zpa_credenciais').delete().in('empresa_id', empresas)
      await db.from('zpa_estacoes').delete().in('empresa_id', empresas)
      await db.from('zpa_impressoras').delete().in('empresa_id', empresas)
      await db.from('usuarios').delete().in('empresa_id', empresas)
    }
    for (const id of authUsers) await db.auth.admin.deleteUser(id)
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
  })

  async function empresa() {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B0592-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-b0592-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador Consulta',
      email,
      role_global: 'operador',
      ativo: true,
      is_superuser: false,
    })
    if (error) throw error
    return criado.data.user.id
  }

  async function estacao(empresaId: string) {
    const { data, error } = await db.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId, p_nome: 'Estacao Consulta', p_plataforma: 'windows', p_ativo: true,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  async function impressora(empresaId: string) {
    const n = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()
    const mac = n.match(/.{2}/g)!.join(':')
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId, p_nome: 'QLn420', p_modelo: 'QLn420', p_classe: 'portatil',
      p_conexao: 'bluetooth', p_mac_bluetooth: mac, p_numero_serie: null, p_local_estoque_id: null,
      p_ativo: true, p_criada_por: null,
    })
    if (error || !data?.id) throw error
    return { id: data.id as string, mac }
  }

  async function credencial(empresaId: string, estacaoId: string) {
    process.env.ZPA_HMAC_SECRET = process.env.ZPA_HMAC_SECRET || 'a'.repeat(64)
    const secret = generateCredentialSecret()
    const { data, error } = await db.from('zpa_credenciais').insert({
      empresa_id: empresaId, estacao_id: estacaoId, secret_hash: hashCredentialSecret(secret), ativa: true,
    }).select('id').single()
    if (error || !data) throw error
    return { id: data.id as string, token: `${data.id}.${secret}` }
  }

  async function abrir(empresaId: string, operadorId: string, estacaoId: string, impressoraId: string) {
    const autorizada = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: estacaoId, p_impressora_id: impressoraId, p_autorizada_por: operadorId,
    })
    if (autorizada.error) throw autorizada.error
    const { data, error } = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: operadorId, p_estacao_id: estacaoId, p_impressora_id: impressoraId,
    })
    if (error || !data?.id) throw error ?? new Error('sessao')
    return data.id as string
  }

  async function pronta(input: {
    empresaId: string
    estacaoId: string
    credencialId: string
    sessaoId: string
    impressoraId: string
    mac: string
  }) {
    const identidade = await db.rpc('zpa_confirmar_identidade_sessao', {
      p_empresa_id: input.empresaId,
      p_estacao_id: input.estacaoId,
      p_credencial_id: input.credencialId,
      p_sessao_id: input.sessaoId,
      p_impressora_id: input.impressoraId,
      p_mac: input.mac,
      p_hi_ok: true,
      p_hs_ok: true,
    })
    if (identidade.error) throw identidade.error
    const lease = await db.from('zpa_sessoes').update({ lease_renovado_em: new Date().toISOString() }).eq('id', input.sessaoId)
    if (lease.error) throw lease.error
  }

  function agent(token: string, path: string, method = 'GET') {
    return new Request(`http://local${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-agent-protocol': 'v1' },
    })
  }

  async function cenario(empresaId: string, operadorId: string) {
    const codigo = `SKU-${randomUUID().slice(0, 8)}`
    const fornecedor = await db.from('crm_leads').insert({ empresa_id: empresaId, nome: 'Fornecedor consulta' }).select('id').single()
    if (fornecedor.error || !fornecedor.data) throw fornecedor.error
    const sku = await db.from('cad_skus').insert({
      empresa_id: empresaId, codigo, nome: 'Item consulta', descricao: 'Descricao consulta', unidade_estoque: 'UN', unidade_compra: 'UN',
    }).select('id').single()
    if (sku.error || !sku.data) throw sku.error
    const pedido = await db.from('com_pedidos').insert({
      empresa_id: empresaId, numero: `PC-${randomUUID().slice(0, 8)}`, fornecedor_id: fornecedor.data.id,
      tipo: 'consumo', status: 'recebido_parcial', origem: 'direto',
    }).select('id, numero').single()
    if (pedido.error || !pedido.data) throw pedido.error
    const item = await db.from('com_pedido_itens').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, sku_id: sku.data.id, descricao: 'Descricao consulta', quantidade: 4, unidade: 'UN',
    }).select('id').single()
    if (item.error || !item.data) throw item.error
    const recebimento = await db.from('com_recebimentos').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, usuario_id: operadorId,
    }).select('id').single()
    if (recebimento.error || !recebimento.data) throw recebimento.error
    const recebimentoItem = await db.from('com_recebimento_itens').insert({
      empresa_id: empresaId, recebimento_id: recebimento.data.id, pedido_item_id: item.data.id, quantidade: 4,
    }).select('id').single()
    if (recebimentoItem.error || !recebimentoItem.data) throw recebimentoItem.error
    return {
      pedidoId: pedido.data.id as string,
      numero: pedido.data.numero as string,
      itemId: item.data.id as string,
      recebimentoId: recebimento.data.id as string,
      recebimentoItemId: recebimentoItem.data.id as string,
      sku: codigo,
    }
  }

  async function caixa(empresaId: string, pedidoId: string, operadorId: string) {
    const gravada = await db.from('com_caixas').insert({
      empresa_id: empresaId, pedido_id: pedidoId, numero: ++caixaNumero, codigo: `CX-${randomUUID().slice(0, 6)}`, criado_usuario_id: operadorId,
    }).select('id, codigo').single()
    if (gravada.error || !gravada.data) throw gravada.error
    return gravada.data as { id: string; codigo: string }
  }

  async function leitura(input: {
    empresaId: string
    pedidoId: string
    itemId: string
    recebimentoId: string
    caixaId: string
    quantidade?: number
    aceita?: number | null
    codigo?: string
  }) {
    const quantidade = input.quantidade ?? 2
    const local = await db.from('cad_locais_estoque').insert({
      empresa_id: input.empresaId, codigo: `LC-${randomUUID().slice(0, 6)}`, nome: 'Local consulta',
    }).select('id').single()
    if (local.error || !local.data) throw local.error
    const gravada = await db.from('com_importado_leituras').insert({
      empresa_id: input.empresaId,
      pedido_id: input.pedidoId,
      pedido_item_id: input.itemId,
      recebimento_id: input.recebimentoId,
      caixa_id: input.caixaId,
      local_id: local.data.id,
      local_temporario: 'TMP',
      codigo_lido: input.codigo || `LIDO-${randomUUID().slice(0, 6)}`,
      codigo_normalizado: input.codigo || 'LIDO',
      quantidade,
      quantidade_recebida: input.aceita === undefined ? quantidade : input.aceita,
      quantidade_excedente: input.aceita === undefined ? 0 : quantidade - input.aceita,
      imprimiu_etiqueta: false,
    }).select('id').single()
    if (gravada.error || !gravada.data) throw gravada.error
    return gravada.data.id as string
  }

  function emitir(empresaId: string, operadorId: string, base: {
    pedidoId: string
    recebimentoId: string
    recebimentoItemId: string
  }, leituraId: string, solicitacaoId = randomUUID()) {
    return db.rpc('zpa_emitir_etiqueta_consulta', {
      p_empresa_id: empresaId,
      p_operador_usuario_id: operadorId,
      p_pedido_id: base.pedidoId,
      p_recebimento_id: base.recebimentoId,
      p_recebimento_item_id: base.recebimentoItemId,
      p_leitura_id: leituraId,
      p_solicitacao_id: solicitacaoId,
    })
  }

  async function posto(empresaId: string, operadorId: string) {
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, operadorId, est, imp.id)
    await pronta({ empresaId, estacaoId: est, credencialId: cred.id, sessaoId: sessao, impressoraId: imp.id, mac: imp.mac })
    return { est, cred, imp, sessao }
  }

  async function transmitir(token: string, trabalhoId: string, acao: 'sent' | 'fail' | 'indeterminate') {
    const reservado = await nextJob(agent(token, '/api/v1/print-agent/jobs/next'))
    assert.equal(reservado.status, 200)
    const job = (await reservado.json()).job
    assert.equal(job.id, trabalhoId)
    const iniciado = await startJob(agent(token, `/x/${job.id}/start`, 'POST'), { params: Promise.resolve({ id: job.id }) })
    assert.equal(iniciado.status, 200)
    const rota = acao === 'sent' ? sentJob : acao === 'fail' ? failJob : indeterminateJob
    const fim = await rota(agent(token, `/x/${job.id}/${acao}`, 'POST'), { params: Promise.resolve({ id: job.id }) })
    assert.equal(fim.status, 200)
  }

  it('reimprime enviada, falha segura e indeterminado sem alterar o trabalho original', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const postoOp = await posto(empresaId, op)
    const base = await cenario(empresaId, op)
    const cx = await caixa(empresaId, base.pedidoId, op)
    const leituraId = await leitura({ ...base, empresaId, caixaId: cx.id })
    const criado = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: leituraId,
    })
    if (criado.error) throw criado.error
    const payloadAntes = (await db.from('zpa_trabalhos_impressao').select('payload').eq('id', criado.data.trabalho_id).single()).data?.payload
    await transmitir(postoOp.cred.token, criado.data.trabalho_id, 'sent')

    const reenviada = await emitir(empresaId, op, base, leituraId)
    if (reenviada.error) throw reenviada.error
    assert.equal(reenviada.data.modo, 'reimprimir')
    assert.notEqual(reenviada.data.trabalho_id, criado.data.trabalho_id)
    assert.equal(JSON.stringify(reenviada.data.payload), JSON.stringify(payloadAntes))
    const original = await db.from('zpa_trabalhos_impressao').select('status, payload, tentativa_atual').eq('id', criado.data.trabalho_id).single()
    assert.equal(original.data?.status, 'enviado')
    assert.equal(original.data?.tentativa_atual, 1)
    assert.equal(JSON.stringify(original.data?.payload), JSON.stringify(payloadAntes))

    await db.from('zpa_trabalhos_impressao').update({ status: 'falha_segura', motivo_falha: 'falha_segura' }).eq('id', reenviada.data.trabalho_id)
    const aposFalha = await emitir(empresaId, op, base, leituraId)
    if (aposFalha.error) throw aposFalha.error
    assert.notEqual(aposFalha.data.trabalho_id, reenviada.data.trabalho_id)
    assert.equal(JSON.stringify(aposFalha.data.payload), JSON.stringify(payloadAntes))

    await transmitir(postoOp.cred.token, aposFalha.data.trabalho_id, 'indeterminate')
    const aposIndeterminado = await emitir(empresaId, op, base, leituraId)
    if (aposIndeterminado.error) throw aposIndeterminado.error
    assert.equal(aposIndeterminado.data.modo, 'reimprimir')
    const indeterminado = await db.from('zpa_trabalhos_impressao').select('status').eq('id', aposFalha.data.trabalho_id).single()
    assert.equal(indeterminado.data?.status, 'indeterminado')
  })

  it('emite a primeira etiqueta, recusa leitura sem vínculo e preserva quantidades', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    await posto(empresaId, op)
    const base = await cenario(empresaId, op)
    const cx = await caixa(empresaId, base.pedidoId, op)
    const leituraId = await leitura({ ...base, empresaId, caixaId: cx.id, quantidade: 2 })
    const antes = await db.from('com_importado_leituras').select('quantidade, quantidade_recebida').eq('id', leituraId).single()
    const itemAntes = await db.from('com_recebimento_itens').select('quantidade').eq('id', base.recebimentoItemId).single()
    const primeira = await emitir(empresaId, op, base, leituraId)
    if (primeira.error) throw primeira.error
    assert.equal(primeira.data.modo, 'emitir')
    assert.equal(primeira.data.payload.label_ref, leituraId)
    assert.equal(primeira.data.payload.payload_schema, 'print-payload/1')
    assert.equal(primeira.data.payload.template_id, 'atc-100x40')
    const depois = await db.from('com_importado_leituras').select('quantidade, quantidade_recebida').eq('id', leituraId).single()
    const itemDepois = await db.from('com_recebimento_itens').select('quantidade').eq('id', base.recebimentoItemId).single()
    assert.equal(Number(depois.data?.quantidade), Number(antes.data?.quantidade))
    assert.equal(Number(depois.data?.quantidade_recebida), Number(antes.data?.quantidade_recebida))
    assert.equal(Number(itemDepois.data?.quantidade), Number(itemAntes.data?.quantidade))

    const semLeitura = await emitir(empresaId, op, base, randomUUID())
    assert.match(semLeitura.error?.message || '', /leitura_inexistente/)
    const divergente = await leitura({ ...base, empresaId, caixaId: cx.id, quantidade: 3, aceita: 1 })
    const bloqueada = await emitir(empresaId, op, base, divergente)
    assert.match(bloqueada.error?.message || '', /divergencia_quantidade/)
  })

  it('separa o mesmo SKU em caixas e leituras diferentes', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    await posto(empresaId, op)
    const base = await cenario(empresaId, op)
    const cx1 = await caixa(empresaId, base.pedidoId, op)
    const cx2 = await caixa(empresaId, base.pedidoId, op)
    const l1 = await leitura({ ...base, empresaId, caixaId: cx1.id, quantidade: 1 })
    const l2 = await leitura({ ...base, empresaId, caixaId: cx2.id, quantidade: 1 })
    const l3 = await leitura({ ...base, empresaId, caixaId: cx1.id, quantidade: 1 })
    const a = await emitir(empresaId, op, base, l1)
    const b = await emitir(empresaId, op, base, l2)
    const c = await emitir(empresaId, op, base, l3)
    if (a.error || b.error || c.error) throw a.error || b.error || c.error
    assert.equal(a.data.payload.fields.codigo_caixa, cx1.codigo)
    assert.equal(b.data.payload.fields.codigo_caixa, cx2.codigo)
    assert.notEqual(a.data.trabalho_id, c.data.trabalho_id)
    assert.equal(a.data.payload.fields.quantidade, '1')
    assert.equal(c.data.payload.fields.quantidade, '1')
  })

  it('bloqueia sessão, outra empresa, concorrência e sessão encerrada', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const outro = await operador(empresaId)
    const postoOp = await posto(empresaId, op)
    const base = await cenario(empresaId, op)
    const cx = await caixa(empresaId, base.pedidoId, op)
    const leituraId = await leitura({ ...base, empresaId, caixaId: cx.id })

    await db.from('zpa_estacao_impressoras').update({ ativa: false, revogada_em: new Date().toISOString(), revogada_por: op }).eq('impressora_id', postoOp.imp.id)
    const negada = await emitir(empresaId, op, base, leituraId)
    assert.match(negada.error?.message || '', /impressora_nao_autorizada/)
    await db.from('zpa_estacao_impressoras').update({ ativa: true, revogada_em: null, revogada_por: null }).eq('impressora_id', postoOp.imp.id)

    const outraEmpresa = await empresa()
    const vazou = await emitir(outraEmpresa, op, base, leituraId)
    assert.match(vazou.error?.message || '', /operador_invalido|leitura_inexistente/)

    const solicitacao = randomUUID()
    const [um, dois] = await Promise.all([
      emitir(empresaId, op, base, leituraId, solicitacao),
      emitir(empresaId, op, base, leituraId, solicitacao),
    ])
    if (um.error) throw um.error
    if (dois.error) throw dois.error
    assert.equal(um.data.trabalho_id, dois.data.trabalho_id)
    const concorrente = await emitir(empresaId, op, base, leituraId)
    if (concorrente.error) throw concorrente.error
    assert.equal(concorrente.data.trabalho_id, um.data.trabalho_id)
    assert.equal(concorrente.data.idempotente, true)
    const repetida = await emitir(empresaId, op, base, leituraId, solicitacao)
    assert.equal(repetida.data.trabalho_id, um.data.trabalho_id)

    await db.from('zpa_sessoes').update({ status: 'encerrada' }).eq('id', postoOp.sessao)
    const sessaoOutro = await abrir(empresaId, outro, postoOp.est, postoOp.imp.id)
    await pronta({
      empresaId,
      estacaoId: postoOp.est,
      credencialId: postoOp.cred.id,
      sessaoId: sessaoOutro,
      impressoraId: postoOp.imp.id,
      mac: postoOp.imp.mac,
    })
    const alheio = await nextJob(agent(postoOp.cred.token, '/api/v1/print-agent/jobs/next'))
    assert.equal((await alheio.json()).job, null)
    const doOutro = await emitir(empresaId, outro, base, leituraId)
    if (doOutro.error) throw doOutro.error
    assert.notEqual(doOutro.data.trabalho_id, um.data.trabalho_id)
    const antigo = await db.from('zpa_trabalhos_impressao').select('status, motivo_falha').eq('id', um.data.trabalho_id).single()
    assert.equal(antigo.data?.status, 'falha_segura')
    assert.equal(antigo.data?.motivo_falha, 'sessao_encerrada')
    const entregue = await nextJob(agent(postoOp.cred.token, '/api/v1/print-agent/jobs/next'))
    assert.equal((await entregue.json()).job.id, doOutro.data.trabalho_id)
  })

  it('mantém a reimpressão da conferência no mesmo trabalho', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const postoOp = await posto(empresaId, op)
    const base = await cenario(empresaId, op)
    const cx = await caixa(empresaId, base.pedidoId, op)
    const leituraId = await leitura({ ...base, empresaId, caixaId: cx.id })
    const criado = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: leituraId,
    })
    if (criado.error) throw criado.error
    await transmitir(postoOp.cred.token, criado.data.trabalho_id, 'fail')
    const reimpresso = await db.rpc('zpa_reimprimir_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_trabalho_id: criado.data.trabalho_id, p_confirmado: true,
    })
    if (reimpresso.error) throw reimpresso.error
    assert.equal(reimpresso.data.trabalho_id, criado.data.trabalho_id)
    assert.equal(reimpresso.data.tentativa_atual, 2)
    const total = await db.from('zpa_trabalhos_impressao').select('id').eq('empresa_id', empresaId).eq('leitura_id', leituraId)
    assert.equal(total.data?.length, 1)
  })
})
