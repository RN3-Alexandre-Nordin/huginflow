import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASHBOARD_CATALOGO,
  DASHBOARD_CODIGOS_ESTOQUE,
  DASHBOARD_CODIGOS_SUPRIMENTOS,
  componenteAcessivelDashboard,
  obterComponenteCatalogoDashboard,
  validarCatalogoDashboard,
} from './catalog.ts'
import { modeloPadraoSuprimentos } from './configuracao.ts'
import { executarDashboardHome } from './home.ts'
import {
  agruparComponentesPorProvedor,
  executarComponentesDashboard,
  listarIdsProvedoresDashboard,
  mapearPayloadEstoque,
} from './providers.ts'
import { resolverDestinoGeralComponente } from './navegacao.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_OK = {
  role_global: 'admin',
  addons: { estoque: true, compras: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const ADMIN_SO_ESTOQUE = {
  role_global: 'admin',
  addons: { estoque: true, compras: false },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const PAYLOAD_ESTOQUE = {
  periodo: 'mes',
  inicio: '2026-12-01',
  fim: '2026-12-31',
  dias: 31,
  parametros: {
    so_com_saldo: true,
    custo: 'preco_custo_cadastrado',
    dias_sem_movimento: 60,
    validade_a_vencer_dias: 30,
    limite_listagens: 10,
    ajustes: 'valor_movimentado',
    fill_rate: 'por_sku_requisicao',
  },
  componentes: {
    'EST-06': { tipo: 'indicador', valor: 1500.5, fonte: 'valor-estoque' },
    'EST-07': {
      tipo: 'lista',
      registros: Array.from({ length: 12 }, (_, index) => ({
        sku_codigo: `SKU-${index + 1}`,
        unidade_estoque: index % 2 === 0 ? 'UN' : 'KG',
        consumo: 20 - index,
      })),
      limiteRegistros: 10,
    },
    'EST-08': {
      tipo: 'lista',
      registros: [{ sku_codigo: 'SKU-1', unidade_estoque: 'UN', doh: 4.2 }],
      limiteRegistros: 10,
    },
    'EST-10': { tipo: 'indicador', valor: 320, fonte: 'poder-terceiros' },
    'EST-11': { tipo: 'indicador', valor: 5.5, amostra: 4, fonte: 'lead-time-req' },
    'EST-12': { tipo: 'indicador', valor: 12, amostra: 3, fonte: 'lead-time-req' },
    'EST-13': { tipo: 'indicador', valor: 80, fonte: 'ajustes-shrinkage' },
    'EST-15': {
      tipo: 'lista',
      registros: [{ numero: 'REQ-1', sku_codigo: 'SKU-1', fill_rate: 50, unidade_estoque: 'UN' }],
      limiteRegistros: 10,
    },
  },
}

describe('P10-A indicadores de Estoque no catálogo configurável', () => {
  it('preserva P01–P09 e cadastra somente EST-06 a EST-15 autorizados', () => {
    assert.deepEqual(
      modeloPadraoSuprimentos().map((item) => item.codigo),
      [...DASHBOARD_CODIGOS_SUPRIMENTOS],
    )
    assert.equal(
      DASHBOARD_CATALOGO.filter((item) =>
        ['COM-01', 'COM-02', 'COM-03', 'COM-04'].includes(item.codigo),
      ).length,
      4,
    )
    for (const codigo of DASHBOARD_CODIGOS_ESTOQUE) {
      const componente = obterComponenteCatalogoDashboard(codigo)
      assert.ok(componente)
      assert.equal(componente.provedorId, 'estoque')
      assert.equal(componente.modulo, 'estoque')
      assert.equal(componente.situacao, 'disponivel')
    }
    assert.equal(obterComponenteCatalogoDashboard('EST-16'), null)
    assert.deepEqual(validarCatalogoDashboard(listarIdsProvedoresDashboard()), [])
    assert.equal(obterComponenteCatalogoDashboard('EST-07')?.limiteRegistros, 10)
    assert.equal(obterComponenteCatalogoDashboard('EST-10')?.formatosPermitidos.includes('tabela'), true)
    assert.equal(obterComponenteCatalogoDashboard('EST-13')?.formatosPermitidos.includes('card'), true)
  })

  it('exige addon Estoque e permissão de relatório, sem exigir Compras', () => {
    const est06 = obterComponenteCatalogoDashboard('EST-06')
    assert.equal(componenteAcessivelDashboard(est06, ADMIN_OK), true)
    assert.equal(componenteAcessivelDashboard(est06, ADMIN_SO_ESTOQUE), true)
    assert.equal(
      componenteAcessivelDashboard(est06, { ...ADMIN_OK, addons: { estoque: false, compras: true } }),
      false,
    )
    assert.equal(
      componenteAcessivelDashboard(est06, {
        ...ADMIN_OK,
        role_global: 'operador',
        grupos_acesso: {
          is_admin: false,
          permissoes: { estoque_relatorios: ['view'], skus: ['view'] },
        },
      }),
      true,
    )
  })

  it('agrupa EST-07/08 e EST-11/12 no mesmo provedor e limita listagens a 10', async () => {
    const grupos = agruparComponentesPorProvedor(['EST-01', 'EST-07', 'EST-08', 'EST-11', 'EST-12'])
    assert.equal(grupos.grupos.get('suprimentos')?.length, 1)
    assert.equal(grupos.grupos.get('estoque')?.length, 4)

    let chamadasEstoque = 0
    let codigosRecebidos = []
    const resultado = await executarComponentesDashboard(
      {
        codigos: ['EST-06', 'EST-07', 'EST-08', 'EST-15'],
        filtros: { periodo: 'semana' },
        formatos: { 'EST-06': 'card', 'EST-07': 'tabela' },
      },
      {
        executarProvedor: async (provedorId, filtros, pedido) => {
          assert.equal(provedorId, 'estoque')
          assert.equal(filtros.periodo, 'semana')
          chamadasEstoque += 1
          codigosRecebidos = [...(pedido?.codigos ?? [])]
          return { data: PAYLOAD_ESTOQUE }
        },
      },
    )

    assert.equal(chamadasEstoque, 1)
    assert.deepEqual(codigosRecebidos, ['EST-06', 'EST-07', 'EST-08', 'EST-15'])
    assert.equal(resultado.ok, true)
    if (resultado.ok) {
      const consumo = resultado.componentes.find((item) => item.codigo === 'EST-07')
      assert.equal(consumo?.tipo, 'lista')
      if (consumo?.tipo === 'lista') {
        assert.equal(consumo.registros.length, 10)
        assert.equal(consumo.registros[0].unidade_estoque, 'UN')
        assert.equal(consumo.registros[1].unidade_estoque, 'KG')
      }
      const fill = resultado.componentes.find((item) => item.codigo === 'EST-15')
      assert.equal(fill?.tipo, 'lista')
      if (fill?.tipo === 'lista') {
        assert.equal('fill_rate_global' in (fill.registros[0] ?? {}), false)
      }
    }
  })

  it('não converte ausência de dados ou erro em zero e recusa fill rate global', () => {
    const vazio = mapearPayloadEstoque(
      { componentes: { 'EST-06': { tipo: 'indicador' } } },
      [obterComponenteCatalogoDashboard('EST-06')],
    )
    assert.equal('error' in vazio, true)

    const tabelaTerceiros = mapearPayloadEstoque(
      {
        componentes: {
          'EST-10': {
            tipo: 'lista',
            registros: [{ sku_codigo: 'A', unidade_estoque: 'UN', valor: 10 }],
          },
        },
      },
      [obterComponenteCatalogoDashboard('EST-10')],
      { 'EST-10': 'tabela' },
    )
    assert.equal('error' in tabelaTerceiros, false)

    const sql = fonte('supabase/migrations/20261223180000_p10_dash_estoque.sql')
    const legado = fonte('supabase/migrations/202609161800_est_rpc_relatorios.sql')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const provedor = fonte('src/lib/dashboard/estoque-relatorios.ts')
    const home = fonte('src/lib/dashboard/home.ts')
    assert.match(sql, /est_rpc_dashboard_estoque/)
    assert.match(sql, /preco_custo/)
    assert.match(sql, /horas_aprovacao IS NOT NULL/)
    assert.match(sql, /horas_primeira_baixa IS NOT NULL/)
    assert.match(sql, /fill_rate_por_sku_requisicao/)
    assert.match(sql, /valor_movimentado/)
    assert.match(sql, /familia_id = ANY \(v_familia_ids\)/)
    assert.match(sql, /LIMIT v_limite/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.est_rpc_dashboard_estoque.*service_role/)
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.est_rpc_dashboard_estoque.*service_role/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.est_rpc_relatorio/)
    assert.match(legado, /CREATE OR REPLACE FUNCTION public\.est_rpc_relatorio/)
    assert.match(provedor, /est_rpc_dashboard_estoque/)
    assert.match(provedor, /getEmpresaAddons/)
    assert.doesNotMatch(provedor, /createAdminClient|service_role/)
    assert.doesNotMatch(providers, /COUNT\(\*\)|GROUP BY/)
    assert.match(home, /getDashboardEstoqueRelatorios/)
    assert.equal(
      JSON.stringify(PAYLOAD_ESTOQUE.componentes['EST-15']).includes('fill_rate_global'),
      false,
    )
  })

  it('mantém navegação contextual e oculta destino agregado com famílias selecionadas', () => {
    const contexto = {
      role_global: 'admin',
      grupos_acesso: { is_admin: true, permissoes: {} },
      addons: { estoque: true, compras: true },
    }
    assert.equal(
      resolverDestinoGeralComponente({ codigo: 'EST-06', contexto }),
      '/cockpit/estoque/relatorios/valor-estoque',
    )
    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'EST-07',
        contexto,
        recorte: { familias: { modo: 'selecionadas', ids: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] } },
      }),
      null,
    )
    assert.equal(
      resolverDestinoGeralComponente({ codigo: 'EST-11', contexto }),
      '/cockpit/estoque/relatorios/lead-time-req',
    )
    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'EST-11',
        contexto,
        recorte: {
          periodo: 'mes',
          familias: { modo: 'todas', ids: [] },
        },
      }),
      null,
    )
  })

  it('executa home mista com uma consulta por provedor', async () => {
    let chamadas = 0
    const vistos = []
    const resultado = await executarDashboardHome({
      componentes: [
        { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
        { codigo: 'EST-06', formato: 'card', ordem: 2, largura: 3 },
        { codigo: 'EST-07', formato: 'tabela', ordem: 3, largura: 12 },
      ],
      contexto: {
        role_global: 'admin',
        grupos_acesso: { is_admin: true, permissoes: {} },
        addons: { estoque: true, compras: true },
      },
      executarProvedor: async (provedorId) => {
        chamadas += 1
        vistos.push(provedorId)
        if (provedorId === 'estoque') return { data: PAYLOAD_ESTOQUE }
        return {
          data: {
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
            previsoes: [],
          },
        }
      },
    })
    assert.equal(chamadas, 2)
    assert.deepEqual(vistos.sort(), ['estoque', 'suprimentos'])
    assert.equal('error' in resultado, false)
    if (!('error' in resultado)) {
      assert.equal(resultado.consultasProvedor, 2)
      assert.equal(resultado.itens.find((item) => item.codigo === 'EST-06')?.valor, 1500.5)
    }
  })
})
