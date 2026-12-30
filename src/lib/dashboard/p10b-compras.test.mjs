import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASHBOARD_CATALOGO,
  DASHBOARD_CODIGOS_COMPRAS,
  DASHBOARD_CODIGOS_SUPRIMENTOS,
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
  mapearPayloadCompras,
} from './providers.ts'
import { resolverDestinoGeralComponente, resolverDestinoRegistroComponente } from './navegacao.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_OK = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  role_global: 'admin',
  ativo: true,
  addons: { estoque: true, compras: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const ADMIN_SO_COMPRAS = {
  ...ADMIN_OK,
  addons: { estoque: false, compras: true },
}

const PAYLOAD_COMPRAS = {
  periodo: 'mes',
  componentes: {
    'COM-05': {
      tipo: 'lista',
      registros: [
        { tipo: 'Material produtivo', quantidade: 2, valor: 150, criterio: 'valor_pedido' },
        { tipo: 'Consumo', quantidade: 1, valor: 40, criterio: 'valor_pedido' },
      ],
      limiteRegistros: 10,
      fonte: 'compras-por-tipo',
    },
    'COM-06': {
      tipo: 'lista',
      registros: Array.from({ length: 12 }, (_, index) => ({
        pedido_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        pedido: `PC-${index + 1}`,
        decisao: index % 2 === 0 ? 'Aprovado' : 'Recusado',
      })),
      limiteRegistros: 10,
    },
    'COM-12': { tipo: 'indicador', valor: 3, fonte: 'pre-titulos-parados' },
    'COM-14': {
      tipo: 'lista',
      registros: [{ sku: 'SKU-1', quantidade_sugerida: 4, unidade_estoque: 'UN' }],
      limiteRegistros: 10,
    },
    'COM-16': {
      tipo: 'lista',
      registros: [
        {
          pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          pedido: 'PC-1',
          unidade: 'UN',
          qtd_pedido: 10,
          qtd_recebida: 4,
          situacao: 'Parcial',
        },
        {
          pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          pedido: 'PC-1',
          unidade: 'KG',
          qtd_pedido: 2,
          qtd_recebida: 2,
          situacao: 'Recebido',
        },
      ],
      limiteRegistros: 10,
    },
  },
}

describe('P10-B componentes de Compras no catálogo configurável', () => {
  it('preserva o modelo padrão de Suprimentos e cadastra somente COM-05 a COM-16', () => {
    assert.deepEqual(
      modeloPadraoSuprimentos().map((item) => item.codigo),
      [...DASHBOARD_CODIGOS_SUPRIMENTOS],
    )
    assert.equal(modeloPadraoSuprimentos().length, 9)
    for (const codigo of DASHBOARD_CODIGOS_COMPRAS) {
      const componente = obterComponenteCatalogoDashboard(codigo)
      assert.ok(componente)
      assert.equal(componente.provedorId, 'compras')
      assert.equal(componente.modulo, 'compras')
      assert.equal(componente.situacao, 'disponivel')
      assert.equal(componente.limiteRegistros == null || componente.limiteRegistros === 10, true)
    }
    assert.equal(obterComponenteCatalogoDashboard('COM-17'), null)
    assert.equal(obterComponenteCatalogoDashboard('COM-05')?.descricao.includes('gasto realizado'), true)
    assert.equal(obterComponenteCatalogoDashboard('COM-06')?.descricao.includes('decisões'), true)
    assert.equal(obterComponenteCatalogoDashboard('COM-12')?.formatosPermitidos.includes('card'), true)
    assert.equal(obterComponenteCatalogoDashboard('COM-12')?.descricao.includes('contas a pagar efetivas'), true)
    assert.deepEqual(validarCatalogoDashboard(listarIdsProvedoresDashboard()), [])
    assert.equal(DASHBOARD_CATALOGO.filter((item) => !item.codigo.startsWith('OMN-')).length, 42)
    assert.equal(DASHBOARD_CATALOGO.filter((item) => item.codigo.startsWith('COM-')).length, 16)
  })

  it('exige addon e permissões individuais, inclusive Estoque no COM-14', () => {
    const com05 = obterComponenteCatalogoDashboard('COM-05')
    const com14 = obterComponenteCatalogoDashboard('COM-14')
    assert.equal(componenteAcessivelDashboard(com05, ADMIN_OK), true)
    assert.equal(componenteAcessivelDashboard(com05, ADMIN_SO_COMPRAS), true)
    assert.equal(componenteAcessivelDashboard(com14, ADMIN_OK), true)
    assert.equal(componenteAcessivelDashboard(com14, ADMIN_SO_COMPRAS), false)
    assert.equal(
      componenteAcessivelDashboard(com05, { ...ADMIN_OK, addons: { estoque: true, compras: false } }),
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'COM-05', formato: 'tabela', ordem: 1, largura: 12 }],
        ADMIN_OK,
      ).ok,
      true,
    )
  })

  it('agrupa Compras em uma chamada, limita a 10 e não mistura unidades', async () => {
    const grupos = agruparComponentesPorProvedor(['COM-01', 'COM-05', 'COM-16', 'EST-06'])
    assert.equal(grupos.grupos.get('suprimentos')?.length, 1)
    assert.equal(grupos.grupos.get('compras')?.length, 2)
    assert.equal(grupos.grupos.get('estoque')?.length, 1)

    let chamadas = 0
    let codigosRecebidos = []
    const resultado = await executarComponentesDashboard(
      {
        codigos: ['COM-05', 'COM-06', 'COM-12', 'COM-16'],
        filtros: { periodo: 'semana' },
        formatos: { 'COM-12': 'card', 'COM-05': 'tabela' },
      },
      {
        executarProvedor: async (provedorId, filtros, pedido) => {
          assert.equal(provedorId, 'compras')
          assert.equal(filtros.periodo, 'semana')
          chamadas += 1
          codigosRecebidos = [...(pedido?.codigos ?? [])]
          return { data: PAYLOAD_COMPRAS }
        },
      },
    )

    assert.equal(chamadas, 1)
    assert.deepEqual(codigosRecebidos, ['COM-05', 'COM-06', 'COM-12', 'COM-16'])
    assert.equal(resultado.ok, true)
    if (resultado.ok) {
      const decisoes = resultado.componentes.find((item) => item.codigo === 'COM-06')
      assert.equal(decisoes?.tipo, 'lista')
      if (decisoes?.tipo === 'lista') assert.equal(decisoes.registros.length, 10)
      const progresso = resultado.componentes.find((item) => item.codigo === 'COM-16')
      assert.equal(progresso?.tipo, 'lista')
      if (progresso?.tipo === 'lista') {
        assert.equal(progresso.registros[0].unidade, 'UN')
        assert.equal(progresso.registros[1].unidade, 'KG')
      }
      const pretitulos = resultado.componentes.find((item) => item.codigo === 'COM-12')
      assert.equal(pretitulos?.tipo, 'indicador')
      if (pretitulos?.tipo === 'indicador') assert.equal(pretitulos.valor, 3)
    }
  })

  it('não converte incompatibilidade, Atlas ou ausência de dados em totais enganosos', () => {
    const incompativel = mapearPayloadCompras(
      {
        componentes: {
          'COM-12': {
            tipo: 'incompativel',
            error: 'COM-12: Componente incompatível com a segmentação por famílias.',
          },
        },
      },
      [obterComponenteCatalogoDashboard('COM-12')],
    )
    assert.equal('error' in incompativel, true)

    const sql = fonte('supabase/migrations/20261223200000_p10b_dash_compras.sql')
    const legado = fonte('supabase/migrations/202610051200_compras_fase9_relatorios.sql')
    const p02 = fonte('supabase/migrations/20261223120000_p09_dash_familias.sql')
    const provedor = fonte('src/lib/dashboard/compras-relatorios.ts')
    const providers = fonte('src/lib/dashboard/providers.ts')
    assert.match(sql, /com_rpc_dashboard_compras/)
    assert.match(sql, /valor_itens_familia/)
    assert.match(sql, /planilha_pedido_modelo = 'atlas'/)
    assert.match(sql, /com_rpc_necessidade_compras/)
    assert.match(sql, /quantidade_sugerida_positiva|p02_quantidade_sugerida_positiva/)
    assert.match(sql, /quantidade_recebida/)
    assert.match(sql, /GROUP BY v.pedido_id, ped.numero, COALESCE\(v.unidade/)
    assert.match(sql, /LIMIT v_limite/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /sk.familia_id = ANY \(v_familia_ids\)/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.com_rpc_relatorio\(/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.com_rpc_necessidade_compras/)
    assert.match(legado, /CREATE OR REPLACE FUNCTION public\.com_rpc_relatorio/)
    assert.match(p02, /quantidade_sugerida > 0/)
    assert.match(provedor, /com_rpc_dashboard_compras/)
    assert.doesNotMatch(provedor, /createAdminClient|service_role/)
    assert.doesNotMatch(providers, /COUNT\(\*\)|GROUP BY/)
  })

  it('registra navegação autorizada e oculta relatório agregado com famílias selecionadas', () => {
    const contexto = {
      role_global: 'admin',
      grupos_acesso: { is_admin: true, permissoes: {} },
      addons: { estoque: true, compras: true },
    }
    assert.equal(
      resolverDestinoGeralComponente({ codigo: 'COM-05', contexto }),
      '/cockpit/compras/relatorios/compras-por-tipo',
    )
    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'COM-14',
        contexto,
        recorte: { familias: { modo: 'selecionadas', ids: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] } },
      }),
      null,
    )
    assert.equal(
      resolverDestinoRegistroComponente({
        codigo: 'COM-16',
        contexto,
        registro: { pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
      }),
      '/cockpit/compras/pedidos/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    )
    assert.equal(
      resolverDestinoRegistroComponente({
        codigo: 'COM-15',
        contexto,
        registro: {
          pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          caixa_id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        },
      }),
      '/cockpit/compras/pedidos/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/caixas/bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
    )
  })

  it('executa home mista com uma consulta por provedor', async () => {
    let chamadas = 0
    const vistos = []
    const resultado = await executarDashboardHome({
      componentes: [
        { codigo: 'COM-01', formato: 'card', ordem: 1, largura: 6 },
        { codigo: 'COM-05', formato: 'tabela', ordem: 2, largura: 12 },
        { codigo: 'EST-06', formato: 'card', ordem: 3, largura: 3 },
      ],
      contexto: {
        role_global: 'admin',
        grupos_acesso: { is_admin: true, permissoes: {} },
        addons: { estoque: true, compras: true },
      },
      executarProvedor: async (provedorId) => {
        chamadas += 1
        vistos.push(provedorId)
        if (provedorId === 'compras') return { data: PAYLOAD_COMPRAS }
        if (provedorId === 'estoque') {
          return { data: { componentes: { 'EST-06': { tipo: 'indicador', valor: 10 } } } }
        }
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
    assert.equal(chamadas, 3)
    assert.deepEqual(vistos.sort(), ['compras', 'estoque', 'suprimentos'])
    assert.equal('error' in resultado, false)
  })
})
