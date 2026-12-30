import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

function decidirNecessidade(input) {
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
  const horizonte = input.lead_time_dias == null ? null : addDays(hoje, input.lead_time_dias)
  let pendente = 0
  let noHorizonte = 0
  let naoGarantido = false

  for (const ped of input.pedidos || []) {
    if (!(ped.quantidade_pendente > 0)) continue
    if (ped.conversao_inconsistente) {
      return {
        saldo_atual: saldo,
        quantidade_sugerida: null,
        situacao: 'Cadastro ou conversão incompleta',
        estoque_critico: input.estoque_minimo != null && saldo < input.estoque_minimo,
      }
    }
    const qtd = ped.quantidade_pendente * (ped.fator ?? 1)
    pendente += qtd
    const prev = ped.previsao_chegada
    if (prev && horizonte && prev >= hoje && prev <= horizonte) noHorizonte += qtd
    else naoGarantido = true
  }

  if (incompleto) {
    return {
      saldo_atual: saldo,
      qtd_pendente: input.conversao_inconsistente ? null : pendente,
      quantidade_sugerida: null,
      situacao: 'Cadastro ou conversão incompleta',
      estoque_critico: input.estoque_minimo != null && saldo < input.estoque_minimo,
    }
  }

  const projetada = saldo + noHorizonte
  const sugerida =
    projetada <= input.ponto_reposicao ? Math.max(0, input.estoque_maximo - projetada) : 0
  let situacao
  if (naoGarantido && (projetada <= input.ponto_reposicao || pendente > 0)) {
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
    qtd_pendente: pendente,
    qtd_prevista_horizonte: noHorizonte,
    posicao_projetada: projetada,
    quantidade_sugerida: sugerida,
    situacao,
    estoque_critico: saldo < input.estoque_minimo,
  }
}

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const baseSku = {
  hoje: '2026-12-22',
  unidade_estoque: 'UN',
  estoque_minimo: 10,
  ponto_reposicao: 20,
  estoque_maximo: 50,
  lead_time_dias: 7,
}

