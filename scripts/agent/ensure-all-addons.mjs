/**
 * Liga todos os addons ativos do catálogo na empresa de teste (TEST_TENANT_ID).
 * A suíte testa o sistema inteiro, mesmo que um cliente não use todos os módulos.
 * Uso: node scripts/agent/ensure-all-addons.mjs
 */
import { createClient } from '@supabase/supabase-js'
import { config as loadDotenv } from 'dotenv'
import { existsSync } from 'fs'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { assertTestTarget } from './test-env-guard.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
for (const file of ['.env.local', '.env']) {
  const path = resolve(root, file)
  if (existsSync(path)) loadDotenv({ path, override: false })
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const tenantId = process.env.TEST_TENANT_ID?.trim()
if (!url || !serviceKey || !tenantId) {
  console.error('ensure-all-addons: faltam NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ou TEST_TENANT_ID')
  process.exit(1)
}
assertTestTarget()

const admin = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const { data: registry, error: regErr } = await admin
  .from('addon_registry')
  .select('codigo')
  .eq('ativo', true)
  .order('sort_order')
if (regErr) throw new Error(`addon_registry: ${regErr.message}`)

const now = new Date().toISOString()
const rows = (registry ?? []).map((item) => ({
  empresa_id: tenantId,
  addon_codigo: item.codigo,
  enabled: true,
  commercial_status: 'active',
  updated_at: now,
}))
const { error } = await admin.from('empresa_addons').upsert(rows, { onConflict: 'empresa_id,addon_codigo' })
if (error) throw new Error(`empresa_addons: ${error.message}`)

console.log(`Addons ligados na empresa de teste: ${rows.map((r) => r.addon_codigo).join(', ')}`)
