import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { codigoErroSessao } from '../../src/lib/print-agent/sessions.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B05.4-B exigem o Supabase DEV')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('autorizacao estacao-impressora', () => {
  const db = adminClient()
  const empresas: string[] = []
  const authUsers: string[] = []

  after(async () => {
    if (empresas.length) {
      await db.from('zpa_sessoes').delete().in('empresa_id', empresas)
      await db.from('zpa_estacao_impressoras').delete().in('empresa_id', empresas)
      await db.from('zpa_credenciais').delete().in('empresa_id', empresas)
      await db.from('zpa_estacoes').delete().in('empresa_id', empresas)
      await db.from('zpa_impressoras').delete().in('empresa_id', empresas)
      await db.from('usuarios').delete().in('empresa_id', empresas)
      await db.from('empresas').delete().in('id', empresas)
    }
    for (const id of authUsers) await db.auth.admin.deleteUser(id)
  })

  async function empresa() {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B054B-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-b054b-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador B054B',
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
      p_nome: 'Estacao B054B',
      p_plataforma: 'windows',
      p_ativo: true,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  function mac() {
    return randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase().match(/.{2}/g)!.join(':')
  }

  async function impressora(empresaId: string, classe: 'portatil' | 'mesa' = 'mesa') {
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'Imp B054B',
      p_modelo: 'ZD421',
      p_classe: classe,
      p_conexao: 'bluetooth',
      p_mac_bluetooth: mac(),
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  async function credencial(empresaId: string, estacaoId: string) {
    const { error } = await db.from('zpa_credenciais').insert({
      empresa_id: empresaId,
      estacao_id: estacaoId,
      secret_hash: `hash-${randomUUID()}`,
      ativa: true,
    })
    if (error) throw error
  }

  it('autoriza N:N, revoga sem apagar e reautoriza o mesmo par', async () => {
    const empresaId = await empresa()
    const ator = await operador(empresaId)
    const est1 = await estacao(empresaId)
    const est2 = await estacao(empresaId)
    const imp1 = await impressora(empresaId)
    const imp2 = await impressora(empresaId, 'portatil')

    const a = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est1, p_impressora_id: imp1, p_autorizada_por: ator,
    })
    const b = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est1, p_impressora_id: imp2, p_autorizada_por: ator,
    })
    const c = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est2, p_impressora_id: imp1, p_autorizada_por: ator,
    })
    assert.equal(a.error, null)
    assert.equal(b.error, null)
    assert.equal(c.error, null)
    assert.notEqual(a.data.id, b.data.id)

    const outraEmpresa = await empresa()
    const atorB = await operador(outraEmpresa)
    const cruzada = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: outraEmpresa, p_estacao_id: est1, p_impressora_id: imp1, p_autorizada_por: atorB,
    })
    assert.match(cruzada.error?.message ?? '', /estacao_inexistente/)

    const revogada = await db.rpc('zpa_revogar_autorizacao_impressora', {
      p_empresa_id: empresaId, p_estacao_id: est1, p_impressora_id: imp1, p_revogada_por: ator,
    })
    assert.equal(revogada.error, null)
    assert.equal(revogada.data.ativa, false)
    assert.equal(revogada.data.id, a.data.id)
    const { count } = await db.from('zpa_estacao_impressoras').select('id', { count: 'exact', head: true }).eq('id', a.data.id)
    assert.equal(count, 1)

    const deNovo = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est1, p_impressora_id: imp1, p_autorizada_por: ator,
    })
    assert.equal(deNovo.data.id, a.data.id)
    assert.equal(deNovo.data.ativa, true)
    assert.equal(deNovo.data.revogada_em, null)
  })

  it('exige autorizacao ativa e preserva a sessao anterior quando a abertura falha', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const outro = await operador(empresaId)
    const est = await estacao(empresaId)
    const est2 = await estacao(empresaId)
    await credencial(empresaId, est)
    await credencial(empresaId, est2)
    const imp = await impressora(empresaId, 'mesa')
    const outra = await impressora(empresaId, 'portatil')

    const sem = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_estacao_id: est, p_impressora_id: imp,
    })
    assert.equal(codigoErroSessao(sem.error), 'impressora_nao_autorizada')

    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: imp, p_autorizada_por: op,
    })
    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: outra, p_autorizada_por: op,
    })
    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est2, p_impressora_id: imp, p_autorizada_por: op,
    })
    const aberta = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_estacao_id: est, p_impressora_id: imp,
    })
    assert.equal(aberta.error, null)

    await db.rpc('zpa_revogar_autorizacao_impressora', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: outra, p_revogada_por: op,
    })
    const revogada = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: outro, p_estacao_id: est, p_impressora_id: outra,
    })
    assert.equal(codigoErroSessao(revogada.error), 'impressora_nao_autorizada')

    await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: outra, p_autorizada_por: op,
    })
    const mesmaEstacao = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: outro, p_estacao_id: est, p_impressora_id: outra,
    })
    assert.equal(codigoErroSessao(mesmaEstacao.error), 'sessao_estacao_conflito')
    const outraEstacao = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: outro, p_estacao_id: est2, p_impressora_id: imp,
    })
    assert.equal(codigoErroSessao(outraEstacao.error), 'impressora_ocupada')

    const renovada = await db.rpc('zpa_renovar_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: aberta.data.id,
    })
    assert.equal(renovada.error, null)
    await db.rpc('zpa_revogar_autorizacao_impressora', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: imp, p_revogada_por: op,
    })
    const semRenovacao = await db.rpc('zpa_renovar_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: aberta.data.id,
    })
    assert.equal(codigoErroSessao(semRenovacao.error), 'impressora_nao_autorizada')

    const { data: ainda } = await db.from('zpa_sessoes').select('id, status, impressora_id').eq('id', aberta.data.id).single()
    assert.equal(ainda?.status, 'ativa')
    assert.equal(ainda?.impressora_id, imp)
    const { count } = await db.from('zpa_sessoes').select('id', { count: 'exact', head: true }).eq('empresa_id', empresaId).eq('status', 'ativa')
    assert.equal(count, 1)
  })
})
