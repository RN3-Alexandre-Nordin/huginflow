/**
 * Escolhe a configuração de publicação da imagem.
 * main → somente PROD. develop → somente DEV.
 * Não reaproveita secret de um ambiente no outro.
 * Escreve em GITHUB_OUTPUT e não imprime valores.
 */
import { appendFileSync } from 'node:fs'

const DEV_REF = 'vujqukqsfwmoezwyuoum'
const PROD_REF = 'zmypzexefjbovuknjlid'

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

const branch = process.env.GITHUB_REF || ''
let target = ''
if (branch === 'refs/heads/main') target = 'production'
else if (branch === 'refs/heads/develop') target = 'development'
else fail('[publish] Publicação permitida apenas nas branches main (PROD) e develop (DEV).')

const requested = (process.env.PUBLISH_TARGET || '').trim()
if (requested && requested !== target) {
  fail(
    `[publish] A branch ${branch} não pode publicar a configuração ${requested}. O alvo desta branch é ${target}.`,
  )
}

const spec =
  target === 'production'
    ? {
        huginflow_env: 'production',
        app_url: 'https://app.huginflow.com',
        site_url: 'https://huginflow.com',
        tag: 'latest',
        project_ref: PROD_REF,
        urlName: 'NEXT_PUBLIC_SUPABASE_URL',
        anonName: 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
        landingName: 'NEXT_PUBLIC_LANDING_PAGE_TOKEN',
      }
    : {
        huginflow_env: 'development',
        app_url: 'https://dev.huginflow.com',
        site_url: 'https://dev.huginflow.com',
        tag: 'dev',
        project_ref: DEV_REF,
        urlName: 'NEXT_PUBLIC_SUPABASE_URL_DEV',
        anonName: 'NEXT_PUBLIC_SUPABASE_ANON_KEY_DEV',
        landingName: 'NEXT_PUBLIC_LANDING_PAGE_TOKEN_DEV',
      }

const missing = [spec.urlName, spec.anonName].filter((name) => !process.env[name]?.trim())
if (missing.length) {
  fail(
    `[publish] Secrets ausentes para ${target}: ${missing.join(', ')}. Nenhum valor de outro ambiente foi reutilizado.`,
  )
}

const values = {
  supabase_url: process.env[spec.urlName].trim(),
  supabase_anon_key: process.env[spec.anonName].trim(),
  landing_token: (process.env[spec.landingName] || '').trim(),
}
for (const [name, value] of Object.entries(values)) {
  if (/[\r\n]/.test(value)) fail(`[publish] Secret ${name} tem formato inválido.`)
}

const lines = [
  `huginflow_env=${spec.huginflow_env}`,
  `app_url=${spec.app_url}`,
  `site_url=${spec.site_url}`,
  `tag=${spec.tag}`,
  `project_ref=${spec.project_ref}`,
  `supabase_url=${values.supabase_url}`,
  `supabase_anon_key=${values.supabase_anon_key}`,
  `landing_token=${values.landing_token}`,
]
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8')
}
process.stdout.write(
  `[publish] Ambiente ${spec.huginflow_env} (${branch}). Secrets obrigatórios presentes.\n`,
)
