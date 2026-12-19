/**
 * Homologação PROD — sistema inteiro, todos os addons.
 *
 * 1. Health do omnichannel.
 * 2. Empresa de teste "Empresa Teste Go-Live" (reaproveita a do arquivo; --novo-tenant cria outra).
 * 3. Liga todos os addons do catálogo nela, mesmo os que nenhum cliente usa.
 * 4. Blocos 2–11 (auth, empresa, funil, pessoas, canais, conhecimento, simulador, WhatsApp, dashboard, permissões)
 *    e 9C: conexão real com o WhatsApp pelo canal permanente "WhatsApp Teste Permanente".
 * 5. Suítes de todos os addons (Fases 1–6, Cadastros, Estoque, Compras) na empresa de teste.
 * 6. UI (Playwright) quando o Chromium estiver instalado.
 *
 * Roda todas as etapas mesmo com falha e grava o relatório em docs/homologacao/execucoes/<run>.
 * Nunca grava em empresa de cliente: as suítes só aceitam a empresa de teste do arquivo.
 *
 * Uso:
 *   npm run homologacao:prod
 *   node scripts/supabase/run-homologacao-prod.mjs --novo-tenant
 */
import { createClient } from '@supabase/supabase-js'
import { execSync, spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { parse } from 'dotenv'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { getAppPublicUrl } from './_platform-env.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../..')
const tenantFile = resolve(__dirname, 'out/prod-test-tenant.json')
const PROD_REF = 'zmypzexefjbovuknjlid'
const TENANT_PREFIX = 'Empresa Teste Go-Live'

const novoTenant = process.argv.includes('--novo-tenant')
const env = parse(readFileSync(resolve(root, '.env.production')))
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(PROD_REF)) {
  throw new Error('`.env.production` não aponta para o banco de PROD')
}
const APP_URL = getAppPublicUrl(env, { production: true })
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const runId = process.env.TEST_RUN_ID || randomUUID()
const runDir = resolve(root, 'docs/homologacao/execucoes', runId)
const eventsPath = resolve(runDir, 'events.ndjson')
mkdirSync(runDir, { recursive: true })

const etapas = []

function runNode(script, { args = [], execArgv = [], extraEnv = {} } = {}) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [...execArgv, resolve(root, script), ...args], {
      cwd: root,
      env: { ...process.env, ...extraEnv },
      stdio: 'inherit',
    })
    child.on('close', (code) => done(code ?? 1))
  })
}

function runPlaywright(extraEnv) {
  return new Promise((done) => {
    const child = spawn('npx', ['playwright', 'test', 'e2e/core'], {
      cwd: root,
      env: { ...process.env, ...extraEnv, TEST_RUN_KEEP_EVENTS: '1', FORCE_COLOR: '0' },
      shell: true,
      stdio: 'inherit',
    })
    child.on('close', (code) => done(code ?? 1))
  })
}

async function etapa(nome, fn) {
  const started = Date.now()
  console.log(`\n=== ${nome} ===`)
  let status = 'passed'
  let erro = ''
  try {
    const result = await fn()
    if (result === 'skipped') status = 'skipped'
    else if (typeof result === 'string') {
      status = 'skipped'
      erro = result
    } else if (typeof result === 'number' && result !== 0) {
      status = 'failed'
      erro = `saiu com código ${result}`
    }
  } catch (e) {
    status = 'failed'
    erro = e instanceof Error ? e.message : String(e)
  }
  etapas.push({ nome, status, erro, durationMs: Date.now() - started })
  console.log(`--- ${nome}: ${status}${erro ? ` (${erro})` : ''}`)
  return status
}

function lerTenant() {
  return existsSync(tenantFile) ? JSON.parse(readFileSync(tenantFile, 'utf8')) : null
}

async function tenantValido(tenant) {
  if (!tenant?.empresa_id || !String(tenant.empresa_nome || '').startsWith(TENANT_PREFIX)) return false
  const { data } = await admin.from('empresas').select('id, nome').eq('id', tenant.empresa_id).maybeSingle()
  return Boolean(data?.nome?.startsWith(TENANT_PREFIX))
}

