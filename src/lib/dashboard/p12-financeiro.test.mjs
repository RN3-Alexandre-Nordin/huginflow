import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASHBOARD_CATALOGO,
  DASHBOARD_CATALOGO_FINANCEIRO,
  DASHBOARD_CODIGOS_FINANCEIRO,
  DASHBOARD_CODIGOS_OMNI,
  componenteAcessivelDashboard,
  listarMetadadosCatalogoDashboard,
  obterComponenteCatalogoDashboard,
  validarCatalogoDashboard,
} from './catalog.ts'
import {
  componentesDisponiveisParaConfiguracao,
  modeloPadraoSuprimentos,
  validarComponentesDashboard,
} from './configuracao.ts'
import { componentesAutorizadosDashboard } from './associacoes.ts'
import { executarDashboardHome } from './home.ts'
import {
  agruparComponentesPorProvedor,
  executarComponentesDashboard,
  listarIdsProvedoresDashboard,
  mapearPayloadFinanceiro,
} from './providers.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_OK = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  role_global: 'admin',
  ativo: true,
  addons: { estoque: true, compras: true, workflow: true, omni: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const SUPERADMIN = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  role_global: 'superadmin',
  ativo: true,
  addons: {},
  grupos_acesso: { is_admin: false, permissoes: {} },
}

const PAYLOAD_FINANCEIRO = {
  empresa_id: 'd7b38df7-1c3a-4b72-8b89-7aa1a7f3ff78',
  total_aberto: 1500.5,
  total_vencido: 200,
  total_a_vencer_7_dias: 300,
  total_recebido_periodo: 80,
  qtd_contas_abertas: 4,
  qtd_contas_vencidas: 1,
  qtd_contas_pagas: 7,
  por_tipo: { setup: 1000.5, mensalidade: 500 },
}

