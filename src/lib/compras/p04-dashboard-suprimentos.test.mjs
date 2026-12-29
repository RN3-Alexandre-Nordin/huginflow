import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

function contarRequisicoes(rows) {
  const pendentes = new Set(
    rows.itens.filter((item) => item.quantidade_pendente > 0).map((item) => item.requisicao_id),
  )
  return {
    aguardando: rows.requisicoes.filter(
      (req) =>
        (req.status === 'aprovada' || req.status === 'atendida_parcial') && pendentes.has(req.id),
    ).length,
    emSeparacao: rows.requisicoes.filter((req) => req.status === 'em_separacao').length,
    parciais: rows.requisicoes.filter(
      (req) => req.status === 'atendida_parcial' && pendentes.has(req.id),
    ).length,
  }
}

function contarFinalizadas(requisicoes, movimentos, inicio, fim) {
  const ultima = new Map()
  for (const mov of movimentos) {
    if (mov.tipo !== 'saida' || mov.origem !== 'requisicao' || !mov.requisicao_id) continue
    const atual = ultima.get(mov.requisicao_id)
    if (!atual || mov.movimento_em > atual) ultima.set(mov.requisicao_id, mov.movimento_em)
  }
  return requisicoes.filter((req) => {
    if (req.status !== 'atendida_total') return false
    const data = ultima.get(req.id)
    return Boolean(data && data >= inicio && data <= fim)
  }).length
}

function pedidosAbertos(pedidos, itens) {
  const pendentes = new Set(
    itens.filter((item) => item.quantidade_pendente > 0).map((item) => item.pedido_id),
  )
  return pedidos.filter(
    (pedido) =>
      (pedido.status === 'aprovado' || pedido.status === 'recebido_parcial') &&
      pendentes.has(pedido.id),
  )
}

function situacaoPedido(previsao, hoje) {
  if (!previsao) return 'Sem previsão'
  if (previsao < hoje) return 'Atrasado'
  if (previsao === hoje) return 'Hoje'
  return 'Previsto'
}

function abaixoSafety(skus, saldos) {
  return skus.filter((sku) => {
    if (sku.estoque_minimo == null) return false
    const saldo = saldos[sku.id] ?? 0
    return saldo < sku.estoque_minimo
  }).length
}