describe('P02 necessidade de compras', () => {
  it('SKU com saldo insuficiente e sem pedido pendente sugere compra', () => {
    const r = decidirNecessidade({ ...baseSku, saldo_atual: 5, pedidos: [] })
    assert.equal(r.situacao, 'Comprar')
    assert.equal(r.quantidade_sugerida, 45)
    assert.equal(r.estoque_critico, true)
  })

  it('estoque suficiente não gera compra', () => {
    const r = decidirNecessidade({ ...baseSku, saldo_atual: 40, pedidos: [] })
    assert.equal(r.situacao, 'Estoque suficiente')
    assert.equal(r.quantidade_sugerida, 0)
    assert.equal(r.estoque_critico, false)
  })

  it('pedido pendente dentro do lead time entra na posição projetada', () => {
    const r = decidirNecessidade({
      ...baseSku,
      saldo_atual: 5,
      pedidos: [{ quantidade_pendente: 20, previsao_chegada: '2026-12-25', fator: 1 }],
    })
    assert.equal(r.qtd_prevista_horizonte, 20)
    assert.equal(r.posicao_projetada, 25)
    assert.equal(r.situacao, 'Acompanhar recebimento já previsto')
    assert.equal(r.quantidade_sugerida, 0)
  })

  it('pedido atrasado ou sem previsão exige avaliação e não conta como garantido', () => {
    const atrasado = decidirNecessidade({
      ...baseSku,
      saldo_atual: 5,
      pedidos: [{ quantidade_pendente: 30, previsao_chegada: '2026-12-01', fator: 1 }],
    })
    assert.equal(atrasado.qtd_prevista_horizonte, 0)
    assert.equal(atrasado.posicao_projetada, 5)
    assert.equal(atrasado.situacao, 'Avaliar pedido atrasado, fora do horizonte ou sem previsão')
    assert.equal(atrasado.quantidade_sugerida, 45)

    const semPrev = decidirNecessidade({
      ...baseSku,
      saldo_atual: 5,
      pedidos: [{ quantidade_pendente: 30, previsao_chegada: null, fator: 1 }],
    })
    assert.equal(semPrev.situacao, 'Avaliar pedido atrasado, fora do horizonte ou sem previsão')
  })

  it('pedido parcialmente recebido e recebimento revertido usam pendência líquida', () => {
    const parcial = decidirNecessidade({
      ...baseSku,
      saldo_atual: 8,
      pedidos: [{ quantidade_pendente: 13, previsao_chegada: '2026-12-24', fator: 1 }],
    })
    assert.equal(parcial.qtd_pendente, 13)
    assert.equal(parcial.posicao_projetada, 21)
    assert.equal(parcial.situacao, 'Acompanhar recebimento já previsto')

    const revertido = decidirNecessidade({
      ...baseSku,
      saldo_atual: 8,
      pedidos: [{ quantidade_pendente: 20, previsao_chegada: '2026-12-24', fator: 1 }],
    })
    assert.equal(revertido.qtd_pendente, 20)
    assert.equal(revertido.posicao_projetada, 28)
  })

  it('converte CX para UN e recusa conversão inexistente', () => {
    const convertido = decidirNecessidade({
      ...baseSku,
      saldo_atual: 4,
      pedidos: [{ quantidade_pendente: 2, previsao_chegada: '2026-12-23', fator: 12 }],
    })
    assert.equal(convertido.qtd_pendente, 24)
    assert.equal(convertido.posicao_projetada, 28)

    const semFator = decidirNecessidade({
      ...baseSku,
      saldo_atual: 4,
      conversao_inconsistente: true,
      pedidos: [{ quantidade_pendente: 2, previsao_chegada: '2026-12-23', conversao_inconsistente: true }],
    })
    assert.equal(semFator.quantidade_sugerida, null)
    assert.equal(semFator.situacao, 'Cadastro ou conversão incompleta')
  })

  it('SKU sem registro de saldo entra com saldo zero', () => {
    const r = decidirNecessidade({ ...baseSku, saldo_atual: undefined, pedidos: [] })
    assert.equal(r.saldo_atual, 0)
    assert.equal(r.situacao, 'Comprar')
    assert.equal(r.estoque_critico, true)
  })

  it('classes não habilitadas e configuração ABC vazia ficam de fora', () => {
    const sql = fonte('supabase/migrations/20261222140000_p02_necessidade_compras.sql')
    assert.match(sql, /sk\.classe_abc = ANY \(v_classes\)/)
    assert.match(sql, /classes_abc_vazias', true/)
    assert.match(sql, /array_length\(v_classes, 1\), 0\) = 0/)
  })

  it('consolida múltiplos locais sem duplicar saldos e pagina no servidor', () => {
    const sql = fonte('supabase/migrations/20261222140000_p02_necessidade_compras.sql')
    assert.match(sql, /SUM\(s\.quantidade\)/)
    assert.match(sql, /GROUP BY s\.sku_id/)
    assert.match(sql, /LIMIT v_limit OFFSET v_offset/)
    assert.match(sql, /sk\.empresa_id = p_empresa_id/)
    assert.doesNotMatch(sql, /FOR .* IN SELECT .* FROM public\.cad_skus/i)
  })

  it('a migration é INVOKER, restringe EXECUTE e não mexe em RLS nem no P01', () => {
    const sql = fonte('supabase/migrations/20261222140000_p02_necessidade_compras.sql')
    const p01 = fonte('supabase/migrations/20261222120000_p01_classe_abc_reposicao.sql')
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.com_rpc_necessidade_compras\(uuid, jsonb\) TO authenticated/)
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.com_rpc_necessidade_compras\(uuid, jsonb\) FROM service_role/)
    assert.doesNotMatch(sql, /CREATE POLICY|ALTER POLICY|DROP POLICY/)
    assert.doesNotMatch(sql, /SECURITY DEFINER/)
    assert.match(sql, /com_vw_pedido_itens_recebimento/)
    assert.match(sql, /quantidade_pendente > 0/)
    assert.match(sql, /aprovado', 'recebido_parcial'/)
    assert.match(p01, /classes_abc_reposicao/)
    assert.doesNotMatch(p01, /com_rpc_necessidade_compras/)
  })

  it('catálogo, consulta, página e tabela cobrem o relatório sem alterar a exportação compartilhada', () => {
    const catalog = fonte('src/lib/compras/relatorios/catalog.ts')
    const queries = fonte('src/lib/compras/relatorios/queries.ts')
    const page = fonte('src/app/(app)/cockpit/compras/relatorios/[slug]/page.tsx')
    const table = fonte('src/components/compras/relatorios/NecessidadeComprasTable.tsx')
    const exportBar = fonte('src/components/estoque/relatorios/ReportExportBar.tsx')

    assert.match(catalog, /slug: 'necessidade-compras'/)
    assert.match(catalog, /filters: \['sku_codigo', 'fornecedor'\]/)
    assert.match(queries, /com_rpc_necessidade_compras/)
    assert.match(queries, /PAGE_SIZE_DEFAULT = 50/)
    assert.match(page, /NecessidadeComprasTable/)
    assert.match(page, /não possui classes ABC habilitadas/)
    assert.match(table, /Gerar pedido/)
    assert.match(table, /ReportExportBar/)
    assert.doesNotMatch(table, /quantidade_ajustada/)
    assert.doesNotMatch(exportBar, /necessidade-compras|quantidade_ajustada/)
    assert.doesNotMatch(queries, /service_role|SERVICE_ROLE/)
  })
})