/** A instância de WhatsApp da rodada anterior fica parada em "connecting"; o bloco 9 cria outra. */
async function limparWhatsappAnterior(tenant) {
  const evoUrl = env.WHATSAPP_API_URL_PROD || 'https://evo.rn3.tec.br'
  const evoToken = env.WHATSAPP_API_TOKEN_PROD
  if (tenant.whatsapp_instance && evoToken) {
    const res = await fetch(`${evoUrl}/instance/delete/${encodeURIComponent(tenant.whatsapp_instance)}`, {
      method: 'DELETE',
      headers: { apikey: evoToken },
    })
    console.log(`Instância ${tenant.whatsapp_instance} removida do Evolution: HTTP ${res.status}`)
  }
  if (tenant.whatsapp_canal_id) {
    await admin.from('crm_canais').delete().eq('id', tenant.whatsapp_canal_id).eq('empresa_id', tenant.empresa_id)
  }
  delete tenant.whatsapp_instance
  delete tenant.whatsapp_canal_id
  writeFileSync(tenantFile, JSON.stringify(tenant, null, 2))
}

/** Pasta de navegadores com Chromium de fato baixado; a padrão do usuário vem antes de caches temporários. */
function pastaNavegadores() {
  const dirs = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    process.env.PLAYWRIGHT_BROWSERS_PATH,
  ].filter(Boolean)
  return dirs.find((dir) => existsSync(dir) && readdirSync(dir).some((name) => name.startsWith('chromium'))) || ''
}

