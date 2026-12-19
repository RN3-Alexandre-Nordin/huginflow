import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { impressoraOperacional } from '../../src/app/(app)/cockpit/print-session-actions.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function codigo(error: { message?: string } | null | undefined) {
  return error?.message ?? ''
}

describe('B05.4-C troca operacional no DEV', () => {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B05.4-C exigem o Supabase DEV')
  const db: SupabaseClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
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
      await db.from('empresas').delete().in('id', empresas)
    }
    for (const id of authUsers) await db.auth.admin.deleteUser(id)
  })

  function mac() {
    return randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase().match(/.{2}/g)!.join(':')
  }

  async function empresa() {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B054C-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-b054c-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador B054C',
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
      p_nome: 'Estacao B054C',
      p_plataforma: 'windows',
      p_ativo: true,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  async function credencial(empresaId: string, estacaoId: string) {
    const { data, error } = await db.from('zpa_credenciais').insert({
      empresa_id: empresaId,
      estacao_id: estacaoId,
      secret_hash: `hash-${randomUUID()}`,
      ativa: true,
    }).select('id').single()
    if (error || !data) throw error
    return data.id as string
  }

  async function impressora(empresaId: string, classe = 'portatil') {
    const endereco = mac()
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'Imp B054C',
      p_modelo: 'QLn420',
      p_classe: classe,
      p_conexao: 'bluetooth',
      p_mac_bluetooth: endereco,
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    if (error || !data?.id) throw error
    return { id: data.id as string, mac: endereco }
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

  async function abrir(empresaId: string, op: string, est: string, imp: string) {
    const { data, error } = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId,
      p_operador_usuario_id: op,
      p_estacao_id: est,
      p_impressora_id: imp,
    })
    if (error || !data?.id) throw error
    return data as { id: string; impressora_id: string; estacao_id: string }
  }

  it('cumpre a máquina de estados sem transferir trabalhos', async () => {
    assert.equal(impressoraOperacional({ ativo: true, bloqueada: false, classe: 'mesa', reservadaPorOutro: true }), false)
    const fonte = readFileSync('supabase/migrations/20261209220000_zpa_trocas.sql', 'utf8')
    assert.doesNotMatch(fonte, /zpa_trabalhos/)
    const trabalhos = await db.from('zpa_trabalhos').select('id').limit(1)
    assert.ok(trabalhos.error)

    const empresaId = await empresa()
    const outra = await empresa()
    const op = await operador(empresaId)
    const op2 = await operador(empresaId)
    const op3 = await operador(empresaId)
    const opOutra = await operador(outra)
    const est = await estacao(empresaId)
    const est2 = await estacao(empresaId)
    const est3 = await estacao(empresaId)
    const estOutra = await estacao(outra)
    const cred = await credencial(empresaId, est)
    const cred2 = await credencial(empresaId, est2)
    await credencial(empresaId, est3)
    await credencial(outra, estOutra)
    const anterior = await impressora(empresaId)
    const nova = await impressora(empresaId)
    const mesa = await impressora(empresaId, 'mesa')
    const impOutra = await impressora(outra)
    await autorizar(empresaId, est, anterior.id, op)
    await autorizar(empresaId, est, nova.id, op)
    await autorizar(empresaId, est, mesa.id, op)
    await autorizar(empresaId, est2, mesa.id, op)
    await autorizar(empresaId, est2, nova.id, op)
    await autorizar(empresaId, est2, anterior.id, op)
    await autorizar(empresaId, est3, mesa.id, op)
    await autorizar(outra, estOutra, impOutra.id, opOutra)

    const sessao = await abrir(empresaId, op, est, anterior.id)
    const mesaSessao = await abrir(empresaId, op2, est2, mesa.id)
    const mesaOcupada = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op3, p_estacao_id: est3, p_impressora_id: mesa.id,
    })
    assert.match(codigo(mesaOcupada.error), /impressora_ocupada/)

    const solicitada = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: sessao.id, p_impressora_nova_id: nova.id,
    })
    assert.equal(solicitada.data.estado, 'solicitada')
    assert.equal(solicitada.data.agente_iniciou, false)
    const ainda = await db.from('zpa_sessoes').select('impressora_id, status').eq('id', sessao.id).single()
    assert.equal(ainda.data?.impressora_id, anterior.id)
    assert.equal(ainda.data?.status, 'ativa')

    const segunda = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: sessao.id, p_impressora_nova_id: nova.id,
    })
    assert.match(codigo(segunda.error), /troca_aberta/)

    const concorrente = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId, p_operador_usuario_id: op2, p_sessao_id: mesaSessao.id, p_impressora_nova_id: nova.id,
    })
    assert.match(codigo(concorrente.error), /troca_aberta/)

    const renovada = await db.rpc('zpa_renovar_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: sessao.id,
    })
    assert.equal(renovada.error, null)
    assert.equal(renovada.data.impressora_id, anterior.id)

    const outraAbertura = await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId, p_operador_usuario_id: op3, p_estacao_id: est, p_impressora_id: anterior.id,
    })
    assert.match(codigo(outraAbertura.error), /troca_aberta/)

    await db.from('zpa_sessoes').update({ reserva_ate: new Date(Date.now() - 10_000).toISOString() }).eq('id', sessao.id)
    const consolidadas = await db.rpc('zpa_consolidar_sessoes_expiradas', { p_empresa_id: empresaId })
    assert.equal(consolidadas.error, null)
    const preservada = await db.from('zpa_sessoes').select('status, impressora_id').eq('id', sessao.id).single()
    assert.equal(preservada.data?.status, 'ativa')
    assert.equal(preservada.data?.impressora_id, anterior.id)
    await db.rpc('zpa_renovar_sessao', { p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: sessao.id })

    const tentativa = randomUUID()
    const iniciada = await db.rpc('zpa_troca_iniciar_conexao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
    })
    assert.equal(iniciada.data.estado, 'em_conexao')
    const inicioDuplo = await db.rpc('zpa_troca_iniciar_conexao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
    })
    assert.equal(inicioDuplo.data.idempotente, true)

    const atrasada = await db.rpc('zpa_troca_confirmar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: randomUUID(),
    })
    assert.match(codigo(atrasada.error), /tentativa_atrasada/)

    const cancelarTarde = await db.rpc('zpa_troca_cancelar', {
      p_empresa_id: empresaId, p_troca_id: solicitada.data.id, p_operador_usuario_id: op, p_estacao_id: null, p_credencial_id: null,
    })
    assert.match(codigo(cancelarTarde.error), /cancelamento_inseguro/)

    const semMac = await db.rpc('zpa_troca_registrar_identidade', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
      p_mac: mac(), p_numero_serie: null, p_hi_ok: true, p_hs_ok: true,
    })
    assert.match(codigo(semMac.error), /mac_divergente/)

    const identidade = await db.rpc('zpa_troca_registrar_identidade', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
      p_mac: nova.mac, p_numero_serie: null, p_hi_ok: false, p_hs_ok: true,
    })
    assert.equal(identidade.data.hi_ok, false)
    const semHi = await db.rpc('zpa_troca_confirmar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
    })
    assert.match(codigo(semHi.error), /hi_invalido/)

    await db.rpc('zpa_troca_registrar_identidade', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
      p_mac: nova.mac, p_numero_serie: null, p_hi_ok: true, p_hs_ok: true,
    })

    const falha = await db.rpc('zpa_troca_falhar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa, p_motivo: 'porta ausente',
    })
    assert.equal(falha.data.estado, 'falha')
    const falhaDupla = await db.rpc('zpa_troca_falhar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa, p_motivo: 'porta ausente',
    })
    assert.equal(falhaDupla.data.idempotente, true)
    const aposFalha = await db.from('zpa_sessoes').select('impressora_id').eq('id', sessao.id).single()
    assert.equal(aposFalha.data?.impressora_id, anterior.id)
    const reserva = await db.from('zpa_trocas').select('estado').eq('id', solicitada.data.id).single()
    assert.equal(reserva.data?.estado, 'falha')

    const recMac = await db.rpc('zpa_troca_recuperar_anterior', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
      p_mac: nova.mac, p_hi_ok: true, p_hs_ok: true,
    })
    assert.match(codigo(recMac.error), /mac_divergente/)
    const recHi = await db.rpc('zpa_troca_recuperar_anterior', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
      p_mac: anterior.mac, p_hi_ok: false, p_hs_ok: true,
    })
    assert.match(codigo(recHi.error), /hi_invalido/)
    const recHs = await db.rpc('zpa_troca_recuperar_anterior', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
      p_mac: anterior.mac, p_hi_ok: true, p_hs_ok: false,
    })
    assert.match(codigo(recHs.error), /hs_invalido/)
    const recuperada = await db.rpc('zpa_troca_recuperar_anterior', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: solicitada.data.id, p_tentativa_id: tentativa,
      p_mac: anterior.mac, p_hi_ok: true, p_hs_ok: true,
    })
    assert.equal(recuperada.data.estado, 'recuperada')
    const deNovo = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: sessao.id, p_impressora_nova_id: nova.id,
    })
    assert.equal(deNovo.data.estado, 'solicitada')

    const cancelada = await db.rpc('zpa_troca_cancelar', {
      p_empresa_id: empresaId, p_troca_id: deNovo.data.id, p_operador_usuario_id: op, p_estacao_id: null, p_credencial_id: null,
    })
    assert.equal(cancelada.data.estado, 'cancelada')

    const cruzada = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: outra, p_operador_usuario_id: op, p_sessao_id: sessao.id, p_impressora_nova_id: nova.id,
    })
    assert.match(codigo(cruzada.error), /operador_invalido|sessao_inexistente/)

    const terceira = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId, p_operador_usuario_id: op, p_sessao_id: sessao.id, p_impressora_nova_id: nova.id,
    })
    const tentativa2 = randomUUID()
    await db.rpc('zpa_troca_iniciar_conexao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: terceira.data.id, p_tentativa_id: tentativa2,
    })
    await db.rpc('zpa_troca_registrar_identidade', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: terceira.data.id, p_tentativa_id: tentativa2,
      p_mac: nova.mac, p_numero_serie: null, p_hi_ok: true, p_hs_ok: true,
    })

    await db.from('zpa_credenciais').update({ ativa: false }).eq('id', cred)
    const semCred = await db.rpc('zpa_troca_confirmar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: terceira.data.id, p_tentativa_id: tentativa2,
    })
    assert.match(codigo(semCred.error), /credencial_inativa/)
    await db.from('zpa_credenciais').update({ ativa: true, revogada_em: null }).eq('id', cred)

    await db.from('zpa_estacoes').update({ revogada_em: new Date().toISOString() }).eq('id', est)
    const semEst = await db.rpc('zpa_troca_confirmar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: terceira.data.id, p_tentativa_id: tentativa2,
    })
    assert.match(codigo(semEst.error), /estacao_nao_autorizada/)
    await db.from('zpa_estacoes').update({ revogada_em: null }).eq('id', est)

    await db.rpc('zpa_revogar_autorizacao_impressora', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: nova.id, p_revogada_por: op,
    })
    const semAut = await db.rpc('zpa_troca_confirmar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: terceira.data.id, p_tentativa_id: tentativa2,
    })
    assert.match(codigo(semAut.error), /impressora_nao_autorizada/)
    await autorizar(empresaId, est, nova.id, op)

    const confirmada = await db.rpc('zpa_troca_confirmar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: terceira.data.id, p_tentativa_id: tentativa2,
    })
    assert.equal(confirmada.data.estado, 'confirmada')
    const sessaoFinal = await db.from('zpa_sessoes').select('id, impressora_id, estacao_id, operador_usuario_id, identidade_fisica_ok').eq('id', sessao.id).single()
    assert.equal(sessaoFinal.data?.id, sessao.id)
    assert.equal(sessaoFinal.data?.impressora_id, nova.id)
    assert.equal(sessaoFinal.data?.estacao_id, est)
    assert.equal(sessaoFinal.data?.operador_usuario_id, op)
    assert.equal(sessaoFinal.data?.identidade_fisica_ok, false)
    const confirmadaDeNovo = await db.rpc('zpa_troca_confirmar', {
      p_empresa_id: empresaId, p_estacao_id: est, p_credencial_id: cred, p_troca_id: terceira.data.id, p_tentativa_id: tentativa2,
    })
    assert.equal(confirmadaDeNovo.data.idempotente, true)

    const abandonada = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId, p_operador_usuario_id: op2, p_sessao_id: mesaSessao.id, p_impressora_nova_id: anterior.id,
    })
    assert.equal(abandonada.error, null, codigo(abandonada.error))
    await db.rpc('zpa_troca_iniciar_conexao', {
      p_empresa_id: empresaId, p_estacao_id: est2, p_credencial_id: cred2, p_troca_id: abandonada.data.id, p_tentativa_id: randomUUID(),
    })
    await db.from('zpa_sessoes').update({ reserva_ate: new Date(Date.now() - 10_000).toISOString() }).eq('id', mesaSessao.id)
    await db.rpc('zpa_consolidar_sessoes_expiradas', { p_empresa_id: empresaId })
    const mesaAinda = await db.from('zpa_sessoes').select('status').eq('id', mesaSessao.id).single()
    assert.equal(mesaAinda.data?.status, 'ativa')
    const lista = await db.rpc('zpa_listar_trocas_abertas', { p_empresa_id: empresaId })
    assert.equal(lista.data.length >= 1, true)
    const bloqueio = await db.rpc('zpa_solicitar_troca', {
      p_empresa_id: empresaId, p_operador_usuario_id: op2, p_sessao_id: mesaSessao.id, p_impressora_nova_id: anterior.id,
    })
    assert.match(codigo(bloqueio.error), /troca_aberta/)
  })
})
