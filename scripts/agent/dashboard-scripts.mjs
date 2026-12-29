/**
 * Dashboards — testes unitários homologados e isolamento no tenant DEV.
 * Não instala migrations e não altera associações reais do usuário de teste.
 */
import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { createClient } from '@supabase/supabase-js'
import { config as loadDotenv } from 'dotenv'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { assertTestTarget } from './test-env-guard.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../..')
for (const file of ['.env.local', '.env']) {
  const path = resolve(root, file)
  if (existsSync(path)) loadDotenv({ path, override: false })
}

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const EMAIL = process.env.TEST_EMAIL || process.env.MANUAL_EMAIL
const PASSWORD = process.env.TEST_PASSWORD || process.env.MANUAL_PASSWORD
const EXPECTED_TENANT = process.env.TEST_TENANT_ID
const runKey = process.env.TEST_RUN_ID || randomUUID()
const runDir = process.env.TEST_RUN_DIR || resolve(root, 'docs/homologacao/execucoes', runKey)
const eventsPath = process.env.TEST_RUN_EVENTS_PATH || ''

const UNIT_FILES = [
  'src/lib/dashboard/catalog.test.mjs',
  'src/lib/dashboard/configuracao.test.mjs',
  'src/lib/dashboard/home.test.mjs',
  'src/lib/dashboard/associacoes.test.mjs',
  'src/lib/dashboard/modelos.test.mjs',
  'src/lib/dashboard/m01-autorizacao.test.mjs',
  'src/lib/dashboard/m02-visibilidade.test.mjs',
  'src/lib/dashboard/m03-01-macro-filtros.test.mjs',
  'src/lib/dashboard/p09-familias.test.mjs',
  'src/lib/dashboard/p09-metas-navegacao.test.mjs',
  'src/lib/dashboard/p10-estoque.test.mjs',
  'src/lib/dashboard/p10b-compras.test.mjs',
  'src/lib/dashboard/p11-workflow.test.mjs',
  'src/lib/dashboard/p12-omni.test.mjs',
  'src/lib/dashboard/p12-financeiro.test.mjs',
  'src/lib/dashboard/p13-ajustes-duplicacao-navegacao.test.mjs',
  'src/lib/dashboard/p13-homologacao-integrada.test.mjs',
  'src/lib/dashboard/v04-exclusao-dashboards.test.mjs',
]

const cases = []
const CATALOG = {
  'SCR-DASH-02': {
    area: 'Dashboard / unidade',
    expectation:
      'Catálogo, home, cadastro, modelos, associações, macro-filtros, RBAC, addons e exclusão passam nos testes locais.',
    passos:
      'Executa src/lib/dashboard/*.test.mjs com strip-types e falha se qualquer asserção homologada quebrar.',
  },
  'SCR-DASH-03': {
    area: 'Dashboard / isolamento',
    expectation: 'Dashboards e associações respeitam empresa_id, RLS e o tenant de teste.',
    passos:
      'Autentica o admin de teste, lê só dash_configuracoes da empresa, recusa ID sentinela e limpa fixtures efêmeras.',
  },
}

function appendEvent(event) {
  if (!eventsPath) return
  mkdirSync(dirname(eventsPath), { recursive: true })
  writeFileSync(eventsPath, `${JSON.stringify(event)}\n`, { flag: 'a' })
}

function record(id, status, error, durationMs) {
  const meta = CATALOG[id]
  const row = {
    id,
    title: `[${id}] ${meta.expectation}`,
    area: meta.area,
    expectation: `[${id}] ${meta.expectation}`,
    passos: meta.passos,
    status,
    error,
    durationMs,
  }
  cases.push(row)
  const passed = cases.filter((item) => item.status === 'passed').length
  const failed = cases.filter((item) => item.status === 'failed').length
  const skipped = cases.filter((item) => item.status === 'skipped').length
  appendEvent({
    ts: new Date().toISOString(),
    type: 'test_end',
    ...row,
    passed,
    failed,
    skipped,
    message: row.expectation,
  })
  const mark = status === 'passed' ? '✓' : status === 'skipped' ? '○' : '✗'
  console.log(`  ${mark} ${id}${error ? ` — ${error}` : ''}`)
}

function assertConfig() {
  const missing = []
  if (process.env.TEST_ALLOW_MUTATIONS !== '1') missing.push('TEST_ALLOW_MUTATIONS=1')
  if (!URL) missing.push('NEXT_PUBLIC_SUPABASE_URL')
  if (!ANON_KEY) missing.push('NEXT_PUBLIC_SUPABASE_ANON_KEY')
  if (!SERVICE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY')
  if (!EMAIL) missing.push('TEST_EMAIL')
  if (!PASSWORD) missing.push('TEST_PASSWORD')
  if (!EXPECTED_TENANT) missing.push('TEST_TENANT_ID')
  if (missing.length) throw new Error(`Preflight Dashboards: ausente ${missing.join(', ')}`)
  assertTestTarget()
}

function runUnitTests() {
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        '--import',
        './src/lib/estoque/requisicao-planilha/register-ts-ext.mjs',
        '--test',
        ...UNIT_FILES,
      ],
      { cwd: root, env: { ...process.env }, stdio: 'inherit' },
    )
    child.on('close', (code) => done(code ?? 1))
  })
}

