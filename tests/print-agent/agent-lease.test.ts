import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { GET } from '../../src/app/api/v1/print-agent/session/route.ts'
import { POST as renew } from '../../src/app/api/v1/print-agent/session/renew/route.ts'
import { POST as heartbeat } from '../../src/app/api/v1/print-agent/heartbeat/route.ts'
import { renewAgentLease } from '../../src/lib/print-agent/agent-session.ts'
import { generateCredentialSecret, hashCredentialSecret } from '../../src/lib/print-agent/crypto.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

describe('lease operacional do agente B05.4-D1.3-A', { concurrency: false }, () => {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B05.4 exigem o Supabase DEV')
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const empresas: string[] = []
  const authUsers: string[] = []

  after(async () => {
    if (empresas.length) {
      await db.from('zpa_trocas').delete().in('empresa_id', empresas)
      await db.from('zpa_sessoes').delete().in('empresa_id', empresas)
      await db.from('zpa_estacao_impressoras').delete().in('empresa_id', empresas)
      await db.from('zpa_credenciais').delete().in('empresa_id', empresas)
      await db.from('zpa_estacoes').delete().in('empresa_id', empresas)
      await db.from('zpa_impressoras').delete().in('empresa_id', empresas)
      await db.from('com_config').delete().in('empresa_id', empresas)
      await db.from('usuarios').delete().in('empresa_id', empresas)
    }
    for (const id of authUsers) await db.auth.admin.deleteUser(id)
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
  })

  async function empresa() {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-LEASE-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-lease-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador Lease',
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
      p_empresa_id: empresaId,
      p_nome: 'Estacao Lease',
      p_plataforma: 'windows',
      p_ativo: true,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  async function impressora(empresaId: string) {
    const n = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()
    const mac = n.match(/.{2}/g)!.join(':')
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'QLn420',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: mac,
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  async function credencial(empresaId: string, estacaoId: string) {
    process.env.ZPA_HMAC_SECRET = process.env.ZPA_HMAC_SECRET || 'a'.repeat(64)
    const secret = generateCredentialSecret()
    const { data, error } = await db.from('zpa_credenciais').insert({
      empresa_id: empresaId,
      estacao_id: estacaoId,
      secret_hash: hashCredentialSecret(secret),
      ativa: true,
    }).select('id').single()
    if (error || !data) throw error
    return { id: data.id as string, token: `${data.id}.${secret}` }
  }

  async function abrir(empresaId: string, operadorId: string, estacaoId: string, impressoraId: string) {
    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_impressora_id: impressoraId,
      p_autorizada_por: operadorId,
    })
    const { data, error } = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId,
      p_operador_usuario_id: operadorId,
      p_estacao_id: estacaoId,
      p_impressora_id: impressoraId,
    })
    if (error || !data?.id) throw error ?? new Error('sessao')
    return data.id as string
  }

  function post(token: string, body: unknown = { protocol: 'v1' }) {
    return renew(new Request('http://local/api/v1/print-agent/session/renew', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'x-agent-protocol': 'v1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }))
  }

  async function linha(id: string) {
    const { data, error } = await db
      .from('zpa_sessoes')
      .select('status, reserva_ate, operador_usuario_id, estacao_id, impressora_id, identidade_fisica_ok, ultima_atividade_operador_em, lease_renovado_em, updated_at')
      .eq('id', id)
      .single()
    if (error || !data) throw error
    return data
  }

  it('renova o lease sem alterar a atividade humana nem a identidade da sessão', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp)
    const antes = await linha(sessao)

    const recusado = await post(cred.token, { protocol: 'v1', empresa_id: empresaId, estacao_id: est, operador_usuario_id: op })
    assert.equal(recusado.status, 400)
    assert.equal((await linha(sessao)).reserva_ate, antes.reserva_ate)

    const response = await post(cred.token)
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.session_id, sessao)
    assert.equal(typeof body.reservation_expires_at, 'string')
    assert.equal(typeof body.renewed_at, 'string')
    assert.equal(JSON.stringify(body).includes('secret'), false)
    const depois = await linha(sessao)
    const renovadoEm = new Date(body.renewed_at).getTime()
    const reservaEm = new Date(body.reservation_expires_at).getTime()
    assert.ok(Math.abs(reservaEm - renovadoEm - 120_000) < 2000)
    assert.equal(depois.reserva_ate, body.reservation_expires_at)
    assert.ok(reservaEm >= new Date(antes.reserva_ate).getTime())
    assert.equal(depois.ultima_atividade_operador_em, antes.ultima_atividade_operador_em)
    assert.equal(depois.operador_usuario_id, op)
    assert.equal(depois.estacao_id, est)
    assert.equal(depois.impressora_id, imp)
    assert.equal(depois.identidade_fisica_ok, false)
    assert.equal(depois.status, 'ativa')

    const limitado = await post(cred.token)
    assert.equal(limitado.status, 429)
    assert.equal(limitado.headers.get('retry-after') != null, true)
    assert.equal((await linha(sessao)).reserva_ate, depois.reserva_ate)
  })

  it('recusa outra estação, credencial revogada, estação revogada e não reativa', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const outra = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const credOutra = await credencial(empresaId, outra)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp)

    const alheia = await post(credOutra.token)
    assert.equal(alheia.status, 404)
    assert.equal((await linha(sessao)).status, 'ativa')

    await db.rpc('zpa_revogar_credencial', { p_empresa_id: empresaId, p_credencial_id: cred.id })
    const revogada = await post(cred.token)
    assert.equal(revogada.status, 403)
    const credencialRow = await db.from('zpa_credenciais').select('ativa').eq('id', cred.id).single()
    assert.equal(credencialRow.data?.ativa, false)

    const credNova = await credencial(empresaId, est)
    await db.from('zpa_estacoes').update({ ativo: false, revogada_em: new Date().toISOString() }).eq('id', est)
    const estacaoRevogada = await post(credNova.token)
    assert.equal(estacaoRevogada.status, 403)
    assert.equal((await linha(sessao)).status, 'ativa')
  })

  it('não recupera sessão expirada e não renova impressora desautorizada ou operador inativo', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp)

    await db.from('zpa_sessoes').update({
      ultima_atividade_operador_em: new Date(Date.now() - 121 * 60 * 1000).toISOString(),
    }).eq('id', sessao)
    const reservaInativa = (await linha(sessao)).reserva_ate
    const inativo = await post(cred.token)
    assert.equal(inativo.status, 409)
    assert.equal((await inativo.json()).error, 'operador_inativo')
    assert.equal((await linha(sessao)).reserva_ate, reservaInativa)
    assert.equal((await linha(sessao)).status, 'ativa')

    await db.from('zpa_sessoes').update({ ultima_atividade_operador_em: new Date().toISOString() }).eq('id', sessao)
    await db.rpc('zpa_revogar_autorizacao_impressora', {
      p_empresa_id: empresaId,
      p_estacao_id: est,
      p_impressora_id: imp,
      p_revogada_por: op,
    })
    const semGrant = await post(cred.token)
    assert.equal(semGrant.status, 409)
    assert.equal((await semGrant.json()).error, 'impressora_nao_autorizada')

    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId,
      p_estacao_id: est,
      p_impressora_id: imp,
      p_autorizada_por: op,
    })
    await db.from('zpa_impressoras').update({ bloqueio_envio_em: new Date().toISOString(), bloqueio_liberado_em: null }).eq('id', imp)
    const bloqueada = await post(cred.token)
    assert.equal(bloqueada.status, 409)
    assert.equal((await bloqueada.json()).error, 'impressora_bloqueada')
    assert.equal((await linha(sessao)).status, 'ativa')
    await db.from('zpa_impressoras').update({ bloqueio_envio_em: null }).eq('id', imp)

    await db.from('zpa_sessoes').update({ reserva_ate: new Date(Date.now() - 60_000).toISOString() }).eq('id', sessao)
    const expirada = await post(cred.token)
    assert.equal(expirada.status, 409)
    assert.equal((await expirada.json()).error, 'sessao_expirada')
    assert.equal((await linha(sessao)).status, 'expirada')
    const deNovo = await post(cred.token)
    assert.equal(deNovo.status, 404)
    assert.equal((await linha(sessao)).status, 'expirada')
  })

  it('heartbeat e GET não alteram a reserva; a troca aberta permanece aberta', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const nova = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp)
    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId,
      p_estacao_id: est,
      p_impressora_id: nova,
      p_autorizada_por: op,
    })
    const solicitada = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId,
      p_operador_usuario_id: op,
      p_sessao_id: sessao,
      p_impressora_nova_id: nova,
    })
    if (solicitada.error) throw solicitada.error
    const antes = await linha(sessao)

    const pulso = await heartbeat(new Request('http://local/api/v1/print-agent/heartbeat', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cred.token}`,
        'x-agent-protocol': 'v1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ protocol: 'v1', agent_version: '0.2.6', os: 'Windows 11' }),
    }))
    assert.equal(pulso.status, 200)
    assert.equal((await linha(sessao)).reserva_ate, antes.reserva_ate)

    const leitura = await GET(new Request('http://local/api/v1/print-agent/session', {
      headers: { authorization: `Bearer ${cred.token}`, 'x-agent-protocol': 'v1' },
    }))
    assert.equal(leitura.status, 200)
    const aposLeitura = await linha(sessao)
    assert.equal(aposLeitura.reserva_ate, antes.reserva_ate)
    assert.equal(aposLeitura.updated_at, antes.updated_at)
    assert.equal(aposLeitura.ultima_atividade_operador_em, antes.ultima_atividade_operador_em)

    const response = await post(cred.token)
    assert.equal(response.status, 200)
    const depois = await linha(sessao)
    assert.equal(depois.impressora_id, imp)
    assert.equal(depois.status, 'ativa')
    assert.equal(depois.ultima_atividade_operador_em, antes.ultima_atividade_operador_em)
    const troca = await db.from('zpa_trocas').select('estado, impressora_anterior_id, impressora_nova_id').eq('sessao_id', sessao).single()
    assert.equal(troca.data?.estado, 'solicitada')
    assert.equal(troca.data?.impressora_anterior_id, imp)
    assert.equal(troca.data?.impressora_nova_id, nova)
  })

  it('serializa chamadas concorrentes e uma falha de rede não grava reserva', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp)
    const antes = await linha(sessao)

    const rede = await renewAgentLease(
      { empresaId, estacaoId: est, credencialId: cred.id },
      { rpc: async () => { throw new Error('network down') } } as never,
    )
    assert.equal(rede.ok, false)
    if (!rede.ok) assert.equal(rede.status, 503)
    assert.equal((await linha(sessao)).reserva_ate, antes.reserva_ate)
    assert.equal((await linha(sessao)).lease_renovado_em, null)

    const respostas = await Promise.all([post(cred.token), post(cred.token)])
    const statuses = respostas.map((item) => item.status).sort()
    assert.deepEqual(statuses, [200, 429])
    const final = await linha(sessao)
    assert.equal(final.impressora_id, imp)
    assert.equal(final.operador_usuario_id, op)
    assert.equal(final.ultima_atividade_operador_em, antes.ultima_atividade_operador_em)
    assert.equal(final.status, 'ativa')
    const okBody = await respostas.find((item) => item.status === 200)!.json()
    assert.equal(final.reserva_ate, okBody.reservation_expires_at)
  })

  it('usa a inatividade da empresa e não recupera sessão já expirada', async () => {
    const empresaId = await empresa()
    const outra = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const imp = await impressora(empresaId)
    const sessao = await abrir(empresaId, op, est, imp)

    const semConfig = await db.rpc('zpa_inatividade_operador_minutos', { p_empresa_id: empresaId })
    assert.equal(semConfig.data, 120)
    const fora14 = await db.from('com_config').insert({ empresa_id: empresaId, inatividade_operador_minutos: 14 })
    assert.ok(fora14.error)
    const fora481 = await db.from('com_config').insert({ empresa_id: empresaId, inatividade_operador_minutos: 481 })
    assert.ok(fora481.error)

    for (const minutos of [15, 60, 120, 480]) {
      const gravado = await db.from('com_config').upsert({
        empresa_id: empresaId,
        inatividade_operador_minutos: minutos,
      }, { onConflict: 'empresa_id' })
      assert.equal(gravado.error, null)
      const lido = await db.rpc('zpa_inatividade_operador_minutos', { p_empresa_id: empresaId })
      assert.equal(lido.data, minutos)
    }

    await db.from('com_config').upsert({ empresa_id: outra, inatividade_operador_minutos: 480 }, { onConflict: 'empresa_id' })
    await db.from('com_config').upsert({ empresa_id: empresaId, inatividade_operador_minutos: 15 }, { onConflict: 'empresa_id' })
    const isolada = await db.rpc('zpa_inatividade_operador_minutos', { p_empresa_id: outra })
    assert.equal(isolada.data, 480)

    const atividade = new Date(Date.now() - 20 * 60 * 1000).toISOString()
    await db.from('zpa_sessoes').update({ ultima_atividade_operador_em: atividade }).eq('id', sessao)
    const curta = await post(cred.token)
    assert.equal(curta.status, 409)
    assert.equal((await curta.json()).error, 'operador_inativo')
    assert.equal((await linha(sessao)).ultima_atividade_operador_em, atividade)
    assert.equal((await linha(sessao)).status, 'ativa')

    await db.from('com_config').update({ inatividade_operador_minutos: 60 }).eq('empresa_id', empresaId)
    const alongada = await post(cred.token)
    assert.equal(alongada.status, 200)
    assert.equal((await linha(sessao)).ultima_atividade_operador_em, atividade)
    assert.equal((await linha(sessao)).status, 'ativa')

    await db.from('zpa_sessoes').update({ reserva_ate: new Date(Date.now() - 60_000).toISOString() }).eq('id', sessao)
    const expirada = await post(cred.token)
    assert.equal(expirada.status, 409)
    assert.equal((await expirada.json()).error, 'sessao_expirada')
    await db.from('com_config').update({ inatividade_operador_minutos: 480 }).eq('empresa_id', empresaId)
    const naoRecupera = await post(cred.token)
    assert.equal(naoRecupera.status, 404)
    assert.equal((await linha(sessao)).status, 'expirada')
  })
})
