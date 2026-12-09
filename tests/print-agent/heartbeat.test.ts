import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { POST } from '../../src/app/api/v1/print-agent/heartbeat/route.ts'
import { generateCredentialSecret, hashActivationCode, hashCredentialSecret } from '../../src/lib/print-agent/crypto.ts'
import { presencaAgente } from '../../src/lib/print-agent/heartbeat.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

describe('zpa heartbeat B05.2-B', { concurrency: false }, () => {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B05.2 exigem o Supabase DEV')
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const empresas: string[] = []
  const estacoes: string[] = []
  let secret = ''
  let keyId = ''
  let empresaId = ''
  let estacaoId = ''
  let outraEstacao = ''

  before(async () => {
    process.env.ZPA_HMAC_SECRET = process.env.ZPA_HMAC_SECRET || randomBytes(32).toString('base64')
    const ready = await activate(db, 'ZPA-B052-hb')
    empresaId = ready.empresaId
    estacaoId = ready.estacaoId
    secret = ready.secret
    keyId = ready.keyId
    empresas.push(empresaId)
    estacoes.push(estacaoId)
    const extra = await db.rpc('zpa_criar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'ZPA-B052-outra',
      p_plataforma: 'windows',
    })
    outraEstacao = extra.data.id
    estacoes.push(outraEstacao)
  })

  after(async () => {
    if (estacoes.length) {
      await db.from('zpa_codigos_ativacao').delete().in('estacao_id', estacoes)
      await db.from('zpa_credenciais').delete().in('estacao_id', estacoes)
      await db.from('zpa_estacoes').delete().in('id', estacoes)
    }
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
  })

  function call(body: unknown, token = `${keyId}.${secret}`, protocol = 'v1') {
    return POST(new Request('http://local/api/v1/print-agent/heartbeat', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'x-agent-protocol': protocol,
        'content-type': 'application/json',
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }))
  }

  it('calcula presença sem gravar estado', () => {
    const agora = new Date('2026-12-08T18:00:00Z')
    const base = { ativo: true, revogadaEm: null, credencialAtiva: true, agora }
    assert.equal(presencaAgente({ ...base, ultimoHeartbeatEm: null }).rotulo, 'Sem comunicação')
    assert.equal(presencaAgente({ ...base, ultimoHeartbeatEm: '2026-12-08T17:59:00Z' }).rotulo, 'Online')
    assert.equal(presencaAgente({ ...base, ultimoHeartbeatEm: '2026-12-08T17:50:00Z' }).rotulo, 'Offline')
    assert.equal(presencaAgente({
      ...base,
      ultimoHeartbeatEm: '2026-12-08T17:59:30Z',
      credencialAtiva: false,
    }).rotulo, 'Offline')
    assert.equal(presencaAgente({
      ...base,
      ultimoHeartbeatEm: '2026-12-08T17:59:30Z',
      revogadaEm: '2026-12-08T17:00:00Z',
    }).codigo, 'offline')
    assert.equal(presencaAgente({ ...base, ultimoHeartbeatEm: '2026-12-08T17:59:30Z', ativo: false }).codigo, 'offline')
  })

  it('grava heartbeat autenticado e ignora estação do corpo', async () => {
    const response = await call({
      agent_version: '0.2.6',
      protocol: 'v1',
      os: 'Windows 11',
      station_id: outraEstacao,
      empresa_id: randomUUID(),
    })
    const payload = await response.json()
    assert.equal(response.status, 200)
    assert.equal(payload.station_active, true)
    assert.equal(typeof payload.server_time, 'string')
    assert.equal(payload.secret, undefined)
    assert.equal(payload.key_id, undefined)
    const row = await db.from('zpa_estacoes').select('ultimo_heartbeat_em, agente_versao, sistema_operacional').eq('id', estacaoId).single()
    assert.equal(row.data?.agente_versao, '0.2.6')
    assert.equal(row.data?.sistema_operacional, 'Windows 11')
    assert.ok(row.data?.ultimo_heartbeat_em)
    const outra = await db.from('zpa_estacoes').select('ultimo_heartbeat_em').eq('id', outraEstacao).single()
    assert.equal(outra.data?.ultimo_heartbeat_em, null)
  })

  it('rejeita credencial, protocolo e corpo inválidos sem gravar presença', async () => {
    const antes = await db.from('zpa_estacoes').select('ultimo_heartbeat_em').eq('id', estacaoId).single()
    const bad = await call({ agent_version: '0.2.6', protocol: 'v1', os: 'Windows' }, `${keyId}.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`)
    assert.equal(bad.status, 401)
    const proto = await call({ agent_version: '0.2.6', protocol: 'v1', os: 'Windows' }, `${keyId}.${secret}`, 'v0')
    assert.equal(proto.status, 401)
    const body = await call({ agent_version: '0.2.6', protocol: 'v2', os: 'Windows' })
    assert.equal(body.status, 400)
    const depois = await db.from('zpa_estacoes').select('ultimo_heartbeat_em').eq('id', estacaoId).single()
    assert.equal(depois.data?.ultimo_heartbeat_em, antes.data?.ultimo_heartbeat_em)
    const text = JSON.stringify(await body.json())
    assert.equal(text.includes(secret), false)
    assert.equal(text.includes('hash'), false)
  })

  it('não grava presença de estação inativa, revogada, empresa inativa ou credencial revogada', async () => {
    await db.from('zpa_estacoes').update({ ativo: false }).eq('id', estacaoId)
    assert.equal((await call({ agent_version: '1', protocol: 'v1', os: 'Windows' })).status, 403)
    await db.from('zpa_estacoes').update({ ativo: true, revogada_em: new Date().toISOString() }).eq('id', estacaoId)
    assert.equal((await call({ agent_version: '1', protocol: 'v1', os: 'Windows' })).status, 403)
    await db.from('zpa_estacoes').update({ revogada_em: null }).eq('id', estacaoId)
    await db.from('empresas').update({ ativo: false }).eq('id', empresaId)
    assert.equal((await call({ agent_version: '1', protocol: 'v1', os: 'Windows' })).status, 403)
    await db.from('empresas').update({ ativo: true }).eq('id', empresaId)
    await db.rpc('zpa_revogar_credencial', { p_empresa_id: empresaId, p_credencial_id: keyId })
    assert.equal((await call({ agent_version: '1', protocol: 'v1', os: 'Windows' })).status, 401)
    const row = await db.from('zpa_estacoes').select('agente_versao').eq('id', estacaoId).single()
    assert.equal(row.data?.agente_versao, '0.2.6')
  })

  it('limita a uma atualização a cada 5 segundos e não regride o horário', async () => {
    const fresh = await activate(db, 'ZPA-B052-rl')
    empresas.push(fresh.empresaId)
    estacoes.push(fresh.estacaoId)
    const ok = await call({ agent_version: '1.0.0', protocol: 'v1', os: 'Windows' }, `${fresh.keyId}.${fresh.secret}`)
    assert.equal(ok.status, 200)
    const limited = await call({ agent_version: '1.0.1', protocol: 'v1', os: 'Windows' }, `${fresh.keyId}.${fresh.secret}`)
    assert.equal(limited.status, 429)
    const retry = Number(limited.headers.get('retry-after'))
    assert.equal(retry >= 1 && retry <= 5, true)
    const kept = await db.from('zpa_estacoes').select('agente_versao, ultimo_heartbeat_em').eq('id', fresh.estacaoId).single()
    assert.equal(kept.data?.agente_versao, '1.0.0')
    const futuro = new Date(Date.now() + 10 * 60_000).toISOString()
    await db.from('zpa_estacoes').update({ ultimo_heartbeat_em: futuro }).eq('id', fresh.estacaoId)
    const regress = await call({ agent_version: '9.9.9', protocol: 'v1', os: 'Linux' }, `${fresh.keyId}.${fresh.secret}`)
    assert.equal(regress.status, 429)
    const still = await db.from('zpa_estacoes').select('ultimo_heartbeat_em, agente_versao').eq('id', fresh.estacaoId).single()
    assert.equal(new Date(still.data!.ultimo_heartbeat_em).toISOString(), new Date(futuro).toISOString())
    assert.equal(still.data?.agente_versao, '1.0.0')

    const burst = await Promise.all(Array.from({ length: 8 }, () => db.rpc('zpa_registrar_heartbeat', {
      p_empresa_id: fresh.empresaId,
      p_estacao_id: fresh.estacaoId,
      p_credencial_id: fresh.keyId,
      p_agente_versao: '1.0.2',
      p_sistema_operacional: 'Windows',
    })))
    const accepted = burst.filter((item) => item.data?.ok === true)
    assert.equal(accepted.length, 0)

    await db.from('zpa_estacoes').update({
      ultimo_heartbeat_em: new Date(Date.now() - 6_000).toISOString(),
    }).eq('id', fresh.estacaoId)
    const again = await Promise.all(Array.from({ length: 8 }, () => db.rpc('zpa_registrar_heartbeat', {
      p_empresa_id: fresh.empresaId,
      p_estacao_id: fresh.estacaoId,
      p_credencial_id: fresh.keyId,
      p_agente_versao: '1.0.3',
      p_sistema_operacional: 'Windows',
    })))
    assert.equal(again.filter((item) => item.data?.ok === true).length, 1)
    assert.equal(again.filter((item) => item.data?.error === 'rate_limited').length, 7)
  })

  it('responde no HTTP do servidor de desenvolvimento', async () => {
    const fresh = await activate(db, 'ZPA-B052-http')
    empresas.push(fresh.empresaId)
    estacoes.push(fresh.estacaoId)
    const response = await fetch('http://127.0.0.1:3000/api/v1/print-agent/heartbeat', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${fresh.keyId}.${fresh.secret}`,
        'x-agent-protocol': 'v1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ agent_version: '0.2.6', protocol: 'v1', os: 'Windows 11', station_id: outraEstacao }),
    })
    const payload = await response.json()
    assert.equal(response.status, 200)
    assert.equal(payload.station_active, true)
    assert.equal(typeof payload.server_time, 'string')
    assert.equal(JSON.stringify(payload).includes(fresh.secret), false)
  })

  it('bloqueia anon e authenticated', async () => {
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
    const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const denied = await anon.rpc('zpa_registrar_heartbeat', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_credencial_id: keyId,
      p_agente_versao: '1',
      p_sistema_operacional: 'Windows',
    })
    assert.ok(denied.error)
    const privileges = await db.rpc('zpa_registrar_heartbeat', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_credencial_id: keyId,
      p_agente_versao: '1',
      p_sistema_operacional: 'Windows',
    })
    assert.equal(privileges.error, null)
    const { data: grants } = await db.rpc('zpa_registrar_heartbeat', {
      p_empresa_id: '00000000-0000-4000-8000-000000000000',
      p_estacao_id: '00000000-0000-4000-8000-000000000000',
      p_credencial_id: '00000000-0000-4000-8000-000000000000',
      p_agente_versao: '1',
      p_sistema_operacional: 'Windows',
    })
    assert.equal(grants.ok, false)
  })
})

async function activate(db: SupabaseClient, nome: string) {
  const company = await db.from('empresas').insert({ nome: `${nome}-${randomUUID()}`, ativo: true }).select('id').single()
  if (!company.data) throw company.error
  const station = await db.rpc('zpa_criar_estacao', {
    p_empresa_id: company.data.id,
    p_nome: nome,
    p_plataforma: 'windows',
  })
  const secret = generateCredentialSecret()
  const keyId = randomUUID()
  const code = `T7NP-QRST-UVWX-YZAB-CDEF-GH2M-${nome.slice(-2).toUpperCase()}`
  const codeHash = hashActivationCode(`${code}-${keyId}`)
  await db.rpc('zpa_emitir_codigo_ativacao', {
    p_empresa_id: company.data.id,
    p_estacao_id: station.data.id,
    p_codigo_hash: codeHash,
    p_expira_em: new Date(Date.now() + 15 * 60_000).toISOString(),
    p_revogar_credencial: false,
  })
  const activated = await db.rpc('zpa_ativar', {
    p_codigo_hash: codeHash,
    p_plataforma: 'windows',
    p_agente_versao: '0.0.0',
    p_credencial_id: keyId,
    p_secret_hash: hashCredentialSecret(secret),
  })
  if (!activated.data?.ok) throw new Error('ativação de teste falhou')
  return { empresaId: company.data.id as string, estacaoId: station.data.id as string, secret, keyId }
}
