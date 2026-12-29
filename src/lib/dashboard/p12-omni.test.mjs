import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASHBOARD_CATALOGO,
  DASHBOARD_CODIGOS_OMNI,
  DASHBOARD_CODIGOS_SUPRIMENTOS,
  componenteAcessivelDashboard,
  obterComponenteCatalogoDashboard,
  resolverDestinoDashboard,
  validarCatalogoDashboard,
} from './catalog.ts'
import { modeloPadraoSuprimentos, validarComponentesDashboard } from './configuracao.ts'
import { executarDashboardHome } from './home.ts'
import {
  agruparComponentesPorProvedor,
  executarComponentesDashboard,
  listarIdsProvedoresDashboard,
  mapearPayloadOmni,
} from './providers.ts'
import { resolverDestinoGeralComponente, resolverDestinoRegistroComponente } from './navegacao.ts'
import {
  ordenarSerieTemporal,
  serieTemporalSemEventos,
} from '../../components/dashboard/grafico-dashboard.ts'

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

const ADMIN_SEM_OMNI = {
  ...ADMIN_OK,
  addons: { estoque: true, compras: true, workflow: true, omni: false },
}

const SESSAO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SESSAO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const PAYLOAD_OMNI = {
  periodo: 'mes',
  inicio: '2026-12-01',
  fim: '2026-12-31',
  fuso: 'America/Sao_Paulo',
  familias_aplicaveis: false,
  componentes: {
    'OMN-01': { tipo: 'indicador', valor: 12, fonte: 'omni-fila', populacao: 'conversas_abertas' },
    'OMN-02': {
      tipo: 'lista',
      valor: 3,
      registros: [
        {
          sessao_id: SESSAO_A,
          contato: 'Ana',
          canal: 'WhatsApp',
          status: 'human',
          tempo_aberto_seg: 7200,
          last_message: 'não deve aparecer',
        },
        {
          sessao_id: SESSAO_B,
          contato: 'Bruno',
          canal: 'WhatsApp',
          status: 'human',
          tempo_aberto_seg: 3600,
        },
      ],
      limiteRegistros: 10,
      populacao: 'atendimento_humano_sem_responsavel',
    },
    'OMN-03': { tipo: 'indicador', valor: 7, fonte: 'omni-fila' },
    'OMN-04': { tipo: 'indicador', valor: 5, fonte: 'omni-fila' },
    'OMN-05': {
      tipo: 'grafico',
      valor: 9,
      total: 9,
      unidade: 'conversas',
      series: [
        { id: '2026-12-03', categoria: '2026-12-03', valor: 4 },
        { id: '2026-12-01', categoria: '2026-12-01', valor: 2 },
        { id: '2026-12-02', categoria: '2026-12-02', valor: 3 },
      ],
      fuso: 'America/Sao_Paulo',
      periodo: 'mes',
      inicio: '2026-12-01',
      fim: '2026-12-31',
    },
    'OMN-06': {
      tipo: 'grafico',
      valor: 0,
      total: 0,
      unidade: 'mensagens',
      series: [
        { id: '2026-12-01', categoria: '2026-12-01', valor: 0 },
        { id: '2026-12-02', categoria: '2026-12-02', valor: 0 },
      ],
    },
    'OMN-07': {
      tipo: 'indicador',
      valor: 4,
      encerramentos_fallback_legado: 1,
      criterio: 'data_encerramento_nao_abertura',
    },
    'OMN-08': { tipo: 'indicador', valor: null, amostra: 0, sem_amostra: true },
    'OMN-10': {
      tipo: 'lista',
      registros: [{ dia_semana: 'Seg', hora: 9, mensagens: 11, dow: 1 }],
      limiteRegistros: 168,
    },
    'OMN-11': {
      tipo: 'lista',
      valor: 9,
      registros: [
        { canal: 'WhatsApp', conversas: 7, encerradas_coorte: 2 },
        { canal: 'Sem canal', conversas: 2, encerradas_coorte: 1 },
      ],
      limiteRegistros: 10,
    },
  },
}

