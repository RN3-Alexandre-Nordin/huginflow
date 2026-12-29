import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function decidirNecessidadeR1(input) {
  const hoje = input.hoje
  const incompleto =
    input.ponto_reposicao == null ||
    input.estoque_maximo == null ||
    input.estoque_minimo == null ||
    input.lead_time_dias == null ||
    !input.unidade_estoque ||
    input.conversao_inconsistente === true ||
    input.estoque_maximo < input.ponto_reposicao

  const saldo = input.saldo_atual ?? 0
  const requisicoes = (input.requisicoes || [])
    .filter((r) => ['aprovada', 'em_separacao', 'atendida_parcial'].includes(r.status))
    .reduce((s, r) => s + (r.quantidade_pendente > 0 ? r.quantidade_pendente : 0), 0)
  const saldoDisponivel = saldo - requisicoes
  const horizonte = input.lead_time_dias == null ? null : addDays(hoje, input.lead_time_dias)
  let pendenteAprovado = 0
  let aguardando = 0
  let noHorizonte = 0
  let naoGarantido = false

  for (const ped of input.pedidos || []) {
    if (!(ped.quantidade_pendente > 0)) continue
    const qtd = ped.quantidade_pendente * (ped.fator ?? 1)
    if (ped.status === 'aguardando_aprovacao') {
      aguardando += qtd
      continue
    }
    if (!['aprovado', 'recebido_parcial'].includes(ped.status)) continue
    if (ped.conversao_inconsistente) {
      return {
        saldo_disponivel: saldoDisponivel,
        quantidade_sugerida: null,
        situacao: 'Cadastro ou conversão incompleta',
      }
    }
    pendenteAprovado += qtd
    const prev = ped.previsao_chegada
    if (prev && horizonte && prev >= hoje && prev <= horizonte) noHorizonte += qtd
    else naoGarantido = true
  }

  if (incompleto) {
    return {
      qtd_pendente: pendenteAprovado,
      qtd_aguardando_aprovacao: aguardando,
      quantidade_sugerida: null,
      situacao: 'Cadastro ou conversão incompleta',
    }
  }

  const projetada = saldoDisponivel + noHorizonte
  const sugerida =
    projetada <= input.ponto_reposicao ? Math.max(0, input.estoque_maximo - projetada) : 0
  let situacao
  if (naoGarantido && (projetada <= input.ponto_reposicao || pendenteAprovado > 0)) {
    situacao = 'Avaliar pedido atrasado, fora do horizonte ou sem previsão'
  } else if (projetada <= input.ponto_reposicao) {
    situacao = 'Comprar'
  } else if (noHorizonte > 0) {
    situacao = 'Acompanhar recebimento já previsto'
  } else {
    situacao = 'Estoque suficiente'
  }

  return {
    saldo_atual: saldo,
    qtd_requisicoes_pendentes: requisicoes,
    saldo_disponivel: saldoDisponivel,
    qtd_pendente: pendenteAprovado,
    qtd_aguardando_aprovacao: aguardando,
    qtd_prevista_horizonte: noHorizonte,
    posicao_projetada: projetada,
    quantidade_sugerida: sugerida,
    situacao,
  }
}

function converterEstoqueParaCompra(qtdEstoque, fatorCompraEstoque) {
  if (fatorCompraEstoque == null || fatorCompraEstoque <= 0) return null
  return Math.round((qtdEstoque / fatorCompraEstoque) * 10000) / 10000
}

function alertaFornecedores(itens) {
  const padroes = [...new Set(itens.map((i) => i.fornecedor_padrao_id).filter(Boolean))]
  return {
    diferentes: padroes.length > 1,
    exigeManual: itens.some((i) => !i.fornecedor_padrao_id),
  }
}

const baseSku = {
  hoje: '2026-12-22',
  unidade_estoque: 'UN',
  estoque_minimo: 10,
  ponto_reposicao: 20,
  estoque_maximo: 50,
  lead_time_dias: 7,
}

