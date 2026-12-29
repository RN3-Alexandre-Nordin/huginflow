import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASHBOARD_CATALOGO,
  DASHBOARD_CODIGOS_COMPRAS,
  DASHBOARD_CODIGOS_ESTOQUE,
  DASHBOARD_CODIGOS_WORKFLOW,
  DASHBOARD_CODIGOS_SUPRIMENTOS,
  DASHBOARD_NAVEGACOES,
  componenteAcessivelDashboard,
  formatoPermitidoNoComponente,
  listarMetadadosCatalogoDashboard,
  obterComponenteCatalogoDashboard,
  resolverDestinoDashboard,
  situacaoPermiteExecucao,
  validarCatalogoDashboard,
} from './catalog.ts'
import {
  agruparComponentesPorProvedor,
  executarComponentesDashboard,
  listarIdsProvedoresDashboard,
  mapearPayloadSuprimentos,
  obterProvedorDashboard,
} from './providers.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_OK = {
  role_global: 'admin',
  addons: { estoque: true, compras: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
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
  previsoes: Array.from({ length: 12 }, (_, index) => ({
    pedido_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    numero: `PC-${index + 1}`,
    fornecedor: 'Fornecedor',
    previsao_chegada: '2026-12-22',
    situacao: 'Previsto',
  })),
}

