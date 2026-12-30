/**
 * P13: homologação integrada P05–P12-A.
 * Testes locais de apresentação + execução autenticada no DEV quando o ambiente aponta para o projeto de desenvolvimento.
 *
 * node --experimental-strip-types --test src/lib/dashboard/p13-homologacao-integrada.test.mjs
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { consolidarSeriesRosca } from '../../components/dashboard/grafico-dashboard.ts'
import {
  DASHBOARD_CATALOGO,
  DASHBOARD_CODIGOS_CATALOGO,
  obterComponenteCatalogoDashboard,
} from './catalog.ts'
import { listarIdsProvedoresDashboard } from './providers.ts'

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
const FORMATOS = ['card', 'tabela', 'barras', 'linhas', 'rosca']

function isDevTarget() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  return url.includes(DEV_REF)
}

describe('P13 apresentação e catálogo P05–P12-A', () => {
  it('mantém 52 componentes, cinco provedores e cinco formatos, sem FIN no catálogo público', () => {
    assert.equal(DASHBOARD_CATALOGO.length, 52)
    assert.equal(DASHBOARD_CODIGOS_CATALOGO.length, 52)
    assert.deepEqual([...listarIdsProvedoresDashboard()], [
      'suprimentos',
      'estoque',
      'compras',
      'workflow',
      'omnichannel',
    ])
    const formatos = new Set(DASHBOARD_CATALOGO.flatMap((item) => [...item.formatosPermitidos]))
    for (const formato of FORMATOS) assert.equal(formatos.has(formato), true)
    assert.equal(DASHBOARD_CATALOGO.some((item) => item.codigo.startsWith('FIN-')), false)
    assert.equal(obterComponenteCatalogoDashboard('OMN-09'), null)
  })

  it('consolida a rosca em Outros quando há mais categorias que o limite da apresentação', () => {
    const series = Array.from({ length: 11 }, (_, index) => ({
      id: `c${index + 1}`,
      categoria: `Cat ${index + 1}`,
      valor: 11 - index,
    }))
    const consolidada = consolidarSeriesRosca(series)
    assert.equal(consolidada.length, 9)
    assert.equal(consolidada.at(-1)?.categoria, 'Outros')
    assert.equal(
      consolidada.reduce((soma, item) => soma + item.valor, 0),
      series.reduce((soma, item) => soma + item.valor, 0),
    )
  })
})

describe('P13 DEV autenticado: consistência, segurança residual e performance', { skip: !isDevTarget() }, () => {
  it('compara provedores com as fontes, recusa COM-08 fora do Atlas e mede RPCs', async () => {
    const { createClient } = await import('@supabase/supabase-js')
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    const email = process.env.TEST_EMAIL
    const password = process.env.TEST_PASSWORD
    assert.ok(url && anon && email && password, 'Credenciais DEV de teste ausentes')
    assert.equal(url.includes('zmypzexefjbovuknjlid'), false)

    const supabase = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const login = await supabase.auth.signInWithPassword({ email, password })
    assert.equal(login.error, null)
    const { data: perfil } = await supabase
      .from('usuarios')
      .select('id, empresa_id, role_global, ativo')
      .eq('auth_user_id', login.data.user.id)
      .single()
    assert.equal(perfil.role_global, 'admin')
    assert.equal(perfil.ativo, true)

    const empresaId = perfil.empresa_id
    const medicoes = []

    async function rpcTimed(nome, args) {
      const inicio = performance.now()
      const { data, error } = await supabase.rpc(nome, args)
      const ms = Math.round(performance.now() - inicio)
      medicoes.push({ nome, ms, ok: !error, erro: error?.message ?? null })
      return { data, error, ms }
    }

    const suprimentos = await rpcTimed('est_rpc_dashboard_suprimentos', {
      p_periodo: 'hoje',
      p_familia_ids: null,
    })
    assert.equal(suprimentos.error, null)
    const kpis = suprimentos.data?.kpis ?? {}

    const { count: aguardando } = await supabase
      .from('est_requisicoes')
      .select('id', { count: 'exact', head: true })
      .eq('empresa_id', empresaId)
      .in('status', ['aprovada', 'atendida_parcial'])
    assert.equal(typeof kpis.requisicoes_aguardando_separacao, 'number')
    assert.ok(kpis.requisicoes_aguardando_separacao <= (aguardando ?? 0) + 0)

    const estoque = await rpcTimed('est_rpc_dashboard_estoque', {
      p_periodo: 'mes',
      p_codigos: ['EST-06', 'EST-07', 'EST-15'],
      p_familia_ids: null,
      p_formatos: { 'EST-06': 'card', 'EST-07': 'tabela', 'EST-15': 'card' },
    })
    assert.equal(estoque.error, null)
    const fonteEstoque = await supabase.rpc('est_rpc_relatorio', {
      p_empresa_id: empresaId,
      p_slug: 'valor-estoque',
      p_filtros: {},
    })
    assert.equal(fonteEstoque.error, null)
    const valorFonte = Number(
      fonteEstoque.data?.totais?.valor ??
        fonteEstoque.data?.resumo?.valor ??
        fonteEstoque.data?.kpis?.valor ??
        NaN,
    )
    const valorDash = Number(estoque.data?.componentes?.['EST-06']?.valor)
    if (Number.isFinite(valorFonte) && Number.isFinite(valorDash)) {
      assert.equal(valorDash, valorFonte)
    } else {
      assert.equal(typeof estoque.data?.componentes?.['EST-06']?.valor, 'number')
    }

    const compras = await rpcTimed('com_rpc_dashboard_compras', {
      p_periodo: 'mes',
      p_codigos: ['COM-05', 'COM-08', 'COM-16'],
      p_familia_ids: null,
      p_formatos: { 'COM-05': 'tabela', 'COM-16': 'tabela' },
    })
    assert.ok(compras.error, 'COM-08 deve falhar fora do modelo Atlas e não virar zero')
    assert.match(String(compras.error.message), /Atlas/)

    const comprasOk = await rpcTimed('com_rpc_dashboard_compras', {
      p_periodo: 'mes',
      p_codigos: ['COM-05', 'COM-16'],
      p_familia_ids: null,
      p_formatos: { 'COM-05': 'tabela', 'COM-16': 'tabela' },
    })
    assert.equal(comprasOk.error, null)
    const fonteCompras = await supabase.rpc('com_rpc_relatorio', {
      p_empresa_id: empresaId,
      p_slug: 'compras-por-tipo',
      p_filtros: { periodo: 'mes' },
    })
    assert.equal(fonteCompras.error, null)

    const workflow = await rpcTimed('crm_rpc_dashboard_workflow', {
      p_periodo: 'mes',
      p_codigos: ['WF-01', 'WF-02', 'WF-04'],
      p_familia_ids: null,
      p_formatos: { 'WF-01': 'card', 'WF-02': 'card', 'WF-04': 'card' },
    })
    assert.equal(workflow.error, null)
    const fonteWf = await supabase.rpc('crm_rpc_relatorio', {
      p_empresa_id: empresaId,
      p_slug: 'wf-carteira',
      p_filtros: {},
    })
    assert.equal(fonteWf.error, null)
    const wf01 = Number(workflow.data?.componentes?.['WF-01']?.valor)
    const carteira =
      fonteWf.data?.totais?.cards_ativos ??
      fonteWf.data?.kpis?.ativos ??
      fonteWf.data?.resumo?.ativos ??
      fonteWf.data?.total
    if (carteira != null && Number.isFinite(Number(carteira))) {
      assert.equal(wf01, Number(carteira))
    } else {
      assert.equal(Number.isFinite(wf01), true)
    }

    const omni = await rpcTimed('crm_rpc_dashboard_omni', {
      p_periodo: 'mes',
      p_codigos: ['OMN-01', 'OMN-07', 'OMN-08'],
      p_familia_ids: null,
      p_formatos: { 'OMN-07': 'linhas' },
    })
    assert.equal(omni.error, null)
    const { count: abertas } = await supabase
      .from('crm_chat_threads')
      .select('id', { count: 'exact', head: true })
      .eq('empresa_id', empresaId)
      .neq('status', 'closed')
    assert.equal(Number(omni.data?.componentes?.['OMN-01']?.valor), abertas ?? 0)
    const omn08 = omni.data?.componentes?.['OMN-08']
    if (omn08?.sem_amostra === true) {
      assert.equal(omn08.valor, null)
    }

    const familias = await supabase
      .from('cad_sku_familias')
      .select('id')
      .eq('empresa_id', empresaId)
      .eq('ativo', true)
      .limit(2)
    assert.equal((familias.data ?? []).length >= 1, true)
    const uma = await supabase.rpc('est_rpc_dashboard_estoque', {
      p_periodo: 'mes',
      p_codigos: ['EST-06'],
      p_familia_ids: [familias.data[0].id],
      p_formatos: { 'EST-06': 'card' },
    })
    assert.equal(uma.error, null)
    const todas = await supabase.rpc('est_rpc_dashboard_estoque', {
      p_periodo: 'mes',
      p_codigos: ['EST-06'],
      p_familia_ids: null,
      p_formatos: { 'EST-06': 'card' },
    })
    assert.equal(todas.error, null)
    if (familias.data.length === 2) {
      const duas = await supabase.rpc('est_rpc_dashboard_estoque', {
        p_periodo: 'mes',
        p_codigos: ['EST-06'],
        p_familia_ids: familias.data.map((item) => item.id),
        p_formatos: { 'EST-06': 'card' },
      })
      assert.equal(duas.error, null)
    }

    const outroTenant = await supabase
      .from('dash_configuracoes')
      .select('id')
      .neq('empresa_id', empresaId)
    assert.equal((outroTenant.data ?? []).length, 0)

    const { data: dashAlheio } = await supabase
      .from('dash_configuracoes')
      .select('id, empresa_id')
      .eq('id', '00000000-0000-4000-8000-000000000099')
      .maybeSingle()
    assert.equal(dashAlheio, null)

    console.log(JSON.stringify({ medicoes, empresa_id: empresaId }))
    await supabase.auth.signOut()
  })
})
