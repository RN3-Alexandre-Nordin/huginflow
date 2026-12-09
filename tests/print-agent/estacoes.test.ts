import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { filterNavItems } from '../../src/app/(app)/cockpit/cockpit-nav.ts'
import { authenticatePrintAgent } from '../../src/lib/print-agent/authenticate.ts'
import {
  CODIGO_LISTA_COLUNAS,
  CREDENCIAL_LISTA_COLUNAS,
  ESTACAO_LISTA_COLUNAS,
  podeAdministrarEstacoes,
  rotuloConectividade,
  situacaoAtivacao,
} from '../../src/lib/print-agent/admin-auth.ts'
import { generateCredentialSecret, hashCredentialSecret } from '../../src/lib/print-agent/crypto.ts'
import { Printer } from 'lucide-react'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B04 exigem o Supabase DEV')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('cadastro de estações', () => {
  const db = adminClient()
  const empresas: string[] = []
  const estacoes: string[] = []
  const locais: string[] = []

  after(async () => {
    if (estacoes.length) {
      await db.from('zpa_codigos_ativacao').delete().in('estacao_id', estacoes)
      await db.from('zpa_credenciais').delete().in('estacao_id', estacoes)
      await db.from('zpa_estacoes').delete().in('id', estacoes)
    }
    if (locais.length) await db.from('cad_locais_estoque').delete().in('id', locais)
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
  })

  async function empresa() {
    const { data, error } = await db
      .from('empresas')
      .insert({ nome: `ZPA-B041-${randomUUID()}`, ativo: true })
      .select('id')
      .single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function local(empresaId: string) {
    const { data, error } = await db
      .from('cad_locais_estoque')
      .insert({
        empresa_id: empresaId,
        codigo: `L${randomUUID().slice(0, 8)}`,
        nome: 'Local B041',
        tipo: 'almoxarifado',
        eh_principal: false,
        ativo: true,
        temporario: false,
      })
      .select('id')
      .single()
    if (error || !data) throw error
    locais.push(data.id)
    return data.id as string
  }

  async function cadastrar(
    empresaId: string,
    nome: string,
    plataforma = 'windows',
    localId: string | null = null,
    ativo = true,
  ) {
    const { data, error } = await db.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId,
      p_nome: nome,
      p_plataforma: plataforma,
      p_local_estoque_id: localId,
      p_ativo: ativo,
      p_criada_por: null,
    })
    if (error || !data?.id) throw error ?? new Error('cadastro')
    estacoes.push(data.id)
    return data as { id: string; codigo: string; ativo: boolean }
  }

  it('restringe o acesso ao administrador da empresa', () => {
    const empresaId = randomUUID()
    const admin = {
      id: randomUUID(),
      ativo: true,
      empresa_id: empresaId,
      role_global: 'user',
      grupos_acesso: [{ is_admin: true, empresa_id: empresaId }],
    }
    const comum = {
      id: randomUUID(),
      ativo: true,
      empresa_id: empresaId,
      role_global: 'user',
      grupos_acesso: [{ is_admin: false, empresa_id: empresaId, permissoes: { estoque: { edit: true } } }],
    }
    const roleAdmin = { ...comum, role_global: 'admin' }
    assert.equal(podeAdministrarEstacoes(admin), true)
    assert.equal(podeAdministrarEstacoes(comum), false)
    assert.equal(podeAdministrarEstacoes(roleAdmin), false)
    assert.equal(podeAdministrarEstacoes({ ...admin, ativo: false }), false)
    const cards = filterNavItems(
      [{ name: 'Gestão de impressão', href: '/cockpit/configuracoes/impressao/estacoes', icon: Printer, empresaAdminOnly: true }],
      true,
      true,
      { estoque: true },
    )
    assert.equal(cards.length, 0)
    const visivel = filterNavItems(
      [{ name: 'Gestão de impressão', href: '/cockpit/configuracoes/impressao/estacoes', icon: Printer, empresaAdminOnly: true }],
      false,
      false,
      {},
      null,
      { empresaGrupoAdmin: true },
    )
    assert.equal(visivel.length, 1)
  })

  it('cria o cadastro numa transação e numera EST com concorrência', async () => {
    const empresaId = await empresa()
    const localId = await local(empresaId)
    const outra = await empresa()
    const localAlheio = await local(outra)
    const rejeitado = await db.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'Com local alheio',
      p_plataforma: 'windows',
      p_local_estoque_id: localAlheio,
      p_ativo: true,
      p_criada_por: null,
    })
    assert.match(rejeitado.error?.message ?? '', /local_estoque_outra_empresa/)
    const vazio = await db.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId,
      p_nome: '   ',
      p_plataforma: 'windows',
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    assert.match(vazio.error?.message ?? '', /nome_obrigatorio/)

    const criadas = await Promise.all(
      [1, 2, 3, 4].map((n) => cadastrar(empresaId, `Conc ${n}`, 'android', n === 1 ? localId : null)),
    )
    const codigos = criadas.map((row) => row.codigo).sort()
    assert.deepEqual(codigos, ['EST-0001', 'EST-0002', 'EST-0003', 'EST-0004'])
    const { count } = await db.from('zpa_estacoes').select('id', { count: 'exact', head: true }).eq('empresa_id', empresaId)
    assert.equal(count, 4)
    const legado = await db.rpc('zpa_criar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'Legado',
      p_plataforma: 'windows',
    })
    assert.equal(legado.error, null)
    estacoes.push(legado.data.id)
    assert.equal(legado.data.codigo, 'EST-0005')
  })

  it('inativa sem revogar, bloqueia plataforma com credencial e não autentica inativa', async () => {
    process.env.ZPA_HMAC_SECRET = process.env.ZPA_HMAC_SECRET || Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')
    const empresaId = await empresa()
    const station = await cadastrar(empresaId, 'Operacional')
    const secret = generateCredentialSecret()
    const credencialId = randomUUID()
    const { error: credError } = await db.from('zpa_credenciais').insert({
      id: credencialId,
      empresa_id: empresaId,
      estacao_id: station.id,
      secret_hash: hashCredentialSecret(secret),
      ativa: true,
    })
    assert.equal(credError, null)

    const bloqueio = await db.rpc('zpa_atualizar_cadastro_estacao', {
      p_empresa_id: empresaId,
      p_estacao_id: station.id,
      p_nome: 'Operacional',
      p_plataforma: 'android',
      p_local_estoque_id: null,
      p_ativo: true,
    })
    assert.match(bloqueio.error?.message ?? '', /plataforma_com_credencial_ativa/)

    const inativa = await db.rpc('zpa_atualizar_cadastro_estacao', {
      p_empresa_id: empresaId,
      p_estacao_id: station.id,
      p_nome: 'Operacional inativa',
      p_plataforma: 'windows',
      p_local_estoque_id: null,
      p_ativo: false,
    })
    assert.equal(inativa.error, null)
    assert.equal(inativa.data.ativo, false)
    assert.equal(inativa.data.revogada_em, null)
    assert.equal(JSON.stringify(inativa.data).includes('hash'), false)
    const { data: credencial } = await db
      .from('zpa_credenciais')
      .select('ativa, revogada_em')
      .eq('id', credencialId)
      .single()
    assert.equal(credencial?.ativa, true)
    assert.equal(credencial?.revogada_em, null)

    const auth = await authenticatePrintAgent(new Request('http://local/api/v1/print-agent/poll', {
      headers: {
        authorization: `Bearer ${credencialId}.${secret}`,
        'x-agent-protocol': 'v1',
      },
    }))
    assert.deepEqual(auth, { ok: false, status: 403, error: 'station_inactive' })

    const outra = await empresa()
    const alheia = await db.rpc('zpa_atualizar_cadastro_estacao', {
      p_empresa_id: outra,
      p_estacao_id: station.id,
      p_nome: 'Invasão',
      p_plataforma: 'windows',
      p_local_estoque_id: null,
      p_ativo: true,
    })
    assert.match(alheia.error?.message ?? '', /estacao_inexistente/)
    const { count } = await db.from('zpa_estacoes').select('id', { count: 'exact', head: true }).eq('id', station.id)
    assert.equal(count, 1)
  })

  it('descreve ativação e conectividade sem online e sem segredo', () => {
    const agora = new Date('2026-12-07T12:00:00Z')
    assert.equal(situacaoAtivacao({ revogadaEm: null, credencialAtiva: true, codigoAberto: null }).codigo, 'ativada')
    assert.equal(situacaoAtivacao({
      revogadaEm: null,
      credencialAtiva: false,
      codigoAberto: { expira_em: '2026-12-07T12:10:00Z', usado_em: null, revogado_em: null },
      agora,
    }).codigo, 'codigo_vigente')
    assert.equal(situacaoAtivacao({
      revogadaEm: null,
      credencialAtiva: false,
      codigoAberto: { expira_em: '2026-12-07T11:00:00Z', usado_em: null, revogado_em: null },
      agora,
    }).codigo, 'codigo_expirado')
    assert.equal(situacaoAtivacao({
      revogadaEm: null,
      credencialAtiva: false,
      codigoAberto: { expira_em: '2026-12-07T12:10:00Z', usado_em: '2026-12-07T11:00:00Z', revogado_em: null },
      agora,
    }).codigo, 'nao_ativada')
    assert.equal(rotuloConectividade(null), 'Sem comunicação')
    assert.equal(rotuloConectividade('2026-12-07T11:00:00Z'), 'Não monitorada')
    assert.equal(rotuloConectividade('2026-12-07T11:00:00Z').toLowerCase().includes('online'), false)
    for (const colunas of [ESTACAO_LISTA_COLUNAS, CREDENCIAL_LISTA_COLUNAS, CODIGO_LISTA_COLUNAS]) {
      assert.equal(colunas.includes('hash'), false)
      assert.equal(colunas.includes('secret'), false)
    }
  })

  it('nega execução ao papel anon', async () => {
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    assert.equal(anonKey.length > 20, true)
    const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const empresaId = await empresa()
    const { error } = await anon.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'Anon',
      p_plataforma: 'windows',
    })
    assert.ok(error)
  })
})