describe('P05 catálogo central de componentes de dashboard', () => {
  it('cadastra somente os nove códigos estáveis de Suprimentos, sem duplicidade', () => {
    const metadados = listarMetadadosCatalogoDashboard()
    const codigos = metadados.map((item) => item.codigo)
    assert.deepEqual(codigos.slice(0, 9), [...DASHBOARD_CODIGOS_SUPRIMENTOS])
    assert.deepEqual(codigos.slice(9, 19), [...DASHBOARD_CODIGOS_ESTOQUE])
    assert.deepEqual(codigos.slice(19, 31), [...DASHBOARD_CODIGOS_COMPRAS])
    assert.equal(new Set(codigos).size, 52)
    assert.equal(DASHBOARD_CATALOGO.length, 52)
    assert.equal(obterComponenteCatalogoDashboard('EST-01')?.nome, 'Requisições aguardando separação')
    assert.equal(obterComponenteCatalogoDashboard('COM-04')?.nome, 'Listagem de próximas entregas')
  })

  it('mantém formato padrão dentro dos formatos permitidos e só registra o que existe hoje', () => {
    for (const componente of DASHBOARD_CATALOGO.filter((item) =>
      DASHBOARD_CODIGOS_SUPRIMENTOS.includes(item.codigo),
    )) {
      assert.equal(formatoPermitidoNoComponente(componente, componente.formatoPadrao), true)
      assert.equal(componente.formatosPermitidos.includes(componente.formatoPadrao), true)
      assert.equal(formatoPermitidoNoComponente(componente, 'rosca'), false)
      assert.equal(formatoPermitidoNoComponente(componente, 'barras'), false)
      assert.equal(formatoPermitidoNoComponente(componente, 'linhas'), false)
      if (componente.codigo === 'COM-04') {
        assert.deepEqual([...componente.formatosPermitidos], ['tabela'])
        assert.equal(componente.formatoPadrao, 'tabela')
      } else {
        assert.deepEqual([...componente.formatosPermitidos], ['card'])
        assert.equal(componente.formatoPadrao, 'card')
      }
    }
  })

  it('aponta todos os componentes ao provedor compartilhado de Suprimentos', () => {
    const provedores = listarIdsProvedoresDashboard()
    assert.deepEqual([...provedores], ['suprimentos', 'estoque', 'compras', 'workflow', 'omnichannel'])
    assert.equal(obterProvedorDashboard('suprimentos')?.acao, 'getSuprimentosDashboard')
    assert.equal(obterProvedorDashboard('suprimentos')?.rpc, 'est_rpc_dashboard_suprimentos')
    assert.equal(obterProvedorDashboard('inexistente'), null)

    for (const componente of DASHBOARD_CATALOGO.filter((item) =>
      DASHBOARD_CODIGOS_SUPRIMENTOS.includes(item.codigo),
    )) {
      assert.equal(componente.provedorId, 'suprimentos')
      assert.ok(obterProvedorDashboard(componente.provedorId))
    }

    assert.deepEqual(validarCatalogoDashboard(provedores), [])
  })

  it('libera consulta por KPI com addons e permissões das fontes, sem gate de administrador', () => {
    for (const componente of DASHBOARD_CATALOGO.filter((item) =>
      DASHBOARD_CODIGOS_SUPRIMENTOS.includes(item.codigo),
    )) {
      assert.equal(componente.acesso.rn3Only, false)
      assert.equal(componente.acesso.somenteAdminEmpresa, false)
      assert.equal(componenteAcessivelDashboard(componente, ADMIN_OK), true)
      assert.equal(
        componenteAcessivelDashboard(componente, { ...ADMIN_OK, role_global: 'superadmin' }),
        false,
      )
      assert.equal(componenteAcessivelDashboard(componente, null), false)
    }

    const soEstoque = {
      role_global: 'operador',
      addons: { estoque: true, compras: false },
      grupos_acesso: {
        is_admin: false,
        permissoes: { estoque: ['view'], estoque_requisicoes: ['view'], skus: ['view'] },
      },
    }
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('EST-01'), soEstoque), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('EST-05'), soEstoque), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-01'), soEstoque), false)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-03'), soEstoque), false)

    const soCompras = {
      role_global: 'operador',
      addons: { estoque: false, compras: true },
      grupos_acesso: {
        is_admin: false,
        permissoes: { compras_pedidos: ['view'], leads: ['view'] },
      },
    }
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-01'), soCompras), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-02'), soCompras), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-04'), soCompras), true)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('EST-01'), soCompras), false)
    assert.equal(componenteAcessivelDashboard(obterComponenteCatalogoDashboard('COM-03'), soCompras), false)
  })

  it('limita a listagem COM-04 a 10 registros e não inventa filtro de família', () => {
    const lista = obterComponenteCatalogoDashboard('COM-04')
    assert.equal(lista?.limiteRegistros, 10)
    assert.equal(lista?.categoria, 'lista_acompanhamento')

    for (const componente of DASHBOARD_CATALOGO.filter((item) =>
      DASHBOARD_CODIGOS_SUPRIMENTOS.includes(item.codigo),
    )) {
      assert.equal(componente.filtros.includes('familia'), false)
      if (componente.codigo === 'EST-04') {
        assert.deepEqual([...componente.filtros], ['periodo'])
      } else {
        assert.deepEqual([...componente.filtros], [])
      }
      if (componente.codigo !== 'COM-04') {
        assert.equal(componente.limiteRegistros, null)
      }
    }

    const mapeado = mapearPayloadSuprimentos(PAYLOAD_OK, [lista])
    assert.equal('error' in mapeado, false)
    if (!('error' in mapeado)) {
      assert.equal(mapeado.componentes[0].tipo, 'lista')
      if (mapeado.componentes[0].tipo === 'lista') {
        assert.equal(mapeado.componentes[0].registros.length, 10)
        assert.equal(mapeado.componentes[0].limiteRegistros, 10)
      }
    }
  })

  it('rejeita componente desconhecido, em revisão ou planejado', async () => {
    assert.equal(obterComponenteCatalogoDashboard('XYZ-99'), null)
    assert.equal(obterComponenteCatalogoDashboard(''), null)
    assert.equal(situacaoPermiteExecucao('disponivel'), true)
    assert.equal(situacaoPermiteExecucao('revisao'), false)
    assert.equal(situacaoPermiteExecucao('planejado'), false)

    const desconhecido = agruparComponentesPorProvedor(['EST-01', 'ABC-00'])
    assert.equal(desconhecido.error, 'Componente de dashboard desconhecido.')
    assert.equal(desconhecido.codigo, 'ABC-00')

    const execucao = await executarComponentesDashboard(
      { codigos: ['NAO-EXISTE'] },
      { executarProvedor: async () => ({ data: PAYLOAD_OK }) },
    )
    assert.equal(execucao.ok, false)
    if (!execucao.ok) {
      assert.equal(execucao.error, 'Componente de dashboard desconhecido.')
    }
  })

  it('não consulta dados ao listar metadados e agrupa o mesmo provedor em uma chamada', async () => {
    const catalogo = fonte('src/lib/dashboard/catalog.ts')
    const tipos = fonte('src/lib/dashboard/types.ts')
    assert.doesNotMatch(catalogo, /createClient|supabase|\.rpc\(|from\(/)
    assert.doesNotMatch(tipos, /createClient|supabase|\.rpc\(/)

    let chamadas = 0
    const resultado = await executarComponentesDashboard(
      { codigos: ['EST-01', 'COM-01', 'COM-04'], filtros: { periodo: 'semana' } },
      {
        executarProvedor: async (provedorId, filtros) => {
          chamadas += 1
          assert.equal(provedorId, 'suprimentos')
          assert.equal(filtros.periodo, 'semana')
          return { data: PAYLOAD_OK }
        },
      },
    )

    assert.equal(chamadas, 1)
    assert.equal(resultado.ok, true)
    if (resultado.ok) {
      assert.deepEqual([...resultado.provedoresConsultados], ['suprimentos'])
      assert.equal(resultado.componentes.length, 3)
      assert.equal(resultado.componentes[0].tipo, 'indicador')
      if (resultado.componentes[0].tipo === 'indicador') {
        assert.equal(resultado.componentes[0].valor, 4)
      }
    }
  })

  it('não transforma erro ou ausência de autorização em zero e recusa SQL, URL ou RPC do cliente', async () => {
    const negado = await executarComponentesDashboard(
      { codigos: ['EST-01'] },
      {
        executarProvedor: async () => ({
          error: 'Dashboard de suprimentos disponível apenas ao administrador da empresa.',
        }),
      },
    )
    assert.equal(negado.ok, false)
    if (!negado.ok) {
      assert.match(negado.error, /administrador/)
    }

    const incompleto = mapearPayloadSuprimentos({ kpis: { requisicoes_aguardando_separacao: 0 } }, [
      obterComponenteCatalogoDashboard('EST-02'),
    ])
    assert.equal('error' in incompleto, true)

    const sql = await executarComponentesDashboard({
      codigos: ['EST-01'],
      sql: 'select 1',
    })
    assert.equal(sql.ok, false)

    const rpc = await executarComponentesDashboard({
      codigos: ['EST-01'],
      rpc: 'est_rpc_dashboard_suprimentos',
    })
    assert.equal(rpc.ok, false)

    const url = await executarComponentesDashboard({
      codigos: ['COM-04'],
      url: 'https://exemplo.invalido',
    })
    assert.equal(url.ok, false)

    const familia = await executarComponentesDashboard({
      codigos: ['EST-01'],
      filtros: { familia: 'A' },
    })
    assert.equal(familia.ok, false)
  })

  it('resolve somente destinos registrados e reutiliza a ação existente sem duplicar fórmula', () => {
    const destinos = DASHBOARD_NAVEGACOES.map((item) => item.id)
    assert.deepEqual(destinos.slice(0, 4), [
      'estoque.requisicoes.em_separacao',
      'estoque.requisicoes.atendida_parcial',
      'compras.pedidos.lista',
      'compras.pedidos.detalhe',
    ])

    assert.deepEqual(resolverDestinoDashboard('estoque.requisicoes.em_separacao'), {
      href: '/cockpit/estoque/requisicoes?status=em_separacao',
    })
    assert.deepEqual(
      resolverDestinoDashboard('compras.pedidos.detalhe', {
        pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      }),
      { href: '/cockpit/compras/pedidos/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
    )
    assert.equal('error' in resolverDestinoDashboard('https://evil.example'), true)
    assert.equal(
      'error' in resolverDestinoDashboard('compras.pedidos.detalhe', { pedido_id: '../admin' }),
      true,
    )

    const providers = fonte('src/lib/dashboard/providers.ts')
    const actions = fonte('src/app/(app)/cockpit/suprimentos-cockpit-actions.ts')
    assert.match(providers, /getSuprimentosDashboard/)
    assert.match(providers, /est_rpc_dashboard_suprimentos/)
    assert.doesNotMatch(providers, /COUNT\(\*\)|estoque_minimo|com_rpc_necessidade_compras/)
    assert.match(actions, /export async function getSuprimentosDashboard/)
    assert.match(actions, /est_rpc_dashboard_suprimentos/)
    assert.match(actions, /Dashboard associado obrigatório para esta consulta/)
    assert.match(actions, /salvarDashboardGerencialPreferido/)
  })
})
