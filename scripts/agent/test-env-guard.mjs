import { existsSync, readFileSync } from 'fs'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

const DEFAULT_DEV_PROJECT_REF = 'vujqukqsfwmoezwyuoum'
export const PROD_PROJECT_REF = 'zmypzexefjbovuknjlid'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const PROD_TEST_TENANT_FILE = resolve(root, 'scripts/supabase/out/prod-test-tenant.json')
export const PROD_TEST_TENANT_PREFIX = 'Empresa Teste Go-Live'

function supabaseHost() {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  if (!raw) throw new Error('NEXT_PUBLIC_SUPABASE_URL ausente')
  return new URL(raw).hostname
}

export function isProdTestRun() {
  return process.env.TEST_TARGET_ENV === 'prod' && process.env.TEST_PROD_TEST_TENANT === '1'
}

export function readProdTestTenant() {
  if (!existsSync(PROD_TEST_TENANT_FILE)) return null
  return JSON.parse(readFileSync(PROD_TEST_TENANT_FILE, 'utf8'))
}

/**
 * Suítes que gravam dados só rodam no DEV ou, em PROD, na empresa de teste
 * criada pela homologação (nunca em empresa de cliente).
 */
export function assertTestTarget() {
  const host = supabaseHost()
  if (process.env.TEST_PROD_SMOKE === '1') {
    throw new Error('Suíte com gravação recusa TEST_PROD_SMOKE=1')
  }

  if (isProdTestRun()) {
    if (!host.startsWith(`${PROD_PROJECT_REF}.`)) {
      throw new Error('TEST_TARGET_ENV=prod exige o Supabase de produção')
    }
    const tenant = readProdTestTenant()
    if (!tenant?.empresa_id || !String(tenant.empresa_nome || '').startsWith(PROD_TEST_TENANT_PREFIX)) {
      throw new Error(`Empresa de teste de PROD ausente em ${PROD_TEST_TENANT_FILE}`)
    }
    if (process.env.TEST_TENANT_ID !== tenant.empresa_id) {
      throw new Error('Em PROD, TEST_TENANT_ID deve ser a empresa de teste da homologação')
    }
    return
  }

  if (process.env.TEST_TARGET_ENV === 'prod') {
    throw new Error('TEST_TARGET_ENV=prod exige TEST_PROD_TEST_TENANT=1')
  }
  if (host.startsWith(`${PROD_PROJECT_REF}.`)) {
    throw new Error('Suite DEV recusou o projeto Supabase de produção')
  }
  const expectedRef = process.env.TEST_DEV_SUPABASE_REF || DEFAULT_DEV_PROJECT_REF
  if (!host.startsWith(`${expectedRef}.`)) {
    throw new Error(`Supabase não corresponde ao project ref DEV ${expectedRef}`)
  }
}
