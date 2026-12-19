/**
 * Cria o admin RN3 na empresa Atlas (DEV ou PROD).
 * Uso: node scripts/supabase/seed-atlas-admin-rn3.mjs dev|prod
 */
import { createClient } from '@supabase/supabase-js'
import { parse } from 'dotenv'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const alvo = process.argv[2]
const alvos = {
  dev: { arquivo: '.env.local', ref: 'vujqukqsfwmoezwyuoum' },
  prod: { arquivo: '.env.production', ref: 'zmypzexefjbovuknjlid' },
}
const cfg = alvos[alvo]
if (!cfg) {
  console.error('Uso: node scripts/supabase/seed-atlas-admin-rn3.mjs dev|prod')
  process.exit(1)
}

const env = parse(readFileSync(resolve(cfg.arquivo)))
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(cfg.ref)) {
  throw new Error(`${cfg.arquivo} não aponta para ${alvo}`)
}

const EMPRESA = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
const GRUPO_ADMIN = 'e17618e7-5830-4dcc-9bc6-b6805ea827f6'
const EMAIL = 'alexandre.nordin@rn3.com.br'
const NOME = 'Alexandre Sitya Nordin'
const SENHA = 'Atlas#2026'

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const { data: empresa, error: empresaErr } = await db
  .from('empresas')
  .select('nome')
  .eq('id', EMPRESA)
  .single()
if (empresaErr) throw new Error(empresaErr.message)
if (empresa.nome !== 'Atlas') throw new Error(`Empresa inesperada: ${empresa.nome}`)

const { data: existente, error: lerErr } = await db
  .from('usuarios')
  .select('id')
  .eq('empresa_id', EMPRESA)
  .ilike('email', EMAIL)
  .maybeSingle()
if (lerErr) throw new Error(lerErr.message)
if (existente?.id) {
  console.log(`${alvo}: ja existia`)
  process.exit(0)
}

const { data: authData, error: authError } = await db.auth.admin.createUser({
  email: EMAIL,
  password: SENHA,
  email_confirm: true,
  user_metadata: { nome_completo: NOME, role_global: 'admin' },
})
if (authError) throw new Error(authError.message)

const authUserId = authData.user.id
const { error } = await db.from('usuarios').insert({
  id: authUserId,
  auth_user_id: authUserId,
  email: EMAIL,
  nome_completo: NOME,
  empresa_id: EMPRESA,
  role_global: 'admin',
  grupo_id: GRUPO_ADMIN,
  must_change_password: true,
  ativo: true,
})
if (error) {
  await db.auth.admin.deleteUser(authUserId)
  throw new Error(error.message)
}

console.log(`${alvo}: criado ${EMAIL}`)
