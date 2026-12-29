import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  aplicarAssociacaoPontual,
  aplicarAssociacoesAtomicas,
  classificarDashboardParaUsuario,
  contextoAcessoUsuarioDashboard,
  dashboardElegivelParaUsuario,
  podeAssociarDashboards,
  preferenciaDashboardDisponivel,
  validarAtribuicaoAssociacoes,
  validarOperacaoAssociacaoPontual,
  validarPayloadAssociacaoPontual,
  validarPayloadAssociacoes,
} from './associacoes.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const EMPRESA_A = '11111111-1111-4111-8111-111111111111'
const EMPRESA_B = '33333333-3333-4333-8333-333333333333'
const DASH_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const DASH_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const USER_ADMIN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const USER_OPER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

const ADMIN_OK = {
  empresa_id: EMPRESA_A,
  role_global: 'admin',
  ativo: true,
  addons: { estoque: true, compras: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const USUARIO_ADMIN = {
  id: USER_ADMIN,
  empresa_id: EMPRESA_A,
  role_global: 'admin',
  ativo: true,
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const USUARIO_OPERADOR = {
  id: USER_OPER,
  empresa_id: EMPRESA_A,
  role_global: 'operador',
  ativo: true,
  grupos_acesso: {
    is_admin: false,
    permissoes: {
      estoque: ['view'],
      skus: ['view'],
      compras_pedidos: ['view'],
      compras_relatorios: ['view'],
      leads: ['view'],
      estoque_requisicoes: ['view'],
    },
  },
}

const COMPONENTES_OK = [
  { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
  { codigo: 'COM-04', formato: 'tabela', ordem: 2, largura: 12 },
]

const DASHBOARD_1 = {
  id: DASH_1,
  empresa_id: EMPRESA_A,
  nome: 'Operação',
  ativo: true,
  componentes: COMPONENTES_OK,
}

describe('P07 associação de dashboards a usuários', () => {
  it('restringe a associação ao administrador ativo da própria empresa', () => {
    assert.equal(podeAssociarDashboards(ADMIN_OK), true)
    assert.equal(podeAssociarDashboards({ ...ADMIN_OK, role_global: 'operador' }), false)
    assert.equal(podeAssociarDashboards({ ...ADMIN_OK, ativo: false }), false)
    assert.equal(
      validarPayloadAssociacoes(
        { usuario_id: USER_ADMIN, dashboard_ids: [DASH_1], dashboard_inicial_id: DASH_1 },
        { ...ADMIN_OK, role_global: 'operador' },
      ).ok,
      false,
    )
  })

  it('permite múltiplos dashboards por usuário e recusa repetição', () => {
    const payload = validarPayloadAssociacoes(
      {
        usuario_id: USER_ADMIN,
        dashboard_ids: [DASH_1, DASH_2],
        dashboard_inicial_id: DASH_1,
      },
      ADMIN_OK,
    )
    assert.equal(payload.ok, true)
    if (payload.ok) {
      assert.deepEqual(payload.dashboardIds, [DASH_1, DASH_2])
      assert.equal(payload.inicialId, DASH_1)
    }

    const repetido = validarPayloadAssociacoes(
      { usuario_id: USER_ADMIN, dashboard_ids: [DASH_1, DASH_1] },
      ADMIN_OK,
    )
    assert.equal(repetido.ok, false)
  })

  it('exige unicidade do dashboard inicial e que ele esteja associado', () => {
    const fora = validarPayloadAssociacoes(
      {
        usuario_id: USER_ADMIN,
        dashboard_ids: [DASH_1],
        dashboard_inicial_id: DASH_2,
      },
      ADMIN_OK,
    )
    assert.equal(fora.ok, false)

    const estado = aplicarAssociacoesAtomicas(
      { dashboardIds: [DASH_1], inicialId: DASH_1 },
      { dashboardIds: [DASH_1, DASH_2], inicialId: DASH_2 },
    )
    assert.equal(estado.inicialId, DASH_2)
    assert.equal(estado.dashboardIds.filter((id) => id === estado.inicialId).length, 1)
  })

  it('altera e remove associações sem perder o isolamento do estado anterior em falha', () => {
    const inicial = { dashboardIds: [DASH_1, DASH_2], inicialId: DASH_1 }
    const alterado = aplicarAssociacoesAtomicas(inicial, {
      dashboardIds: [DASH_2],
      inicialId: DASH_2,
    })
    assert.deepEqual(alterado.dashboardIds, [DASH_2])
    assert.equal(alterado.inicialId, DASH_2)

    const removido = aplicarAssociacoesAtomicas(alterado, {
      dashboardIds: [],
      inicialId: null,
    })
    assert.deepEqual(removido.dashboardIds, [])
    assert.equal(removido.inicialId, null)

    const rollback = aplicarAssociacoesAtomicas(
      inicial,
      { dashboardIds: [DASH_2], inicialId: DASH_2 },
      true,
    )
    assert.deepEqual(rollback, inicial)
  })

  it('identifica dashboard inativo e considera a preferência indisponível', () => {
    const inativo = { ...DASHBOARD_1, ativo: false }
    const contexto = contextoAcessoUsuarioDashboard(USUARIO_ADMIN, ADMIN_OK.addons)
    const classe = classificarDashboardParaUsuario({
      dashboard: inativo,
      associacao: { dashboard_id: DASH_1, inicial: true },
      contextoUsuario: contexto,
    })
    assert.equal(classe.inativo, true)
    assert.equal(classe.disponivel, false)
    assert.equal(classe.elegivel, false)
    assert.match(classe.motivos.join(' '), /inativo/i)

    assert.equal(
      preferenciaDashboardDisponivel({
        associacao: { dashboard_id: DASH_1, inicial: true },
        dashboard: inativo,
        usuario: USUARIO_ADMIN,
        addons: ADMIN_OK.addons,
        empresaId: EMPRESA_A,
      }),
      false,
    )

    const atribuicao = validarAtribuicaoAssociacoes({
      atuais: [],
      desejados: [DASH_1],
      inicialId: DASH_1,
      dashboards: [inativo],
      usuario: USUARIO_ADMIN,
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(atribuicao.ok, false)
  })

  it('permite associar operador com permissões das fontes e bloqueia quem não tem componente autorizado', () => {
    const contextoOperador = contextoAcessoUsuarioDashboard(USUARIO_OPERADOR, ADMIN_OK.addons)
    assert.equal(dashboardElegivelParaUsuario(DASHBOARD_1, contextoOperador), true)

    const classe = classificarDashboardParaUsuario({
      dashboard: DASHBOARD_1,
      associacao: { dashboard_id: DASH_1, inicial: true },
      contextoUsuario: contextoOperador,
    })
    assert.equal(classe.incompativel, false)
    assert.equal(classe.disponivel, true)

    const atribuicao = validarAtribuicaoAssociacoes({
      atuais: [],
      desejados: [DASH_1],
      inicialId: DASH_1,
      dashboards: [DASHBOARD_1],
      usuario: USUARIO_OPERADOR,
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(atribuicao.ok, true)

    const semFonte = validarAtribuicaoAssociacoes({
      atuais: [],
      desejados: [DASH_1],
      inicialId: DASH_1,
      dashboards: [DASHBOARD_1],
      usuario: {
        ...USUARIO_OPERADOR,
        grupos_acesso: { is_admin: false, permissoes: {} },
      },
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(semFonte.ok, false)
    if (!semFonte.ok) {
      assert.match(semFonte.error, /componente autorizado/)
    }

    const contextoAdmin = contextoAcessoUsuarioDashboard(USUARIO_ADMIN, ADMIN_OK.addons)
    assert.equal(dashboardElegivelParaUsuario(DASHBOARD_1, contextoAdmin), true)
    assert.equal(
      dashboardElegivelParaUsuario(DASHBOARD_1, contextoAcessoUsuarioDashboard(USUARIO_ADMIN, {
        estoque: true,
        compras: false,
      })),
      true,
    )
    assert.equal(
      dashboardElegivelParaUsuario(
        { ...DASHBOARD_1, componentes: [{ codigo: 'COM-04', formato: 'tabela', ordem: 1, largura: 12 }] },
        contextoAcessoUsuarioDashboard(USUARIO_ADMIN, {
          estoque: true,
          compras: false,
        }),
      ),
      false,
    )
  })

  it('isola empresas e recusa payload com empresa_id ou dashboard de outro tenant', () => {
    const payloadEmpresa = validarPayloadAssociacoes(
      {
        usuario_id: USER_ADMIN,
        dashboard_ids: [DASH_1],
        empresa_id: EMPRESA_B,
      },
      ADMIN_OK,
    )
    assert.equal(payloadEmpresa.ok, false)

    const outraEmpresa = validarAtribuicaoAssociacoes({
      atuais: [],
      desejados: [DASH_1],
      inicialId: null,
      dashboards: [{ ...DASHBOARD_1, empresa_id: EMPRESA_B }],
      usuario: USUARIO_ADMIN,
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(outraEmpresa.ok, false)

    const usuarioOutra = validarAtribuicaoAssociacoes({
      atuais: [],
      desejados: [DASH_1],
      inicialId: DASH_1,
      dashboards: [DASHBOARD_1],
      usuario: { ...USUARIO_ADMIN, empresa_id: EMPRESA_B },
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(usuarioOutra.ok, false)

    assert.equal(
      preferenciaDashboardDisponivel({
        associacao: { dashboard_id: DASH_1, inicial: true },
        dashboard: DASHBOARD_1,
        usuario: USUARIO_ADMIN,
        addons: ADMIN_OK.addons,
        empresaId: EMPRESA_B,
      }),
      false,
    )
  })

  it('não usa service role, não altera provedores e grava associação só pela RPC atômica', () => {
    const lib = fonte('src/lib/dashboard/associacoes.ts')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const pagina = fonte('src/app/(app)/cockpit/administracao/dashboards/page.tsx')
    const associacoes = fonte('src/app/(app)/cockpit/administracao/dashboards/associacoes/page.tsx')
    const migration = fonte('supabase/migrations/20261222250000_p07_dash_usuario_configuracoes.sql')
    const p06 = fonte('supabase/migrations/20261222240000_p06_dash_configuracoes.sql')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const home = fonte('src/app/(app)/cockpit/page.tsx')

    assert.doesNotMatch(lib, /createAdminClient|service_role|executarComponentesDashboard/)
    assert.doesNotMatch(actions, /createAdminClient|service_role/)
    assert.match(actions, /dash_salvar_associacoes_usuario/)
    assert.match(actions, /validarAtribuicaoAssociacoes/)
    assert.match(pagina, /Associar usuários/)
    assert.match(associacoes, /Associar usuários/)
    assert.match(migration, /dash_usuario_configuracoes/)
    assert.match(migration, /usuarios_empresa_id_id|REFERENCES public.usuarios \(empresa_id, id\)/)
    assert.match(migration, /dash_configuracoes_empresa_id_id/)
    assert.match(migration, /dash_usuario_configuracoes_um_inicial/)
    assert.match(migration, /WHERE inicial = true/)
    assert.match(migration, /SECURITY INVOKER/)
    assert.match(migration, /dash_configuracoes_select_associado/)
    assert.match(migration, /dash_usuario_configuracoes_select_proprio/)
    assert.doesNotMatch(migration, /dash_configuracoes_insert_admin|dash_configuracoes_update_admin/)
    assert.match(p06, /dash_configuracoes_insert_admin/)
    assert.doesNotMatch(providers, /dash_usuario_configuracoes/)
    assert.doesNotMatch(home, /dash_usuario_configuracoes|preferenciaDashboardDisponivel/)
  })
})

describe('V02 aba usuários na edição do dashboard', () => {
  it('associa e desassocia um usuário sem perder as demais associações', () => {
    const inicial = { dashboardIds: [DASH_2], inicialId: DASH_2 }
    const associado = aplicarAssociacaoPontual(inicial, DASH_1, 'associar')
    assert.deepEqual(associado.dashboardIds, [DASH_2, DASH_1])
    assert.equal(associado.inicialId, DASH_2)

    const desassociado = aplicarAssociacaoPontual(associado, DASH_1, 'desassociar')
    assert.deepEqual(desassociado.dashboardIds, [DASH_2])
    assert.equal(desassociado.inicialId, DASH_2)
  })

  it('define o dashboard inicial e preserva os demais vínculos', () => {
    const estado = aplicarAssociacaoPontual(
      { dashboardIds: [DASH_1, DASH_2], inicialId: DASH_2 },
      DASH_1,
      'definir_inicial',
    )
    assert.deepEqual(estado.dashboardIds, [DASH_1, DASH_2])
    assert.equal(estado.inicialId, DASH_1)
  })

  it('recusa operador administrando dashboards e usuário de outra empresa', () => {
    assert.equal(
      validarPayloadAssociacaoPontual(
        { dashboard_id: DASH_1, usuario_id: USER_ADMIN, acao: 'associar' },
        { ...ADMIN_OK, role_global: 'operador' },
      ).ok,
      false,
    )

    const outraEmpresa = validarOperacaoAssociacaoPontual({
      acao: 'associar',
      atuais: [],
      dashboard: DASHBOARD_1,
      usuario: { ...USUARIO_ADMIN, empresa_id: EMPRESA_B },
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(outraEmpresa.ok, false)

    const payloadEmpresa = validarPayloadAssociacaoPontual(
      {
        dashboard_id: DASH_1,
        usuario_id: USER_ADMIN,
        acao: 'associar',
        empresa_id: EMPRESA_B,
      },
      ADMIN_OK,
    )
    assert.equal(payloadEmpresa.ok, false)
  })

  it('exige dashboard ativo e usuário elegível conforme o M01 para nova associação', () => {
    const inativo = validarOperacaoAssociacaoPontual({
      acao: 'associar',
      atuais: [],
      dashboard: { ...DASHBOARD_1, ativo: false },
      usuario: USUARIO_ADMIN,
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(inativo.ok, false)

    const semFonte = validarOperacaoAssociacaoPontual({
      acao: 'associar',
      atuais: [],
      dashboard: DASHBOARD_1,
      usuario: {
        ...USUARIO_OPERADOR,
        grupos_acesso: { is_admin: false, permissoes: {} },
      },
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(semFonte.ok, false)

    const operadorOk = validarOperacaoAssociacaoPontual({
      acao: 'associar',
      atuais: [{ dashboard_id: DASH_2, inicial: true }],
      dashboard: DASHBOARD_1,
      usuario: USUARIO_OPERADOR,
      addons: ADMIN_OK.addons,
      empresaId: EMPRESA_A,
    })
    assert.equal(operadorOk.ok, true)
  })

  it('expõe a aba só na edição, carrega usuários sob demanda e não usa a RPC substitutiva', () => {
    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    const edicao = fonte('src/app/(app)/cockpit/administracao/dashboards/[id]/page.tsx')
    const novo = fonte('src/app/(app)/cockpit/administracao/dashboards/novo/page.tsx')
    const aba = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardUsuariosTab.tsx')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const lista = fonte('src/app/(app)/cockpit/administracao/dashboards/page.tsx')
    const associacoes = fonte('src/app/(app)/cockpit/administracao/dashboards/associacoes/page.tsx')
    const migration = fonte('supabase/migrations/20261228180000_v02_dash_associacao_pontual.sql')
    const p07 = fonte('supabase/migrations/20261222250000_p07_dash_usuario_configuracoes.sql')
    const inicialMigration = fonte('supabase/migrations/20261228193000_v02_dash_definir_dashboard_inicial.sql')
    const operar = actions.slice(actions.indexOf('async function operarAssociacaoDashboard'))
    const definirInicial = operar.slice(
      operar.indexOf("if (validado.acao === 'definir_inicial')"),
      operar.indexOf('const { error: rpcErro }'),
    )
    const fallbackPontual = operar.slice(
      operar.indexOf('if (rpcErro)'),
      operar.indexOf('export async function associarUsuarioDashboard'),
    )
    const antesDoFallback = operar.slice(0, operar.indexOf('if (rpcErro)'))

    assert.match(edicao, /\(Editando\)/)
    assert.doesNotMatch(edicao, /Editar dashboard/)
    assert.doesNotMatch(edicao, /Associar usuários/)
    assert.match(form, /label: 'Usuários'/)
    assert.match(form, /DashboardUsuariosTab/)
    assert.match(form, /edicao \? \[...SECTIONS_BASE, SECAO_USUARIOS\]/)
    assert.doesNotMatch(novo, /DashboardUsuariosTab|label: 'Usuários'/)
    assert.match(aba, /carregarUsuariosDashboard/)
    assert.match(aba, /pesquisarUsuariosDashboard/)
    assert.match(aba, /Definir como inicial/)
    assert.match(aba, /Dashboard inicial/)
    assert.match(aba, /Será aberto ao entrar no cockpit/)
    assert.match(aba, /role="dialog"/)
    assert.match(aba, /Somente o vínculo será/)
    assert.match(aba, /Cancelar/)
    assert.match(aba, /Confirmar remoção/)
    assert.match(aba, /setRemocaoPendente\(usuario\)/)
    assert.match(aba, /Trash2/)
    assert.match(aba, /Pesquisar por nome ou e-mail/)
    assert.match(aba, /BUSCA_MIN_CHARS = 3/)
    assert.match(aba, /BUSCA_DEBOUNCE_MS = 300/)
    assert.match(aba, /role="listbox"/)
    assert.match(aba, /Confirmar associação/)
    assert.match(aba, /limparPesquisa/)
    assert.doesNotMatch(aba, /Nenhum usuário disponível para associação/)
    assert.doesNotMatch(aba, /candidatos\.map[\s\S]*Associar/)
    assert.match(actions, /dash_operar_associacao_dashboard/)
    assert.match(actions, /dash_definir_dashboard_inicial/)
    assert.match(actions, /validarOperacaoAssociacaoPontual/)
    assert.match(actions, /não está instalada neste ambiente/)
    assert.doesNotMatch(actions, /createAdminClient|service_role/)
    assert.doesNotMatch(operar, /createAdminClient|service_role/)
    assert.doesNotMatch(operar, /dash_salvar_associacoes_usuario/)
    assert.match(operar, /contextoAdminDashboard/)
    assert.match(operar, /podeAssociarDashboards\(ctx\.perfil\)/)
    assert.match(operar, /Associação disponível apenas ao administrador da empresa/)
    assert.match(operar, /\.eq\('id', validado\.usuarioId\)/)
    assert.match(operar, /\.eq\('empresa_id', ctx\.empresaId\)/)
    assert.match(operar, /\.eq\('usuario_id', validado\.usuarioId\)/)
    assert.doesNotMatch(antesDoFallback, /from\('dash_usuario_configuracoes'\)\.(insert|update|delete)/)
    assert.doesNotMatch(operar, /from\('dash_usuario_configuracoes'\)\.update/)
    assert.match(definirInicial, /rpc\('dash_definir_dashboard_inicial'/)
    assert.match(definirInicial, /p_dashboard_id: validado\.dashboardId/)
    assert.match(definirInicial, /p_usuario_id: validado\.usuarioId/)
    assert.match(definirInicial, /dash_definir_dashboard_inicial não está instalada neste ambiente/)
    assert.match(definirInicial, /return \{ ok: true \}/)
    assert.doesNotMatch(definirInicial, /from\('dash_usuario_configuracoes'\)\.(insert|update|delete)/)
    assert.doesNotMatch(definirInicial, /dash_operar_associacao_dashboard/)
    assert.match(fallbackPontual, /rpcErro\.code === 'PGRST202'/)
    assert.match(fallbackPontual, /funcaoAusente && validado\.acao === 'desassociar'/)
    assert.match(fallbackPontual, /funcaoAusente && validado\.acao === 'associar'/)
    assert.match(
      fallbackPontual,
      /funcaoAusente && validado\.acao === 'desassociar'[\s\S]*\.delete\(\)[\s\S]*\.eq\('empresa_id', ctx\.empresaId\)[\s\S]*\.eq\('usuario_id', validado\.usuarioId\)[\s\S]*\.eq\('dashboard_id', validado\.dashboardId\)/,
    )
    assert.match(
      fallbackPontual,
      /funcaoAusente && validado\.acao === 'associar'[\s\S]*\.insert\(\{[\s\S]*empresa_id: ctx\.empresaId[\s\S]*usuario_id: validado\.usuarioId[\s\S]*dashboard_id: validado\.dashboardId[\s\S]*inicial: false/,
    )
    assert.match(fallbackPontual, /jaAssociado/)
    assert.doesNotMatch(fallbackPontual, /definir_inicial/)
    assert.doesNotMatch(fallbackPontual, /from\('dash_usuario_configuracoes'\)\.update/)
    assert.match(fallbackPontual, /else \{\s*return \{ error: 'Não foi possível atualizar a associação\.' \}/)
    assert.match(p07, /dash_usuario_configuracoes_insert_admin/)
    assert.match(p07, /dash_usuario_configuracoes_delete_admin/)
    assert.match(p07, /dash_eh_admin_empresa_ativa\(\)/)
    assert.match(p07, /empresa_id = public\.current_empresa_id\(\)/)
    assert.match(p07, /REVOKE ALL ON TABLE public\.dash_usuario_configuracoes FROM service_role/)
    assert.match(inicialMigration, /dash_definir_dashboard_inicial/)
    assert.match(inicialMigration, /SECURITY INVOKER/)
    assert.match(inicialMigration, /dash_eh_admin_empresa_ativa/)
    assert.match(inicialMigration, /SET inicial = false/)
    assert.match(inicialMigration, /SET inicial = true/)
    assert.match(inicialMigration, /REVOKE ALL ON FUNCTION public\.dash_definir_dashboard_inicial.*service_role/)
    assert.doesNotMatch(
      inicialMigration,
      /GRANT EXECUTE ON FUNCTION public\.dash_definir_dashboard_inicial.*service_role/,
    )
    assert.match(inicialMigration, /GRANT EXECUTE ON FUNCTION public\.dash_definir_dashboard_inicial.*authenticated/)
    assert.match(actions, /carregarUsuariosDashboard/)
    assert.match(actions, /pesquisarUsuariosDashboard/)
    assert.match(actions, /DASH_USUARIO_BUSCA_MIN = 3/)
    assert.match(actions, /DASH_USUARIO_BUSCA_LIMITE = 10/)
    assert.match(actions, /\.eq\('ativo', true\)/)
    assert.match(actions, /\.filter\(\(usuario\) => usuario\.elegivel\)/)
    assert.doesNotMatch(
      actions.slice(
        actions.indexOf('export async function carregarUsuariosDashboard'),
        actions.indexOf('export async function pesquisarUsuariosDashboard'),
      ),
      /candidatos/,
    )
    assert.doesNotMatch(edicao, /carregarUsuariosDashboard|pesquisarUsuariosDashboard|dash_usuario_configuracoes/)
    assert.match(lista, /Associar usuários/)
    assert.match(associacoes, /Associar usuários/)
    assert.match(migration, /dash_operar_associacao_dashboard/)
    assert.match(migration, /SECURITY INVOKER/)
    assert.match(migration, /dash_eh_admin_empresa_ativa/)
    assert.match(migration, /current_empresa_id/)
    assert.match(migration, /REVOKE ALL ON FUNCTION public\.dash_operar_associacao_dashboard.*service_role/)
    assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION public\.dash_operar_associacao_dashboard.*service_role/)
    assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.dash_operar_associacao_dashboard.*authenticated/)
    assert.match(migration, /FOR UPDATE/)
    assert.match(migration, /SET inicial = false/)
    assert.match(migration, /SET inicial = true/)
    assert.doesNotMatch(aba, /router\.push|router\.refresh/)
    assert.match(form, /hidden/)
  })

  it('cancela a remoção no modal e só confirma o vínculo após a ação explícita', () => {
    const aba = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardUsuariosTab.tsx')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')

    assert.match(aba, /setRemocaoPendente\(usuario\)/)
    assert.match(aba, /onClick=\{\(\) => setRemocaoPendente\(null\)\}/)
    assert.match(aba, /executar\(remocaoPendente, 'desassociar'\)/)
    assert.match(aba, /dashboardNome/)
    assert.match(aba, /remocaoPendente\.nome/)
    assert.match(actions, /dashboardNome: dashboard\.nome/)
    assert.match(aba, /usuario\.inicial \? \(/)
    assert.doesNotMatch(aba, /usuario\.inicial \|\| !usuario\.elegivel/)
  })

  it('pesquisa candidatos só a partir de 3 caracteres, com limite de 10 e sem pré-carga', () => {
    const aba = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardUsuariosTab.tsx')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const carga = actions.slice(
      actions.indexOf('export async function carregarUsuariosDashboard'),
      actions.indexOf('export async function pesquisarUsuariosDashboard'),
    )
    const pesquisa = actions.slice(actions.indexOf('export async function pesquisarUsuariosDashboard'))

    assert.match(aba, /carregarUsuariosDashboard\(\{ dashboard_id: dashboardId \}\)/)
    assert.doesNotMatch(aba, /carregarUsuariosDashboard\(\{[^}]*pesquisa/)
    assert.match(aba, /termo\.length < BUSCA_MIN_CHARS/)
    assert.match(carga, /associados/)
    assert.doesNotMatch(carga, /nome_completo\.ilike|email\.ilike|\.eq\('ativo', true\)/)
    assert.match(pesquisa, /pesquisa\.length < DASH_USUARIO_BUSCA_MIN/)
    assert.match(pesquisa, /\.eq\('empresa_id', ctx\.empresaId\)/)
    assert.match(pesquisa, /\.eq\('ativo', true\)/)
    assert.match(pesquisa, /\.not\('id', 'in'/)
    assert.match(pesquisa, /\.slice\(0, DASH_USUARIO_BUSCA_LIMITE\)/)
    assert.match(pesquisa, /usuario\.elegivel/)
  })
})
