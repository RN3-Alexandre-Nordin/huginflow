import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  autorizarImpressoraNaEstacao,
  consultarImpressorasDaEstacao,
  montarLinhas,
  revogarImpressoraNaEstacao,
} from '../../src/lib/print-agent/autorizacao-estacao.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B05.4-B.1 exigem o Supabase DEV')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('interface de autorizacao por estacao', () => {
  const db = adminClient()
  const empresas: string[] = []
  const authUsers: string[] = []
  let parReal: { id: string; ativa: boolean; updated_at: string } | null = null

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
    if (parReal) {
      const deNovo = await db
        .from('zpa_estacao_impressoras')
        .select('ativa, updated_at')
        .eq('id', parReal.id)
        .single()
      assert.equal(deNovo.data?.ativa, parReal.ativa)
      assert.equal(deNovo.data?.updated_at, parReal.updated_at)
    }
  })

  async function empresa() {
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B054B1-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-b054b1-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Admin B054B1',
      email,
      role_global: 'operador',
      ativo: true,
      is_superuser: false,
    })
    if (error) throw error
    return criado.data.user.id
  }

  async function estacao(empresaId: string, nome: string) {
    const { data, error } = await db.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId,
      p_nome: nome,
      p_plataforma: 'windows',
      p_ativo: true,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  function mac() {
    return randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase().match(/.{2}/g)!.join(':')
  }

  async function impressora(empresaId: string, nome: string, ativo = true) {
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: nome,
      p_modelo: 'ZD421',
      p_classe: 'mesa',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: mac(),
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: ativo,
      p_criada_por: null,
    })
    if (error || !data?.id) throw error
    return data.id as string
  }

  it('lista só a empresa, autoriza, reutiliza o vínculo e preserva credencial e sessão', async () => {
    const marcador = await db
      .from('zpa_estacoes')
      .select('id, empresa_id')
      .eq('codigo', 'EST-0001')
      .maybeSingle()
    if (marcador.data?.id) {
      const imp = await db
        .from('zpa_impressoras')
        .select('id')
        .eq('empresa_id', marcador.data.empresa_id)
        .eq('codigo', 'IMP-0001')
        .maybeSingle()
      if (imp.data?.id) {
        const vinculo = await db
          .from('zpa_estacao_impressoras')
          .select('id, ativa, updated_at')
          .eq('empresa_id', marcador.data.empresa_id)
          .eq('estacao_id', marcador.data.id)
          .eq('impressora_id', imp.data.id)
          .maybeSingle()
        if (vinculo.data) parReal = vinculo.data
      }
    }

    const empresaId = await empresa()
    const outra = await empresa()
    const ator = await operador(empresaId)
    const est1 = await estacao(empresaId, 'Estacao isolada 1')
    const est2 = await estacao(empresaId, 'Estacao isolada 2')
    const imp1 = await impressora(empresaId, 'Imp isolada 1')
    const imp2 = await impressora(empresaId, 'Imp isolada 2')
    const inativa = await impressora(empresaId, 'Imp isolada inativa', false)
    const alheia = await impressora(outra, 'Imp outra empresa')
    const hash = `hash-${randomUUID()}`
    const credencial = await db.from('zpa_credenciais').insert({
      empresa_id: empresaId,
      estacao_id: est1,
      secret_hash: hash,
      ativa: true,
    }).select('id')
    assert.equal(credencial.error, null)

    const lista = await consultarImpressorasDaEstacao(db, empresaId, est1)
    assert.equal(lista.some((item) => item.id === alheia), false)
    assert.equal(lista.filter((item) => item.autorizacao === 'autorizada').length, 0)
    assert.equal(lista.find((item) => item.id === inativa)?.cadastral, 'inativa')

    await autorizarImpressoraNaEstacao(db, { empresaId, usuarioId: ator, estacaoId: est1, impressoraId: imp1 })
    await autorizarImpressoraNaEstacao(db, { empresaId, usuarioId: ator, estacaoId: est1, impressoraId: imp2 })
    await autorizarImpressoraNaEstacao(db, { empresaId, usuarioId: ator, estacaoId: est2, impressoraId: imp1 })

    const apos = await consultarImpressorasDaEstacao(db, empresaId, est1)
    assert.equal(apos.find((item) => item.id === imp1)?.autorizacao, 'autorizada')
    assert.equal(apos.find((item) => item.id === imp2)?.autorizacao, 'autorizada')
    const naOutra = await consultarImpressorasDaEstacao(db, empresaId, est2)
    assert.equal(naOutra.find((item) => item.id === imp1)?.autorizacao, 'autorizada')
    assert.equal(naOutra.find((item) => item.id === imp2)?.autorizacao, 'nao_autorizada')

    const duplicada = await autorizarImpressoraNaEstacao(db, {
      empresaId, usuarioId: ator, estacaoId: est1, impressoraId: imp1,
    }).then(() => null, (err: Error) => err.message)
    assert.match(duplicada ?? '', /autorizacao_duplicada/)

    const inativaErro = await autorizarImpressoraNaEstacao(db, {
      empresaId, usuarioId: ator, estacaoId: est1, impressoraId: inativa,
    }).then(() => null, (err: Error) => err.message)
    assert.match(inativaErro ?? '', /impressora_inativa/)

    const cruzada = await autorizarImpressoraNaEstacao(db, {
      empresaId, usuarioId: ator, estacaoId: est1, impressoraId: alheia,
    }).then(() => null, (err: Error) => err.message)
    assert.match(cruzada ?? '', /impressora_inexistente/)

    const { data: vinculo } = await db
      .from('zpa_estacao_impressoras')
      .select('id')
      .eq('empresa_id', empresaId)
      .eq('estacao_id', est1)
      .eq('impressora_id', imp1)
      .single()

    await db.rpc('zpa_abrir_sessao', {
      p_empresa_id: empresaId,
      p_operador_usuario_id: ator,
      p_estacao_id: est1,
      p_impressora_id: imp1,
    })
    const comSessao = await consultarImpressorasDaEstacao(db, empresaId, est1)
    const linha = comSessao.find((item) => item.id === imp1)
    assert.equal(linha?.sessaoAtiva, true)
    assert.equal(linha?.reservaVigente, true)

    await revogarImpressoraNaEstacao(db, { empresaId, usuarioId: ator, estacaoId: est1, impressoraId: imp1 })
    const { data: sessao } = await db.from('zpa_sessoes').select('status').eq('empresa_id', empresaId).eq('impressora_id', imp1).eq('status', 'ativa').maybeSingle()
    assert.equal(sessao?.status, 'ativa')
    const { count } = await db.from('zpa_estacao_impressoras').select('id', { count: 'exact', head: true }).eq('id', vinculo!.id)
    assert.equal(count, 1)
    const { data: revogada } = await db.from('zpa_estacao_impressoras').select('ativa').eq('id', vinculo!.id).single()
    assert.equal(revogada?.ativa, false)

    await autorizarImpressoraNaEstacao(db, { empresaId, usuarioId: ator, estacaoId: est1, impressoraId: imp1 })
    const { data: reusada } = await db.from('zpa_estacao_impressoras').select('id, ativa').eq('empresa_id', empresaId).eq('estacao_id', est1).eq('impressora_id', imp1).single()
    assert.equal(reusada?.id, vinculo!.id)
    assert.equal(reusada?.ativa, true)

    const { data: credencialDepois } = await db.from('zpa_credenciais').select('secret_hash, ativa').eq('id', credencial.data![0].id).single()
    assert.equal(credencialDepois?.secret_hash, hash)
    assert.equal(credencialDepois?.ativa, true)
  })

  it('recusa perfil sem administração da empresa', async () => {
    const { podeAdministrarEstacoes } = await import('../../src/lib/print-agent/admin-auth.ts')
    assert.equal(podeAdministrarEstacoes({ id: 'u', empresa_id: 'e', ativo: true, grupos_acesso: { is_admin: false, empresa_id: 'e' } }), false)
    assert.equal(podeAdministrarEstacoes(null), false)
    assert.equal(podeAdministrarEstacoes({ id: 'u', empresa_id: 'e', ativo: true, grupos_acesso: { is_admin: true, empresa_id: 'e' } }), true)
  })

  it('marca sessão ativa com reserva vencida sem chamar de reserva vigente', () => {
    const linhas = montarLinhas(
      [{
        id: 'imp', codigo: 'IMP-X', nome: 'X', fabricante: null, modelo: null,
        classe: 'mesa', conexao: 'usb', mac_bluetooth: null, ativo: true,
      }],
      [{ impressora_id: 'imp', ativa: true }],
      [{ impressora_id: 'imp', status: 'ativa', reserva_ate: '2000-01-01T00:00:00.000Z' }],
      new Date('2026-01-01T00:00:00.000Z'),
    )
    assert.equal(linhas[0].sessaoAtiva, true)
    assert.equal(linhas[0].reservaVigente, false)
  })
})
