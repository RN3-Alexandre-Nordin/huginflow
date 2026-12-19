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

describe('fila de impressão B05.4-D2-A', { concurrency: false }, () => {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B05.4 exigem o Supabase DEV')
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const empresas: string[] = []
  const authUsers: string[] = []

  after(async () => {
    if (empresas.length) {
      await db.from('zpa_etiquetas_decisoes').delete().in('empresa_id', empresas)
      await db.from('zpa_trabalhos_impressao_tentativas').delete().in('empresa_id', empresas)
      await db.from('zpa_trabalhos_impressao').delete().in('empresa_id', empresas)
      await db.from('com_importado_leituras').delete().in('empresa_id', empresas)
      await db.from('com_caixas').delete().in('empresa_id', empresas)
      await db.from('com_pedido_itens').delete().in('empresa_id', empresas)
      await db.from('com_pedidos').delete().in('empresa_id', empresas)
      await db.from('cad_skus').delete().in('empresa_id', empresas)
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
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-JOB-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-job-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador Fila',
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
      p_empresa_id: empresaId, p_nome: 'Estacao Fila', p_plataforma: 'windows', p_ativo: true,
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

  let caixaNumero = 0

  async function leitura(empresaId: string, operadorId: string) {
    const codigo = `SKU-${randomUUID().slice(0, 8)}`
    const fornecedor = await db.from('crm_leads').insert({ empresa_id: empresaId, nome: 'Fornecedor fila' }).select('id').single()
    if (fornecedor.error || !fornecedor.data) throw fornecedor.error
    const sku = await db.from('cad_skus').insert({
      empresa_id: empresaId, codigo, nome: 'Item fila', descricao: 'Descricao fila', unidade_estoque: 'UN', unidade_compra: 'UN',
    }).select('id').single()
    if (sku.error || !sku.data) throw sku.error
    const pedido = await db.from('com_pedidos').insert({
      empresa_id: empresaId, numero: `PC-${randomUUID().slice(0, 8)}`, fornecedor_id: fornecedor.data.id,
      tipo: 'consumo', status: 'aprovado', origem: 'direto',
    }).select('id').single()
    if (pedido.error || !pedido.data) throw pedido.error
    const item = await db.from('com_pedido_itens').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, sku_id: sku.data.id, descricao: 'Descricao fila', quantidade: 2, unidade: 'UN',
    }).select('id').single()
    if (item.error || !item.data) throw item.error
    const caixa = await db.from('com_caixas').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, numero: ++caixaNumero, codigo: `CX-${randomUUID().slice(0, 6)}`, criado_usuario_id: operadorId,
    }).select('id, codigo').single()
    if (caixa.error || !caixa.data) throw caixa.error
    const gravada = await db.from('com_importado_leituras').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, pedido_item_id: item.data.id, caixa_id: caixa.data.id,
      codigo_lido: codigo, codigo_normalizado: codigo, quantidade: 2, imprimiu_etiqueta: false,
    }).select('id, quantidade').single()
    if (gravada.error || !gravada.data) throw gravada.error
    return { id: gravada.data.id as string, quantidade: Number(gravada.data.quantidade), caixa: caixa.data.codigo as string, sku: codigo }
  }

  function agent(token: string, path: string, method = 'GET') {
    return new Request(`http://local${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-agent-protocol': 'v1' },
    })
  }

  it('cria um trabalho por leitura, reserva só a estação dona e não altera a quantidade', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp.id)
    await pronta({ empresaId, estacaoId: est, credencialId: cred.id, sessaoId: sessao, impressoraId: imp.id, mac: imp.mac })
    const lida = await leitura(empresaId, op)

    const ausente = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: randomUUID(),
    })
    assert.match(ausente.error?.message || '', /leitura_inexistente/)

    const criado = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lida.id,
    })
    if (criado.error) throw criado.error
    const repetido = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lida.id,
    })
    assert.equal(repetido.data.idempotente, true)
    assert.equal(repetido.data.trabalho_id, criado.data.trabalho_id)
    assert.equal(criado.data.status, 'disponivel')
    assert.equal(criado.data.payload_schema, undefined)
    const linha = await db.from('zpa_trabalhos_impressao').select('payload, estacao_id').eq('id', criado.data.trabalho_id).single()
    assert.equal(linha.data?.payload.payload_schema, 'print-payload/1')
    assert.equal(linha.data?.payload.template_id, 'atc-100x40')
    assert.equal(linha.data?.payload.template_version, 1)
    assert.equal(linha.data?.payload.fields.sku, lida.sku)
    assert.equal(linha.data?.payload.fields.codigo_caixa, lida.caixa)
    assert.equal(JSON.stringify(linha.data?.payload).includes('^XA'), false)

    const outra = await estacao(empresaId)
    const credOutra = await credencial(empresaId, outra)
    const recusada = await nextJob(agent(credOutra.token, '/api/v1/print-agent/jobs/next'))
    assert.notEqual(recusada.status, 200)

    const reservado = await nextJob(agent(cred.token, '/api/v1/print-agent/jobs/next'))
    assert.equal(reservado.status, 200)
    const corpo = await reservado.json()
    assert.equal(corpo.job.id, criado.data.trabalho_id)
    assert.equal(corpo.job.payload.fields.descricao, 'Descricao fila')
    const segunda = await nextJob(agent(cred.token, '/api/v1/print-agent/jobs/next'))
    assert.equal((await segunda.json()).job, null)

    const iniciado = await startJob(agent(cred.token, `/api/v1/print-agent/jobs/${corpo.job.id}/start`, 'POST'), { params: Promise.resolve({ id: corpo.job.id }) })
    assert.equal(iniciado.status, 200)
    const falha = await failJob(agent(cred.token, `/api/v1/print-agent/jobs/${corpo.job.id}/fail`, 'POST'), { params: Promise.resolve({ id: corpo.job.id }) })
    assert.equal(falha.status, 200)
    const depois = await db.from('com_importado_leituras').select('quantidade, imprimiu_etiqueta').eq('id', lida.id).single()
    assert.equal(Number(depois.data?.quantidade), lida.quantidade)
    assert.equal(depois.data?.imprimiu_etiqueta, false)

    const silencioso = await db.rpc('zpa_reimprimir_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_trabalho_id: criado.data.trabalho_id, p_confirmado: false,
    })
    assert.match(silencioso.error?.message || '', /confirmacao_ausente/)
    const reimpresso = await db.rpc('zpa_reimprimir_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_trabalho_id: criado.data.trabalho_id, p_confirmado: true,
    })
    assert.equal(reimpresso.data.trabalho_id, criado.data.trabalho_id)
    assert.equal(reimpresso.data.tentativa_atual, 2)
    const tentativas = await db.from('zpa_trabalhos_impressao_tentativas').select('numero').eq('trabalho_id', criado.data.trabalho_id)
    assert.equal(tentativas.data?.length, 2)

    const deNovo = await nextJob(agent(cred.token, '/api/v1/print-agent/jobs/next'))
    const job2 = (await deNovo.json()).job
    await startJob(agent(cred.token, `/x/${job2.id}/start`, 'POST'), { params: Promise.resolve({ id: job2.id }) })
    const enviado = await sentJob(agent(cred.token, `/x/${job2.id}/sent`, 'POST'), { params: Promise.resolve({ id: job2.id }) })
    assert.equal(enviado.status, 200)
    const status = await db.from('zpa_trabalhos_impressao').select('status, enviado_em').eq('id', job2.id).single()
    assert.equal(status.data?.status, 'enviado')
    assert.equal(typeof status.data?.enviado_em, 'string')
  })

  it('recusa sessão, lease, impressora, troca e não reenvia indeterminado', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp.id)
    const lida = await leitura(empresaId, op)
    const semSessaoPronta = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lida.id,
    })
    assert.equal(semSessaoPronta.data.status, 'falha_segura')
    assert.equal(semSessaoPronta.data.motivo_falha, 'identidade_nao_confirmada')

    await pronta({ empresaId, estacaoId: est, credencialId: cred.id, sessaoId: sessao, impressoraId: imp.id, mac: imp.mac })
    await db.from('zpa_sessoes').update({ lease_renovado_em: new Date(Date.now() - 120_000).toISOString() }).eq('id', sessao)
    const lidaLease = await leitura(empresaId, op)
    const lease = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lidaLease.id,
    })
    assert.equal(lease.data.motivo_falha, 'lease_invalido')

    await db.from('zpa_sessoes').update({ lease_renovado_em: new Date().toISOString(), reserva_ate: new Date(Date.now() - 1000).toISOString() }).eq('id', sessao)
    const lidaExpirada = await leitura(empresaId, op)
    const expirada = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lidaExpirada.id,
    })
    assert.equal(expirada.data.motivo_falha, 'sessao_indisponivel')

    await db.from('zpa_sessoes').update({
      status: 'ativa', reserva_ate: new Date(Date.now() + 120_000).toISOString(), lease_renovado_em: new Date().toISOString(),
    }).eq('id', sessao)
    const revogada = await db.from('zpa_estacao_impressoras').update({
      ativa: false, revogada_em: new Date().toISOString(), revogada_por: op,
    }).eq('impressora_id', imp.id)
    if (revogada.error) throw revogada.error
    const lidaImpressora = await leitura(empresaId, op)
    const bloqueada = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lidaImpressora.id,
    })
    assert.equal(bloqueada.data.motivo_falha, 'impressora_nao_autorizada')
    const reativada = await db.from('zpa_estacao_impressoras').update({
      ativa: true, revogada_em: null, revogada_por: null,
    }).eq('impressora_id', imp.id)
    if (reativada.error) throw reativada.error

    const imp2 = await impressora(empresaId)
    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: imp2.id, p_autorizada_por: op,
    })
    const troca = await db.from('zpa_trocas').insert({
      empresa_id: empresaId, sessao_id: sessao, estacao_id: est, operador_usuario_id: op,
      impressora_anterior_id: imp.id, impressora_nova_id: imp2.id, estado: 'solicitada',
    }).select('id').single()
    if (troca.error) throw troca.error
    const lidaTroca = await leitura(empresaId, op)
    const aberta = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lidaTroca.id,
    })
    assert.equal(aberta.data.motivo_falha, 'troca_aberta')
    await db.from('zpa_trocas').delete().eq('id', troca.data?.id ?? '')

    const outraEmpresa = await empresa()
    const vazou = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: outraEmpresa, p_operador_usuario_id: op, p_leitura_id: lida.id,
    })
    assert.match(vazou.error?.message || '', /operador_invalido|leitura_inexistente/)

    await db.from('zpa_trocas').update({ estado: 'cancelada', encerrada_em: new Date().toISOString() }).eq('sessao_id', sessao)
    const lidaOk = await leitura(empresaId, op)
    const ok = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: lidaOk.id,
    })
    assert.equal(ok.data.status, 'disponivel')
    const reservado = await nextJob(agent(cred.token, '/api/v1/print-agent/jobs/next'))
    const job = (await reservado.json()).job
    await startJob(agent(cred.token, '/x', 'POST'), { params: Promise.resolve({ id: job.id }) })
    const indeterminado = await indeterminateJob(agent(cred.token, '/x', 'POST'), { params: Promise.resolve({ id: job.id }) })
    assert.equal(indeterminado.status, 200)
    const seguinte = await nextJob(agent(cred.token, '/api/v1/print-agent/jobs/next'))
    assert.equal((await seguinte.json()).job, null)
    const seguiu = await db.rpc('zpa_prosseguir_sem_imprimir', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_trabalho_id: job.id,
    })
    assert.equal(seguiu.data.ok, true)
    const decisao = await db.from('zpa_etiquetas_decisoes').select('decisao, operador_usuario_id').eq('trabalho_id', job.id).single()
    assert.equal(decisao.data?.decisao, 'confirmacao_fisica_nao_confirmada')
    assert.equal(decisao.data?.operador_usuario_id, op)
    const quantidade = await db.from('com_importado_leituras').select('quantidade').eq('id', lidaOk.id).single()
    assert.equal(Number(quantidade.data?.quantidade), 2)
  })

  it('grava pedido comercial e unidade do SKU no print-payload/1', async () => {
    const empresaId = await empresa()
    const outraEmpresa = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp.id)
    await pronta({ empresaId, estacaoId: est, credencialId: cred.id, sessaoId: sessao, impressoraId: imp.id, mac: imp.mac })

    const codigo = `SKU-${randomUUID().slice(0, 8)}`
    const numero = `PC-${randomUUID().slice(0, 8)}`
    const fornecedor = await db.from('crm_leads').insert({ empresa_id: empresaId, nome: 'Fornecedor payload' }).select('id').single()
    if (fornecedor.error || !fornecedor.data) throw fornecedor.error
    const sku = await db.from('cad_skus').insert({
      empresa_id: empresaId, codigo, nome: 'Item CX', descricao: 'Descricao original',
      unidade_estoque: 'CX', unidade_compra: 'UN', local_padrao_id: null,
    }).select('id').single()
    if (sku.error || !sku.data) throw sku.error
    const pedido = await db.from('com_pedidos').insert({
      empresa_id: empresaId, numero, fornecedor_id: fornecedor.data.id,
      tipo: 'consumo', status: 'aprovado', origem: 'direto',
    }).select('id').single()
    if (pedido.error || !pedido.data) throw pedido.error
    const item = await db.from('com_pedido_itens').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, sku_id: sku.data.id,
      descricao: 'Descricao original', quantidade: 3.5, unidade: 'UN',
    }).select('id').single()
    if (item.error || !item.data) throw item.error
    const caixa = await db.from('com_caixas').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, numero: ++caixaNumero,
      codigo: `CX-${randomUUID().slice(0, 6)}`, criado_usuario_id: op,
    }).select('id, codigo').single()
    if (caixa.error || !caixa.data) throw caixa.error
    const antiga = new Date('2024-03-02T12:00:00.000Z').toISOString()
    const gravada = await db.from('com_importado_leituras').insert({
      empresa_id: empresaId, pedido_id: pedido.data.id, pedido_item_id: item.data.id, caixa_id: caixa.data.id,
      codigo_lido: codigo, codigo_normalizado: codigo, quantidade: 3.5, imprimiu_etiqueta: false, created_at: antiga,
    }).select('id').single()
    if (gravada.error || !gravada.data) throw gravada.error

    const alheio = await db.from('crm_leads').insert({ empresa_id: outraEmpresa, nome: 'Fornecedor alheio' }).select('id').single()
    if (alheio.error || !alheio.data) throw alheio.error
    const pedidoAlheio = await db.from('com_pedidos').insert({
      empresa_id: outraEmpresa, numero: 'PEDIDO-OUTRA-EMPRESA', fornecedor_id: alheio.data.id,
      tipo: 'consumo', status: 'aprovado', origem: 'direto',
    }).select('id').single()
    if (pedidoAlheio.error || !pedidoAlheio.data) throw pedidoAlheio.error

    const criado = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: gravada.data.id,
    })
    if (criado.error) throw criado.error
    const repetido = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: gravada.data.id,
    })
    assert.equal(repetido.data.idempotente, true)
    assert.equal(repetido.data.trabalho_id, criado.data.trabalho_id)

    const reservado = await nextJob(agent(cred.token, '/api/v1/print-agent/jobs/next'))
    assert.equal(reservado.status, 200)
    const corpo = await reservado.json()
    const payload = corpo.job.payload
    assert.equal(payload.payload_schema, 'print-payload/1')
    assert.equal(payload.template_id, 'atc-100x40')
    assert.equal(payload.template_version, 1)
    assert.equal(payload.quantity, 1)
    assert.equal(payload.label_ref, gravada.data.id)
    assert.equal(payload.correlation_id, gravada.data.id)
    assert.equal(payload.fields.pedido_numero, numero)
    assert.equal(payload.fields.unidade, 'CX')
    assert.equal(payload.fields.descricao, 'Descricao original')
    assert.equal(payload.fields.quantidade, '3.5')
    assert.equal(payload.fields.localizacao, '')
    assert.equal(payload.fields.sku, codigo)
    assert.equal(payload.fields.codigo_caixa, caixa.data.codigo)
    assert.equal(payload.fields.codigo_lido, codigo)
    assert.equal(String(payload.fields.data).startsWith('2024-03-02T12:00:00'), true)
    assert.equal(JSON.stringify(payload).includes(pedido.data.id), false)
    assert.equal(JSON.stringify(payload).includes('PEDIDO-OUTRA-EMPRESA'), false)
    assert.equal(JSON.stringify(payload).includes(pedidoAlheio.data.id), false)

    const vazou = await nextJob(agent(
      (await credencial(outraEmpresa, await estacao(outraEmpresa))).token,
      '/api/v1/print-agent/jobs/next',
    ))
    assert.notEqual(vazou.status, 200)

    const codigo2 = `SKU-${randomUUID().slice(0, 8)}`
    const sku2 = await db.from('cad_skus').insert({
      empresa_id: empresaId, codigo: codigo2, nome: 'Sem UM', descricao: 'Sem unidade',
      unidade_estoque: '', unidade_compra: 'UN',
    }).select('id').single()
    if (sku2.error || !sku2.data) throw sku2.error
    const item2 = await db.from('com_pedido_itens').insert({
      empresa_id: empresaId, pedido_id: pedidoAlheio.data.id, sku_id: sku2.data.id,
      descricao: 'Sem unidade', quantidade: 1, unidade: 'UN',
    }).select('id').single()
    if (item2.error || !item2.data) throw item2.error
    const caixaAlheia = await db.from('com_caixas').insert({
      empresa_id: empresaId, pedido_id: pedidoAlheio.data.id, numero: ++caixaNumero,
      codigo: `CX-${randomUUID().slice(0, 6)}`, criado_usuario_id: op,
    }).select('id, codigo').single()
    if (caixaAlheia.error || !caixaAlheia.data) throw caixaAlheia.error
    const leituraAlheia = await db.from('com_importado_leituras').insert({
      empresa_id: empresaId, pedido_id: pedidoAlheio.data.id, pedido_item_id: item2.data.id, caixa_id: caixaAlheia.data.id,
      codigo_lido: codigo2, codigo_normalizado: codigo2, quantidade: 1, imprimiu_etiqueta: false,
    }).select('id').single()
    if (leituraAlheia.error || !leituraAlheia.data) throw leituraAlheia.error
    const isolado = await db.rpc('zpa_criar_trabalho_impressao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_leitura_id: leituraAlheia.data.id,
    })
    if (isolado.error) throw isolado.error
    const linha = await db.from('zpa_trabalhos_impressao').select('payload').eq('id', isolado.data.trabalho_id).single()
    assert.equal(linha.data?.payload.fields.pedido_numero, '')
    assert.equal(linha.data?.payload.fields.unidade, '')
    assert.equal(linha.data?.payload.fields.descricao, 'Sem unidade')
    assert.equal(linha.data?.payload.payload_schema, 'print-payload/1')
    assert.equal(linha.data?.payload.template_id, 'atc-100x40')
    assert.equal(linha.data?.payload.template_version, 1)
  })
})
