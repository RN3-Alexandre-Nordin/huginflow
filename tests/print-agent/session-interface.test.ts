import { config } from 'dotenv'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { abrirSessao, codigoErroSessao, encerrarSessao, renovarSessao, sessaoAtual, sessaoDe } from '../../src/lib/print-agent/sessions.ts'
import { HEARTBEAT_ONLINE_MS } from '../../src/lib/print-agent/heartbeat.ts'
import {
  POLITICA_SESSAO_OPERACIONAL,
  aplicarAtividade,
  decidirRenovacao,
  deveEncerrarPorInatividade,
  encerramentoOperacionalIdempotente,
  eventoReiniciaInatividade,
  minutosInatividadeOperador,
  politicaSessaoEmpresa,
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
    assert.equal(POLITICA_SESSAO_OPERACIONAL.inatividadeMs, 120 * 60 * 1000)
    assert.equal(minutosInatividadeOperador(null), 120)
    assert.equal(minutosInatividadeOperador(undefined), 120)
    assert.equal(minutosInatividadeOperador(14), 120)
    assert.equal(minutosInatividadeOperador(481), 120)
    assert.equal(minutosInatividadeOperador(15), 15)
    assert.equal(minutosInatividadeOperador(60), 60)
    assert.equal(minutosInatividadeOperador(120), 120)
    assert.equal(minutosInatividadeOperador(480), 480)
    assert.equal(politicaSessaoEmpresa(15).inatividadeMs, 15 * 60 * 1000)
    assert.equal(politicaSessaoEmpresa(15).validadeSegundos, 120)
    assert.equal(politicaSessaoEmpresa(15).renovacaoMs, 40_000)
    const base = { autenticado: true, podeRenovar: true, sessaoAtiva: true, inatividadeMs: 15 * 60 * 1000, agora: 100_000, ultimaAtividade: 90_000 }
    assert.equal(decidirRenovacao({ ...base, abaVisivel: false }), 'aba_oculta')
    assert.equal(decidirRenovacao({ ...base, abaVisivel: true, ultimaAtividade: base.agora - base.inatividadeMs }), 'inativa')
    assert.equal(decidirRenovacao({ ...base, abaVisivel: true, ultimaAtividade: base.agora - base.inatividadeMs - 1 }), 'inativa')
    assert.equal(decidirRenovacao({ ...base, abaVisivel: true }), 'renovar')
    const duasHoras = 120 * 60 * 1000
    assert.equal(deveEncerrarPorInatividade({ agora: 1_000, ultimaAtividade: 1_000, inatividadeMs: duasHoras }), false)
    assert.equal(deveEncerrarPorInatividade({ agora: 1_000 + duasHoras - 1, ultimaAtividade: 1_000, inatividadeMs: duasHoras }), false)
    assert.equal(deveEncerrarPorInatividade({ agora: 1_000 + duasHoras, ultimaAtividade: 1_000, inatividadeMs: duasHoras }), true)
    assert.equal(aplicarAtividade(1_000, 'pointerdown', 5_000), 5_000)
    assert.equal(aplicarAtividade(1_000, 'keydown', 5_000), 5_000)
    assert.equal(aplicarAtividade(1_000, 'heartbeat', 9_000), 1_000)
    assert.equal(aplicarAtividade(1_000, 'polling', 9_000), 1_000)
    assert.equal(aplicarAtividade(1_000, 'lease', 9_000), 1_000)
    assert.equal(eventoReiniciaInatividade('pointerdown'), true)
    assert.equal(eventoReiniciaInatividade('keydown'), true)
    assert.equal(eventoReiniciaInatividade('heartbeat'), false)
    assert.equal(encerramentoOperacionalIdempotente(null), false)
    assert.equal(encerramentoOperacionalIdempotente('sessao_inexistente'), true)
    assert.equal(encerramentoOperacionalIdempotente('sessao_nao_encerravel'), true)
    assert.equal(encerramentoOperacionalIdempotente('sessao_expirada'), true)
    assert.equal(encerramentoOperacionalIdempotente('troca_aberta'), false)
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

  it('lê sessão com identidade física já validada e não a marca apta para impressão', () => {
    const validada = sessaoDe({
      id: 's',
      empresa_id: 'emp',
      estacao_id: 'e',
      impressora_id: 'i',
      impressora_classe: 'portatil',
      operador_usuario_id: 'op',
      status: 'ativa',
      reserva_ate: '',
      iniciada_em: '',
      renovada_em: '',
      encerrada_em: null,
      encerrada_motivo: null,
      identidade_fisica_ok: true,
      apta_impressao_fisica: true,
    })
    assert.equal(validada.identidade_fisica_ok, true)
    assert.equal(validada.apta_impressao_fisica, false)
    const pendente = sessaoDe({ ...validada, identidade_fisica_ok: false })
    assert.equal(pendente.identidade_fisica_ok, false)
    assert.equal(pendente.apta_impressao_fisica, false)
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
    assert.match(ui, /politica\?\.inatividadeMs/)
    assert.match(ui, /deveEncerrarPorInatividade/)
    assert.match(ui, /aplicarAtividade\(atividade\.current, evento\.type, Date\.now\(\)\)/)
    assert.match(ui, /void logout\(\)/)
    assert.doesNotMatch(ui, /atividade\.current = Date\.now\(\)/)
    assert.doesNotMatch(ui, /15 \* 60 \* 1000/)
    const logoutFonte = readFileSync('src/app/actions.ts', 'utf8')
    const encerramento = logoutFonte.slice(logoutFonte.indexOf('export async function logout'), logoutFonte.indexOf('export async function changeMyPassword'))
    assert.match(encerramento, /await encerrarSessaoNoLogout\(\)/)
    const posicaoEncerramento = encerramento.indexOf('await encerrarSessaoNoLogout()')
    const posicaoSignOut = encerramento.indexOf('await supabase.auth.signOut()')
    assert.ok(posicaoEncerramento >= 0 && posicaoSignOut > posicaoEncerramento)
    const servidor = readFileSync('src/app/(app)/cockpit/print-session-logout.ts', 'utf8')
    assert.doesNotMatch(servidor, /['"]use server['"]/)
    assert.match(servidor, /await encerrarSessao\(db, perfil as PerfilSessao, sessao\.id, 'operador'\)/)
    assert.match(servidor, /if \(!sessao\) return \{ encerrada: false as const \}/)
    assert.match(servidor, /encerramentoOperacionalIdempotente\(codigo\)/)
    assert.match(servidor, /falha ao encerrar a sessão operacional no logoff/)
    assert.match(logoutFonte, /print-session-logout/)
    const form = readFileSync('src/app/(app)/cockpit/compras/configuracao/ComprasConfigForm.tsx', 'utf8')
    assert.match(form, /Tempo máximo de inatividade do operador/)
    assert.match(form, /somenteLeitura/)
    const acoes = readFileSync('src/app/(app)/cockpit/compras/actions.ts', 'utf8')
    assert.match(acoes, /compras_config', 'edit'/)
    assert.match(acoes, /15 a 480 minutos/)
    assert.match(ui, /Identidade física ainda não verificada/)
    assert.match(ui, /Comunicação do navegador com o HuginFlow/)
    assert.match(ui, /Comunicação do agente com o HuginFlow/)
    assert.match(ui, /Nenhuma estação ativa com credencial válida/)
    assert.match(ui, /mensagemListaImpressoras/)
    assert.doesNotMatch(ui, /if \(!comunicacao\) return 'indisponivel'/)
    assert.match(ui, /Disponibilidade para impressão/)
    assert.match(ui, /aria-label="Fechar painel"/)
    assert.match(ui, /title="Fechar painel"/)
    assert.match(ui, /deveFecharPainelConexao/)
    const disponibilidade = readFileSync('src/lib/print-agent/disponibilidade.ts', 'utf8')
    assert.match(disponibilidade, /Nenhuma impressora ativa e autorizada/)
    assert.match(disponibilidade, /A impressora selecionada é a única impressora autorizada/)
    assert.equal(HEARTBEAT_ONLINE_MS, 90_000)
    assert.match(ui, /evento\.key === 'Escape'\) recolher\(\)/)
    assert.match(ui, /raizRef\.current\?\.contains\(alvo\)/)
    assert.match(ui, /data-searchable-select-list/)
    const seletor = readFileSync('src/components/SearchableSelect.tsx', 'utf8')
    assert.match(seletor, /data-searchable-select-list/)
    assert.match(ui, /const recolher = useCallback\(\(\) => \{\s*acompanhamento\.current = null\s*setAberto\(false\)/)
    assert.doesNotMatch(ui, /Boolean\(aberto && painel\?\.trocaAberta\)/)
    assert.match(ui, /Boolean\(painel\?\.sessao \|\| painel\?\.trocaAberta\)/)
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
      await db.from('com_config').delete().in('empresa_id', empresas)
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
    const antes = await db.from('zpa_sessoes').select('ultima_atividade_operador_em').eq('id', aberta.id).single()
    await db.from('zpa_sessoes').update({
      ultima_atividade_operador_em: new Date(Date.now() - 121 * 60 * 1000).toISOString(),
    }).eq('id', aberta.id)
    await assert.rejects(
      () => renovarSessao(db, op, aberta.id),
      (erro: unknown) => codigoErroSessao(erro as { message?: string }) === 'operador_inativo',
    )
    const parada = await db.from('zpa_sessoes').select('status, ultima_atividade_operador_em').eq('id', aberta.id).single()
    assert.equal(parada.data?.status, 'ativa')
    assert.notEqual(parada.data?.ultima_atividade_operador_em, antes.data?.ultima_atividade_operador_em)
    await db.from('zpa_sessoes').update({ ultima_atividade_operador_em: new Date().toISOString() }).eq('id', aberta.id)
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
