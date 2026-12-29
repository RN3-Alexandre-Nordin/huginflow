import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { obterComponenteCatalogoDashboard } from './catalog.ts'
import {
  lerConfiguracaoDashboard,
  validarPayloadDashboard,
} from './configuracao.ts'
import { executarDashboardHome, lerComponentesHomePersistidos } from './home.ts'
import { avaliarSinalizacaoMeta, lerMetasComponente } from './metas.ts'
import {
  resolverDestinoGeralComponente,
  resolverDestinoRegistroComponente,
  resolverNavegacaoContextual,
} from './navegacao.ts'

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

const CONTEXTO_ADMIN = {
  role_global: 'admin',
  grupos_acesso: { is_admin: true, permissoes: {} },
  addons: ADMIN_OK.addons,
}

const CONTEXTO_SEM_DESTINO = {
  role_global: 'operador',
  grupos_acesso: { is_admin: false, permissoes: {} },
  addons: { estoque: true, compras: true },
}

const FAMILIA_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const METAS_MAIOR_PIOR = {
  valor: 5,
  limite_atencao: 10,
  limite_critico: 20,
  direcao: 'maior_pior',
}

const METAS_MENOR_PIOR = {
  valor: 20,
  limite_atencao: 10,
  limite_critico: 5,
  direcao: 'menor_pior',
}

