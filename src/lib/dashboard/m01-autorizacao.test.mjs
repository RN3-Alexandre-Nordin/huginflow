import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  componenteAcessivelDashboard,
  obterComponenteCatalogoDashboard,
} from './catalog.ts'
import { podeConfigurarDashboards } from './configuracao.ts'
import {
  dashboardElegivelHome,
  executarDashboardHome,
  listarDashboardsHomeDisponiveis,
  montarLayoutDashboardHome,
  resolverSelecaoDashboardHome,
} from './home.ts'
import { podeAssociarDashboards } from './associacoes.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const EMPRESA_A = '11111111-1111-4111-8111-111111111111'
const EMPRESA_B = '33333333-3333-4333-8333-333333333333'
const DASH_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const DASH_OUTRA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

const ADMIN = {
  id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  empresa_id: EMPRESA_A,
  role_global: 'admin',
  ativo: true,
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const OPERADOR_ESTOQUE = {
  id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  empresa_id: EMPRESA_A,
  role_global: 'operador',
  ativo: true,
  grupos_acesso: {
    is_admin: false,
    permissoes: {
      estoque: ['view'],
      estoque_requisicoes: ['view'],
      skus: ['view'],
    },
  },
}

const ADDONS_AMBOS = { estoque: true, compras: true }
const ADDONS_ESTOQUE = { estoque: true, compras: false }
const ADDONS_COMPRAS = { estoque: false, compras: true }

const COMPONENTES_MISTOS = [
  { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
  { codigo: 'COM-01', formato: 'card', ordem: 2, largura: 6 },
  { codigo: 'COM-04', formato: 'tabela', ordem: 3, largura: 12 },
]

const DASHBOARD_MISTO = {
  id: DASH_1,
  empresa_id: EMPRESA_A,
  nome: 'Misto',
  ativo: true,
  componentes: COMPONENTES_MISTOS,
}

const PAYLOAD_OK = {
  kpis: {
    requisicoes_aguardando_separacao: 0,
    pedidos_em_aberto: 5,
  },
  previsoes: [],
}

describe('M01 autorização de consulta e administração', () => {
  it('mantém administração exclusiva do administrador ativo', () => {
    assert.equal(podeConfigurarDashboards({ ...ADMIN, addons: ADDONS_AMBOS }), true)
    assert.equal(podeAssociarDashboards({ ...ADMIN, addons: ADDONS_AMBOS }), true)
    assert.equal(
      podeConfigurarDashboards({ ...OPERADOR_ESTOQUE, addons: ADDONS_AMBOS }),
      false,
    )
    assert.equal(
      podeAssociarDashboards({ ...OPERADOR_ESTOQUE, addons: ADDONS_AMBOS }),
      false,
    )

    const config = fonte('src/lib/dashboard/configuracao.ts')
    const p06 = fonte('supabase/migrations/20261222240000_p06_dash_configuracoes.sql')
    const p07 = fonte('supabase/migrations/20261222250000_p07_dash_usuario_configuracoes.sql')
    assert.match(config, /role_global !== 'admin'/)
    assert.match(p06, /dash_configuracoes_insert_admin/)
    assert.match(p06, /dash_configuracoes_update_admin/)
    assert.match(p07, /dash_salvar_associacoes_usuario/)
  })

  it('libera operador ativo a consultar dashboard associado com KPI autorizado', async () => {
    const contexto = {
      role_global: 'operador',
      grupos_acesso: OPERADOR_ESTOQUE.grupos_acesso,
      addons: ADDONS_ESTOQUE,
    }
    assert.equal(dashboardElegivelHome(DASHBOARD_MISTO, contexto), true)

    const selecao = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [DASHBOARD_MISTO],
      usuario: OPERADOR_ESTOQUE,
      addons: ADDONS_ESTOQUE,
      empresaId: EMPRESA_A,
    })
    assert.equal(selecao.modo, 'personalizado')
    assert.equal(selecao.dashboardId, DASH_1)

    const execucao = await executarDashboardHome({
      componentes: COMPONENTES_MISTOS,
      contexto,
      executarProvedor: async () => ({ data: PAYLOAD_OK }),
    })
    assert.equal('error' in execucao, false)
    if (!('error' in execucao)) {
      assert.deepEqual(execucao.itens.map((item) => item.codigo), ['EST-01'])
      assert.equal(execucao.itens[0].estado, 'ok')
      assert.equal(execucao.itens[0].valor, 0)
    }
  })

  it('oculta só os KPIs não autorizados e não consulta o provedor oculto', async () => {
    const contexto = {
      role_global: 'operador',
      grupos_acesso: OPERADOR_ESTOQUE.grupos_acesso,
      addons: ADDONS_AMBOS,
    }
    const layout = montarLayoutDashboardHome(COMPONENTES_MISTOS, contexto)
    assert.deepEqual(layout.map((item) => item.codigo), ['EST-01'])

    const chamados = []
    const execucao = await executarDashboardHome({
      componentes: [
        ...COMPONENTES_MISTOS,
        { codigo: 'EST-06', formato: 'card', ordem: 4, largura: 3 },
      ],
      contexto,
      executarProvedor: async (provedorId, _filtros, pedido) => {
        chamados.push({ provedorId, codigos: [...(pedido?.codigos ?? [])] })
        if (provedorId === 'estoque') {
          return { data: { componentes: { 'EST-06': { tipo: 'indicador', valor: 10 } } } }
        }
        return { data: PAYLOAD_OK }
      },
    })
    assert.equal('error' in execucao, false)
    assert.deepEqual(
      chamados.map((item) => item.provedorId).sort(),
      ['estoque', 'suprimentos'],
    )
    assert.deepEqual(chamados.find((item) => item.provedorId === 'suprimentos')?.codigos, ['EST-01'])
    assert.equal(chamados.some((item) => item.codigos.includes('COM-01')), false)
    if (!('error' in execucao)) {
      assert.deepEqual(execucao.itens.map((item) => item.codigo), ['EST-01', 'EST-06'])
    }
  })

  it('valida addons por KPI em empresa só Estoque ou só Compras', () => {
    const soEstoque = {
      role_global: 'operador',
      grupos_acesso: OPERADOR_ESTOQUE.grupos_acesso,
      addons: ADDONS_ESTOQUE,
    }
    const soCompras = {
      role_global: 'operador',
      grupos_acesso: {
        is_admin: false,
        permissoes: { compras_pedidos: ['view'], leads: ['view'] },
      },
      addons: ADDONS_COMPRAS,
    }
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('EST-01'), soEstoque), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('EST-05'), soEstoque), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-01'), soEstoque), false)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-03'), soEstoque), false)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-01'), soCompras), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-02'), soCompras), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-04'), soCompras), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('EST-01'), soCompras), false)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-14'), soCompras), false)
  })

  it('retira o dashboard do seletor após perda de permissão, addon ou associação', () => {
    const perdaPermissao = listarDashboardsHomeDisponiveis({
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [DASHBOARD_MISTO],
      usuario: { ...OPERADOR_ESTOQUE, grupos_acesso: { is_admin: false, permissoes: {} } },
      addons: ADDONS_AMBOS,
      empresaId: EMPRESA_A,
    })
    assert.equal(perdaPermissao.opcoes.length, 0)

    const perdaAddon = listarDashboardsHomeDisponiveis({
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [{ ...DASHBOARD_MISTO, componentes: [{ codigo: 'COM-01', formato: 'card', ordem: 1, largura: 6 }] }],
      usuario: {
        ...OPERADOR_ESTOQUE,
        grupos_acesso: { is_admin: false, permissoes: { compras_pedidos: ['view'], leads: ['view'] } },
      },
      addons: ADDONS_ESTOQUE,
      empresaId: EMPRESA_A,
    })
    assert.equal(perdaAddon.opcoes.length, 0)

    const perdaAssociacao = resolverSelecaoDashboardHome({
      parametro: DASH_1,
      associacoes: [],
      dashboards: [DASHBOARD_MISTO],
      usuario: OPERADOR_ESTOQUE,
      addons: ADDONS_ESTOQUE,
      empresaId: EMPRESA_A,
    })
    assert.equal(perdaAssociacao.modo, 'recusado')
  })

  it('recusa dashboard de outra empresa e preserva resultado zero do administrador', async () => {
    const outra = resolverSelecaoDashboardHome({
      parametro: DASH_OUTRA,
      associacoes: [{ dashboard_id: DASH_1, inicial: true }],
      dashboards: [DASHBOARD_MISTO],
      dashboardParametro: {
        id: DASH_OUTRA,
        empresa_id: EMPRESA_B,
        nome: 'Externo',
        ativo: true,
        componentes: COMPONENTES_MISTOS,
      },
      usuario: ADMIN,
      addons: ADDONS_AMBOS,
      empresaId: EMPRESA_A,
    })
    assert.equal(outra.modo, 'recusado')
    assert.match(outra.error, /empresa/)

    const admin = await executarDashboardHome({
      componentes: [{ codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 }],
      contexto: {
        role_global: 'admin',
        grupos_acesso: { is_admin: true, permissoes: {} },
        addons: ADDONS_AMBOS,
      },
      executarProvedor: async () => ({ data: PAYLOAD_OK }),
    })
    assert.equal('error' in admin, false)
    if (!('error' in admin)) {
      assert.equal(admin.itens[0].valor, 0)
      assert.equal(admin.itens[0].estado, 'ok')
    }
  })

  it('exige associação, códigos e recorte no banco sem service_role', () => {
    const sql = fonte('supabase/migrations/20261223280000_m01_dash_consulta_autorizacao.sql')
    const estoque = fonte('src/lib/dashboard/estoque-relatorios.ts')
    const compras = fonte('src/lib/dashboard/compras-relatorios.ts')
    const workflow = fonte('src/lib/dashboard/workflow-relatorios.ts')
    const omni = fonte('src/lib/dashboard/omni-relatorios.ts')
    const suprimentos = fonte('src/app/(app)/cockpit/suprimentos-cockpit-actions.ts')

    assert.match(sql, /dash_validar_consulta_dashboard/)
    assert.match(sql, /dashboard associado obrigatório/)
    assert.match(sql, /componente incompatível com o dashboard associado/)
    assert.match(sql, /família incompatível com o recorte do dashboard/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.doesNotMatch(sql, /SECURITY DEFINER/)
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.est_rpc_dashboard_estoque.*service_role/)
    assert.match(sql, /'EST-01' = ANY \(v_codigos\)/)
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.dash_kpi_autorizado.*service_role/)

    for (const arquivo of [estoque, compras, workflow, omni, suprimentos]) {
      assert.match(arquivo, /p_dashboard_id/)
      assert.doesNotMatch(arquivo, /createAdminClient|service_role/)
    }
  })
})
