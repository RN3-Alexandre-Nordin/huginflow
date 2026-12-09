import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { authenticatePrintAgent } from '../../src/lib/print-agent/authenticate.ts'
import { generateCredentialSecret, hashActivationCode, hashCredentialSecret } from '../../src/lib/print-agent/crypto.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

describe('zpa autenticação no DEV', () => {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B03 exigem o Supabase DEV')
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const empresas: string[] = []
  const estacoes: string[] = []
  let secret = ''
  let keyId = ''
  let empresaId = ''
  let estacaoId = ''

  before(async () => {
    process.env.ZPA_HMAC_SECRET = randomBytes(32).toString('base64')
    const company = await db.from('empresas').insert({ nome: `ZPA-B03-auth-${randomUUID()}`, ativo: true }).select('id').single()
    if (!company.data) throw company.error
    empresaId = company.data.id
    empresas.push(empresaId)
    const station = await db.rpc('zpa_criar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'ZPA-B03-auth',
      p_plataforma: 'windows',
    })
    estacaoId = station.data.id
    estacoes.push(estacaoId)
    secret = generateCredentialSecret()
    keyId = randomUUID()
    const code = 'T7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    await db.rpc('zpa_emitir_codigo_ativacao', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_codigo_hash: hashActivationCode(code),
      p_expira_em: new Date(Date.now() + 15 * 60_000).toISOString(),
      p_revogar_credencial: false,
    })
    const activated = await db.rpc('zpa_ativar', {
      p_codigo_hash: hashActivationCode(code),
      p_plataforma: 'windows',
      p_agente_versao: '0.2.0',
      p_credencial_id: keyId,
      p_secret_hash: hashCredentialSecret(secret),
    })
    assert.equal(activated.data.ok, true)
  })

  after(async () => {
    if (estacoes.length) {
      await db.from('zpa_codigos_ativacao').delete().in('estacao_id', estacoes)
      await db.from('zpa_credenciais').delete().in('estacao_id', estacoes)
      await db.from('zpa_estacoes').delete().in('id', estacoes)
    }
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
  })

  function request(token: string, protocol = 'v1') {
    return new Request('http://local/api/v1/print-agent/heartbeat', {
      headers: { authorization: `Bearer ${token}`, 'x-agent-protocol': protocol },
    })
  }

  it('autentica e ignora empresa enviada pelo cliente', async () => {
    const result = await authenticatePrintAgent(request(`${keyId}.${secret}`))
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.empresaId, empresaId)
    const forged = await authenticatePrintAgent(new Request('http://local/x', {
      headers: {
        authorization: `Bearer ${keyId}.${secret}`,
        'x-agent-protocol': 'v1',
        'x-empresa-id': randomUUID(),
      },
    }))
    assert.equal(forged.ok, true)
    if (forged.ok) assert.equal(forged.empresaId, empresaId)
  })

  it('recusa segredo, protocolo, credencial revogada e estação inativa', async () => {
    const badSecret = await authenticatePrintAgent(request(`${keyId}.${generateCredentialSecret()}`))
    const badProtocol = await authenticatePrintAgent(request(`${keyId}.${secret}`, 'v0'))
    assert.equal(badSecret.ok, false)
    assert.equal(badProtocol.ok, false)
    if (!badSecret.ok) assert.equal(badSecret.status, 401)
    if (!badProtocol.ok) assert.equal(badProtocol.status, 401)
    await db.rpc('zpa_revogar_credencial', { p_empresa_id: empresaId, p_credencial_id: keyId })
    const revokedCredential = await authenticatePrintAgent(request(`${keyId}.${secret}`))
    assert.equal(revokedCredential.ok, false)
    if (!revokedCredential.ok) assert.equal(revokedCredential.status, 401)
    const another = generateCredentialSecret()
    const anotherId = randomUUID()
    const code = 'U7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK'
    await db.rpc('zpa_emitir_codigo_ativacao', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_codigo_hash: hashActivationCode(code),
      p_expira_em: new Date(Date.now() + 15 * 60_000).toISOString(),
      p_revogar_credencial: true,
    })
    await db.rpc('zpa_ativar', {
      p_codigo_hash: hashActivationCode(code),
      p_plataforma: 'windows',
      p_agente_versao: '0.2.0',
      p_credencial_id: anotherId,
      p_secret_hash: hashCredentialSecret(another),
    })
    await db.from('empresas').update({ ativo: false }).eq('id', empresaId)
    const inactive = await authenticatePrintAgent(request(`${anotherId}.${another}`))
    assert.equal(inactive.ok, false)
    if (!inactive.ok) assert.equal(inactive.status, 403)
    await db.from('empresas').update({ ativo: true }).eq('id', empresaId)
    await db.rpc('zpa_revogar_estacao', { p_empresa_id: empresaId, p_estacao_id: estacaoId })
    const revoked = await authenticatePrintAgent(request(`${anotherId}.${another}`))
    assert.equal(revoked.ok, false)
  })
})
