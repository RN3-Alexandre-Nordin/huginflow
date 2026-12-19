/**
 * Falha fechada antes de `next build` / `next start`.
 * Não imprime valores de chaves. Compatível com Windows e Linux.
 *
 * O modo dos arquivos .env é o mesmo do Next:
 * `next build` e `next start` carregam produção (`loadEnvConfig(dir, false)`).
 *
 * --require-dev   exige HUGINFLOW_ENV=development e o project ref de DEV
 * --write-stamp   grava src/lib/supabase/build-stamp.json (sem segredos)
 * --require-stamp exige carimbo já gravado e coerente com o runtime
 *
 * HUGINFLOW_SUPABASE_GUARD_SKIP_FILES=1 não lê .env (usado pelos testes).
 */
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { resolve } from 'path'

const { loadEnvConfig } = createRequire(import.meta.url)('@next/env') as typeof import('@next/env')
import { assertSupabaseEnvironment, BUILD_STAMP_VERSION, SUPABASE_PROJECT_REF, type BuildStamp } from '../src/lib/supabase/guard.ts'

const root = process.cwd()
const stampPath = resolve(root, 'src/lib/supabase/build-stamp.json')

function applyNextEnvFiles() {
  if (process.env.HUGINFLOW_SUPABASE_GUARD_SKIP_FILES === '1') return
  // false = modo de `next build` / `next start`, não o de `next dev`.
  loadEnvConfig(root, false, { info() {}, error() {} }, true)
}

function readStamp(): BuildStamp | null {
  if (!existsSync(stampPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(stampPath, 'utf8')) as Partial<BuildStamp>
    if (parsed.appEnv !== 'development' && parsed.appEnv !== 'production') return null
    if (typeof parsed.projectRef !== 'string' || !parsed.projectRef) return null
    return {
      appEnv: parsed.appEnv,
      projectRef: parsed.projectRef,
      version: typeof parsed.version === 'number' ? parsed.version : 0,
    }
  } catch {
    return null
  }
}

function main() {
  const args = new Set(process.argv.slice(2))
  applyNextEnvFiles()
  const validated = assertSupabaseEnvironment(process.env, {
    context: args.has('--write-stamp') ? 'build' : 'command',
    requireDev: args.has('--require-dev'),
    checkBuildStamp: args.has('--require-stamp'),
    buildStamp: args.has('--require-stamp') ? readStamp() : null,
  })
  if (args.has('--require-dev') && validated.projectRef !== SUPABASE_PROJECT_REF.development) {
    throw new Error('[supabase-env] Comando de homologação DEV recusou o projeto configurado.')
  }
  if (args.has('--write-stamp')) {
    const stamp: BuildStamp = {
      appEnv: validated.appEnv,
      projectRef: validated.projectRef,
      version: BUILD_STAMP_VERSION,
    }
    writeFileSync(stampPath, `${JSON.stringify(stamp)}\n`, 'utf8')
  }
}

try {
  main()
} catch (error) {
  const message = error instanceof Error ? error.message : '[supabase-env] Configuração inválida.'
  process.stderr.write(`${message}\n`)
  process.exit(1)
}