describe('P02-R1 necessidade de compras', () => {
  it('pedido aprovado dentro do horizonte entra na posição projetada', () => {
    const r = decidirNecessidadeR1({
      ...baseSku,
      saldo_atual: 5,
      pedidos: [
        {
          status: 'aprovado',
          quantidade_pendente: 20,
          previsao_chegada: '2026-12-25',
          fator: 1,
        },
      ],
    })
    assert.equal(r.qtd_prevista_horizonte, 20)
    assert.equal(r.posicao_projetada, 25)
    assert.equal(r.situacao, 'Acompanhar recebimento já previsto')
  })

  it('pedido aprovado fora do horizonte não entra como recebimento garantido', () => {
    const r = decidirNecessidadeR1({
      ...baseSku,
      saldo_atual: 5,
      pedidos: [
        {
          status: 'aprovado',
          quantidade_pendente: 30,
          previsao_chegada: '2027-01-20',
          fator: 1,
        },
      ],
    })
    assert.equal(r.qtd_pendente, 30)
    assert.equal(r.qtd_prevista_horizonte, 0)
    assert.equal(r.situacao, 'Avaliar pedido atrasado, fora do horizonte ou sem previsão')
  })

  it('pedido aguardando aprovação aparece separado e não conta como recebimento confirmado', () => {
    const r = decidirNecessidadeR1({
      ...baseSku,
      saldo_atual: 50,
      pedidos: [
        {
          status: 'aguardando_aprovacao',
          quantidade_pendente: 10,
          previsao_chegada: '2027-01-04',
          fator: 1,
        },
      ],
    })
    assert.equal(r.qtd_pendente, 0)
    assert.equal(r.qtd_aguardando_aprovacao, 10)
    assert.equal(r.qtd_prevista_horizonte, 0)
    assert.equal(r.posicao_projetada, 50)
    assert.equal(r.situacao, 'Estoque suficiente')
  })

  it('requisições aprovada, em separação e parcial reduzem o saldo disponível', () => {
    const r = decidirNecessidadeR1({
      ...baseSku,
      saldo_atual: 40,
      requisicoes: [
        { status: 'aprovada', quantidade_pendente: 8 },
        { status: 'em_separacao', quantidade_pendente: 5 },
        { status: 'atendida_parcial', quantidade_pendente: 4 },
        { status: 'rascunho', quantidade_pendente: 9 },
        { status: 'pendente_aprovacao', quantidade_pendente: 9 },
        { status: 'cancelada', quantidade_pendente: 9 },
        { status: 'rejeitada', quantidade_pendente: 9 },
        { status: 'atendida_total', quantidade_pendente: 0 },
      ],
    })
    assert.equal(r.qtd_requisicoes_pendentes, 17)
    assert.equal(r.saldo_disponivel, 23)
    assert.equal(r.situacao, 'Estoque suficiente')
  })

  it('requisição pendente pode alterar a necessidade de compra e aceita saldo disponível negativo', () => {
    const r = decidirNecessidadeR1({
      ...baseSku,
      saldo_atual: 25,
      requisicoes: [{ status: 'aprovada', quantidade_pendente: 30 }],
    })
    assert.equal(r.saldo_disponivel, -5)
    assert.equal(r.posicao_projetada, -5)
    assert.equal(r.quantidade_sugerida, 55)
    assert.equal(r.situacao, 'Comprar')
  })

  it('converte quantidade sugerida da unidade de estoque para a unidade de compra', () => {
    assert.equal(converterEstoqueParaCompra(24, 12), 2)
    assert.equal(converterEstoqueParaCompra(24, null), null)
  })

  it('alerta fornecedores padrão diferentes e exige seleção manual quando faltar padrão', () => {
    const diferentes = alertaFornecedores([
      { fornecedor_padrao_id: 'a' },
      { fornecedor_padrao_id: 'b' },
    ])
    assert.equal(diferentes.diferentes, true)
    const semPadrao = alertaFornecedores([{ fornecedor_padrao_id: null }])
    assert.equal(semPadrao.exigeManual, true)
  })

  it('a migration agrega saldos, pedidos e requisições antes dos joins e preserva o resumo P02', () => {
    const sql = fonte('supabase/migrations/20261222200000_p02r1_necessidade_compras.sql')
    const sqlFix = fonte('supabase/migrations/20261222201000_p02r1_temp_table_reuso.sql')
    assert.match(sqlFix, /DROP TABLE IF EXISTS tmp_p02r1_itens/)
    const p04 = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')
    const p01 = fonte('supabase/migrations/20261222120000_p01_classe_abc_reposicao.sql')
    const p03 = fonte('supabase/migrations/20261222160000_p03_requisicao_em_separacao.sql')
    assert.match(sql, /GROUP BY s\.sku_id/)
    assert.match(sql, /GROUP BY i\.sku_id/)
    assert.match(sql, /GROUP BY pf\.sku_id/)
    assert.match(sql, /aprovada', 'em_separacao', 'atendida_parcial'/)
    assert.match(sql, /aguardando_aprovacao/)
    assert.match(sql, /saldo_disponivel/)
    assert.match(sql, /'comprar', \(SELECT comprar FROM agg\)/)
    assert.match(sql, /classes_abc_vazias/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /compras_pedidos', 'create'/)
    assert.match(sql, /com_niveis_aprovacao_pedido/)
    assert.match(sql, /com_espelhar_funil_pedido/)
    assert.match(sql, /com_pedido_reposicao_idempotencia/)
    assert.match(sql, /pg_advisory_xact_lock/)
    assert.doesNotMatch(sql, /SECURITY DEFINER/)
    assert.match(p04, /resumo' ->> 'comprar'/)
    assert.doesNotMatch(p01, /p02r1|qtd_requisicoes_pendentes/)
    assert.doesNotMatch(p03, /com_rpc_gerar_pedido_reposicao/)
  })

  it('modal, tabela, actions e página cobrem geração sem catálogo completo nem service role', () => {
    const table = fonte('src/components/compras/relatorios/NecessidadeComprasTable.tsx')
    const modal = fonte('src/components/compras/relatorios/GerarPedidoModal.tsx')
    const actions = fonte('src/app/(app)/cockpit/compras/relatorios/necessidade-compras-actions.ts')
    const page = fonte('src/app/(app)/cockpit/compras/relatorios/[slug]/page.tsx')
    const queries = fonte('src/lib/compras/relatorios/queries.ts')
    const pedidoManual = fonte('src/app/(app)/cockpit/compras/actions.ts')
    assert.match(table, /Gerar pedido/)
    assert.match(table, /checkbox/)
    assert.doesNotMatch(table, /quantidade_ajustada/)
    assert.match(modal, /fornecedores padrão diferentes/)
    assert.match(modal, /Confirmar pedido/)
    assert.doesNotMatch(modal, /Confirmo quantidades, preços, fornecedor/)
    assert.match(modal, /Abrir pedido/)
    assert.match(actions, /compras_pedidos', 'create'/)
    assert.match(actions, /com_rpc_gerar_pedido_reposicao/)
    assert.match(queries, /com_rpc_necessidade_compras_dados_geracao/)
    assert.match(page, /podeGerarPedido/)
    assert.match(pedidoManual, /export async function registrarPedido/)
    assert.doesNotMatch(actions, /service_role|SERVICE_ROLE/)
    assert.doesNotMatch(queries, /service_role|SERVICE_ROLE/)
    assert.doesNotMatch(modal, /cad_skus/)
  })
})
