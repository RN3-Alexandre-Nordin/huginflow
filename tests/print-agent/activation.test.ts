import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { activateStation, LOCAL_ACTIVATION_RATE_SUBJECT } from '../../src/lib/print-agent/activation.ts'
import { createHash } from 'node:crypto'
import { hashActivationCode, hashCredentialSecret } from '../../src/lib/print-agent/crypto.ts'
import { POST } from '../../src/app/api/v1/print-agent/activation/route.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) {
    throw new Error('testes B03 exigem o Supabase DEV')
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('zpa ativação no DEV', () => {
  const db = adminClient()
  const empresas: string[] = []
  const estacoes: string[] = []

  before(() => {
    process.env.ZPA_HMAC_SECRET = randomBytes(32).toString('base64')
  })

  after(async () => {
    if (estacoes.length) {
      await db.from('zpa_codigos_ativacao').delete().in('estacao_id', estacoes)
      await db.from('zpa_credenciais').delete().in('estacao_id', estacoes)
      await db.from('zpa_estacoes').delete().in('id', estacoes)
    }
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
    await db.from('zpa_ativacao_limites').delete().like('chave', 'b03test%')
    const localKey = createHash('sha256').update(LOCAL_ACTIVATION_RATE_SUBJECT).digest('hex')
    await db.from('zpa_ativacao_limites').delete().eq('chave', localKey)
  })

  async function empresa(ativo: boolean) {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B03-${randomUUID()}`, ativo }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function estacao(empresaId: string, plataforma = 'windows') {
    const { data, error } = await db.rpc('zpa_criar_estacao', {
      p_empresa_id: empresaId,
      p_nome: `ZPA-B03-${randomUUID()}`,
      p_plataforma: plataforma,
    })
    if (error || !data?.id) throw error ?? new Error('estação')
    estacoes.push(data.id)
    return data as { id: string; codigo: string; empresa_id: string }
  }

  async function emitir(empresaId: string, estacaoId: string, code: string, expiraEm: string, revogar = false) {
    const { data, error } = await db.rpc('zpa_emitir_codigo_ativacao', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_codigo_hash: hashActivationCode(code),
      p_expira_em: expiraEm,
      p_revogar_credencial: revogar,
    })
    if (error) throw error
    return data as string
  }

  it('recusa a rota sem IP confiável e sem segredo no erro', async () => {
    const response = await POST(new Request('http://local/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.8' },
      body: JSON.stringify({ code: 'AAAA', platform: 'windows', agent_version: '0.0.1', secret: 'nao-devolver' }),
    }))
    const body = await response.json()
    assert.equal(response.status, 503)
    assert.equal(body.error, 'unavailable')
    assert.equal('secret' in body, false)
    assert.equal(JSON.stringify(body).includes('nao-devolver'), false)
  })

  it('consome o código uma vez e isola a outra empresa', async () => {
    const a = await empresa(true)
    const b = await empresa(true)
    const station = await estacao(a)
    const other = await estacao(b)
    assert.equal(station.codigo, 'EST-0001')
    assert.equal(other.codigo, 'EST-0001')
    const code = 'K7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    const expira = new Date(Date.now() + 15 * 60_000).toISOString()
    await emitir(a, station.id, code, expira)
    const ok = await activateStation({ code, platform: 'windows', agentVersion: '0.2.0' })
    assert.equal(ok.ok, true)
    if (!ok.ok) return
    assert.equal(ok.stationId, station.id)
    assert.equal(ok.secret.length > 20, true)
    const again = await activateStation({ code, platform: 'windows', agentVersion: '0.2.0' })
    assert.deepEqual(again, { ok: false, status: 401, error: 'unauthorized' })
    const { data: leaked } = await db.from('zpa_credenciais').select('id').eq('empresa_id', b).eq('id', ok.keyId)
    assert.equal(leaked?.length ?? 0, 0)
    const { data: revokedOther, error } = await db.rpc('zpa_revogar_credencial', {
      p_empresa_id: b,
      p_credencial_id: ok.keyId,
    })
    assert.equal(error, null)
    assert.equal(revokedOther, false)
  })

  it('recusa código expirado, revogado e plataforma divergente', async () => {
    const empresaId = await empresa(true)
    const station = await estacao(empresaId)
    const expired = 'M7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    await emitir(empresaId, station.id, expired, new Date(Date.now() - 1000).toISOString())
    const expiredResult = await activateStation({ code: expired, platform: 'windows', agentVersion: '0.2.0' })
    assert.equal(expiredResult.ok, false)
    if (!expiredResult.ok) assert.equal(expiredResult.status, 401)
    const live = 'N7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    const expira = new Date(Date.now() + 15 * 60_000).toISOString()
    await emitir(empresaId, station.id, live, expira)
    const wrongPlatform = await db.rpc('zpa_ativar', {
      p_codigo_hash: hashActivationCode(live),
      p_plataforma: 'android',
      p_agente_versao: '0.2.0',
      p_credencial_id: randomUUID(),
      p_secret_hash: hashCredentialSecret('x'.repeat(43)),
    })
    assert.equal(wrongPlatform.data.ok, false)
    const { count } = await db.from('zpa_codigos_ativacao').select('id', { count: 'exact', head: true }).eq('estacao_id', station.id).is('revogado_em', null).is('usado_em', null)
    assert.equal(count, 1)
  })

  it('reemite, revoga credencial e reativa sem reutilizar o segredo', async () => {
    const empresaId = await empresa(true)
    const station = await estacao(empresaId)
    const expira = new Date(Date.now() + 15 * 60_000).toISOString()
    const first = 'P7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    await emitir(empresaId, station.id, first, expira)
    const firstResult = await activateStation({ code: first, platform: 'windows', agentVersion: '0.2.0' })
    assert.equal(firstResult.ok, true)
    if (!firstResult.ok) return
    const second = 'Q7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    await emitir(empresaId, station.id, second, expira, true)
    const { data: old } = await db.from('zpa_credenciais').select('ativa').eq('id', firstResult.keyId).single()
    assert.equal(old?.ativa, false)
    const lost = await activateStation({ code: first, platform: 'windows', agentVersion: '0.2.0' })
    assert.equal(lost.ok, false)
    const next = await activateStation({ code: second, platform: 'windows', agentVersion: '0.2.0' })
    assert.equal(next.ok, true)
    if (!next.ok) return
    assert.notEqual(next.secret, firstResult.secret)
    await db.rpc('zpa_revogar_estacao', { p_empresa_id: empresaId, p_estacao_id: station.id })
    const blocked = await activateStation({ code: second, platform: 'windows', agentVersion: '0.2.0' })
    assert.equal(blocked.ok, false)
    const reopened = await db.rpc('zpa_reativar_estacao', { p_empresa_id: empresaId, p_estacao_id: station.id })
    assert.equal(reopened.data, true)
    const third = 'R7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    await emitir(empresaId, station.id, third, expira, true)
    const renewed = await activateStation({ code: third, platform: 'windows', agentVersion: '0.2.0' })
    assert.equal(renewed.ok, true)
  })

  it('aceita só uma ativação simultânea do mesmo código', async () => {
    const empresaId = await empresa(true)
    const station = await estacao(empresaId)
    const code = 'S7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    await emitir(empresaId, station.id, code, new Date(Date.now() + 15 * 60_000).toISOString())
    const hash = hashActivationCode(code)
    const calls = [0, 1].map(() => db.rpc('zpa_ativar', {
      p_codigo_hash: hash,
      p_plataforma: 'windows',
      p_agente_versao: '0.2.0',
      p_credencial_id: randomUUID(),
      p_secret_hash: hashCredentialSecret(randomBytes(32).toString('base64url')),
    }))
    const results = await Promise.all(calls)
    const oks = results.filter((item) => item.data?.ok === true)
    assert.equal(oks.length, 1)
    assert.equal(results.some((item) => item.error), false)
  })

  it('limita 10 tentativas em 15 minutos', async () => {
    const chave = `b03test${randomUUID().replace(/-/g, '')}`
    let last: { allowed?: boolean; retry_after_seconds?: number } | null = null
    for (let i = 0; i < 11; i++) {
      const { data, error } = await db.rpc('zpa_registrar_tentativa_ativacao', { p_chave: chave })
      assert.equal(error, null)
      last = data
    }
    assert.equal(last?.allowed, false)
    assert.equal((last?.retry_after_seconds ?? 0) > 0, true)
  })

  it('não habilita o modo local fora de development nem aceita IP de cabeçalho', async () => {
    const env = process.env as { NODE_ENV?: string; ZPA_ACTIVATION_LOCAL?: string }
    const previousNode = env.NODE_ENV
    const previousFlag = env.ZPA_ACTIVATION_LOCAL
    env.ZPA_ACTIVATION_LOCAL = '1'
    env.NODE_ENV = 'production'
    const blocked = await POST(new Request('http://127.0.0.1/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '203.0.113.9' },
      body: JSON.stringify({ code: 'AAAA', platform: 'windows', agent_version: '0.0.1' }),
    }))
    assert.equal(blocked.status, 503)
    env.NODE_ENV = 'development'
    const first = await POST(new Request('http://127.0.0.1/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.1' },
      body: JSON.stringify({ code: 'AAAA', platform: 'windows', agent_version: '0.0.1' }),
    }))
    const second = await POST(new Request('http://127.0.0.1/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.2' },
      body: JSON.stringify({ code: 'AAAA', platform: 'windows', agent_version: '0.0.1' }),
    }))
    assert.equal(first.status, 401)
    assert.equal(second.status, 401)
    const localKey = createHash('sha256').update(LOCAL_ACTIVATION_RATE_SUBJECT).digest('hex')
    const { data } = await db.from('zpa_ativacao_limites').select('tentativas').eq('chave', localKey).single()
    assert.equal(data?.tentativas, 2)
    const publicHost = await POST(new Request('http://dev.example/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: '127.0.0.1' },
      body: JSON.stringify({ code: 'AAAA', platform: 'windows', agent_version: '0.0.1' }),
    }))
    assert.equal(publicHost.status, 503)
    if (previousNode === undefined) delete env.NODE_ENV
    else env.NODE_ENV = previousNode
    if (previousFlag === undefined) delete env.ZPA_ACTIVATION_LOCAL
    else env.ZPA_ACTIVATION_LOCAL = previousFlag
  })

  it('nega leitura anon das tabelas', async () => {
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
    const client = createClient(url, anon, { auth: { persistSession: false } })
    const { data, error } = await client.from('zpa_estacoes').select('id')
    assert.equal(data, null)
    assert.equal(error != null, true)
  })

  it('não ativa estação de empresa inativa', async () => {
    const empresaId = await empresa(false)
    const { error } = await db.rpc('zpa_criar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'ZPA-B03-inativa',
      p_plataforma: 'windows',
    })
    assert.match(error?.message ?? '', /empresa_inativa/)
  })
})
