import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { abrirSessao, codigoErroSessao, encerrarSessao, renovarSessao, sessaoAtual } from '../../src/lib/print-agent/sessions.ts'
import {
  POLITICA_SESSAO_OPERACIONAL,
  decidirRenovacao,
  impressoraOperacional,
  podeOperarImpressao,
  podeTrocarSessao,
  renovarAposConsulta,
  resultadoTrocaFalha,
} from '../../src/app/(app)/cockpit/print-session-actions.ts'

config({ path: '.env.local' })

const DEV_REF = 'vujqukqsfwmoezwyuoum'

function perfil(acoes: string[], extra: Record<string, unknown> = {}) {
  return {
    id: 'op',
    ativo: true,
    empresa_id: 'emp',
    grupos_acesso: { is_admin: false, empresa_id: 'emp', permissoes: { impressao_operacao: acoes } },
    ...extra,
  }
}

describe('interface operacional — unitário', () => {
  it('respeita ações individuais e ignora bypass de role', () => {
    assert.equal(podeOperarImpressao(perfil(['view']), 'view'), true)
    assert.equal(podeOperarImpressao(perfil(['view']), 'create'), false)
    assert.equal(podeOperarImpressao(perfil([]), 'view'), false)
    assert.equal(podeOperarImpressao(perfil(['view'], { role_global: 'superadmin', empresa_id: 'emp' }), 'create'), false)
    assert.equal(podeOperarImpressao(perfil(['delete', 'create'], { role_global: 'admin' }), 'create'), true)
    assert.equal(podeTrocarSessao(perfil(['delete'])), false)
    assert.equal(podeTrocarSessao(perfil(['delete', 'create'])), true)
    assert.equal(podeOperarImpressao({ id: 'op', ativo: true, empresa_id: null, role_global: 'superadmin', grupos_acesso: { is_admin: true } }, 'view'), false)
    assert.equal(podeOperarImpressao(perfil(['view'], { grupos_acesso: { is_admin: false, empresa_id: 'outra', permissoes: { impressao_operacao: ['view'] } } }), 'view'), false)
  })

  it('grupo administrador da própria empresa opera sem ser o único caminho', () => {
    const admin = perfil([], { grupos_acesso: { is_admin: true, empresa_id: 'emp', permissoes: {} } })
    assert.equal(podeOperarImpressao(admin, 'delete'), true)
  })

  it('centraliza renovação e não renova aba oculta, inatividade ou sessão expirada', () => {
    assert.equal(POLITICA_SESSAO_OPERACIONAL.validadeSegundos, 120)
    assert.equal(POLITICA_SESSAO_OPERACIONAL.renovacaoMs, 40_000)
    assert.equal(POLITICA_SESSAO_OPERACIONAL.inatividadeMs, 15 * 60 * 1000)
    const base = { autenticado: true, podeRenovar: true, sessaoAtiva: true, inatividadeMs: 15 * 60 * 1000, agora: 100_000, ultimaAtividade: 90_000 }
    assert.equal(decidirRenovacao({ ...base, abaVisivel: false }), 'aba_oculta')
    assert.equal(decidirRenovacao({ ...base, abaVisivel: true, ultimaAtividade: base.agora - base.inatividadeMs - 1 }), 'inativa')
    assert.equal(decidirRenovacao({ ...base, abaVisivel: true }), 'renovar')
    assert.equal(renovarAposConsulta('expirada'), false)
    assert.equal(renovarAposConsulta('ativa'), true)
    const falha = resultadoTrocaFalha()
    assert.equal(falha.ok, false)
    if (!falha.ok) {
      assert.equal(falha.sessaoAnteriorEncerrada, false)
      assert.equal(falha.sessaoAtiva, true)
      assert.match(falha.mensagem, /sessão anterior permanece ativa/)
    }
  })

  it('não oferece portátil reservada nem impressora bloqueada e não marca impressão disponível no cabeçalho', () => {
    assert.equal(impressoraOperacional({ ativo: true, bloqueada: false, classe: 'portatil', reservadaPorOutro: true }), false)
    assert.equal(impressoraOperacional({ ativo: true, bloqueada: true, classe: 'mesa', reservadaPorOutro: false }), false)
    assert.equal(impressoraOperacional({ ativo: true, bloqueada: false, classe: 'mesa', reservadaPorOutro: true }), false)
    const shell = readFileSync('src/app/(app)/cockpit/CockpitShell.tsx', 'utf8')
    const ajuda = shell.indexOf('<CockpitHelpButton')
    const indicador = shell.indexOf('<PrintSessionIndicator')
    assert.ok(indicador > 0 && ajuda > indicador)
    assert.match(shell, /Encerrar Sessão/)
    const ui = readFileSync('src/components/print-agent/PrintSessionIndicator.tsx', 'utf8')
    assert.match(ui, /Impressão ainda indisponível/)
    assert.match(ui, /Identidade física ainda não verificada/)
    assert.doesNotMatch(ui, /impressora conectada|impressão disponível/i)
  })
})

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url.includes(DEV_REF) || !key) throw new Error('testes B04.4-B.2 exigem o Supabase DEV')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

