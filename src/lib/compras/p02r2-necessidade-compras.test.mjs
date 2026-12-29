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

function decidirNecessidadeR2(input) {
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
  let atrasado = false
  let semPrevisao = false
  let proxima = null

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
    if (!prev) semPrevisao = true
    else if (prev < hoje) atrasado = true
    else if (!proxima || prev < proxima) proxima = prev
    if (prev && horizonte && prev >= hoje && prev <= horizonte) noHorizonte += qtd
  }

  if (incompleto) {
    return {
      qtd_pendente: pendenteAprovado,
      qtd_aguardando_aprovacao: aguardando,
      quantidade_sugerida: null,
      situacao: 'Cadastro ou conversão incompleta',
    }
  }

  const posicaoHorizonte = saldoDisponivel + noHorizonte
  const posicaoTotal = saldoDisponivel + pendenteAprovado
  const sugerida =
    posicaoTotal <= input.ponto_reposicao ? Math.max(0, input.estoque_maximo - posicaoTotal) : 0
  const naoGarantido = atrasado || semPrevisao || pendenteAprovado > noHorizonte
  let situacao
  if (posicaoTotal <= input.ponto_reposicao && (atrasado || semPrevisao)) {
    situacao = 'Comprar · recebimento não garantido'
  } else if (posicaoTotal <= input.ponto_reposicao && naoGarantido) {
    situacao = 'Comprar · avaliar chegada fora do horizonte'
  } else if (posicaoTotal <= input.ponto_reposicao) {
    situacao = 'Comprar'
  } else if (posicaoHorizonte <= input.ponto_reposicao && pendenteAprovado > noHorizonte) {
    situacao = 'Avaliar ou antecipar recebimentos'
  } else if ((atrasado || semPrevisao) && pendenteAprovado > 0) {
    situacao = 'Avaliar pedido atrasado ou sem previsão · recebimento não garantido'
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
    posicao_projetada: posicaoHorizonte,
    posicao_total: posicaoTotal,
    proxima_chegada: proxima,
    quantidade_sugerida: sugerida,
    situacao,
  }
}

const atc0001 = {
  hoje: '2026-12-22',
  unidade_estoque: 'UN',
  saldo_atual: 50,
  estoque_minimo: 5,
  ponto_reposicao: 10,
  estoque_maximo: 100,
  lead_time_dias: 10,
  requisicoes: [{ status: 'aprovada', quantidade_pendente: 100 }],
  pedidos: [
    {
      status: 'aprovado',
      quantidade_pendente: 10,
      previsao_chegada: '2027-01-04',
      fator: 1,
    },
  ],
}

