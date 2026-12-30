/**
 * REQ-02: relatórios de requisições.
 * node --experimental-strip-types --test src/lib/estoque/relatorios/req02-relatorios-requisicoes.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it } from 'node:test'

const root = new URL('../../../../', import.meta.url)

function src(rel) {
  return readFileSync(new URL(rel, root), 'utf8')
}

function loadEnvLocal() {
  const path = resolve(process.cwd(), '.env.local')
  if (!existsSync(path)) return
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 1) continue
    const key = trimmed.slice(0, eq)
    const value = trimmed.slice(eq + 1)
    if (!(key in process.env)) process.env[key] = value
  }
}

loadEnvLocal()

const DEV_REF = 'vujqukqsfwmoezwyuoum'
const EMPRESA_MS = '415854c0-84a4-489f-a357-2cc0142b6b65'
const EMPRESA_ATLAS = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'

function isDevTarget() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  return url.includes(DEV_REF)
}

describe('REQ-02 catálogo, página e RPC', () => {
  it('registra os três slugs no catálogo e encaminha a RPC exclusiva', () => {
    const catalog = src('src/lib/estoque/relatorios/catalog.ts')
    const queries = src('src/lib/estoque/relatorios/queries.ts')
    const sql = src('supabase/migrations/20261230150000_req02_relatorios_requisicoes.sql')
    assert.match(catalog, /slug: 'requisicoes-por-status'/)
    assert.match(catalog, /slug: 'pendencias-requisicoes-sku'/)
    assert.match(catalog, /slug: 'baixas-por-requisitante'/)
    assert.match(queries, /est_rpc_relatorio_requisicoes/)
    assert.match(queries, /isRequisicoesReportSlug/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /LEFT JOIN public.cad_skus sk/)
    assert.match(sql, /sku_codigo_informado/)
    assert.match(sql, /quantidade_pedida/)
    assert.match(sql, /quantidade_atendida AS quantidade_baixada/)
    assert.match(sql, /quantidade_pendente/)
    assert.match(sql, /r.status IN \('aprovada', 'em_separacao', 'atendida_parcial'\)/)
    assert.match(sql, /m.tipo = 'saida'/)
    assert.match(sql, /m.origem = 'requisicao'/)
    assert.match(sql, /m.movimento_em >= v_inicio/)
    assert.match(sql, /GROUP BY m.requisicao_id, m.sku_id/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public.est_rpc_relatorio\(/)
    assert.doesNotMatch(sql, /CREATE POLICY/)
    assert.doesNotMatch(sql, /CREATE INDEX/)
  })

  it('reusa a página, pesquisa requisitante no servidor e exporta a página atual', () => {
    const page = src('src/app/(app)/cockpit/estoque/relatorios/[slug]/page.tsx')
    const form = src('src/components/estoque/relatorios/ReportFiltersForm.tsx')
    assert.match(page, /precisaLocais/)
    assert.match(page, /precisaFamilias/)
    assert.match(page, /precisaTerceiros/)
    assert.match(page, /\/cockpit\/estoque\/requisicoes\/\$\{requisicaoId\}/)
    assert.match(page, /rows=\{displayRows\}/)
    assert.match(page, /isoDateMinusDays\(30\)/)
    assert.match(form, /name="requisitante"/)
    assert.match(form, /status_req_todos/)
    assert.match(form, /value="cancelada"/)
    assert.match(form, /value="rejeitada"/)
    assert.doesNotMatch(form, /crm_leads/)
  })
})

describe('REQ-02 DEV autenticado', { skip: !isDevTarget() }, () => {
  it('cobre status, P02, baixas, SKU repetido, filtros, tenant e recusa', async () => {
    const { createClient } = await import('@supabase/supabase-js')
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    const email = process.env.TEST_EMAIL
    const password = process.env.TEST_PASSWORD
    assert.ok(url && anon && email && password, 'Credenciais DEV de teste ausentes')
    assert.equal(url.includes('zmypzexefjbovuknjlid'), false)

    const supabase = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const login = await supabase.auth.signInWithPassword({ email, password })
    assert.equal(login.error, null)

    const medicoes = []
    async function rpc(slug, filtros, empresaId = EMPRESA_MS) {
      const inicio = performance.now()
      const { data, error } = await supabase.rpc('est_rpc_relatorio_requisicoes', {
        p_empresa_id: empresaId,
        p_slug: slug,
        p_filtros: filtros,
      })
      medicoes.push({ slug, ms: Math.round(performance.now() - inicio), erro: error?.message ?? null })
      return { data, error }
    }

    const aprovada = await rpc('requisicoes-por-status', {
      limit: 50,
      status_req: 'aprovada',
    })
    assert.equal(aprovada.error, null)
    const linhasAprovadas = aprovada.data?.rows ?? []
    assert.ok(linhasAprovadas.length > 0)
    assert.ok(linhasAprovadas.every((r) => r.status_requisicao === 'aprovada'))
    assert.ok(linhasAprovadas.some((r) => Number(r.quantidade_baixada) === 0 && Number(r.quantidade_pendente) > 0))

    const parcial = await rpc('requisicoes-por-status', {
      limit: 50,
      status_req: 'atendida_parcial',
    })
    assert.equal(parcial.error, null)
    assert.ok((parcial.data?.rows ?? []).some((r) => Number(r.quantidade_baixada) > 0 && Number(r.quantidade_pendente) > 0))

    const total = await rpc('requisicoes-por-status', {
      limit: 50,
      status_req: 'atendida_total',
    })
    assert.equal(total.error, null)
    assert.ok((total.data?.rows ?? []).some((r) => Number(r.quantidade_pendente) === 0 && Number(r.quantidade_baixada) > 0))

    const pagina1 = await rpc('requisicoes-por-status', { limit: 10, offset: 0 })
    const pagina2 = await rpc('requisicoes-por-status', { limit: 10, offset: 10 })
    assert.equal(pagina1.error, null)
    assert.equal(pagina2.error, null)
    const totalCount = Number(pagina1.data?.resumo?.total_count)
    assert.ok(totalCount > 10)
    assert.equal((pagina1.data?.rows ?? []).length, 10)
    assert.equal((pagina2.data?.rows ?? []).length, 10)
    assert.notEqual(pagina1.data.rows[0].numero, pagina2.data.rows[0].numero)

    const filtrado = await rpc('requisicoes-por-status', {
      limit: 20,
      numero_req: 'REQ-MSX-025',
      sku_codigo: 'CERV-008',
    })
    assert.equal(filtrado.error, null)
    assert.ok((filtrado.data?.rows ?? []).every((r) => r.numero === 'REQ-MSX-025' && r.sku_codigo === 'CERV-008'))

    const pend = await rpc('pendencias-requisicoes-sku', { limit: 200 })
    assert.equal(pend.error, null)
    const { data: itensPend } = await supabase
      .from('est_requisicao_itens')
      .select('sku_id, quantidade_pendente, est_requisicoes!inner(status, empresa_id), cad_skus!inner(codigo, unidade_estoque)')
      .eq('empresa_id', EMPRESA_MS)
      .gt('quantidade_pendente', 0)
      .not('sku_id', 'is', null)
    const esperado = new Map()
    for (const item of itensPend || []) {
      const req = Array.isArray(item.est_requisicoes) ? item.est_requisicoes[0] : item.est_requisicoes
      const sku = Array.isArray(item.cad_skus) ? item.cad_skus[0] : item.cad_skus
      if (!req || !['aprovada', 'em_separacao', 'atendida_parcial'].includes(req.status)) continue
      const key = `${sku.codigo}||${sku.unidade_estoque || 'UN'}`
      esperado.set(key, (esperado.get(key) || 0) + Number(item.quantidade_pendente))
    }
    assert.equal(Number(pend.data?.resumo?.total_count), esperado.size)
    for (const row of pend.data?.rows ?? []) {
      const key = `${row.sku_codigo}||${row.unidade}`
      assert.equal(Number(row.quantidade_pendente), esperado.get(key))
    }

    const baixas = await rpc('baixas-por-requisitante', {
      limit: 200,
      data_inicio: '2026-09-03',
      data_fim: '2026-09-03',
    })
    assert.equal(baixas.error, null)
    const qtdRpc = (baixas.data?.rows ?? []).reduce((s, r) => s + Number(r.quantidade_baixada), 0)
    const { data: movs } = await supabase
      .from('est_movimentos')
      .select('quantidade, movimento_em, tipo, origem, requisicao_id')
      .eq('empresa_id', EMPRESA_MS)
      .eq('tipo', 'saida')
      .eq('origem', 'requisicao')
      .gte('movimento_em', '2026-09-03')
      .lt('movimento_em', '2026-09-04')
    const qtdMov = (movs || []).reduce((s, m) => s + Number(m.quantidade), 0)
    assert.equal(qtdRpc, qtdMov)
    assert.ok((movs || []).length > 0)

    const outroTenant = await rpc('requisicoes-por-status', { limit: 5 }, EMPRESA_ATLAS)
    assert.ok(outroTenant.error)
    assert.match(outroTenant.error.message, /ACESSO_NEGADO|tenant/i)

    const atlasEmail = process.env.TEST_EMAIL_ATLAS
    const atlasPassword = process.env.TEST_PASSWORD_ATLAS
    if (atlasEmail && atlasPassword) {
      const atlas = createClient(url, anon, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const loginAtlas = await atlas.auth.signInWithPassword({
        email: atlasEmail,
        password: atlasPassword,
      })
      assert.equal(loginAtlas.error, null)
      const repetido = await atlas.rpc('est_rpc_relatorio_requisicoes', {
        p_empresa_id: EMPRESA_ATLAS,
        p_slug: 'requisicoes-por-status',
        p_filtros: { limit: 20, numero_req: 'ATC-10032211-230820260916' },
      })
      assert.equal(repetido.error, null)
      const rows = repetido.data?.rows ?? []
      assert.equal(rows.length, 8)
      assert.equal(rows.filter((r) => r.sku_codigo === 'ATC-0172').length, 2)
    }

    const { count: semSku } = await supabase
      .from('est_requisicao_itens')
      .select('id', { count: 'exact', head: true })
      .eq('empresa_id', EMPRESA_MS)
      .is('sku_id', null)
    if ((semSku ?? 0) > 0) {
      const comSemSku = await rpc('requisicoes-por-status', { limit: 200 })
      assert.ok((comSemSku.data?.rows ?? []).some((r) => r.unidade === 'Desconhecida'))
    }

    console.log(JSON.stringify({ medicoes, semSku: semSku ?? 0 }))
  })
})
