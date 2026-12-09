/**
 * Copia a empresa Atlas de DEV para PROD (dados, usuários e grupos).
 * Não altera as outras empresas. Logins novos recebem a mesma senha do DEV.
 * Uso: node scripts/supabase/copy-atlas-dev-to-prod.mjs
 */
import { createClient } from '@supabase/supabase-js'
import { parse } from 'dotenv'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const EMPRESA = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
const SENHA = 'Atlas#2026'
const DEV_REF = 'vujqukqsfwmoezwyuoum'
const PROD_REF = 'zmypzexefjbovuknjlid'

const devEnv = parse(readFileSync(resolve('.env.local')))
const prodEnv = parse(readFileSync(resolve('.env.production')))

if (!devEnv.NEXT_PUBLIC_SUPABASE_URL?.includes(DEV_REF)) {
  throw new Error('`.env.local` não aponta para o banco de DEV')
}
if (!prodEnv.NEXT_PUBLIC_SUPABASE_URL?.includes(PROD_REF)) {
  throw new Error('`.env.production` não aponta para o banco de PROD')
}

const dev = createClient(devEnv.NEXT_PUBLIC_SUPABASE_URL, devEnv.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const prod = createClient(prodEnv.NEXT_PUBLIC_SUPABASE_URL, prodEnv.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

/** Ordem de inserção. A exclusão percorre o inverso. */
const TABELAS = [
  { table: 'grupos_acesso', pk: 'id' },
  { table: 'usuarios', pk: 'id' },
  { table: 'empresa_addons', pk: 'empresa_id,addon_codigo' },
  { table: 'crm_leads', pk: 'id' },
  { table: 'cad_locais_estoque', pk: 'id' },
  { table: 'cad_skus', pk: 'id' },
  { table: 'est_requisicoes', pk: 'id' },
  { table: 'est_movimentos', pk: 'id' },
  { table: 'est_requisicao_itens', pk: 'id' },
  { table: 'est_saldos', pk: 'id' },
]

function assertOk(error, contexto) {
  if (error) throw new Error(`${contexto}: ${error.message}`)
}

async function fetchAll(client, table) {
  const page = 500
  const rows = []
  for (let from = 0; ; from += page) {
    const { data, error } = await client
      .from(table)
      .select('*')
      .eq('empresa_id', EMPRESA)
      .range(from, from + page - 1)
    assertOk(error, `ler ${table}`)
    rows.push(...(data ?? []))
    if (!data || data.length < page) break
  }
  return rows
}

async function gravar(spec, rows) {
  if (!rows.length) return
  for (let i = 0; i < rows.length; i += 150) {
    const chunk = rows.slice(i, i + 150)
    const { error } = await prod.from(spec.table).upsert(chunk, { onConflict: spec.pk })
    assertOk(error, `gravar ${spec.table}`)
  }
}

async function apagar(table) {
  const { error, count } = await prod.from(table).delete({ count: 'exact' }).eq('empresa_id', EMPRESA)
  assertOk(error, `apagar ${table}`)
  return count ?? 0
}

async function garantirAuth(usuarios) {
  const criados = []
  for (const usuario of usuarios) {
    const { data, error } = await prod.auth.admin.getUserById(usuario.id)
    if (error && !/not found/i.test(error.message)) assertOk(error, `auth ${usuario.email}`)
    if (data?.user) continue
    const { error: criarErr } = await prod.auth.admin.createUser({
      id: usuario.id,
      email: usuario.email,
      password: SENHA,
      email_confirm: true,
      user_metadata: { nome: usuario.nome ?? usuario.email },
    })
    assertOk(criarErr, `criar login ${usuario.email}`)
    criados.push(usuario.email)
  }
  return criados
}

const { data: empresaDev, error: empresaErr } = await dev
  .from('empresas')
  .select('*')
  .eq('id', EMPRESA)
  .single()
assertOk(empresaErr, 'empresa DEV')
if (empresaDev.nome !== 'Atlas') {
  throw new Error(`Empresa inesperada: ${empresaDev.nome}`)
}

const origem = {}
for (const spec of TABELAS) {
  origem[spec.table] = await fetchAll(dev, spec.table)
  console.log(`DEV ${spec.table}: ${origem[spec.table].length}`)
}

const criados = await garantirAuth(origem.usuarios)
console.log(`Logins novos em produção: ${criados.length}`)

const { error: empresaUpErr } = await prod.from('empresas').upsert(empresaDev, { onConflict: 'id' })
assertOk(empresaUpErr, 'gravar empresa')
console.log('PROD gravou empresas: 1')

for (const spec of [...TABELAS].reverse()) {
  const removed = await apagar(spec.table)
  console.log(`PROD apagou ${spec.table}: ${removed}`)
}

for (const spec of TABELAS) {
  await gravar(spec, origem[spec.table])
  console.log(`PROD gravou ${spec.table}: ${origem[spec.table].length}`)
}

const checks = []
for (const spec of TABELAS) {
  const { count, error } = await prod
    .from(spec.table)
    .select('*', { count: 'exact', head: true })
    .eq('empresa_id', EMPRESA)
  assertOk(error, `contar ${spec.table}`)
  if (count !== origem[spec.table].length) {
    checks.push(`${spec.table} DEV ${origem[spec.table].length} PROD ${count}`)
  }
}
if (checks.length) throw new Error(`Contagem divergente: ${checks.join('; ')}`)
console.log('Cópia da Atlas concluída. Contagens iguais às de DEV.')