function lerCasos(file) {
  const path = resolve(runDir, file)
  if (!existsSync(path)) return []
  return JSON.parse(readFileSync(path, 'utf8')).cases || []
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function relatorioHtml(payload) {
  const icon = (s) => (s === 'passed' ? '✅' : s === 'skipped' ? '⏭' : '❌')
  const linhasEtapas = payload.etapas
    .map((e) => `<tr><td>${icon(e.status)} ${escapeHtml(e.nome)}</td><td>${escapeHtml(e.erro)}</td><td>${(e.durationMs / 1000).toFixed(0)}s</td></tr>`)
    .join('\n')
  const linhasCasos = payload.cases
    .map((c) => `<tr><td><code>${escapeHtml(c.id)}</code><br/><small>${escapeHtml(c.area)}</small></td><td>${icon(c.status)} ${escapeHtml(c.status)}</td><td>${escapeHtml(c.expectation || c.title)}${c.error ? `<div class="err">${escapeHtml(c.error)}</div>` : ''}</td></tr>`)
    .join('\n')
  const ok = payload.result === 'PASS'
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"/><title>Homologação PROD — ${ok ? 'PASSOU' : 'FALHOU'}</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#0a0a0a;color:#e8e8e8}
.wrap{max-width:1000px;margin:0 auto;padding:32px 20px}
table{width:100%;border-collapse:collapse;margin:12px 0 28px;font-size:.875rem}
td,th{padding:10px;border-bottom:1px solid #ffffff12;text-align:left;vertical-align:top}
code{color:#2BAADF}small{color:#6b7280}.err{color:#fca5a5;margin-top:4px}
.badge{display:inline-block;padding:6px 12px;border-radius:8px;font-weight:800}
.ok{background:#80B82826;color:#80B828}.bad{background:#ef44441f;color:#f87171}
</style></head><body><div class="wrap">
<h1>Homologação PROD — sistema inteiro</h1>
<p>${escapeHtml(payload.startedAt)} · ${escapeHtml(payload.baseUrl)} · empresa de teste ${escapeHtml(payload.empresaTeste)}</p>
<p>Suíte ${escapeHtml(payload.commit)} · produção ${escapeHtml(payload.commitProducao)}</p>
${payload.aviso ? `<p class="err">${escapeHtml(payload.aviso)}</p>` : ''}
<span class="badge ${ok ? 'ok' : 'bad'}">${ok ? 'PASSOU' : 'FALHOU'}</span>
<p>${payload.summary.passed} passou · ${payload.summary.failed} falhou · ${payload.summary.skipped} pulou</p>
<h2>Etapas</h2><table><tbody>${linhasEtapas}</tbody></table>
<h2>Casos</h2><table><tbody>${linhasCasos}</tbody></table>
</div></body></html>`
}

function git(cmd) {
  try {
    return execSync(`git ${cmd}`, { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

/** A suíte local precisa ser a mesma versão publicada; senão o teste cobra o que ainda não subiu. */
function versaoDaSuite() {
  const head = git('rev-parse --short HEAD')
  const main = git('rev-parse --short origin/main')
  const sujo = git('status --porcelain --untracked-files=no -- scripts src supabase e2e') !== ''
  const aviso =
    head !== main || sujo
      ? `Suíte rodou do commit ${head}${sujo ? ' com alterações locais' : ''}; produção está em origin/main ${main}. Falhas podem ser de código ainda não publicado.`
      : ''
  return { head, main, aviso }
}

const startedAt = new Date()
const versao = versaoDaSuite()
console.log(`Homologação PROD · sistema inteiro · run ${runId}\nBase: ${APP_URL}`)
if (versao.aviso) console.log(`AVISO: ${versao.aviso}`)

await etapa('Bloco 1 — health omnichannel', async () => {
  const res = await fetch(`${APP_URL}/api/health/omnichannel`)
  const body = await res.json()
  if (!res.ok || !body.healthy) throw new Error(`HTTP ${res.status} ${JSON.stringify(body)}`)
})

let tenant = lerTenant()
const tenantStatus = await etapa('Empresa de teste', async () => {
  if (!novoTenant && (await tenantValido(tenant))) {
    console.log(`Reaproveitando ${tenant.empresa_nome} (${tenant.empresa_id})`)
    await limparWhatsappAnterior(tenant)
    return 0
  }
  const code = await runNode('scripts/supabase/block3-bootstrap-test-empresa-prod.mjs')
  tenant = lerTenant()
  return code
})
if (tenantStatus === 'failed' || !tenant?.empresa_id) {
  console.error('\nHomologação FALHOU: sem empresa de teste em PROD')
  process.exit(1)
}

const suiteEnv = {
  ...env,
  TEST_TARGET_ENV: 'prod',
  TEST_PROD_TEST_TENANT: '1',
  TEST_ALLOW_MUTATIONS: '1',
  TEST_TENANT_ID: tenant.empresa_id,
  TEST_EMAIL: tenant.gestor_email,
  TEST_PASSWORD: tenant.password,
  TEST_BASE_URL: APP_URL,
  TEST_RUN_ID: runId,
  TEST_RUN_DIR: runDir,
  TEST_RUN_EVENTS_PATH: eventsPath,
  HUGIN_ADDONS_INTERNAL_SECRET: env.HUGIN_ADDONS_INTERNAL_SECRET ?? '',
  ...(pastaNavegadores() ? { PLAYWRIGHT_BROWSERS_PATH: pastaNavegadores() } : {}),
}

await etapa('Todos os addons ligados na empresa de teste', () =>
  runNode('scripts/agent/ensure-all-addons.mjs', { extraEnv: suiteEnv }),
)

const blocos = [
  ['Bloco 2 — autenticação', 'block2-test-auth-prod.mjs'],
  ['Bloco 3 — empresa', 'block3-test-empresa-prod.mjs'],
  ['Bloco 4 — funil e cards', 'block4-test-funil-cards-prod.mjs'],
  ['Bloco 5 — pessoas', 'block5-test-leads-prod.mjs'],
  ['Bloco 6 — canais', 'block6-test-canais-prod.mjs'],
  ['Bloco 7 — base de conhecimento', 'block7-test-conhecimento-prod.mjs'],
  ['Bloco 8 — simulador da IA', 'block8-test-simulador-prod.mjs'],
  ['Bloco 9 — WhatsApp', 'block9-test-whatsapp-prod.mjs'],
  ['Bloco 10 — dashboard', 'block10-test-dashboard-prod.mjs'],
  ['Bloco 10A — chat interno', 'block10a-test-chat-interno-prod.mjs'],
  ['Bloco 11 — permissões', 'block11-test-permissoes-prod.mjs'],
]
for (const [nome, script] of blocos) {
  await etapa(nome, () => runNode(`scripts/supabase/${script}`))
}

// O canal do bloco 9 fica aguardando QR e dispara o alerta de canal desconectado, que cobre a UI.
await etapa('Remover WhatsApp de teste do bloco 9', async () => {
  const atual = lerTenant()
  if (atual) await limparWhatsappAnterior(atual)
})

await etapa('Bloco 9C — WhatsApp real (número conectado)', async () => {
  const code = await runNode('scripts/supabase/block9c-test-whatsapp-permanente-prod.mjs')
  return code === 3 ? 'canal "WhatsApp Teste Permanente" não existe na empresa de teste' : code
})

await etapa('Suítes de todos os addons (Fases 1–6, Cadastros, Estoque, Compras)', () =>
  runNode('scripts/agent/run-agent-scripts.mjs', { extraEnv: suiteEnv }),
)

await etapa('UI (Playwright)', async () => {
  if (!pastaNavegadores()) return 'Chromium do Playwright não instalado (npx playwright install chromium)'
  return runPlaywright(suiteEnv)
})

const cases = [...lerCasos('scripts-summary.json'), ...lerCasos('summary.json')]
const failedCases = cases.filter((c) => c.status === 'failed' || c.status === 'timedOut').length
const failedEtapas = etapas.filter((e) => e.status === 'failed').length
const payload = {
  ambiente: 'PROD',
  suite: 'homologacao-prod',
  baseUrl: APP_URL,
  empresaTeste: `${tenant.empresa_nome} (${tenant.empresa_id})`,
  commit: versao.head,
  commitProducao: versao.main,
  aviso: versao.aviso,
  startedAt: startedAt.toISOString(),
  durationSec: Math.round((Date.now() - startedAt.getTime()) / 1000),
  result: failedCases === 0 && failedEtapas === 0 ? 'PASS' : 'FAIL',
  summary: {
    passed: cases.filter((c) => c.status === 'passed').length,
    failed: failedCases,
    skipped: cases.filter((c) => c.status === 'skipped').length,
    total: cases.length,
    etapasFalhas: failedEtapas,
  },
  etapas,
  cases,
}
const html = relatorioHtml(payload)
writeFileSync(resolve(runDir, 'homologacao-prod.json'), JSON.stringify(payload, null, 2))
writeFileSync(resolve(runDir, 'homologacao-prod.html'), html)
const latestDir = resolve(root, 'docs/homologacao/execucoes')
writeFileSync(resolve(latestDir, 'homologacao-prod-latest.json'), JSON.stringify(payload, null, 2))
writeFileSync(resolve(latestDir, 'homologacao-prod-latest.html'), html)

console.log('\n=== Resultado ===')
for (const e of etapas) {
  const mark = e.status === 'passed' ? '✓' : e.status === 'skipped' ? '○' : '✗'
  console.log(`${mark} ${e.nome}${e.erro ? ` — ${e.erro}` : ''}`)
}
console.log(
  `\nCasos: ${payload.summary.passed} passou · ${payload.summary.failed} falhou · ${payload.summary.skipped} pulou`,
)
if (versao.aviso) console.log(`AVISO: ${versao.aviso}`)
console.log(`Relatório: ${resolve(runDir, 'homologacao-prod.html')}`)
console.log(
  'Manual: QR do WhatsApp (bloco 9.2: rode block9-test-whatsapp-prod.mjs sozinho) e aceite do cliente (bloco 12).',
)
if (payload.result !== 'PASS') process.exit(1)
