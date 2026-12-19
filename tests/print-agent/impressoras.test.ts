import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { podeAdministrarEstacoes } from '../../src/lib/print-agent/admin-auth.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B04.2 exigem o Supabase DEV')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('cadastro de impressoras', () => {
  const db = adminClient()
  const empresas: string[] = []
  const impressoras: string[] = []
  const locais: string[] = []

  after(async () => {
    if (impressoras.length) await db.from('zpa_impressoras').delete().in('id', impressoras)
    if (locais.length) await db.from('cad_locais_estoque').delete().in('id', locais)
    if (empresas.length) await db.from('empresas').delete().in('id', empresas)
  })

  async function empresa() {
    const { data, error } = await db
      .from('empresas')
      .insert({ nome: `ZPA-B042-${randomUUID()}`, ativo: true })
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
        nome: 'Local B042',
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
    mac: string | null,
    extras: { modelo?: string; classe?: string; conexao?: string; serie?: string | null; localId?: string | null } = {},
  ) {
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: nome,
      p_modelo: extras.modelo ?? 'QLn420',
      p_classe: extras.classe ?? 'portatil',
      p_conexao: extras.conexao ?? 'bluetooth',
      p_mac_bluetooth: mac,
      p_numero_serie: extras.serie ?? null,
      p_local_estoque_id: extras.localId ?? null,
      p_ativo: true,
      p_criada_por: null,
    })
    if (error || !data?.id) throw error ?? new Error('cadastro')
    impressoras.push(data.id)
    return data as { id: string; codigo: string; mac_bluetooth: string | null }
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
    assert.equal(podeAdministrarEstacoes(admin), true)
    assert.equal(podeAdministrarEstacoes(comum), false)
    assert.equal(podeAdministrarEstacoes({ ...comum, role_global: 'admin' }), false)
    const actions = readFileSync('src/app/(app)/cockpit/configuracoes/impressao/impressoras/actions.ts', 'utf8')
    const pagina = readFileSync('src/app/(app)/cockpit/configuracoes/impressao/impressoras/page.tsx', 'utf8')
    assert.match(actions, /podeAdministrarEstacoes/)
    assert.equal(actions.includes('.delete('), false)
    assert.equal(actions.includes('empresa_id') && actions.includes('formData.get(\'empresa'), false)
    assert.match(pagina, /Não monitorada/)
    assert.equal(/\b(Conectada|Disponível|Em uso)\b/.test(pagina), false)
    const form = readFileSync('src/app/(app)/cockpit/configuracoes/impressao/impressoras/ImpressoraForm.tsx', 'utf8')
    assert.match(form, /não estão homologados/)
    assert.equal(form.includes('ZT230'), false)
    const sql = readFileSync('supabase/migrations/20261208142736_zpa_impressoras_cadastro.sql', 'utf8')
    assert.equal(sql.includes('estacao_id'), false)
    assert.equal(sql.includes('operador_usuario_id'), false)
    assert.match(sql, /B04\.4\/B05/)
  })

  it('aceita o mesmo modelo com MACs diferentes e rejeita MAC repetido, inválido ou ausente', async () => {
    const empresaId = await empresa()
    const a = await cadastrar(empresaId, 'A', 'aa-bb-cc-dd-ee-01')
    const b = await cadastrar(empresaId, 'B', 'AABBCCDDEE02')
    assert.equal(a.mac_bluetooth, 'AA:BB:CC:DD:EE:01')
    assert.equal(b.mac_bluetooth, 'AA:BB:CC:DD:EE:02')
    assert.equal(a.codigo, 'IMP-0001')
    const duplicado = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'C',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: 'AA:BB:CC:DD:EE:01',
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    assert.match(duplicado.error?.message ?? '', /mac_duplicado/)
    const invalido = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'D',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: 'AA:BB:CC:DD:EE',
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    assert.match(invalido.error?.message ?? '', /mac_invalido/)
    const semMac = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'E',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: '  ',
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    assert.match(semMac.error?.message ?? '', /mac_obrigatorio/)
    const { count } = await db.from('zpa_impressoras').select('id', { count: 'exact', head: true }).eq('empresa_id', empresaId)
    assert.equal(count, 2)
  })

  it('isola empresas, série, local e códigos concorrentes, e inativa sem apagar', async () => {
    const empresaId = await empresa()
    const outra = await empresa()
    const localId = await local(empresaId)
    const localAlheio = await local(outra)
    const alheio = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'Local alheio',
      p_modelo: 'QLn420',
      p_classe: 'mesa',
      p_conexao: 'usb',
      p_mac_bluetooth: null,
      p_numero_serie: null,
      p_local_estoque_id: localAlheio,
      p_ativo: true,
      p_criada_por: null,
    })
    assert.match(alheio.error?.message ?? '', /local_estoque_outra_empresa/)

    const primeira = await cadastrar(empresaId, 'Série', 'AA:BB:CC:DD:EE:10', { serie: 'SN-1', localId })
    const serie = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'Série 2',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: 'AA:BB:CC:DD:EE:11',
      p_numero_serie: 'SN-1',
      p_local_estoque_id: null,
      p_ativo: true,
      p_criada_por: null,
    })
    assert.match(serie.error?.message ?? '', /serie_duplicada/)
    const outraEmpresa = await cadastrar(outra, 'Série alheia', 'AA:BB:CC:DD:EE:10', { serie: 'SN-1' })
    assert.equal(outraEmpresa.codigo, 'IMP-0001')

    const criadas = await Promise.all(
      [21, 22, 23, 24].map((n) => cadastrar(empresaId, `Conc ${n}`, `AA:BB:CC:DD:EE:${n}`)),
    )
    const codigos = criadas.map((row) => row.codigo).sort()
    assert.deepEqual(codigos, ['IMP-0002', 'IMP-0003', 'IMP-0004', 'IMP-0005'])

    const atualizada = await db.rpc('zpa_atualizar_cadastro_impressora', {
      p_empresa_id: empresaId,
      p_impressora_id: primeira.id,
      p_nome: 'Série inativa',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: 'AA-BB-CC-DD-EE-12',
      p_numero_serie: 'SN-1',
      p_local_estoque_id: localId,
      p_ativo: false,
      p_atualizada_por: null,
    })
    assert.equal(atualizada.error, null)
    assert.equal(atualizada.data.ativo, false)
    assert.equal(atualizada.data.mac_bluetooth, 'AA:BB:CC:DD:EE:12')
    assert.equal(atualizada.data.id, primeira.id)
    const { data: gravada } = await db
      .from('zpa_impressoras')
      .select('id, ativo, mac_alterado_em, firmware, bloqueio_envio_em')
      .eq('id', primeira.id)
      .eq('empresa_id', empresaId)
      .single()
    assert.equal(gravada?.ativo, false)
    assert.ok(gravada?.mac_alterado_em)
    assert.equal(gravada?.firmware, null)
    assert.equal(gravada?.bloqueio_envio_em, null)

    const cruzada = await db.rpc('zpa_atualizar_cadastro_impressora', {
      p_empresa_id: outra,
      p_impressora_id: primeira.id,
      p_nome: 'Invasão',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: 'AA:BB:CC:DD:EE:99',
      p_numero_serie: null,
      p_local_estoque_id: null,
      p_ativo: true,
      p_atualizada_por: null,
    })
    assert.match(cruzada.error?.message ?? '', /impressora_inexistente/)
    const { count } = await db.from('zpa_impressoras').select('id', { count: 'exact', head: true }).eq('id', primeira.id)
    assert.equal(count, 1)
  })

  it('nega execução ao papel anon', async () => {
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const empresaId = await empresa()
    const { error } = await anon.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'Anon',
      p_modelo: 'QLn420',
      p_classe: 'portatil',
      p_conexao: 'bluetooth',
      p_mac_bluetooth: 'AA:BB:CC:DD:EE:77',
    })
    assert.ok(error)
  })
})