const COMPONENTES_P06 = [
  { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
  { codigo: 'EST-02', formato: 'card', ordem: 2, largura: 3 },
  { codigo: 'COM-04', formato: 'tabela', ordem: 3, largura: 12 },
]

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

describe('P09 metas, sinalização e navegação contextual', () => {
  it('mantém apresentação neutra quando o indicador não tem meta', async () => {
    const leitura = lerMetasComponente(undefined, 'EST-01')
    assert.equal(leitura.ok, true)
    if (leitura.ok) assert.equal(leitura.metas, null)

    const sinal = avaliarSinalizacaoMeta({ valor: 4, metas: null, estado: 'ok' })
    assert.equal(sinal.sinalizacao, 'neutro')
    assert.equal(sinal.texto, 'Sem meta configurada')

    const resultado = await executarDashboardHome({
      componentes: COMPONENTES_P06,
      contexto: CONTEXTO_ADMIN,
      executarProvedor: async () => ({ data: PAYLOAD_OK }),
    })
    assert.equal('error' in resultado, false)
    if (!('error' in resultado)) {
      assert.equal(resultado.itens[0].sinalizacao, 'neutro')
      assert.equal(resultado.itens[0].valor, 4)
    }
  })

  it('avalia limites nas duas direções e nos valores exatamente nos limiares', () => {
    assert.deepEqual(avaliarSinalizacaoMeta({ valor: 5, metas: METAS_MAIOR_PIOR, estado: 'ok' }), {
      sinalizacao: 'verde',
      texto: 'Dentro da meta',
    })
    assert.deepEqual(avaliarSinalizacaoMeta({ valor: 10, metas: METAS_MAIOR_PIOR, estado: 'ok' }), {
      sinalizacao: 'amarelo',
      texto: 'Atenção',
    })
    assert.deepEqual(avaliarSinalizacaoMeta({ valor: 20, metas: METAS_MAIOR_PIOR, estado: 'ok' }), {
      sinalizacao: 'vermelho',
      texto: 'Crítico',
    })
    assert.equal(avaliarSinalizacaoMeta({ valor: 9, metas: METAS_MAIOR_PIOR, estado: 'ok' }).sinalizacao, 'verde')
    assert.equal(avaliarSinalizacaoMeta({ valor: 19, metas: METAS_MAIOR_PIOR, estado: 'ok' }).sinalizacao, 'amarelo')

    assert.deepEqual(avaliarSinalizacaoMeta({ valor: 20, metas: METAS_MENOR_PIOR, estado: 'ok' }), {
      sinalizacao: 'verde',
      texto: 'Dentro da meta',
    })
    assert.deepEqual(avaliarSinalizacaoMeta({ valor: 10, metas: METAS_MENOR_PIOR, estado: 'ok' }), {
      sinalizacao: 'amarelo',
      texto: 'Atenção',
    })
    assert.deepEqual(avaliarSinalizacaoMeta({ valor: 5, metas: METAS_MENOR_PIOR, estado: 'ok' }), {
      sinalizacao: 'vermelho',
      texto: 'Crítico',
    })
    assert.equal(avaliarSinalizacaoMeta({ valor: 11, metas: METAS_MENOR_PIOR, estado: 'ok' }).sinalizacao, 'verde')
    assert.equal(avaliarSinalizacaoMeta({ valor: 6, metas: METAS_MENOR_PIOR, estado: 'ok' }).sinalizacao, 'amarelo')
  })

  it('rejeita configuração inválida, metas em listagem e limites incoerentes', () => {
    assert.equal(lerMetasComponente({ valor: 'x', limite_atencao: 1, limite_critico: 2, direcao: 'maior_pior' }, 'EST-01').ok, false)
    assert.equal(lerMetasComponente({ valor: 5, limite_atencao: 3, limite_critico: 1, direcao: 'maior_pior' }, 'EST-01').ok, false)
    assert.equal(lerMetasComponente(METAS_MAIOR_PIOR, 'COM-04').ok, false)
    assert.equal(obterComponenteCatalogoDashboard('COM-04')?.suporteMetas, false)
    assert.equal(obterComponenteCatalogoDashboard('EST-01')?.suporteMetas, true)

    const payload = validarPayloadDashboard(
      {
        nome: 'Ops',
        descricao: null,
        ativo: true,
        componentes: [
          { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3, metas: { ...METAS_MAIOR_PIOR, limite_critico: 1 } },
        ],
      },
      ADMIN_OK,
    )
    assert.equal(payload.ok, false)

    const lista = validarPayloadDashboard(
      {
        nome: 'Ops',
        descricao: null,
        ativo: true,
        componentes: [
          { codigo: 'COM-04', formato: 'tabela', ordem: 1, largura: 12, metas: METAS_MAIOR_PIOR },
        ],
      },
      ADMIN_OK,
    )
    assert.equal(lista.ok, false)
  })

  it('não avalia erro ou dado indisponível como zero', async () => {
    assert.deepEqual(avaliarSinalizacaoMeta({ valor: 0, metas: METAS_MAIOR_PIOR, estado: 'erro' }), {
      sinalizacao: 'neutro',
      texto: 'Sem avaliação',
    })
    assert.equal(
      avaliarSinalizacaoMeta({ valor: Number.NaN, metas: METAS_MAIOR_PIOR, estado: 'ok' }).sinalizacao,
      'neutro',
    )

    const falha = await executarDashboardHome({
      componentes: [
        { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3, metas: METAS_MAIOR_PIOR },
      ],
      contexto: CONTEXTO_ADMIN,
      executarProvedor: async () => ({ error: 'Indicador indisponível.' }),
    })
    assert.equal('error' in falha, false)
    if (!('error' in falha)) {
      assert.equal(falha.itens[0].estado, 'erro')
      assert.equal(falha.itens[0].valor, undefined)
      assert.equal(falha.itens[0].sinalizacao, 'neutro')
      assert.equal(falha.itens[0].sinalizacaoTexto, 'Sem avaliação')
    }
  })

  it('autoriza navegação registrada e recusa destino sem permissão ou parâmetro inválido', () => {
    const autorizado = resolverNavegacaoContextual({
      navegacaoId: 'estoque.requisicoes.em_separacao',
      contexto: CONTEXTO_ADMIN,
    })
    assert.deepEqual(autorizado, { href: '/cockpit/estoque/requisicoes?status=em_separacao' })

    const negado = resolverNavegacaoContextual({
      navegacaoId: 'compras.pedidos.lista',
      contexto: CONTEXTO_SEM_DESTINO,
    })
    assert.equal('error' in negado, true)

    const registroInvalido = resolverDestinoRegistroComponente({
      codigo: 'COM-04',
      contexto: CONTEXTO_ADMIN,
      registro: { pedido_id: '../admin' },
    })
    assert.equal(registroInvalido, null)

    const registroOk = resolverDestinoRegistroComponente({
      codigo: 'COM-04',
      contexto: CONTEXTO_ADMIN,
      registro: { pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
    })
    assert.equal(registroOk, '/cockpit/compras/pedidos/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')

    assert.equal(
      resolverDestinoGeralComponente({ codigo: 'EST-01', contexto: CONTEXTO_ADMIN }),
      null,
    )
  })

  it('não abre agregado incompatível com famílias selecionadas e preserva o detalhe do pedido', async () => {
    const listaTodas = resolverDestinoGeralComponente({
      codigo: 'EST-02',
      contexto: CONTEXTO_ADMIN,
      recorte: { familias: { modo: 'todas', ids: [] } },
    })
    assert.equal(listaTodas, '/cockpit/estoque/requisicoes?status=em_separacao')

    const listaFamilias = resolverDestinoGeralComponente({
      codigo: 'EST-02',
      contexto: CONTEXTO_ADMIN,
      recorte: { familias: { modo: 'selecionadas', ids: [FAMILIA_A] } },
    })
    assert.equal(listaFamilias, null)

    const detalhe = resolverDestinoRegistroComponente({
      codigo: 'COM-04',
      contexto: CONTEXTO_ADMIN,
      registro: { pedido_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
      recorte: { familias: { modo: 'selecionadas', ids: [FAMILIA_A] } },
    })
    assert.equal(detalhe, '/cockpit/compras/pedidos/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')

    let chamadas = 0
    const execucao = await executarDashboardHome({
      componentes: COMPONENTES_P06,
      contexto: CONTEXTO_ADMIN,
      familias_modo: 'selecionadas',
      familia_ids: [FAMILIA_A],
      executarProvedor: async () => {
        chamadas += 1
        return { data: PAYLOAD_OK }
      },
    })
    assert.equal(chamadas, 1)
    assert.equal('error' in execucao, false)
    if (!('error' in execucao)) {
      assert.equal(execucao.consultasProvedor, 1)
      const est02 = execucao.itens.find((item) => item.codigo === 'EST-02')
      const lista = execucao.itens.find((item) => item.codigo === 'COM-04')
      assert.equal(est02?.destinoGeralHref, null)
      assert.equal(lista?.destinoGeralHref, null)
      assert.equal(
        lista?.hrefsRegistro?.[0],
        '/cockpit/compras/pedidos/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      )
    }
  })

  it('aceita configurações antigas do P06 e não consulta provedor extra', async () => {
    const antiga = validarPayloadDashboard(
      { nome: 'Ops', descricao: null, ativo: true, componentes: COMPONENTES_P06 },
      ADMIN_OK,
    )
    assert.equal(antiga.ok, true)
    if (antiga.ok) {
      assert.equal(antiga.componentes[0].metas, undefined)
    }

    const persistida = lerComponentesHomePersistidos(COMPONENTES_P06)
    assert.equal(persistida.ok, true)

    const leitura = lerConfiguracaoDashboard(
      {
        id: '22222222-2222-4222-8222-222222222222',
        empresa_id: ADMIN_OK.empresa_id,
        nome: 'Ops',
        descricao: null,
        ativo: true,
        componentes: COMPONENTES_P06,
        created_at: '2026-12-22T00:00:00Z',
        updated_at: '2026-12-22T00:00:00Z',
      },
      ADMIN_OK,
    )
    assert.equal(leitura.ok, true)

    const comMetas = validarPayloadDashboard(
      {
        nome: 'Ops',
        descricao: null,
        ativo: true,
        componentes: [
          { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3, metas: METAS_MAIOR_PIOR },
          { codigo: 'COM-04', formato: 'tabela', ordem: 2, largura: 12 },
        ],
      },
      ADMIN_OK,
    )
    assert.equal(comMetas.ok, true)

    let chamadas = 0
    const execucao = await executarDashboardHome({
      componentes: comMetas.ok ? comMetas.componentes : [],
      contexto: CONTEXTO_ADMIN,
      executarProvedor: async () => {
        chamadas += 1
        return { data: PAYLOAD_OK }
      },
    })
    assert.equal(chamadas, 1)
    assert.equal('error' in execucao, false)
    if (!('error' in execucao)) {
      assert.equal(execucao.itens[0].sinalizacao, 'verde')
      assert.equal(execucao.itens[0].valor, 4)
    }

    const sql = fonte('supabase/migrations/20261223160000_p09_dash_metas.sql')
    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    const card = fonte('src/components/dashboard/DashboardCardNumerico.tsx')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const requisicoes = fonte('src/app/(app)/cockpit/estoque/requisicoes/page.tsx')
    const pedidos = fonte('src/app/(app)/cockpit/compras/pedidos/page.tsx')
    assert.match(sql, /maior_pior/)
    assert.match(sql, /ARRAY\['codigo', 'formato', 'largura', 'ordem'\]/)
    assert.match(form, /Maior é pior/)
    assert.match(form, /role="tablist"/)
    assert.match(card, /Dentro da meta|sinalizacaoTexto/)
    assert.doesNotMatch(providers, /avaliarSinalizacaoMeta|limite_critico/)
    assert.match(requisicoes, /searchParams: Promise<\{ q\?: string; status\?: string \}>/)
    assert.doesNotMatch(pedidos, /familia_ids/)
  })
})
