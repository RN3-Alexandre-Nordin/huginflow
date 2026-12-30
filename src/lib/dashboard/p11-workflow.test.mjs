import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASHBOARD_CATALOGO,
  DASHBOARD_CODIGOS_SUPRIMENTOS,
  DASHBOARD_CODIGOS_WORKFLOW,
  componenteAcessivelDashboard,
  obterComponenteCatalogoDashboard,
  validarCatalogoDashboard,
} from './catalog.ts'
import { modeloPadraoSuprimentos, validarComponentesDashboard } from './configuracao.ts'
import { executarDashboardHome } from './home.ts'
import {
  agruparComponentesPorProvedor,
  executarComponentesDashboard,
  listarIdsProvedoresDashboard,
  mapearPayloadWorkflow,
} from './providers.ts'
import { resolverDestinoGeralComponente, resolverDestinoRegistroComponente } from './navegacao.ts'
import { consolidarSeriesRosca } from '../../components/dashboard/grafico-dashboard.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_OK = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  role_global: 'admin',
  ativo: true,
  addons: { estoque: true, compras: true, workflow: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const ADMIN_SEM_WORKFLOW = {
  ...ADMIN_OK,
  addons: { estoque: true, compras: true, workflow: false },
}

const PAYLOAD_WORKFLOW = {
  periodo: 'mes',
  familias_aplicaveis: false,
  componentes: {
    'WF-01': {
      tipo: 'grafico',
      valor: 12,
      total: 12,
      unidade: 'cards',
      series: [
        { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', categoria: 'Comercial', valor: 7 },
        { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', categoria: 'Comercial', valor: 5 },
      ],
      fonte: 'wf-carteira',
    },
    'WF-02': { tipo: 'indicador', valor: 3, fonte: 'wf-carteira' },
    'WF-03': { tipo: 'indicador', valor: 1500.5, fonte: 'wf-carteira' },
    'WF-04': {
      tipo: 'indicador',
      valor: 4,
      cards_fallback_finalizacao: 1,
      fonte: 'wf-receita',
    },
    'WF-05': { tipo: 'indicador', valor: 800, fonte: 'wf-receita' },
    'WF-06': { tipo: 'indicador', valor: 200, amostra: 4, fonte: 'wf-receita' },
    'WF-07': {
      tipo: 'lista',
      registros: [
        {
          pipeline_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          pipeline: 'Comercial',
          finalizados: 4,
          dias_medios: 5.2,
          dias_mediana: 4,
          cards_fallback_finalizacao: 1,
        },
      ],
      limiteRegistros: 10,
    },
    'WF-08': {
      tipo: 'lista',
      registros: Array.from({ length: 12 }, (_, index) => ({
        de_stage_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        de_etapa: `Etapa ${index + 1}`,
        para_stage_id: `00000000-0000-4000-8001-${String(index + 1).padStart(12, '0')}`,
        para_etapa: `Etapa ${index + 2}`,
        pipeline_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        movimentacoes: 12 - index,
      })),
      limiteRegistros: 10,
    },
    'WF-09': { tipo: 'indicador', valor: 420, fonte: 'wf-forecast' },
    'WF-10': {
      tipo: 'lista',
      registros: [
        {
          pipeline_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          pipeline: 'Comercial',
          stage_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          etapa: 'Proposta',
          cards: 6,
          valor_aberto: 900,
        },
      ],
      limiteRegistros: 10,
    },
    'WF-11': {
      tipo: 'lista',
      registros: [
        {
          responsavel_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          responsavel: 'Ana',
          movimentacoes: 8,
          finalizados: 2,
          valor_finalizado: 300,
          cards_fallback_finalizacao: 0,
        },
        {
          responsavel_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          responsavel: 'Ana',
          movimentacoes: 3,
          finalizados: 1,
          valor_finalizado: 100,
          cards_fallback_finalizacao: 1,
        },
      ],
      limiteRegistros: 10,
    },
  },
}

describe('P11 componentes de Workflow no catálogo configurável', () => {
  it('preserva P01–P10 e cadastra somente WF-01 a WF-11 autorizados', () => {
    assert.deepEqual(
      modeloPadraoSuprimentos().map((item) => item.codigo),
      [...DASHBOARD_CODIGOS_SUPRIMENTOS],
    )
    assert.equal(DASHBOARD_CATALOGO.filter((item) => !item.codigo.startsWith('WF-') && !item.codigo.startsWith('OMN-')).length, 31)
    for (const codigo of DASHBOARD_CODIGOS_WORKFLOW) {
      const componente = obterComponenteCatalogoDashboard(codigo)
      assert.ok(componente)
      assert.equal(componente.provedorId, 'workflow')
      assert.equal(componente.modulo, 'workflow')
      assert.equal(componente.situacao, 'disponivel')
      assert.equal(componente.descricao.includes('Famílias de SKU não se aplicam ao Workflow'), true)
    }
    assert.equal(obterComponenteCatalogoDashboard('WF-12'), null)
    assert.deepEqual([...obterComponenteCatalogoDashboard('WF-01').formatosPermitidos], [
      'card',
      'barras',
      'rosca',
    ])
    assert.equal(obterComponenteCatalogoDashboard('WF-04')?.descricao.includes('vendas ganhas'), true)
    assert.equal(obterComponenteCatalogoDashboard('WF-05')?.descricao.includes('faturamento'), true)
    assert.equal(obterComponenteCatalogoDashboard('WF-08')?.descricao.includes('taxa de conversão'), true)
    assert.equal(obterComponenteCatalogoDashboard('WF-09')?.descricao.includes('receita garantida'), true)
    assert.deepEqual(validarCatalogoDashboard(listarIdsProvedoresDashboard()), [])
    assert.equal(DASHBOARD_CATALOGO.filter((item) => !item.codigo.startsWith('OMN-')).length, 42)
  })

  it('exige addon Workflow e não libera componentes sem o addon', () => {
    const wf01 = obterComponenteCatalogoDashboard('WF-01')
    assert.equal(componenteAcessivelDashboard(wf01, ADMIN_OK), true)
    assert.equal(componenteAcessivelDashboard(wf01, ADMIN_SEM_WORKFLOW), false)
    assert.equal(
      componenteAcessivelDashboard(wf01, { ...ADMIN_OK, role_global: 'operador' }),
      true,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'WF-01', formato: 'rosca', ordem: 1, largura: 6 }],
        ADMIN_OK,
      ).ok,
      true,
    )
  })

  it('agrupa Workflow em uma chamada, reusa carteira/receita e limita listagens a 10', async () => {
    const grupos = agruparComponentesPorProvedor(['WF-01', 'WF-02', 'WF-03', 'EST-06'])
    assert.equal(grupos.grupos.get('workflow')?.length, 3)
    assert.equal(grupos.grupos.get('estoque')?.length, 1)

    let chamadas = 0
    let codigosRecebidos = []
    const resultado = await executarComponentesDashboard(
      {
        codigos: ['WF-01', 'WF-04', 'WF-06', 'WF-08'],
        filtros: { periodo: 'semana' },
        formatos: { 'WF-01': 'rosca', 'WF-04': 'card', 'WF-08': 'tabela' },
      },
      {
        executarProvedor: async (provedorId, filtros, pedido) => {
          assert.equal(provedorId, 'workflow')
          assert.equal(filtros.periodo, 'semana')
          chamadas += 1
          codigosRecebidos = [...(pedido?.codigos ?? [])]
          return { data: PAYLOAD_WORKFLOW }
        },
      },
    )

    assert.equal(chamadas, 1)
    assert.deepEqual(codigosRecebidos, ['WF-01', 'WF-04', 'WF-06', 'WF-08'])
    assert.equal(resultado.ok, true)
    if (resultado.ok) {
      const ativos = resultado.componentes.find((item) => item.codigo === 'WF-01')
      assert.equal(ativos?.tipo, 'grafico')
      if (ativos?.tipo === 'grafico') {
        assert.equal(ativos.series.length, 2)
        assert.equal(ativos.series[0].categoria, 'Comercial')
        assert.equal(ativos.series[1].categoria, 'Comercial')
        assert.notEqual(ativos.series[0].id, ativos.series[1].id)
      }
      const movimentos = resultado.componentes.find((item) => item.codigo === 'WF-08')
      assert.equal(movimentos?.tipo, 'lista')
      if (movimentos?.tipo === 'lista') assert.equal(movimentos.registros.length, 10)
      const medio = resultado.componentes.find((item) => item.codigo === 'WF-06')
      assert.equal(medio?.tipo, 'indicador')
      if (medio?.tipo === 'indicador') assert.equal(medio.valor, 200)
    }
  })

  it('não converte incompatibilidade de famílias, fallback ou ausência de dados em totais enganosos', () => {
    const incompativel = mapearPayloadWorkflow(
      {
        componentes: {
          'WF-01': {
            tipo: 'incompativel',
            error: 'WF-01: Famílias de SKU não se aplicam ao Workflow.',
          },
        },
      },
      [obterComponenteCatalogoDashboard('WF-01')],
    )
    assert.equal('error' in incompativel, true)

    const sql = fonte('supabase/migrations/20261223220000_p11_dash_workflow.sql')
    const legado = fonte('supabase/migrations/202609161900_crm_rpc_relatorio.sql')
    const provedor = fonte('src/lib/dashboard/workflow-relatorios.ts')
    const providers = fonte('src/lib/dashboard/providers.ts')
    assert.match(sql, /crm_rpc_dashboard_workflow/)
    assert.match(sql, /GROUP BY c.pipeline_id/)
    assert.match(sql, /GROUP BY h.de_stage_id, h.para_stage_id/)
    assert.match(sql, /GROUP BY c.responsavel_id/)
    assert.match(sql, /finalizado_em IS NULL/)
    assert.match(sql, /Famílias de SKU não se aplicam ao Workflow/)
    assert.match(sql, /v_precisa_carteira/)
    assert.match(sql, /v_precisa_receita/)
    assert.match(sql, /SUM\(c.valor\).*\/ COUNT\(\*\)/s)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.crm_rpc_dashboard_workflow.*service_role/)
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.crm_rpc_dashboard_workflow.*service_role/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.crm_rpc_relatorio/)
    assert.doesNotMatch(sql, /pct_do_funil/)
    assert.match(legado, /CREATE OR REPLACE FUNCTION public\.crm_rpc_relatorio/)
    assert.match(provedor, /crm_rpc_dashboard_workflow/)
    assert.match(provedor, /componenteAcessivelDashboard/)
    assert.match(provedor, /p_dashboard_id/)
    assert.doesNotMatch(provedor, /createAdminClient|service_role/)
    assert.doesNotMatch(providers, /COUNT\(\*\)|GROUP BY/)
  })

  it('registra navegação autorizada e oculta relatório agregado com famílias selecionadas', () => {
    const contexto = {
      role_global: 'admin',
      grupos_acesso: { is_admin: true, permissoes: {} },
      addons: { workflow: true },
    }
    assert.equal(
      resolverDestinoGeralComponente({ codigo: 'WF-01', contexto }),
      '/cockpit/relatorios/wf-carteira',
    )
    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'WF-01',
        contexto,
        recorte: { familias: { modo: 'selecionadas', ids: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] } },
      }),
      '/cockpit/relatorios/wf-carteira',
    )
    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'WF-04',
        contexto,
        recorte: { periodo: 'mes', familias: { modo: 'todas', ids: [] } },
      }),
      null,
    )
    assert.equal(
      resolverDestinoRegistroComponente({
        codigo: 'WF-07',
        contexto,
        registro: { pipeline_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      }),
      '/cockpit/crm/funis/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    )
  })

  it('consolida a rosca em Outros e executa home mista com uma consulta por provedor', async () => {
    const consolidada = consolidarSeriesRosca(
      Array.from({ length: 10 }, (_, index) => ({
        id: `id-${index + 1}`,
        categoria: `Cat ${index + 1}`,
        valor: 10 - index,
      })),
    )
    assert.equal(consolidada.length, 9)
    assert.equal(consolidada.at(-1)?.categoria, 'Outros')
    assert.equal(consolidada.at(-1)?.valor, 3)

    let chamadas = 0
    const vistos = []
    const resultado = await executarDashboardHome({
      componentes: [
        { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
        { codigo: 'WF-01', formato: 'rosca', ordem: 2, largura: 6 },
        { codigo: 'WF-07', formato: 'tabela', ordem: 3, largura: 12 },
      ],
      contexto: {
        role_global: 'admin',
        grupos_acesso: { is_admin: true, permissoes: {} },
        addons: { estoque: true, compras: true, workflow: true },
      },
      executarProvedor: async (provedorId) => {
        chamadas += 1
        vistos.push(provedorId)
        if (provedorId === 'workflow') return { data: PAYLOAD_WORKFLOW }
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
    assert.deepEqual(vistos.sort(), ['suprimentos', 'workflow'])
    assert.equal('error' in resultado, false)
    if (!('error' in resultado)) {
      const rosca = resultado.itens.find((item) => item.codigo === 'WF-01')
      assert.equal(rosca?.estado, 'ok')
      assert.equal(rosca?.series?.[0]?.categoria, 'Comercial')
      const ciclo = resultado.itens.find((item) => item.codigo === 'WF-07')
      assert.equal(ciclo?.registros?.[0]?.cards_fallback_finalizacao, 1)
    }
  })
})