describe('P04 dashboard de suprimentos', () => {
  it('conta status de requisição sem usar o legado enviada', () => {
    const counts = contarRequisicoes({
      requisicoes: [
        { id: '1', status: 'aprovada' },
        { id: '2', status: 'em_separacao' },
        { id: '3', status: 'atendida_parcial' },
        { id: '4', status: 'enviada' },
        { id: '5', status: 'aprovada' },
      ],
      itens: [
        { requisicao_id: '1', quantidade_pendente: 2 },
        { requisicao_id: '2', quantidade_pendente: 1 },
        { requisicao_id: '3', quantidade_pendente: 4 },
        { requisicao_id: '4', quantidade_pendente: 3 },
        { requisicao_id: '5', quantidade_pendente: 0 },
      ],
    })
    assert.equal(counts.aguardando, 2)
    assert.equal(counts.emSeparacao, 1)
    assert.equal(counts.parciais, 1)
    assert.ok(counts.parciais <= counts.aguardando)
  })

  it('finalizadas no período usam a última baixa e não duplicam movimento', () => {
    const total = contarFinalizadas(
      [
        { id: 'r1', status: 'atendida_total', updated_at: '2026-12-22' },
        { id: 'r2', status: 'atendida_total', updated_at: '2026-12-22' },
        { id: 'r3', status: 'atendida_parcial', updated_at: '2026-12-22' },
      ],
      [
        { requisicao_id: 'r1', tipo: 'saida', origem: 'requisicao', movimento_em: '2026-12-20' },
        { requisicao_id: 'r1', tipo: 'saida', origem: 'requisicao', movimento_em: '2026-12-22' },
        { requisicao_id: 'r2', tipo: 'saida', origem: 'requisicao', movimento_em: '2026-12-10' },
      ],
      '2026-12-22',
      '2026-12-22',
    )
    assert.equal(total, 1)
  })

  it('pedidos parcialmente recebidos, atrasados e sem previsão', () => {
    const hoje = '2026-12-22'
    const abertos = pedidosAbertos(
      [
        { id: 'p1', status: 'aprovado', previsao_chegada: '2026-12-20' },
        { id: 'p2', status: 'recebido_parcial', previsao_chegada: null },
        { id: 'p3', status: 'recebido_parcial', previsao_chegada: '2026-12-22' },
        { id: 'p4', status: 'recebido', previsao_chegada: '2026-12-01' },
        { id: 'p5', status: 'aprovado', previsao_chegada: '2026-12-30' },
      ],
      [
        { pedido_id: 'p1', quantidade_pendente: 5 },
        { pedido_id: 'p2', quantidade_pendente: 2 },
        { pedido_id: 'p3', quantidade_pendente: 1 },
        { pedido_id: 'p4', quantidade_pendente: 0 },
        { pedido_id: 'p5', quantidade_pendente: 0 },
      ],
    )
    assert.equal(abertos.length, 3)
    assert.equal(abertos.filter((p) => p.previsao_chegada && p.previsao_chegada < hoje).length, 1)
    assert.equal(situacaoPedido(null, hoje), 'Sem previsão')
    assert.equal(situacaoPedido('2026-12-20', hoje), 'Atrasado')
    assert.equal(situacaoPedido('2026-12-22', hoje), 'Hoje')
    const ordenados = [...abertos].sort((a, b) => {
      const rank = (p) =>
        p.previsao_chegada && p.previsao_chegada < hoje ? 0 : p.previsao_chegada ? 1 : 2
      return rank(a) - rank(b)
    })
    assert.equal(ordenados[0].id, 'p1')
    assert.equal(ordenados.at(-1).id, 'p2')
  })

  it('SKU com saldo zero e abaixo do mínimo entra no Safety Stock', () => {
    const total = abaixoSafety(
      [
        { id: 's1', estoque_minimo: 10 },
        { id: 's2', estoque_minimo: 5 },
        { id: 's3', estoque_minimo: null },
        { id: 's4', estoque_minimo: 0 },
      ],
      { s2: 5, s4: 0 },
    )
    assert.equal(total, 1)
  })

  it('KPI Comprar hoje reutiliza o resumo do P02 e ABC vazia não inventa compra', () => {
    const sql = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')
    const p02 = fonte('supabase/migrations/20261222140000_p02_necessidade_compras.sql')
    assert.match(sql, /com_rpc_necessidade_compras/)
    assert.match(sql, /resumo' ->> 'comprar'/)
    assert.match(sql, /classes_abc_vazias/)
    assert.match(p02, /'comprar', \(SELECT comprar FROM agg\)/)
    assert.match(p02, /classes_abc_vazias', true/)
    assert.doesNotMatch(sql, /posicao_projetada <= c\.ponto_reposicao/)
  })

  it('preferência individual aceita só geral ou suprimentos e não amplia usuarios', () => {
    const sql = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')
    const page = fonte('src/app/(app)/cockpit/page.tsx')
    const selector = fonte('src/app/(app)/cockpit/_components/DashboardGerencialSelector.tsx')
    assert.match(sql, /dashboard_gerencial_preferido/)
    assert.match(sql, /DEFAULT 'geral'/)
    assert.match(sql, /IN \('geral', 'suprimentos'\)/)
    assert.match(sql, /usr_rpc_salvar_dashboard_gerencial_preferido/)
    assert.match(sql, /auth_user_id = auth.uid\(\)/)
    assert.doesNotMatch(sql, /CREATE POLICY|ALTER POLICY|DROP POLICY/)
    assert.doesNotMatch(sql, /GRANT UPDATE ON public\.usuarios/)
    assert.match(page, /parseDashboardGerencialPreferido|dashboard_gerencial_preferido/)
    assert.match(selector, /Visão geral/)
    assert.match(selector, /Suprimentos/)
  })

  it('nega sessão, módulo ou permissão em vez de zerar indicadores', () => {
    const sql = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')
    const actions = fonte('src/app/(app)/cockpit/suprimentos-cockpit-actions.ts')
    const ui = fonte('src/app/(app)/cockpit/_components/SuprimentosDashboard.tsx')
    assert.match(sql, /ACESSO_NEGADO: sessão expirada/)
    assert.match(sql, /addon Estoque não está ativo/)
    assert.match(sql, /addon Compras não está ativo/)
    assert.match(sql, /check_permission\('compras_pedidos', 'view'\)/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.est_rpc_dashboard_suprimentos\(text\) FROM service_role/)
    assert.match(actions, /Módulos ou permissões insuficientes/)
    assert.match(ui, /suprimentos-erro/)
    assert.doesNotMatch(actions, /service_role|SERVICE_ROLE/)
    assert.doesNotMatch(ui, /metrics\?\.[\w]+ \?\? 0/)
  })

  it('isola empresa, agrega no Postgres e preserva dashboards existentes', () => {
    const sql = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')
    const page = fonte('src/app/(app)/cockpit/page.tsx')
    const manager = fonte('src/app/(app)/cockpit/_components/ManagerDashboard.tsx')
    const operator = fonte('src/app/(app)/cockpit/_components/EstoqueOperatorDashboard.tsx')
    const p01 = fonte('supabase/migrations/20261222120000_p01_classe_abc_reposicao.sql')
    const p03 = fonte('supabase/migrations/20261222160000_p03_requisicao_em_separacao.sql')
    assert.match(sql, /r\.empresa_id = v_empresa_id/)
    assert.match(sql, /sk\.empresa_id = v_empresa_id/)
    assert.match(sql, /p\.empresa_id = v_empresa_id/)
    assert.match(sql, /LIMIT 10/)
    assert.match(sql, /America\/Sao_Paulo/)
    assert.match(sql, /origem = 'requisicao'/)
    assert.doesNotMatch(sql, /updated_at/)
    assert.doesNotMatch(sql, /status = 'enviada'|status IN \([^)]*enviada/)
    assert.match(page, /role === "superadmin"/)
    assert.match(page, /SuperAdminDashboard/)
    assert.match(page, /EstoqueOperatorDashboard/)
    assert.match(page, /OperatorDashboard/)
    assert.match(page, /visao === "suprimentos"/)
    assert.match(page, /ManagerDashboard/)
    assert.match(manager, /Cockpit do Gestor/)
    assert.match(operator, /Cockpit de Estoque/)
    assert.doesNotMatch(p01, /dashboard_suprimentos/)
    assert.doesNotMatch(p03, /dashboard_suprimentos/)
  })
})