describe('interface operacional — RPC no DEV', () => {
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
    const { data, error } = await db.from('empresas').insert({ nome: `ZPA-B044B2-${randomUUID()}`, ativo: true }).select('id').single()
    if (error || !data) throw error
    empresas.push(data.id)
    return data.id as string
  }

  async function operador(empresaId: string) {
    const email = `zpa-b044b2-${randomUUID()}@example.test`
    const criado = await db.auth.admin.createUser({ email, password: `Pw-${randomUUID()}`, email_confirm: true })
    if (criado.error || !criado.data.user) throw criado.error
    authUsers.push(criado.data.user.id)
    const { error } = await db.from('usuarios').insert({
      id: criado.data.user.id,
      auth_user_id: criado.data.user.id,
      empresa_id: empresaId,
      nome_completo: 'Operador B044B2',
      email,
      role_global: 'operador',
      ativo: true,
      is_superuser: false,
    })
    if (error) throw error
    return { id: criado.data.user.id, empresa_id: empresaId, ativo: true as const }
  }

  async function estacao(empresaId: string) {
    const { data, error } = await db.rpc('zpa_cadastrar_estacao', {
      p_empresa_id: empresaId,
      p_nome: 'Estacao B044B2',
      p_plataforma: 'windows',
      p_ativo: true,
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

  function mac() {
    return randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase().match(/.{2}/g)!.join(':')
  }

  async function impressora(empresaId: string, classe: 'portatil' | 'mesa') {
    const { data, error } = await db.rpc('zpa_cadastrar_impressora', {
      p_empresa_id: empresaId,
      p_nome: 'Imp B044B2',
      p_modelo: 'QLn420',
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

  it('recupera a mesma sessão, renova, impede segunda sessão e encerra', async () => {
    const empresaId = await empresa()
    const op = await operador(empresaId)
    const est = await estacao(empresaId)
    await credencial(empresaId, est)
    const imp = await impressora(empresaId, 'portatil')
    const vinculo = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est, p_impressora_id: imp, p_autorizada_por: op.id,
    })
    if (vinculo.error) throw vinculo.error
    const aberta = await abrirSessao(db, op, est, imp)
    assert.equal(aberta.identidade_fisica_ok, false)
    assert.equal(aberta.apta_impressao_fisica, false)
    const lida = await sessaoAtual(db, op)
    assert.equal(lida?.id, aberta.id)
    const renovada = await renovarSessao(db, op, aberta.id)
    assert.equal(renovada.id, aberta.id)
    await assert.rejects(
      () => abrirSessao(db, op, est, imp),
      (erro: unknown) => codigoErroSessao(erro as { message?: string }) === 'sessao_operador_conflito',
    )
    const encerrada = await encerrarSessao(db, op, aberta.id, 'operador')
    assert.equal(encerrada.status, 'encerrada')
    assert.equal(await sessaoAtual(db, op), null)
  })

  it('recusa estação sem credencial, portátil de outro operador e empresa cruzada', async () => {
    const empresaId = await empresa()
    const outra = await empresa()
    const op = await operador(empresaId)
    const outro = await operador(empresaId)
    const semCredencial = await estacao(empresaId)
    const comCredencial = await estacao(empresaId)
    await credencial(empresaId, comCredencial)
    const imp = await impressora(empresaId, 'portatil')
    const est2 = await estacao(empresaId)
    await credencial(empresaId, est2)
    const naEstacao = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: comCredencial, p_impressora_id: imp, p_autorizada_por: op.id,
    })
    if (naEstacao.error) throw naEstacao.error
    const naOutra = await db.rpc('zpa_autorizar_impressora_estacao', {
      p_empresa_id: empresaId, p_estacao_id: est2, p_impressora_id: imp, p_autorizada_por: op.id,
    })
    if (naOutra.error) throw naOutra.error
    await assert.rejects(
      () => abrirSessao(db, op, semCredencial, imp),
      (erro: unknown) => codigoErroSessao(erro as { message?: string }) === 'credencial_inativa',
    )
    await abrirSessao(db, op, comCredencial, imp)
    await assert.rejects(
      () => abrirSessao(db, outro, est2, imp),
      (erro: unknown) => codigoErroSessao(erro as { message?: string }) === 'impressora_ocupada',
    )
    const estOutra = await estacao(outra)
    await credencial(outra, estOutra)
    const impOutra = await impressora(outra, 'mesa')
    await assert.rejects(
      () => abrirSessao(db, op, estOutra, impOutra),
      (erro: unknown) => {
        const codigo = codigoErroSessao(erro as { message?: string })
        return codigo === 'estacao_inexistente' || codigo === 'impressora_inexistente'
      },
    )
  })
})
