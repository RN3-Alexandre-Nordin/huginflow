import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { GET, POST } from '../../src/app/api/v1/print-agent/session/route.ts'
import { generateCredentialSecret, hashCredentialSecret } from '../../src/lib/print-agent/crypto.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

describe('sessao operacional do agente B05.4-D1', { concurrency: false }, () => {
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
      await db.from('usuarios').delete().in('empresa_id', empresas)
    }
    for (const id of authUsers) await db.auth.admin.deleteUser(id)
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
  })

  async function empresa() {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B054-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-b054-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador B054',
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
      p_nome: 'Estacao B054',
      p_plataforma: 'windows',
      p_ativo: true,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  async function impressora(empresaId: string, mac: string) {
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
    return { id: data.id as string, codigo: data.codigo as string }
  }

  function mac() {
    const n = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()
    return n.match(/.{2}/g)!.join(':')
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

  function get(token: string) {
    return GET(new Request('http://local/api/v1/print-agent/session', {
      headers: { authorization: `Bearer ${token}`, 'x-agent-protocol': 'v1' },
    }))
  }

  function post(token: string, body: unknown) {
    return POST(new Request('http://local/api/v1/print-agent/session', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'x-agent-protocol': 'v1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }))
  }

  it('entrega somente a sessao da estacao autenticada e omite a impressora de outra empresa', async () => {
    const a = await empresa()
    const b = await empresa()
    const opA = await operador(a)
    const opB = await operador(b)
    const estA = await estacao(a)
    const estB = await estacao(b)
    const cred = await credencial(a, estA)
    await credencial(b, estB)
    const impA = await impressora(a, mac())
    const impB = await impressora(b, mac())
    const sessao = await abrir(a, opA, estA, impA.id)
    await abrir(b, opB, estB, impB.id)
    const response = await get(cred.token)
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.session_id, sessao)
    assert.equal(body.station_id, estA)
    assert.equal(body.printer_code, impA.codigo)
    assert.equal(body.printer_id, impA.id)
    assert.notEqual(body.printer_id, impB.id)
    assert.equal(body.ready_for_jobs, false)
    assert.equal(body.physical_identity_validated, false)
    assert.equal(JSON.stringify(body).includes('secret'), false)
  })

  it('responde sem impressora quando nao ha sessao, a sessao expirou ou a autorizacao foi revogada', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const vazia = await (await get(cred.token)).json()
    assert.equal(vazia.session_status, 'none')
    assert.equal(vazia.printer_selected, false)

    const imp = await impressora(empresaId, mac())
    const sessao = await abrir(empresaId, op, est, imp.id)
    await db.from('zpa_sessoes').update({ reserva_ate: new Date(Date.now() - 60_000).toISOString() }).eq('id', sessao)
    const expirada = await (await get(cred.token)).json()
    assert.equal(expirada.session_status, 'none')
    assert.equal(expirada.printer_id, null)

    const imp2 = await impressora(empresaId, mac())
    await abrir(empresaId, op, est, imp2.id)
    await db.rpc('zpa_revogar_autorizacao_impressora', {
      p_empresa_id: empresaId,
      p_estacao_id: est,
      p_impressora_id: imp2.id,
      p_revogada_por: op,
    })
    const revogada = await (await get(cred.token)).json()
    assert.equal(revogada.authorization_status, 'revoked')
    assert.equal(revogada.printer_selected, false)
    assert.equal(revogada.printer_id, null)
  })

  it('rejeita MAC, ~HI, ~HS, credencial e estacao invalidos e confirma uma vez', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const impressoraMac = mac()
    const imp = await impressora(empresaId, impressoraMac)
    const sessao = await abrir(empresaId, op, est, imp.id)
    const base = { protocol: 'v1', session_id: sessao, printer_id: imp.id, mac: impressoraMac, hi_ok: true, hs_ok: true }

    assert.equal((await post(cred.token, { ...base, mac: 'AA:BB:CC:DD:EE:FF' })).status, 409)
    const semHi = await post(cred.token, { ...base, hi_ok: false, hs_ok: false })
    assert.equal(semHi.status, 200)
    assert.equal((await semHi.json()).physical_identity_validated, true)

    const ok = await post(cred.token, base)
    assert.equal(ok.status, 200)
    const body = await ok.json()
    assert.equal(body.physical_identity_validated, true)
    assert.equal(body.ready_for_jobs, false)
    const deNovo = await post(cred.token, base)
    assert.equal(deNovo.status, 200)
    assert.equal((await deNovo.json()).duplicate, true)

    const direta = await db.from('zpa_sessoes').update({ identidade_fisica_ok: false }).eq('id', sessao)
    assert.ok(direta.error)

    await db.from('zpa_credenciais').update({ ativa: false, revogada_em: new Date().toISOString() }).eq('id', cred.id)
    assert.equal((await get(cred.token)).status, 401)

    const cred2 = await credencial(empresaId, est)
    await db.from('zpa_estacoes').update({ revogada_em: new Date().toISOString(), ativo: false }).eq('id', est)
    assert.equal((await get(cred2.token)).status, 403)
  })

  it('nao apresenta a impressora nova enquanto a troca estiver aberta', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const cred = await credencial(empresaId, est)
    const atual = await impressora(empresaId, mac())
    const nova = await impressora(empresaId, mac())
    const sessao = await abrir(empresaId, op, est, atual.id)
    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId,
      p_estacao_id: est,
      p_impressora_id: nova.id,
      p_autorizada_por: op,
    })
    const troca = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId,
      p_operador_usuario_id: op,
      p_sessao_id: sessao,
      p_impressora_nova_id: nova.id,
    })
    assert.equal(troca.error, null)
    const body = await (await get(cred.token)).json()
    assert.equal(body.swap_pending, true)
    assert.equal(body.printer_id, atual.id)
    assert.notEqual(body.printer_id, nova.id)
  })
})