async function scrDash02() {
  const code = await runUnitTests()
  if (code !== 0) throw new Error(`Testes unitários de dashboard falharam (exit ${code})`)
}

async function scrDash03() {
  const client = createClient(URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const login = await client.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
  if (login.error || !login.data.user) throw new Error(`Login dashboard: ${login.error?.message ?? 'sem sessão'}`)

  const { data: me, error: perfilErro } = await client
    .from('usuarios')
    .select('id, empresa_id, role_global, ativo')
    .eq('auth_user_id', login.data.user.id)
    .single()
  if (perfilErro || !me) throw new Error(`Perfil dashboard: ${perfilErro?.message ?? 'ausente'}`)
  if (me.empresa_id !== EXPECTED_TENANT) throw new Error('Tenant do perfil difere de TEST_TENANT_ID')
  if (me.role_global !== 'admin' || me.ativo !== true) throw new Error('SCR-DASH-03 exige admin ativo do tenant de teste')

  const { data: proprios, error: listaErro } = await client
    .from('dash_configuracoes')
    .select('id, empresa_id')
    .eq('empresa_id', me.empresa_id)
    .limit(50)
  if (listaErro) throw new Error(`Lista dashboards: ${listaErro.message}`)
  if ((proprios ?? []).some((item) => item.empresa_id !== me.empresa_id)) {
    throw new Error('Lista de dashboards misturou empresa_id')
  }

  const { data: vazamento, error: vazamentoErro } = await client
    .from('dash_configuracoes')
    .select('id')
    .neq('empresa_id', me.empresa_id)
  if (vazamentoErro) throw new Error(`Consulta cruzada: ${vazamentoErro.message}`)
  if ((vazamento ?? []).length > 0) throw new Error('RLS devolveu dashboard de outra empresa')

  const sentinelaId = 'ed443f2c-de07-4c97-aee1-2197b9aabe74'
  try {
    const { data: alheio } = await client
      .from('dash_configuracoes')
      .select('id, nome')
      .eq('id', sentinelaId)
      .maybeSingle()
    if (alheio) throw new Error('Admin leu dashboard de outra empresa por ID')

    const { data: assocAntes } = await client
      .from('dash_usuario_configuracoes')
      .select('dashboard_id, inicial')
      .eq('empresa_id', me.empresa_id)
      .eq('usuario_id', me.id)
    const snapshot = JSON.stringify(
      (assocAntes ?? [])
        .map((item) => ({ dashboard_id: item.dashboard_id, inicial: item.inicial }))
        .sort((a, b) => String(a.dashboard_id).localeCompare(String(b.dashboard_id))),
    )

    const { data: assocCruzada } = await client
      .from('dash_usuario_configuracoes')
      .select('dashboard_id')
      .neq('empresa_id', me.empresa_id)
    if ((assocCruzada ?? []).length > 0) throw new Error('RLS devolveu associação de outra empresa')

    const { data: assocDepois } = await client
      .from('dash_usuario_configuracoes')
      .select('dashboard_id, inicial')
      .eq('empresa_id', me.empresa_id)
      .eq('usuario_id', me.id)
    const depois = JSON.stringify(
      (assocDepois ?? [])
        .map((item) => ({ dashboard_id: item.dashboard_id, inicial: item.inicial }))
        .sort((a, b) => String(a.dashboard_id).localeCompare(String(b.dashboard_id))),
    )
    if (depois !== snapshot) throw new Error('Associações reais do usuário de teste mudaram durante SCR-DASH-03')
  } finally {
    await client.auth.signOut()
  }
}

async function runCase(id, fn) {
  const started = Date.now()
  appendEvent({
    ts: new Date().toISOString(),
    type: 'test_start',
    id,
    title: `[${id}] ${CATALOG[id].expectation}`,
    area: CATALOG[id].area,
    expectation: `[${id}] ${CATALOG[id].expectation}`,
    passos: CATALOG[id].passos,
  })
  try {
    await fn()
    record(id, 'passed', null, Date.now() - started)
  } catch (error) {
    record(id, 'failed', error instanceof Error ? error.message : String(error), Date.now() - started)
  }
}

async function main() {
  mkdirSync(runDir, { recursive: true })
  console.log('\n[agent] Scripts Dashboards')
  appendEvent({ ts: new Date().toISOString(), type: 'log', message: 'Scripts Dashboards' })

  try {
    assertConfig()
    await runCase('SCR-DASH-02', () => scrDash02())
    await runCase('SCR-DASH-03', () => scrDash03())
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    for (const id of Object.keys(CATALOG)) {
      if (!cases.some((item) => item.id === id)) record(id, 'failed', message, 0)
    }
  }

  const passed = cases.filter((item) => item.status === 'passed').length
  const failed = cases.filter((item) => item.status === 'failed').length
  const skipped = cases.filter((item) => item.status === 'skipped').length
  const summary = {
    ambiente: 'DEV',
    result: failed === 0 ? 'PASS' : 'FAIL',
    summary: { passed, failed, skipped, total: cases.length },
    cases,
  }
  writeFileSync(resolve(runDir, 'dashboard-scripts-summary.json'), JSON.stringify(summary, null, 2), 'utf8')
  if (failed > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
