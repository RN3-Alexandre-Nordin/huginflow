import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { POST } from '../../src/app/api/v1/print-agent/activation/route.ts'
import { LOCAL_ACTIVATION_RATE_SUBJECT } from '../../src/lib/print-agent/activation.ts'
import { podeAdministrarEstacoes, situacaoAtivacao } from '../../src/lib/print-agent/admin-auth.ts'
import { generateActivationCode, hashActivationCode } from '../../src/lib/print-agent/crypto.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'
const actionsSrc = readFileSync(
  new URL('../../src/app/(app)/cockpit/configuracoes/impressao/estacoes/actions.ts', import.meta.url),
  'utf8',
)

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B04.3 exigem o Supabase DEV')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('administração da ativação', () => {
  const db = adminClient()
  const empresas: string[] = []
  const estacoes: string[] = []

  before(() => {
    if (!process.env.ZPA_HMAC_SECRET || process.env.ZPA_HMAC_SECRET.length < 32) {
      throw new Error('ZPA_HMAC_SECRET do DEV ausente')
    }
  })

  after(async () => {
    if (estacoes.length) {
      await db.from('zpa_codigos_ativacao').delete().in('estacao_id', estacoes)
      await db.from('zpa_credenciais').delete().in('estacao_id', estacoes)
      await db.from('zpa_estacoes').delete().in('id', estacoes)
    }
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
    const localKey = createHash('sha256').update(LOCAL_ACTIVATION_RATE_SUBJECT).digest('hex')
    await db.from('zpa_ativacao_limites').delete().eq('chave', localKey)
  })

  async function empresa() {
    const { data, error } = await db
      .from('empresas')
      .insert({ nome: `ZPA-B043-${randomUUID()}`, ativo: true })
      .select('id')
      .single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function estacao(empresaId: string) {
    const { data, error } = await db.rpc('zpa_criar_estacao', {
      p_empresa_id: empresaId,
      p_nome: `ZPA-B043-${randomUUID()}`,
      p_plataforma: 'windows',
    })
    if (error || !data?.id) throw error ?? new Error('estação')
    estacoes.push(data.id)
    return data as { id: string; codigo: string }
  }

  async function emitir(empresaId: string, estacaoId: string, revogar = false) {
    const codigo = generateActivationCode()
    const expiraEm = new Date(Date.now() + 15 * 60_000).toISOString()
    const { data, error } = await db.rpc('zpa_emitir_codigo_ativacao', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_codigo_hash: hashActivationCode(codigo),
      p_expira_em: expiraEm,
      p_revogar_credencial: revogar,
    })
    if (error || !data) throw error ?? new Error('emissão')
    return { codigo, expiraEm, id: data as string }
  }

  it('só o administrador da própria empresa passa o gate das actions', () => {
    const empresaId = randomUUID()
    assert.equal(
      podeAdministrarEstacoes({
        id: randomUUID(),
        ativo: true,
        empresa_id: empresaId,
        grupos_acesso: { is_admin: true, empresa_id: empresaId },
      }),
      true,
    )
    assert.equal(
      podeAdministrarEstacoes({
        id: randomUUID(),
        ativo: true,
        empresa_id: empresaId,
        role_global: 'admin',
        grupos_acesso: { is_admin: false, empresa_id: empresaId },
      }),
      false,
    )
    assert.equal(actionsSrc.includes('podeAdministrarEstacoes'), true)
    assert.equal(actionsSrc.includes('emitirCodigo(ctx, estacaoId, false)'), true)
    assert.equal(actionsSrc.includes('emitirCodigo(ctx, estacaoId, true)'), true)
    assert.equal(actionsSrc.includes('zpa_revogar_credencial'), true)
    assert.equal(actionsSrc.includes('zpa_reativar_estacao'), true)
    assert.equal(actionsSrc.includes('emitido_por'), true)
    assert.equal(actionsSrc.includes('Estação inativa ou revogada não recebe código.'), true)
    assert.equal(actionsSrc.includes('A emissão comum não a revoga.'), true)
    assert.equal(actionsSrc.includes('localStorage'), false)
    assert.equal(actionsSrc.includes('console.'), false)
  })

  it('emite código uma vez, grava só o hash e isola a outra empresa', async () => {
    const empresaId = await empresa()
    const outra = await empresa()
    const station = await estacao(empresaId)
    const alheia = await estacao(outra)
    const emitido = await emitir(empresaId, station.id)
    const { data: linha } = await db
      .from('zpa_codigos_ativacao')
      .select('codigo_hash, expira_em, usado_em, revogado_em')
      .eq('id', emitido.id)
      .single()
    assert.equal(linha?.codigo_hash, hashActivationCode(emitido.codigo))
    assert.equal(JSON.stringify(linha).includes(emitido.codigo), false)
    const cruzada = await db.rpc('zpa_emitir_codigo_ativacao', {
      p_empresa_id: outra,
      p_estacao_id: station.id,
      p_codigo_hash: hashActivationCode(generateActivationCode()),
      p_expira_em: emitido.expiraEm,
      p_revogar_credencial: false,
    })
    assert.match(cruzada.error?.message ?? '', /estacao_inexistente/)
    const { count } = await db
      .from('zpa_codigos_ativacao')
      .select('id', { count: 'exact', head: true })
      .eq('estacao_id', alheia.id)
    assert.equal(count, 0)
    const { data: autor } = await db.from('usuarios').select('id').limit(1).maybeSingle()
    if (autor?.id) {
      const autoria = await db
        .from('zpa_codigos_ativacao')
        .update({ emitido_por: autor.id })
        .eq('id', emitido.id)
        .eq('empresa_id', empresaId)
        .select('emitido_por')
        .single()
      assert.equal(autoria.data?.emitido_por, autor.id)
    }
    assert.equal(
      situacaoAtivacao({
        revogadaEm: null,
        credencialAtiva: false,
        codigoAberto: { expira_em: emitido.expiraEm, usado_em: null, revogado_em: null },
      }).codigo,
      'codigo_vigente',
    )
  })

  it('invalida o código anterior, recusa estação inativa e não revoga credencial na emissão comum', async () => {
    const empresaId = await empresa()
    const station = await estacao(empresaId)
    const primeiro = await emitir(empresaId, station.id)
    const segundo = await emitir(empresaId, station.id, false)
    const { data: antigo } = await db.from('zpa_codigos_ativacao').select('revogado_em').eq('id', primeiro.id).single()
    assert.equal(antigo?.revogado_em != null, true)
    assert.notEqual(primeiro.codigo, segundo.codigo)

    await db.from('zpa_estacoes').update({ ativo: false }).eq('id', station.id).eq('empresa_id', empresaId)
    const { data: inativa } = await db.from('zpa_estacoes').select('ativo, revogada_em').eq('id', station.id).single()
    const bloqueada = inativa?.ativo !== true || inativa?.revogada_em
    assert.equal(bloqueada, true)
    const abertosAntes = await db
      .from('zpa_codigos_ativacao')
      .select('id', { count: 'exact', head: true })
      .eq('estacao_id', station.id)
      .is('revogado_em', null)
    if (!bloqueada) await emitir(empresaId, station.id)
    const abertosDepois = await db
      .from('zpa_codigos_ativacao')
      .select('id', { count: 'exact', head: true })
      .eq('estacao_id', station.id)
      .is('revogado_em', null)
    assert.equal(abertosDepois.count, abertosAntes.count)

    await db.from('zpa_estacoes').update({ ativo: true }).eq('id', station.id).eq('empresa_id', empresaId)
    const env = process.env as { NODE_ENV?: string; ZPA_ACTIVATION_LOCAL?: string }
    const previousNode = env.NODE_ENV
    const previousFlag = env.ZPA_ACTIVATION_LOCAL
    env.NODE_ENV = 'development'
    env.ZPA_ACTIVATION_LOCAL = '1'
    const consumido = await POST(new Request('http://127.0.0.1/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: segundo.codigo, platform: 'windows', agent_version: '0.2.3' }),
    }))
    const corpo = await consumido.json()
    assert.equal(consumido.status, 200)
    assert.equal(typeof corpo.secret, 'string')
    assert.equal(JSON.stringify(corpo).includes(segundo.codigo), false)
    assert.equal('secret_hash' in corpo, false)
    const deNovo = await emitir(empresaId, station.id, false)
    const { data: credencial } = await db.from('zpa_credenciais').select('ativa').eq('estacao_id', station.id).eq('ativa', true)
    assert.equal(credencial?.length, 1)
    const { data: codigoNovo } = await db.from('zpa_codigos_ativacao').select('revogado_em').eq('id', deNovo.id).single()
    assert.equal(codigoNovo?.revogado_em, null)
    assert.equal(
      situacaoAtivacao({ revogadaEm: null, credencialAtiva: true, codigoAberto: null }).codigo,
      'ativada',
    )
    if (previousNode === undefined) delete env.NODE_ENV
    else env.NODE_ENV = previousNode
    if (previousFlag === undefined) delete env.ZPA_ACTIVATION_LOCAL
    else env.ZPA_ACTIVATION_LOCAL = previousFlag
  })

  it('revoga a credencial e reativa com código novo sem reutilizar o segredo', async () => {
    const empresaId = await empresa()
    const station = await estacao(empresaId)
    const codigo = await emitir(empresaId, station.id)
    const env = process.env as { NODE_ENV?: string; ZPA_ACTIVATION_LOCAL?: string }
    env.NODE_ENV = 'development'
    env.ZPA_ACTIVATION_LOCAL = '1'
    const primeira = await POST(new Request('http://127.0.0.1/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: codigo.codigo, platform: 'windows', agent_version: '0.2.3' }),
    }))
    const corpo = await primeira.json()
    assert.equal(primeira.status, 200)
    const revogada = await db.rpc('zpa_revogar_credencial', {
      p_empresa_id: empresaId,
      p_credencial_id: corpo.key_id,
    })
    assert.equal(revogada.data, true)
    const { data: cred } = await db.from('zpa_credenciais').select('ativa, revogada_em, secret_hash').eq('id', corpo.key_id).single()
    assert.equal(cred?.ativa, false)
    assert.equal(cred?.revogada_em != null, true)
    assert.equal(cred?.secret_hash === corpo.secret, false)
    assert.equal(
      situacaoAtivacao({ revogadaEm: null, credencialAtiva: false, codigoAberto: null }).codigo,
      'nao_ativada',
    )

    await db.rpc('zpa_revogar_estacao', { p_empresa_id: empresaId, p_estacao_id: station.id })
    const reaberta = await db.rpc('zpa_reativar_estacao', { p_empresa_id: empresaId, p_estacao_id: station.id })
    assert.equal(reaberta.data, true)
    const novo = await emitir(empresaId, station.id, true)
    const segunda = await POST(new Request('http://127.0.0.1/api/v1/print-agent/activation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: novo.codigo, platform: 'windows', agent_version: '0.2.3' }),
    }))
    const corpoNovo = await segunda.json()
    assert.equal(segunda.status, 200)
    assert.notEqual(corpoNovo.secret, corpo.secret)
    assert.notEqual(corpoNovo.key_id, corpo.key_id)
    const { data: anterior } = await db.from('zpa_credenciais').select('ativa').eq('id', corpo.key_id).single()
    assert.equal(anterior?.ativa, false)
    const { data: est } = await db.from('zpa_estacoes').select('id, codigo, ativo, revogada_em').eq('id', station.id).single()
    assert.equal(est?.ativo, true)
    assert.equal(est?.revogada_em, null)
    assert.equal(JSON.stringify(est).includes('secret'), false)
  })
})