describe('P12 componentes de Omnichannel no catálogo configurável', () => {
  it('preserva P01–P11 e cadastra somente os códigos Omni autorizados', () => {
    assert.deepEqual(
      modeloPadraoSuprimentos().map((item) => item.codigo),
      [...DASHBOARD_CODIGOS_SUPRIMENTOS],
    )
    assert.equal(DASHBOARD_CATALOGO.filter((item) => !item.codigo.startsWith('OMN-')).length, 42)
    for (const codigo of DASHBOARD_CODIGOS_OMNI) {
      const componente = obterComponenteCatalogoDashboard(codigo)
      assert.ok(componente)
      assert.equal(componente.provedorId, 'omnichannel')
      assert.equal(componente.modulo, 'omni')
      assert.equal(componente.situacao, 'disponivel')
      assert.equal(componente.descricao.includes('Famílias de SKU não se aplicam ao Omnichannel'), true)
    }
    assert.equal(obterComponenteCatalogoDashboard('OMN-09'), null)
    assert.equal(obterComponenteCatalogoDashboard('OMN-12'), null)
    assert.deepEqual([...obterComponenteCatalogoDashboard('OMN-05').formatosPermitidos], ['card', 'linhas'])
    assert.equal(obterComponenteCatalogoDashboard('OMN-02')?.descricao.includes('sem responsável'), true)
    assert.equal(obterComponenteCatalogoDashboard('OMN-07')?.descricao.includes('data de fechamento'), true)
    assert.equal(obterComponenteCatalogoDashboard('OMN-08')?.descricao.includes('não retorna zero'), true)
    assert.equal(obterComponenteCatalogoDashboard('OMN-11')?.descricao.includes('mesma coorte'), true)
    assert.deepEqual(validarCatalogoDashboard(listarIdsProvedoresDashboard()), [])
    assert.equal(DASHBOARD_CATALOGO.length, 52)
  })

  it('exige addon Omni e libera operador com permissão da fonte', () => {
    const omn01 = obterComponenteCatalogoDashboard('OMN-01')
    assert.equal(componenteAcessivelDashboard(omn01, ADMIN_OK), true)
    assert.equal(componenteAcessivelDashboard(omn01, ADMIN_SEM_OMNI), false)
    assert.equal(
      componenteAcessivelDashboard(omn01, { ...ADMIN_OK, role_global: 'operador' }),
      true,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'OMN-05', formato: 'linhas', ordem: 1, largura: 6 }],
        ADMIN_OK,
      ).ok,
      true,
    )
  })

  it('agrupa Omnichannel em uma chamada, limita conversas a 10 e não carrega mensagens', async () => {
    const grupos = agruparComponentesPorProvedor(['OMN-01', 'OMN-05', 'WF-01'])
    assert.equal(grupos.grupos.get('omnichannel')?.length, 2)
    assert.equal(grupos.grupos.get('workflow')?.length, 1)

    let chamadas = 0
    let codigosRecebidos = []
    const resultado = await executarComponentesDashboard(
      {
        codigos: ['OMN-01', 'OMN-02', 'OMN-05', 'OMN-08'],
        filtros: { periodo: 'semana' },
        formatos: { 'OMN-02': 'tabela', 'OMN-05': 'linhas' },
      },
      {
        executarProvedor: async (provedorId, filtros, pedido) => {
          assert.equal(provedorId, 'omnichannel')
          assert.equal(filtros.periodo, 'semana')
          chamadas += 1
          codigosRecebidos = [...(pedido?.codigos ?? [])]
          return { data: PAYLOAD_OMNI }
        },
      },
    )

    assert.equal(chamadas, 1)
    assert.deepEqual(codigosRecebidos, ['OMN-01', 'OMN-02', 'OMN-05', 'OMN-08'])
    assert.equal(resultado.ok, true)
    if (resultado.ok) {
      const abertas = resultado.componentes.find((item) => item.codigo === 'OMN-01')
      assert.equal(abertas?.tipo, 'indicador')
      if (abertas?.tipo === 'indicador') assert.equal(abertas.valor, 12)
      const fila = resultado.componentes.find((item) => item.codigo === 'OMN-02')
      assert.equal(fila?.tipo, 'lista')
      if (fila?.tipo === 'lista') {
        assert.equal(fila.registros.length, 2)
        assert.equal(fila.registros[0].last_message, undefined)
        assert.equal(fila.registros[0].sessao_id, SESSAO_A)
      }
      const serie = resultado.componentes.find((item) => item.codigo === 'OMN-05')
      assert.equal(serie?.tipo, 'grafico')
      if (serie?.tipo === 'grafico') {
        assert.equal(serie.series.length, 3)
        assert.equal(serie.fuso, 'America/Sao_Paulo')
      }
      const sla = resultado.componentes.find((item) => item.codigo === 'OMN-08')
      assert.equal(sla?.tipo, 'indicador')
      if (sla?.tipo === 'indicador') {
        assert.equal(sla.valor, null)
        assert.equal(sla.semAmostra, true)
      }
    }
  })

  it('não converte famílias, ausência de amostra ou série zerada em totais enganosos', () => {
    const incompativel = mapearPayloadOmni(
      {
        componentes: {
          'OMN-01': {
            tipo: 'incompativel',
            error: 'OMN-01: Famílias de SKU não se aplicam ao Omnichannel.',
          },
        },
      },
      [obterComponenteCatalogoDashboard('OMN-01')],
    )
    assert.equal('error' in incompativel, true)

    const sql = fonte('supabase/migrations/20261223240000_p12_dash_omni.sql')
    const legado = fonte('supabase/migrations/202609161900_crm_rpc_relatorio.sql')
    const provedor = fonte('src/lib/dashboard/omni-relatorios.ts')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const renderer = fonte('src/components/dashboard/DashboardGraficoLinhas.tsx')
    assert.match(sql, /crm_rpc_dashboard_omni/)
    assert.match(sql, /conversa_status = 'human'/)
    assert.match(sql, /atribuido_a_id IS NULL/)
    assert.match(sql, /COALESCE\(t.closed_at, t.updated_at\)/)
    assert.match(sql, /data_encerramento_nao_abertura/)
    assert.match(sql, /encerramentos_fallback_legado/)
    assert.match(sql, /sem_amostra/)
    assert.match(sql, /encerradas_coorte/)
    assert.match(sql, /America\/Sao_Paulo/)
    assert.match(sql, /generate_series/)
    assert.match(sql, /Famílias de SKU não se aplicam ao Omnichannel/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /v_empresa_id/)
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.crm_rpc_dashboard_omni.*service_role/)
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.crm_rpc_dashboard_omni.*service_role/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.crm_rpc_relatorio/)
    assert.doesNotMatch(sql, /last_message/)
    assert.doesNotMatch(sql, /OMN-09/)
    assert.match(legado, /CREATE OR REPLACE FUNCTION public\.crm_rpc_relatorio/)
    assert.match(provedor, /crm_rpc_dashboard_omni/)
    assert.match(provedor, /componenteAcessivelDashboard/)
    assert.match(provedor, /p_dashboard_id/)
    assert.doesNotMatch(provedor, /createAdminClient|service_role/)
    assert.doesNotMatch(providers, /COUNT\(\*\)|GROUP BY/)
    assert.match(renderer, /America\/Sao_Paulo|Fuso/)
    assert.match(renderer, /Dados do gráfico indisponíveis/)
    assert.match(renderer, /Nenhum evento no período/)
    assert.doesNotMatch(renderer, /chart.js|recharts|victory|nivo/)
  })

  it('navega para a conversa pelo sessao_id e recusa identificador inválido', () => {
    const contexto = {
      role_global: 'admin',
      grupos_acesso: { is_admin: true, permissoes: {} },
      addons: { omni: true },
    }
    assert.equal(
      resolverDestinoGeralComponente({ codigo: 'OMN-01', contexto }),
      '/cockpit/relatorios/omni-fila',
    )
    assert.equal(
      resolverDestinoRegistroComponente({
        codigo: 'OMN-01',
        contexto,
        registro: { sessao_id: SESSAO_A },
      }),
      `/cockpit/crm/chat?sessao=${SESSAO_A}`,
    )
    assert.equal(
      resolverDestinoRegistroComponente({
        codigo: 'OMN-01',
        contexto: { ...contexto, addons: { omni: false } },
        registro: { sessao_id: SESSAO_A },
      }),
      null,
    )
    assert.equal(
      'error' in resolverDestinoDashboard('omni.chat.sessao', { sessao_id: '../admin' }),
      true,
    )
  })

  it('ordena a série temporal, distingue ausência de eventos e executa home com uma consulta Omni', async () => {
    const ordenada = ordenarSerieTemporal([
      { id: '2026-12-03', categoria: '2026-12-03', valor: 4 },
      { id: '2026-12-01', categoria: '2026-12-01', valor: 2 },
    ])
    assert.equal(ordenada[0].categoria, '2026-12-01')
    assert.equal(
      serieTemporalSemEventos([
        { id: '2026-12-01', categoria: '2026-12-01', valor: 0 },
        { id: '2026-12-02', categoria: '2026-12-02', valor: 0 },
      ]),
      true,
    )

    let chamadas = 0
    const resultado = await executarDashboardHome({
      componentes: [
        { codigo: 'OMN-05', formato: 'linhas', ordem: 1, largura: 6 },
        { codigo: 'OMN-08', formato: 'card', ordem: 2, largura: 3 },
        { codigo: 'OMN-02', formato: 'tabela', ordem: 3, largura: 12 },
      ],
      contexto: {
        role_global: 'admin',
        grupos_acesso: { is_admin: true, permissoes: {} },
        addons: { omni: true },
      },
      executarProvedor: async (provedorId) => {
        chamadas += 1
        assert.equal(provedorId, 'omnichannel')
        return { data: PAYLOAD_OMNI }
      },
    })
    assert.equal(chamadas, 1)
    assert.equal('error' in resultado, false)
    if (!('error' in resultado)) {
      const linhas = resultado.itens.find((item) => item.codigo === 'OMN-05')
      assert.equal(linhas?.estado, 'ok')
      assert.equal(linhas?.series?.[0]?.categoria, '2026-12-01')
      assert.equal(linhas?.series?.length, 3)
      const sla = resultado.itens.find((item) => item.codigo === 'OMN-08')
      assert.equal(sla?.estado, 'vazio')
      assert.equal(sla?.valor, undefined)
      const lista = resultado.itens.find((item) => item.codigo === 'OMN-02')
      assert.equal(lista?.hrefsRegistro?.[0], `/cockpit/crm/chat?sessao=${SESSAO_A}`)
    }

    const falha = await executarDashboardHome({
      componentes: [{ codigo: 'OMN-06', formato: 'linhas', ordem: 1, largura: 6 }],
      contexto: {
        role_global: 'admin',
        grupos_acesso: { is_admin: true, permissoes: {} },
        addons: { omni: true },
      },
      executarProvedor: async () => ({ error: 'Addon Omni não está ativo nesta empresa.' }),
    })
    assert.equal('error' in falha, false)
    if (!('error' in falha)) {
      assert.equal(falha.itens[0].estado, 'erro')
      assert.match(falha.itens[0].error ?? '', /Omni/)
    }
  })
})