describe('P12 indicadores financeiros internos da RN3', () => {
  it('preserva P01–P12 e cadastra somente FIN-01 a FIN-08 como rn3Only', () => {
    assert.deepEqual(
      modeloPadraoSuprimentos().map((item) => item.codigo),
      ['EST-01', 'EST-02', 'EST-03', 'EST-04', 'EST-05', 'COM-01', 'COM-02', 'COM-03', 'COM-04'],
    )
    assert.equal(DASHBOARD_CATALOGO.length, 52)
    assert.equal(listarMetadadosCatalogoDashboard().some((item) => item.codigo.startsWith('FIN-')), false)
    assert.deepEqual(
      DASHBOARD_CATALOGO_FINANCEIRO.map((item) => item.codigo),
      [...DASHBOARD_CODIGOS_FINANCEIRO],
    )
    for (const codigo of DASHBOARD_CODIGOS_FINANCEIRO) {
      const componente = obterComponenteCatalogoDashboard(codigo)
      assert.ok(componente)
      assert.equal(componente.acesso.rn3Only, true)
      assert.equal(componente.provedorId, 'financeiro')
      assert.equal(componente.modulo, 'financeiro')
      assert.equal(componente.situacao, 'disponivel')
    }
    assert.deepEqual([...obterComponenteCatalogoDashboard('FIN-01').formatosPermitidos], ['card'])
    assert.deepEqual([...obterComponenteCatalogoDashboard('FIN-08').formatosPermitidos], [
      'tabela',
      'barras',
      'rosca',
    ])
    assert.equal(obterComponenteCatalogoDashboard('FIN-09'), null)
    assert.equal(obterComponenteCatalogoDashboard(DASHBOARD_CODIGOS_OMNI[0])?.acesso.rn3Only, false)
    assert.deepEqual(validarCatalogoDashboard(listarIdsProvedoresDashboard()), [])
    assert.deepEqual([...listarIdsProvedoresDashboard()], [
      'suprimentos',
      'estoque',
      'compras',
      'workflow',
      'omnichannel',
    ])
  })

  it('restringe acesso ao superadmin RN3 ativo e recusa admin, operador e sessão ausente', () => {
    const fin01 = obterComponenteCatalogoDashboard('FIN-01')
    assert.equal(componenteAcessivelDashboard(fin01, SUPERADMIN), true)
    assert.equal(componenteAcessivelDashboard(fin01, { ...SUPERADMIN, ativo: false }), false)
    assert.equal(componenteAcessivelDashboard(fin01, ADMIN_OK), false)
    assert.equal(componenteAcessivelDashboard(fin01, { ...ADMIN_OK, role_global: 'operador' }), false)
    assert.equal(componenteAcessivelDashboard(fin01, null), false)
    assert.equal(componentesDisponiveisParaConfiguracao(ADMIN_OK).some((item) => item.codigo.startsWith('FIN-')), false)
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'FIN-01', formato: 'card', ordem: 1, largura: 3 }],
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'FIN-08', formato: 'tabela', ordem: 1, largura: 12 }],
        SUPERADMIN,
      ).ok,
      false,
    )
  })

  it('impede associação e execução de componente FIN em dashboard de cliente, inclusive JSONB', async () => {
    const persistido = [
      { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
      { codigo: 'FIN-01', formato: 'card', ordem: 2, largura: 3 },
    ]
    assert.deepEqual(
      componentesAutorizadosDashboard(persistido, ADMIN_OK).map((item) => item.codigo),
      ['EST-01'],
    )
    assert.equal(
      componentesAutorizadosDashboard(persistido, SUPERADMIN).some((item) => item.codigo.startsWith('FIN-')),
      false,
    )

    const agrupado = agruparComponentesPorProvedor(['FIN-01'])
    assert.equal(agrupado.error, 'Componente indisponível para este dashboard.')

    const execucao = await executarComponentesDashboard({ codigos: ['FIN-02'] })
    assert.equal(execucao.ok, false)

    const home = await executarDashboardHome({
      componentes: persistido,
      contexto: ADMIN_OK,
      executarProvedor: async () => ({ data: { kpis: { requisicoes_aguardando_separacao: 1 } } }),
    })
    assert.equal('error' in home, false)
    if (!('error' in home)) {
      assert.deepEqual(
        home.itens.map((item) => item.codigo),
        ['EST-01'],
      )
    }
  })

  it('mapeia os valores da RPC e recusa falha, payload inválido ou campo ausente sem zero fictício', () => {
    const mapeado = mapearPayloadFinanceiro(PAYLOAD_FINANCEIRO, DASHBOARD_CATALOGO_FINANCEIRO)
    assert.equal('error' in mapeado, false)
    if (!('error' in mapeado)) {
      const porCodigo = Object.fromEntries(mapeado.componentes.map((item) => [item.codigo, item]))
      assert.equal(porCodigo['FIN-01'].tipo, 'indicador')
      if (porCodigo['FIN-01'].tipo === 'indicador') assert.equal(porCodigo['FIN-01'].valor, 1500.5)
      if (porCodigo['FIN-02'].tipo === 'indicador') assert.equal(porCodigo['FIN-02'].valor, 200)
      if (porCodigo['FIN-03'].tipo === 'indicador') assert.equal(porCodigo['FIN-03'].valor, 300)
      if (porCodigo['FIN-04'].tipo === 'indicador') assert.equal(porCodigo['FIN-04'].valor, 80)
      if (porCodigo['FIN-05'].tipo === 'indicador') assert.equal(porCodigo['FIN-05'].valor, 4)
      if (porCodigo['FIN-06'].tipo === 'indicador') assert.equal(porCodigo['FIN-06'].valor, 1)
      if (porCodigo['FIN-07'].tipo === 'indicador') assert.equal(porCodigo['FIN-07'].valor, 7)
      assert.equal(porCodigo['FIN-08'].tipo, 'lista')
      if (porCodigo['FIN-08'].tipo === 'lista') {
        assert.equal(porCodigo['FIN-08'].registros.length, 2)
        assert.equal(porCodigo['FIN-08'].registros[0].saldo_aberto, 1000.5)
      }
    }

    const barras = mapearPayloadFinanceiro(PAYLOAD_FINANCEIRO, [obterComponenteCatalogoDashboard('FIN-08')], {
      'FIN-08': 'barras',
    })
    assert.equal('error' in barras, false)
    if (!('error' in barras) && barras.componentes[0].tipo === 'grafico') {
      assert.equal(barras.componentes[0].total, 1500.5)
    }

    const incompleto = mapearPayloadFinanceiro(
      { ...PAYLOAD_FINANCEIRO, total_aberto: undefined },
      [obterComponenteCatalogoDashboard('FIN-01')],
    )
    assert.equal('error' in incompleto, true)

    const invalido = mapearPayloadFinanceiro(null, DASHBOARD_CATALOGO_FINANCEIRO)
    assert.equal('error' in invalido, true)
  })

  it('usa uma única RPC, não consulta sem empresa e não converte erro em zero na página', () => {
    const actions = fonte('src/app/(app)/cockpit/financeiro/actions.ts')
    const page = fonte('src/app/(app)/cockpit/financeiro/page.tsx')
    const sql = fonte('supabase/migrations/20261223260000_p12_fin_finance_dashboard_rn3.sql')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const catalogo = fonte('src/lib/dashboard/catalog.ts')

    assert.match(actions, /export async function getFinanceDashboard/)
    assert.equal((actions.match(/fn_finance_dashboard/g) ?? []).length, 1)
    assert.match(actions, /isRn3SuperAdmin/)
    assert.match(actions, /ativo === false/)
    assert.match(actions, /Indicadores financeiros indisponíveis/)
    assert.match(actions, /Resposta inválida do dashboard financeiro/)
    assert.doesNotMatch(actions, /createAdminClient|service_role/)
    const inicio = actions.indexOf('export async function getFinanceDashboard')
    const fim = actions.indexOf('export async function listContasReceber')
    const trechoDashboard = actions.slice(inicio, fim)
    assert.doesNotMatch(trechoDashboard, /return null/)
    assert.match(trechoDashboard, /ok: false/)

    assert.match(page, /empresaFilter \? await getFinanceDashboard\(empresaFilter\) : null/)
    assert.match(page, /DashboardCardNumerico/)
    assert.match(page, /DashboardListagemTabular/)
    assert.match(page, /EmpresaSearchSelect/)
    assert.match(page, /estado=\{estado\}/)
    assert.match(page, /indisponivel/)
    assert.doesNotMatch(page, /dashboard\?\.total_aberto \?\? 0/)
    assert.doesNotMatch(page, /qtd_contas_abertas \?\? 0/)

    assert.match(sql, /dashboard financeiro restrito ao superadmin RN3 ativo/)
    assert.match(sql, /COALESCE\(u.ativo, true\) IS TRUE/)
    assert.match(sql, /PARAMETRO_INVALIDO: informe a empresa/)
    assert.match(sql, /fn_finance_resolve_empresa_id/)
    assert.match(sql, /total_a_vencer_7_dias/)
    assert.match(sql, /CURRENT_DATE \+ 7/)
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.fn_finance_dashboard.*service_role/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.fn_finance_resolve_empresa_id/)
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.fn_finance_dashboard.*service_role/)

    assert.match(providers, /mapearPayloadFinanceiro/)
    assert.match(providers, /acesso.rn3Only/)
    assert.doesNotMatch(catalogo, /createClient|supabase|\.rpc\(/)
  })
})