describe('P02-R2 necessidade de compras', () => {
  it('ATC-0001: posição total considera a compra fora do horizonte e sugere 140', () => {
    const r = decidirNecessidadeR2(atc0001)
    assert.equal(r.saldo_disponivel, -50)
    assert.equal(r.posicao_projetada, -50)
    assert.equal(r.posicao_total, -40)
    assert.equal(r.quantidade_sugerida, 140)
    assert.notEqual(r.quantidade_sugerida, 150)
    assert.equal(r.proxima_chegada, '2027-01-04')
    assert.match(r.situacao, /^Comprar/)
  })

  it('compra futura suficiente elimina nova compra e pede avaliação de recebimento', () => {
    const r = decidirNecessidadeR2({
      ...atc0001,
      pedidos: [
        {
          status: 'aprovado',
          quantidade_pendente: 80,
          previsao_chegada: '2027-01-20',
          fator: 1,
        },
      ],
    })
    assert.equal(r.posicao_projetada, -50)
    assert.equal(r.posicao_total, 30)
    assert.equal(r.quantidade_sugerida, 0)
    assert.equal(r.situacao, 'Avaliar ou antecipar recebimentos')
  })

  it('compra atrasada entra na posição total e alerta recebimento não garantido', () => {
    const r = decidirNecessidadeR2({
      ...atc0001,
      pedidos: [
        {
          status: 'aprovado',
          quantidade_pendente: 10,
          previsao_chegada: '2026-12-01',
          fator: 1,
        },
      ],
    })
    assert.equal(r.posicao_total, -40)
    assert.equal(r.quantidade_sugerida, 140)
    assert.equal(r.proxima_chegada, null)
    assert.equal(r.situacao, 'Comprar · recebimento não garantido')
  })

  it('compra sem previsão entra na posição total e alerta recebimento não garantido', () => {
    const r = decidirNecessidadeR2({
      ...atc0001,
      pedidos: [
        {
          status: 'aprovado',
          quantidade_pendente: 10,
          previsao_chegada: null,
          fator: 1,
        },
      ],
    })
    assert.equal(r.posicao_total, -40)
    assert.equal(r.quantidade_sugerida, 140)
    assert.equal(r.situacao, 'Comprar · recebimento não garantido')
  })

  it('pedido aguardando aprovação permanece separado e fora da posição total', () => {
    const r = decidirNecessidadeR2({
      ...atc0001,
      requisicoes: [],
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
    assert.equal(r.posicao_total, 50)
    assert.equal(r.quantidade_sugerida, 0)
    assert.equal(r.situacao, 'Estoque suficiente')
  })

  it('requisição parcialmente atendida usa só a quantidade pendente', () => {
    const r = decidirNecessidadeR2({
      ...atc0001,
      requisicoes: [{ status: 'atendida_parcial', quantidade_pendente: 40 }],
      pedidos: [],
    })
    assert.equal(r.qtd_requisicoes_pendentes, 40)
    assert.equal(r.saldo_disponivel, 10)
    assert.equal(r.posicao_total, 10)
    assert.equal(r.quantidade_sugerida, 90)
    assert.equal(r.situacao, 'Comprar')
  })

  it('estoque suficiente não gera quantidade sugerida', () => {
    const r = decidirNecessidadeR2({
      ...atc0001,
      saldo_atual: 80,
      requisicoes: [],
      pedidos: [],
    })
    assert.equal(r.saldo_disponivel, 80)
    assert.equal(r.posicao_total, 80)
    assert.equal(r.quantidade_sugerida, 0)
    assert.equal(r.situacao, 'Estoque suficiente')
  })

  it('a migration revisa o cálculo, preserva o contrato P02/P04 e pagina o detalhe', () => {
    const sql = fonte('supabase/migrations/20261222220000_p02r2_necessidade_compras.sql')
    const p02r1 = fonte('supabase/migrations/20261222200000_p02r1_necessidade_compras.sql')
    const p04 = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')
    const geracao = fonte('supabase/migrations/20261222201000_p02r1_temp_table_reuso.sql')
    assert.match(sql, /posicao_total/)
    assert.match(sql, /proxima_chegada/)
    assert.match(sql, /c\.posicao_total <= c\.ponto_reposicao/)
    assert.match(sql, /GREATEST\(0, c\.estoque_maximo - c\.posicao_total\)/)
    assert.match(sql, /'comprar', \(SELECT comprar FROM agg\)/)
    assert.match(sql, /posicao_projetada/)
    assert.match(sql, /com_rpc_necessidade_compras_pendencias/)
    assert.match(sql, /LIMIT v_limit OFFSET v_offset/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.doesNotMatch(sql, /SECURITY DEFINER/)
    assert.match(sql, /com_vw_pedido_itens_recebimento/)
    assert.match(p04, /resumo' ->> 'comprar'/)
    assert.match(geracao, /com_rpc_gerar_pedido_reposicao/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.com_rpc_gerar_pedido_reposicao/)
    assert.match(p02r1, /WHEN c\.posicao_projetada <= c\.ponto_reposicao THEN/)
  })

  it('tabela, modal, queries e página carregam detalhe só ao abrir, sem service role', () => {
    const table = fonte('src/components/compras/relatorios/NecessidadeComprasTable.tsx')
    const modal = fonte('src/components/compras/relatorios/NecessidadePendenciasModal.tsx')
    const queries = fonte('src/lib/compras/relatorios/queries.ts')
    const page = fonte('src/app/(app)/cockpit/compras/relatorios/[slug]/page.tsx')
    const catalog = fonte('src/lib/compras/relatorios/catalog.ts')
    const gerar = fonte('src/components/compras/relatorios/GerarPedidoModal.tsx')
    assert.match(catalog, /Posição no horizonte/)
    assert.match(catalog, /Posição total/)
    assert.match(catalog, /Próxima chegada/)
    assert.match(table, /NecessidadePendenciasModal/)
    assert.match(table, /Posição no/)
    assert.match(table, /quantidade_sugerida/)
    assert.match(modal, /runNecessidadePendencias/)
    assert.match(modal, /PAGE_SIZE_DEFAULT/)
    assert.match(queries, /com_rpc_necessidade_compras_pendencias/)
    assert.match(page, /empresaId=\{empresaId\}/)
    assert.match(gerar, /quantidade_sugerida/)
    assert.doesNotMatch(queries, /service_role|SERVICE_ROLE/)
    assert.doesNotMatch(modal, /service_role|SERVICE_ROLE/)
    assert.doesNotMatch(modal, /necessidade de entrega/)
  })
})
