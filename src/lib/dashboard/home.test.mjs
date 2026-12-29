import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  dashboardElegivelHome,
  executarDashboardHome,
  listarDashboardsHomeDisponiveis,
  montarLayoutDashboardHome,
  parseParametroDashboardHome,
  resolverSelecaoDashboardHome,
} from './home.ts'
import { modeloPadraoSuprimentos } from './configuracao.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const EMPRESA_A = '11111111-1111-4111-8111-111111111111'
const EMPRESA_B = '33333333-3333-4333-8333-333333333333'
const DASH_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const DASH_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const DASH_INATIVO = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const DASH_OUTRA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const USER_ADMIN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

const USUARIO_ADMIN = {
  id: USER_ADMIN,
  empresa_id: EMPRESA_A,
  role_global: 'admin',
  ativo: true,
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const ADDONS_OK = { estoque: true, compras: true }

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

const DASHBOARD_2 = {
  id: DASH_2,
  empresa_id: EMPRESA_A,
  nome: 'Compras',
  ativo: true,
  componentes: [{ codigo: 'COM-01', formato: 'card', ordem: 1, largura: 6 }],
}

const PAYLOAD_OK = {
  kpis: {
    requisicoes_aguardando_separacao: 4,
    requisicoes_em_separacao: 2,
    requisicoes_atendidas_parcialmente: 1,
    requisicoes_finalizadas: 7,
    pedidos_em_aberto: 5,
    pedidos_atrasados: 3,
    skus_abaixo_safety_stock: 8,
    skus_comprar_hoje: 6,
  },
  previsoes: [
    {
      pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      numero: 'PC-1',
      fornecedor: 'Fornecedor',
      previsao_chegada: '2026-12-22',
      situacao: 'Previsto',
    },
  ],
}

describe('H01 home gerencial unificada', () => {
  it('fica vazia quando o usuário não tem associação válida', () => {
    const selecao = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [],
      dashboards: [],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(selecao.modo, 'vazio')
    assert.equal(selecao.seletor, null)

    const soIncompativel = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [DASHBOARD_1],
      usuario: {
        ...USUARIO_ADMIN,
        role_global: 'operador',
        grupos_acesso: { is_admin: false, permissoes: {} },
      },
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(soIncompativel.modo, 'vazio')
  })

  it('abre direto o único dashboard disponível, sem seletor', () => {
    const selecao = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [{ dashboard_id: DASH_1, inicial: false }],
      dashboards: [DASHBOARD_1],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(selecao.modo, 'personalizado')
    assert.equal(selecao.dashboardId, DASH_1)
    assert.equal(selecao.seletor, null)
  })

  it('carrega o dashboard inicial associado quando elegível', () => {
    const selecao = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [
        { dashboard_id: DASH_1, inicial: true },
        { dashboard_id: DASH_2, inicial: false },
      ],
      dashboards: [DASHBOARD_1, DASHBOARD_2],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(selecao.modo, 'personalizado')
    assert.equal(selecao.dashboardId, DASH_1)
    assert.equal(selecao.seletor?.selecionado, DASH_1)
    assert.deepEqual(
      selecao.seletor?.opcoes.map((item) => item.id),
      [DASH_2, DASH_1],
    )
    assert.equal(
      selecao.seletor?.opcoes.some((item) => item.nome === 'Dashboard padrão HuginFlow'),
      false,
    )
  })

  it('usa o primeiro elegível em ordem estável quando não há inicial', () => {
    const selecao = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [
        { dashboard_id: DASH_1, inicial: false },
        { dashboard_id: DASH_2, inicial: false },
      ],
      dashboards: [DASHBOARD_1, DASHBOARD_2],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(selecao.modo, 'personalizado')
    assert.equal(selecao.dashboardId, DASH_2)
    assert.equal(selecao.seletor?.selecionado, DASH_2)
  })

  it('alterna dashboards pela URL sem depender do inicial cadastrado', () => {
    const associacoes = [
      { dashboard_id: DASH_1, inicial: true },
      { dashboard_id: DASH_2, inicial: false },
    ]
    const legado = resolverSelecaoDashboardHome({
      parametro: 'padrao',
      associacoes,
      dashboards: [DASHBOARD_1, DASHBOARD_2],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(legado.modo, 'recusado')
    assert.match(legado.error, /inválido/)

    const outro = resolverSelecaoDashboardHome({
      parametro: DASH_2,
      associacoes,
      dashboards: [DASHBOARD_1, DASHBOARD_2],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(outro.modo, 'personalizado')
    assert.equal(outro.dashboardId, DASH_2)
    assert.equal(outro.seletor?.selecionado, DASH_2)
    assert.equal(parseParametroDashboardHome(DASH_2).dashboardId, DASH_2)
    assert.equal(parseParametroDashboardHome('padrao').invalido, true)
  })

  it('exibe valores reais do provedor em cards e listagem, sem converter falha em zero', async () => {
    const contexto = {
      role_global: 'admin',
      grupos_acesso: { is_admin: true, permissoes: {} },
      addons: ADDONS_OK,
    }
    const layout = montarLayoutDashboardHome(COMPONENTES_OK, contexto)
    assert.equal(layout[0].formato, 'card')
    assert.equal(layout[0].largura, 3)
    assert.equal(layout[1].formato, 'tabela')
    assert.equal(layout[1].limiteRegistros, 10)

    const ok = await executarDashboardHome({
      componentes: COMPONENTES_OK,
      contexto,
      executarProvedor: async () => ({ data: PAYLOAD_OK }),
    })
    assert.equal('error' in ok, false)
    if (!('error' in ok)) {
      assert.equal(ok.itens[0].estado, 'ok')
      assert.equal(ok.itens[0].valor, 4)
      assert.equal(ok.itens[1].estado, 'ok')
      assert.equal(ok.itens[1].registros?.[0]?.numero, 'PC-1')
      assert.equal(
        ok.itens[1].hrefsRegistro?.[0],
        '/cockpit/compras/pedidos/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      )
    }

    const falha = await executarDashboardHome({
      componentes: COMPONENTES_OK,
      contexto,
      executarProvedor: async () => ({ error: 'Sessão expirada.' }),
    })
    assert.equal('error' in falha, false)
    if (!('error' in falha)) {
      assert.equal(falha.itens[0].estado, 'erro')
      assert.equal(falha.itens[0].valor, undefined)
      assert.match(falha.itens[0].error ?? '', /Sessão/)
      assert.equal(falha.itens[1].estado, 'erro')
    }
  })

  it('consulta o provedor de Suprimentos uma única vez para os nove componentes', async () => {
    let chamadas = 0
    const contexto = {
      role_global: 'admin',
      grupos_acesso: { is_admin: true, permissoes: {} },
      addons: ADDONS_OK,
    }
    const resultado = await executarDashboardHome({
      componentes: modeloPadraoSuprimentos(),
      contexto,
      executarProvedor: async (provedorId) => {
        chamadas += 1
        assert.equal(provedorId, 'suprimentos')
        return { data: PAYLOAD_OK }
      },
    })
    assert.equal(chamadas, 1)
    assert.equal('error' in resultado, false)
    if (!('error' in resultado)) {
      assert.equal(resultado.consultasProvedor, 1)
      assert.deepEqual([...resultado.provedoresConsultados], ['suprimentos'])
      assert.equal(resultado.itens.length, 9)
    }
  })

  it('não carrega dashboard inativo e recusa acesso direto a outra empresa', () => {
    const inativo = resolverSelecaoDashboardHome({
      parametro: DASH_INATIVO,
      associacoes: [{ dashboard_id: DASH_INATIVO, inicial: true }],
      dashboards: [{ ...DASHBOARD_1, id: DASH_INATIVO, ativo: false }],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(inativo.modo, 'recusado')
    assert.match(inativo.error, /inativo/)

    const inicialInativo = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [{ dashboard_id: DASH_INATIVO, inicial: true }],
      dashboards: [{ ...DASHBOARD_1, id: DASH_INATIVO, ativo: false }],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(inicialInativo.modo, 'vazio')

    const inicialInativoComOutro = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [
        { dashboard_id: DASH_INATIVO, inicial: true },
        { dashboard_id: DASH_2, inicial: false },
      ],
      dashboards: [{ ...DASHBOARD_1, id: DASH_INATIVO, ativo: false }, DASHBOARD_2],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(inicialInativoComOutro.modo, 'personalizado')
    assert.equal(inicialInativoComOutro.dashboardId, DASH_2)
    assert.equal(inicialInativoComOutro.seletor, null)

    const perdaAssociacao = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [],
      dashboards: [DASHBOARD_1],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(perdaAssociacao.modo, 'vazio')

    const outraEmpresa = resolverSelecaoDashboardHome({
      parametro: DASH_OUTRA,
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [DASHBOARD_1],
      dashboardParametro: {
        id: DASH_OUTRA,
        empresa_id: EMPRESA_B,
        nome: 'Externo',
        ativo: true,
        componentes: COMPONENTES_OK,
      },
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(outraEmpresa.modo, 'recusado')
    assert.match(outraEmpresa.error, /empresa/)
  })

  it('não expõe dados após perda de acesso e preserva superadmin e dashboards legados', async () => {
    const contextoOperador = {
      role_global: 'operador',
      grupos_acesso: {
        is_admin: false,
        permissoes: { estoque: ['view'] },
      },
      addons: ADDONS_OK,
    }
    assert.equal(dashboardElegivelHome(DASHBOARD_1, contextoOperador), true)

    const consultaOperador = await executarDashboardHome({
      componentes: COMPONENTES_OK,
      contexto: {
        role_global: 'operador',
        grupos_acesso: {
          is_admin: false,
          permissoes: {
            estoque: ['view'],
            estoque_requisicoes: ['view'],
            compras_pedidos: ['view'],
            leads: ['view'],
          },
        },
        addons: ADDONS_OK,
      },
      executarProvedor: async () => ({ data: PAYLOAD_OK }),
    })
    assert.equal('error' in consultaOperador, false)

    const perda = await executarDashboardHome({
      componentes: COMPONENTES_OK,
      contexto: contextoOperador,
      executarProvedor: async () => ({ data: PAYLOAD_OK }),
    })
    assert.equal('error' in perda, false)
    if (!('error' in perda)) {
      assert.deepEqual(perda.itens.map((item) => item.codigo), ['EST-01'])
    }

    const recusa = resolverSelecaoDashboardHome({
      parametro: DASH_1,
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [DASHBOARD_1],
      usuario: {
        ...USUARIO_ADMIN,
        role_global: 'operador',
        grupos_acesso: { is_admin: false, permissoes: {} },
      },
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(recusa.modo, 'recusado')

    const page = fonte('src/app/(app)/cockpit/page.tsx')
    const home = fonte('src/lib/dashboard/home.ts')
    const actions = fonte('src/app/(app)/cockpit/dashboard-home-actions.ts')
    const renderer = fonte('src/components/dashboard/DashboardHomeRenderer.tsx')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const polling = fonte('src/lib/query/polling.ts')
    const manager = fonte('src/app/(app)/cockpit/_components/ManagerDashboard.tsx')
    const suprimentos = fonte('src/app/(app)/cockpit/_components/SuprimentosDashboard.tsx')
    const superadmin = fonte('src/app/(app)/cockpit/_components/SuperAdminDashboard.tsx')

    const seletor = fonte('src/components/dashboard/DashboardHomeSelector.tsx')

    assert.match(page, /role === "superadmin"/)
    assert.match(page, /SuperAdminDashboard/)
    assert.doesNotMatch(page, /DashboardGerencialSelector/)
    assert.doesNotMatch(page, /ManagerDashboard/)
    assert.doesNotMatch(page, /SuprimentosDashboard/)
    assert.doesNotMatch(page, /Dashboard padrão HuginFlow/)
    assert.match(page, /dashboard-home-vazio/)
    assert.match(page, /dashboard-home-configurar/)
    assert.match(page, /EstoqueOperatorDashboard/)
    assert.match(page, /OperatorDashboard/)
    assert.match(page, /carregarHomeDashboard/)
    assert.doesNotMatch(page, /dash_usuario_configuracoes|preferenciaDashboardDisponivel|dashboard_gerencial_preferido/)
    assert.doesNotMatch(home, /createAdminClient|service_role|Dashboard padrão HuginFlow/)
    assert.doesNotMatch(actions, /createAdminClient|service_role/)
    assert.doesNotMatch(actions, /salvarDashboardGerencialPreferido|\.update\(|\.upsert\(/)
    assert.match(actions, /empresa_id/)
    assert.match(actions, /executarDashboardHome/)
    assert.match(actions, /podeConfigurarDashboards/)
    assert.doesNotMatch(seletor, /DASH_HOME_PADRAO|dashboard-home-padrao/)
    assert.match(renderer, /getDashboardRefetchInterval/)
    assert.match(polling, /getDashboardRefetchInterval/)
    assert.doesNotMatch(renderer, /Math\.random|dados fictícios|mockSeries/)
    assert.match(providers, /getSuprimentosDashboard/)
    assert.doesNotMatch(home, /est_rpc_dashboard_suprimentos/)
    assert.match(manager, /Cockpit do Gestor/)
    assert.match(suprimentos, /Cockpit de Suprimentos/)
    assert.match(superadmin, /SuperAdminDashboard|Painel|global/i)

    const disponiveis = listarDashboardsHomeDisponiveis({
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [DASHBOARD_1],
      usuario: USUARIO_ADMIN,
      addons: ADDONS_OK,
      empresaId: EMPRESA_A,
    })
    assert.equal(disponiveis.inicialId, DASH_1)
  })
})
