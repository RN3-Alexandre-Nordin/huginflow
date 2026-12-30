import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

describe('P02-R3 necessidade de compras', () => {
  it('a migration filtra ABC e sugestão positiva antes de paginar e resumir', () => {
    const sql = fonte('supabase/migrations/20261222230000_p02r3_necessidade_compras.sql')
    const p02r2 = fonte('supabase/migrations/20261222220000_p02r2_necessidade_compras.sql')
    const p04 = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')
    const geracao = fonte('supabase/migrations/20261222201000_p02r1_temp_table_reuso.sql')
    assert.match(sql, /sk\.classe_abc = ANY \(v_classes\)/)
    assert.match(sql, /filtrado AS/)
    assert.match(sql, /quantidade_sugerida IS NOT NULL/)
    assert.match(sql, /quantidade_sugerida > 0/)
    assert.match(sql, /FROM filtrado/)
    assert.match(sql, /GREATEST\(0, c\.estoque_maximo - c\.posicao_total\)/)
    assert.match(sql, /c\.posicao_total <= c\.ponto_reposicao/)
    assert.match(sql, /'comprar', \(SELECT comprar FROM agg\)/)
    assert.match(sql, /LIMIT v_limit OFFSET v_offset/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.doesNotMatch(sql, /SECURITY DEFINER/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.com_rpc_necessidade_compras_pendencias/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.com_rpc_gerar_pedido_reposicao/)
    assert.match(p02r2, /FROM final/)
    assert.match(p04, /resumo' ->> 'comprar'/)
    assert.match(geracao, /check_permission\('compras_pedidos', 'create'\)/)
  })

  it('a tabela e a página ocultam geração sem permissão e o backend continua bloqueando', () => {
    const table = fonte('src/components/compras/relatorios/NecessidadeComprasTable.tsx')
    const page = fonte('src/app/(app)/cockpit/compras/relatorios/[slug]/page.tsx')
    const actions = fonte('src/app/(app)/cockpit/compras/relatorios/necessidade-compras-actions.ts')
    const dados = fonte('supabase/migrations/20261222200000_p02r1_necessidade_compras.sql')
    assert.match(table, /podeGerarPedido \? \(/)
    assert.match(table, /Gerar pedido/)
    assert.match(table, /type="checkbox"/)
    assert.match(table, /ReportExportBar/)
    assert.match(table, /NecessidadePendenciasModal/)
    assert.match(page, /compras_pedidos', 'create'/)
    assert.match(page, /empresaHasAddon\(empresaId, 'compras'\)/)
    assert.match(page, /podeGerarPedido=\{podeGerarPedido\}/)
    assert.match(actions, /compras_pedidos', 'create'/)
    assert.match(actions, /empresaHasAddon\(me\.empresa_id, 'compras'\)/)
    assert.match(dados, /check_permission\('compras_pedidos', 'create'\)/)
    assert.doesNotMatch(table, /disabled=\{!valido \|\| !podeGerarPedido\}/)
  })
})
