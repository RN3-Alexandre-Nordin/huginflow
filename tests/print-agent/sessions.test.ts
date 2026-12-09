import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { codigoErroSessao, abrirSessao, encerrarSessao, renovarSessao, sessaoAtual, vinculoDoPerfil } from '../../src/lib/print-agent/sessions.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B04.4 exigem o Supabase DEV')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('sessoes operacionais', () => {
  const db = adminClient()
  const empresas: string[] = []
  const authUsers: string[] = []
  const estacoes: string[] = []
  const impressoras: string[] = []

  after(async () => {
    if (empresas.length) {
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

  async function empresa(ativo = true) {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B044-${randomUUID()}`, ativo }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string, ativo = true) {
    const email = `zpa-b044-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador B044',
      email,
      role_global: 'operador',
      ativo,
      is_superuser: false,
    })
    if (error) throw error
    return { id: criado.data.user.id, empresa_id: empresaId, ativo: true as const }
  }

  async function estacao(empresaId: string, ativo = true) {
    const { data, error } = await db.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'Estacao B044',
      p_plataforma: 'windows',
      p_ativo: ativo,
    })
    if (error || !data?.id) throw error
    estacoes.push(data.id)
    return data.id as string
  }

  async function autorizar(empresaId: string, estacaoId: string, impressoraId: string, por: string) {
    const { error } = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId,
      p_estacao_id: estacaoId,
      p_impressora_id: impressoraId,
      p_autorizada_por: por,
    })
    if (error) throw error
  }

  async function credencial(empresaId: string, estacaoId: string, ativa = true) {
    const { error } = await db.from('zpa_credenciais').insert({
      empresa_id: empresaId,
      estacao_id: estacaoId,
      secret_hash: `hash-${randomUUID()}`,
      ativa,
      revogada_em: ativa ? null : new Date().toISOString(),
    })
    if (error) throw error
  }

  async function impressora(empresaId: string, mac: string, classe = 'portatil', ativo = true) {
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'Imp B044',
      p_modelo: 'QLn420',
      p_classe: classe,
      p_conexao: 'bluetooth',
      p_mac_bluetooth: mac,
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: ativo,
      p_criada_por: null,
    })
    if (error || !data?.id) throw error
    impressoras.push(data.id)
    return data.id as string
  }

  function mac() {
    const n = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()
    return n.match(/.{2}/g)!.join(':')
  }

  it('recusa empresa vinda de fora do perfil', () => {
    assert.throws(() => vinculoDoPerfil({ id: randomUUID(), ativo: true, empresa_id: null }), /perfil_invalido/)
    const perfil = { id: randomUUID(), ativo: true, empresa_id: randomUUID() }
    assert.equal(vinculoDoPerfil(perfil).empresaId, perfil.empresa_id)
  })

  it('abre sessao para operador nao administrador e deixa a identidade fisica pendente', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    await credencial(empresaId, est)
    const imp = await impressora(empresaId, mac())
    await autorizar(empresaId, est, imp, op.id)
    const sessao = await abrirSessao(db, op, est, imp)
    assert.equal(sessao.operador_usuario_id, op.id)
    assert.equal(sessao.empresa_id, empresaId)
    assert.equal(sessao.impressora_classe, 'portatil')
    assert.equal(sessao.identidade_fisica_ok, false)
    assert.equal(sessao.apta_impressao_fisica, false)
    assert.equal(sessao.status, 'ativa')
    const atual = await sessaoAtual(db, op)
    assert.equal(atual?.id, sessao.id)
    const marcada = await db.from('zpa_sessoes').update({ identidade_fisica_ok: true }).eq('id', sessao.id)
    assert.ok(marcada.error)
    assert.match(marcada.error?.message ?? '', /identidade_fisica_nao_verificada/)
  })

  it('rejeita empresa, operador, estacao e impressora cruzados, e cadastros sem autorizacao', async () => {
    const a = await empresa()
    const b = await empresa()
    const opA = await operador(a)
    const opB = await operador(b)
    const estA = await estacao(a)
    const estB = await estacao(b)
    await credencial(a, estA)
    await credencial(b, estB)
    const impA = await impressora(a, mac())
    const impB = await impressora(b, mac())
    const inativa = await estacao(a, false)
    await credencial(a, inativa)
    const semCred = await estacao(a)
    const revogada = await estacao(a)
    await credencial(a, revogada)
    await db.from('zpa_estacoes').update({ revogada_em: new Date().toISOString() }).eq('id', revogada)
    const impOff = await impressora(a, mac(), 'portatil', false)

    const cruzada = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: b, p_operador_usuario_id: opA.id, p_estacao_id: estA, p_impressora_id: impA,
    })
    assert.equal(codigoErroSessao(cruzada.error), 'operador_invalido')
    const estAlheia = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: a, p_operador_usuario_id: opA.id, p_estacao_id: estB, p_impressora_id: impA,
    })
    assert.equal(codigoErroSessao(estAlheia.error), 'estacao_inexistente')
    const impAlheia = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: a, p_operador_usuario_id: opA.id, p_estacao_id: estA, p_impressora_id: impB,
    })
    assert.equal(codigoErroSessao(impAlheia.error), 'impressora_inexistente')
    assert.equal(codigoErroSessao((await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: a, p_operador_usuario_id: opA.id, p_estacao_id: inativa, p_impressora_id: impA,
    })).error), 'estacao_nao_autorizada')
    assert.equal(codigoErroSessao((await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: a, p_operador_usuario_id: opA.id, p_estacao_id: semCred, p_impressora_id: impA,
    })).error), 'credencial_inativa')
    assert.equal(codigoErroSessao((await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: a, p_operador_usuario_id: opA.id, p_estacao_id: revogada, p_impressora_id: impA,
    })).error), 'estacao_nao_autorizada')
    assert.equal(codigoErroSessao((await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: a, p_operador_usuario_id: opA.id, p_estacao_id: estA, p_impressora_id: impOff,
    })).error), 'impressora_inativa')
    const opOff = await operador(a, false)
    assert.equal(codigoErroSessao((await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: a, p_operador_usuario_id: opOff.id, p_estacao_id: estA, p_impressora_id: impA,
    })).error), 'operador_invalido')
    await autorizar(b, estB, impB, opB.id)
    await abrirSessao(db, opB, estB, impB)
    const { count } = await db.from('zpa_sessoes').select('id', { count: 'exact', head: true }).eq('empresa_id', a)
    assert.equal(count, 0)
  })

  it('serializa impressora e estacao e impede duas sessoes do mesmo operador', async () => {
    const empresaId = await empresa()
    const op1 = await operador(empresaId)
    const op2 = await operador(empresaId)
    const est = await estacao(empresaId)
    const est2 = await estacao(empresaId)
    await credencial(empresaId, est)
    await credencial(empresaId, est2)
    const p1 = await impressora(empresaId, mac(), 'portatil')
    const mesa = await impressora(empresaId, mac(), 'mesa')
    await autorizar(empresaId, est, p1, op1.id)
    await autorizar(empresaId, est, mesa, op1.id)
    await autorizar(empresaId, est2, mesa, op2.id)
    await autorizar(empresaId, est2, p1, op2.id)

    const disputa = await Promise.all([
      db.rpc('zpa_abrir_sessao', { p_empresa_id: empresaId, p_operador_usuario_id: op1.id, p_estacao_id: est, p_impressora_id: p1 }),
      db.rpc('zpa_abrir_sessao', { p_empresa_id: empresaId, p_operador_usuario_id: op2.id, p_estacao_id: est, p_impressora_id: p1 }),
    ])
    const ok = disputa.filter((r) => !r.error)
    const ruim = disputa.filter((r) => r.error)
    assert.equal(ok.length, 1)
    assert.equal(codigoErroSessao(ruim[0].error), 'impressora_ocupada')

    const dono = ok[0].data.operador_usuario_id === op1.id ? op1 : op2
    const outraEstacao = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: dono.id, p_estacao_id: est2, p_impressora_id: mesa,
    })
    assert.equal(codigoErroSessao(outraEstacao.error), 'sessao_operador_conflito')

    const perdedor = dono.id === op1.id ? op2 : op1
    const mesaOcupada = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: perdedor.id, p_estacao_id: est2, p_impressora_id: p1,
    })
    assert.equal(codigoErroSessao(mesaOcupada.error), 'impressora_ocupada')
    const mesmaEstacao = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: perdedor.id, p_estacao_id: est, p_impressora_id: mesa,
    })
    assert.equal(codigoErroSessao(mesmaEstacao.error), 'sessao_estacao_conflito')
  })

  it('renova, expira, recusa renovacao vencida e libera a portatil depois do encerramento', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const outro = await operador(empresaId)
    const est = await estacao(empresaId)
    await credencial(empresaId, est)
    const imp = await impressora(empresaId, mac())
    await autorizar(empresaId, est, imp, op.id)
    const sessao = await abrirSessao(db, op, est, imp)
    const renovada = await renovarSessao(db, op, sessao.id)
    assert.equal(renovada.id, sessao.id)
    assert.ok(new Date(renovada.renovada_em).getTime() >= new Date(sessao.renovada_em).getTime())

    await db.from('zpa_sessoes').update({ reserva_ate: new Date(Date.now() - 5000).toISOString() }).eq('id', sessao.id)
    const vencida = await db.rpc('zpa_renovar_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op.id, p_sessao_id: sessao.id,
    })
    assert.equal(codigoErroSessao(vencida.error), 'sessao_expirada')
    const depois = await sessaoAtual(db, op)
    assert.equal(depois, null)

    const deNovo = await abrirSessao(db, op, est, imp)
    const alheio = await db.rpc('zpa_encerrar_sessao', {
      p_empresa_id: empresaId,
      p_sessao_id: deNovo.id,
      p_ator_usuario_id: outro.id,
      p_autorizacao_administrativa: false,
      p_motivo: 'operador',
    })
    assert.equal(codigoErroSessao(alheio.error), 'encerramento_nao_autorizado')
    const fim = await encerrarSessao(db, op, deNovo.id, 'operador')
    assert.equal(fim.status, 'encerrada')
    assert.equal(fim.encerrada_motivo, 'operador')
    const seguinte = await abrirSessao(db, outro, est, imp)
    assert.equal(seguinte.impressora_id, imp)

    await db.from('zpa_credenciais').update({ ativa: false, revogada_em: new Date().toISOString() }).eq('estacao_id', est)
    const semCred = await db.rpc('zpa_renovar_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: outro.id, p_sessao_id: seguinte.id,
    })
    assert.equal(codigoErroSessao(semCred.error), 'credencial_inativa')
  })

  it('bloqueia troca de MAC com sessao aberta e na corrida com a abertura', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    await credencial(empresaId, est)
    const original = mac()
    const imp = await impressora(empresaId, original)
    await autorizar(empresaId, est, imp, op.id)
    const sessao = await abrirSessao(db, op, est, imp)
    const troca = await db.rpc('zpa_atualizar_cadastro_impressora', {
      p_empresa_id: empresaId,
      p_impressora_id: imp,
      p_nome: 'Imp B044',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: mac(),
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_atualizada_por: null,
    })
    assert.equal(codigoErroSessao(troca.error), 'identidade_sessao_aberta')
    const { data: cadastrada } = await db.from('zpa_impressoras').select('mac_bluetooth').eq('id', imp).single()
    assert.equal(cadastrada?.mac_bluetooth, original)

    await encerrarSessao(db, op, sessao.id)
    const novo = mac()
    const op2 = await operador(empresaId)
    const [abertura, alteracao] = await Promise.all([
      db.rpc('zpa_abrir_sessao', { p_empresa_id: empresaId, p_operador_usuario_id: op2.id, p_estacao_id: est, p_impressora_id: imp }),
      db.rpc('zpa_atualizar_cadastro_impressora', {
        p_empresa_id: empresaId,
        p_impressora_id: imp,
        p_nome: 'Imp B044',
        p_modelo: 'QLn420',
        p_classe: 'portatil',
        p_conexao: 'bluetooth',
        p_mac_bluetooth: novo,
        p_numero_serie: null,
        p_local_estoque_id: null,
        p_ativo: true,
        p_atualizada_por: null,
      }),
    ])
    const { data: depois } = await db.from('zpa_impressoras').select('mac_bluetooth').eq('id', imp).single()
    const { data: abertas } = await db.from('zpa_sessoes').select('id, status').eq('impressora_id', imp).eq('status', 'ativa')
    if (!alteracao.error) {
      assert.equal(depois?.mac_bluetooth, novo)
    } else {
      assert.equal(codigoErroSessao(alteracao.error), 'identidade_sessao_aberta')
      assert.equal(depois?.mac_bluetooth, original)
      assert.equal(abertas?.length, 1)
      assert.equal(abertura.error, null)
    }
    assert.ok(!alteracao.error || !abertura.error)
  })

  it('nega anon e authenticated', async () => {
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    assert.equal(anonKey.length > 20, true)
    const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    const imp = await impressora(empresaId, mac())
    const negado = await anon.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op.id, p_estacao_id: est, p_impressora_id: imp,
    })
    assert.ok(negado.error)
    const senha = `Pw-${randomUUID()}`
    const email = `zpa-b044-auth-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: senha, email_confirm: true })
    if (!criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const user = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const login = await user.auth.signInWithPassword({ email, password: senha })
    assert.equal(login.error, null)
    const comoUser = await user.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op.id, p_estacao_id: est, p_impressora_id: imp,
    })
    assert.ok(comoUser.error)
    const leitura = await user.from('zpa_sessoes').select('id').limit(1)
    assert.ok(leitura.error || (leitura.data ?? []).length === 0)
  })
})
