/**
 * Iguala a empresa NASU em PROD ao DEV, sem cards.
 * Fora da cópia: crm_cards e filhos (PROD fica sem card), integration_outbox
 * (fila de envio; copiar dispararia alarmes) e finance_* (cobrança RN3).
 * Chaves de IA de PROD são mantidas quando diferem das de DEV.
 * Backup das linhas de PROD em ~/huginflow-backups antes de gravar.
 * Uso: node scripts/supabase/copy-nasu-dev-to-prod.mjs
 */
import { createClient } from '@supabase/supabase-js'
import { parse } from 'dotenv'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join, resolve } from 'path'

const EMPRESA = '2b87fa27-a1da-4a6b-b7c9-8cfef5685ce7'
const SENHA_NOVA = 'Nasu#2026'
const DEV_REF = 'vujqukqsfwmoezwyuoum'
const PROD_REF = 'zmypzexefjbovuknjlid'
const CHAVES_IA = ['gemini_api_key', 'openai_api_key']

const devEnv = parse(readFileSync(resolve('.env.local')))
const prodEnv = parse(readFileSync(resolve('.env.production')))
if (!devEnv.NEXT_PUBLIC_SUPABASE_URL?.includes(DEV_REF)) {
  throw new Error('`.env.local` não aponta para o banco de DEV')
}
if (!prodEnv.NEXT_PUBLIC_SUPABASE_URL?.includes(PROD_REF)) {
  throw new Error('`.env.production` não aponta para o banco de PROD')
}

const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const dev = createClient(devEnv.NEXT_PUBLIC_SUPABASE_URL, devEnv.SUPABASE_SERVICE_ROLE_KEY, opts)
const prod = createClient(prodEnv.NEXT_PUBLIC_SUPABASE_URL, prodEnv.SUPABASE_SERVICE_ROLE_KEY, opts)

/** Ordem de gravação. A remoção percorre o inverso. */
const TABELAS = [
  { table: 'departamentos', by: 'empresa_id', pk: ['id'] },
  { table: 'grupos_acesso', by: 'empresa_id', pk: ['id'] },
  { table: 'usuarios', by: 'empresa_id', pk: ['id'] },
  { table: 'usuarios_departamentos', byIn: ['usuario_id', 'usuarios'], pk: ['usuario_id', 'departamento_id'] },
  { table: 'empresa_addons', by: 'empresa_id', pk: ['empresa_id', 'addon_codigo'] },
  { table: 'pipelines', by: 'empresa_id', pk: ['id'] },
  { table: 'pipeline_stages', byIn: ['pipeline_id', 'pipelines'], pk: ['id'] },
  { table: 'pipeline_grupo_acesso', byIn: ['pipeline_id', 'pipelines'], pk: ['id'] },
  { table: 'pipeline_stage_grupo_acesso', byIn: ['stage_id', 'pipeline_stages'], pk: ['id'] },
  { table: 'cad_locais_estoque', by: 'empresa_id', pk: ['id'] },
  { table: 'crm_canais', by: 'empresa_id', pk: ['id'] },
  { table: 'crm_canais_roteamento', byIn: ['canal_id', 'crm_canais'], pk: ['id'] },
  { table: 'crm_leads', by: 'empresa_id', pk: ['id'] },
  { table: 'empresa_webhooks', by: 'empresa_id', pk: ['id'] },
  { table: 'empresa_webhook_deliveries', by: 'empresa_id', pk: ['id'] },
  { table: 'knowledge_sources', by: 'organization_id', pk: ['id'] },
  { table: 'knowledge_base', by: 'organization_id', pk: ['id'], lote: 20 },
  // conversas e interações antes das threads: os gatilhos de métrica não somam de novo
  { table: 'crm_conversas', by: 'empresa_id', pk: ['id'] },
  { table: 'crm_interacoes', by: 'empresa_id', pk: ['id'] },
  { table: 'crm_chat_threads', by: 'empresa_id', pk: ['id'], semCard: 'card_id' },
  { table: 'chat_messages', by: 'empresa_id', pk: ['id'], semCard: 'related_card_id' },
]

/** PROD fica sem nenhum card. */
const CARDS = ['crm_card_files', 'crm_cards_history', 'crm_cards']

function assertOk(error, contexto) {
  if (error) throw new Error(`${contexto}: ${error.message}`)
}

async function fetchAll(client, table, apply) {
  const page = 500
  const rows = []
  for (let from = 0; ; from += page) {
    const { data, error } = await apply(client.from(table).select('*')).range(from, from + page - 1)
    assertOk(error, `ler ${table}`)
    rows.push(...(data ?? []))
    if (!data || data.length < page) break
  }
  return rows
}

async function fetchScoped(client, spec, cache) {
  if (spec.by) return fetchAll(client, spec.table, (q) => q.eq(spec.by, EMPRESA))
  const [col, parent] = spec.byIn
  const ids = cache[parent] ?? []
  const rows = []
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100)
    rows.push(...(await fetchAll(client, spec.table, (q) => q.in(col, slice))))
  }
  return rows
}

const keyOf = (spec, row) => spec.pk.map((c) => row[c]).join('|')
const idsOf = (rows) => rows.map((r) => r.id).filter(Boolean)

async function remover(spec, rows) {
  if (!rows.length) return 0
  if (spec.pk.length === 1) {
    const ids = rows.map((r) => r[spec.pk[0]])
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await prod.from(spec.table).delete().in(spec.pk[0], ids.slice(i, i + 100))
      assertOk(error, `remover ${spec.table}`)
    }
    return ids.length
  }
  for (const row of rows) {
    let q = prod.from(spec.table).delete()
    for (const c of spec.pk) q = q.eq(c, row[c])
    const { error } = await q
    assertOk(error, `remover ${spec.table}`)
  }
  return rows.length
}

async function gravar(spec, rows) {
  const size = spec.lote ?? 150
  for (let i = 0; i < rows.length; i += size) {
    const { error } = await prod
      .from(spec.table)
      .upsert(rows.slice(i, i + size), { onConflict: spec.pk.join(',') })
    assertOk(error, `gravar ${spec.table}`)
  }
}

// 1. Origem (DEV) e estado atual (PROD)
const { data: empresaDev, error: eDevErr } = await dev.from('empresas').select('*').eq('id', EMPRESA).single()
assertOk(eDevErr, 'empresa DEV')
const { data: empresaProd, error: eProdErr } = await prod.from('empresas').select('*').eq('id', EMPRESA).single()
assertOk(eProdErr, 'empresa PROD')
if (!/^NASU/i.test(empresaDev.nome ?? '') || !/^NASU/i.test(empresaProd.nome ?? '')) {
  throw new Error(`Empresa inesperada: ${empresaDev.nome} / ${empresaProd.nome}`)
}

const origem = {}
const devIds = {}
const atual = {}
const prodIds = {}
for (const spec of TABELAS) {
  origem[spec.table] = await fetchScoped(dev, spec, devIds)
  devIds[spec.table] = idsOf(origem[spec.table])
  atual[spec.table] = await fetchScoped(prod, spec, prodIds)
  prodIds[spec.table] = idsOf(atual[spec.table])
}
for (const table of CARDS) {
  atual[table] = await fetchAll(prod, table, (q) => q.eq('empresa_id', EMPRESA))
}

// 2. Backup local de PROD
const dir = join(homedir(), 'huginflow-backups')
mkdirSync(dir, { recursive: true })
const backup = join(dir, `nasu-prod-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
writeFileSync(backup, JSON.stringify({ empresa: empresaProd, tabelas: atual }, null, 1))
console.log(`Backup de PROD: ${backup}`)

// 3. Logins: criar os do DEV que faltam; bloquear os que só existem em PROD
const usuariosProd = new Map(atual.usuarios.map((u) => [u.id, u]))
const novos = []
for (const u of origem.usuarios) {
  if (usuariosProd.has(u.id)) continue
  const { data, error } = await prod.auth.admin.getUserById(u.id)
  if (error && !/not found/i.test(error.message)) assertOk(error, `auth ${u.email}`)
  if (!data?.user) {
    const { error: criarErr } = await prod.auth.admin.createUser({
      id: u.id,
      email: u.email,
      password: SENHA_NOVA,
      email_confirm: true,
      user_metadata: { nome_completo: u.nome_completo, role_global: u.role_global },
    })
    assertOk(criarErr, `criar login ${u.email}`)
  }
  novos.push(u.email)
}
console.log(`Logins novos em PROD: ${novos.length} ${novos.join(', ')}`)

// 4. Empresa
const { id: _id, created_at: _c, ...empresaPatch } = empresaDev
const chavesMantidas = []
for (const col of CHAVES_IA) {
  const p = empresaProd[col]
  if (p && p !== empresaDev[col]) {
    empresaPatch[col] = p
    chavesMantidas.push(col)
  }
}
const { error: empUpErr } = await prod.from('empresas').update(empresaPatch).eq('id', EMPRESA)
assertOk(empUpErr, 'atualizar empresa')
console.log(`Empresa atualizada. Chaves de IA mantidas de PROD: ${chavesMantidas.join(', ') || 'nenhuma'}`)

// 5. Remover de PROD o que não existe no DEV (filhos primeiro) e todos os cards
for (const table of CARDS) {
  const { error } = await prod.from(table).delete().eq('empresa_id', EMPRESA)
  assertOk(error, `remover ${table}`)
  console.log(`PROD removeu ${table}: ${atual[table].length}`)
}
for (const spec of [...TABELAS].reverse()) {
  const manter = new Set(origem[spec.table].map((r) => keyOf(spec, r)))
  const sobra = atual[spec.table].filter((r) => !manter.has(keyOf(spec, r)))
  const n = await remover(spec, sobra)
  if (n) console.log(`PROD removeu ${spec.table}: ${n}`)
}

// 6. Gravar o DEV (pais primeiro)
for (const spec of TABELAS) {
  let rows = origem[spec.table]
  if (spec.semCard) rows = rows.map((r) => ({ ...r, [spec.semCard]: null }))
  if (spec.table === 'usuarios') {
    rows = rows.map((r) => {
      const existente = usuariosProd.get(r.id)
      return existente
        ? { ...r, is_superuser: existente.is_superuser, must_change_password: existente.must_change_password }
        : { ...r, must_change_password: true }
    })
  }
  await gravar(spec, rows)
  console.log(`PROD gravou ${spec.table}: ${rows.length}`)
}

// 7. Bloquear logins que só existiam em PROD (reversível)
const devUserIds = new Set(devIds.usuarios)
for (const u of atual.usuarios) {
  if (devUserIds.has(u.id)) continue
  const { error } = await prod.auth.admin.updateUserById(u.id, { ban_duration: '876000h' })
  assertOk(error, `bloquear login ${u.email}`)
  console.log(`Login bloqueado em PROD: ${u.email}`)
}

// 8. Conferência
const divergencias = []
const conferidos = {}
for (const spec of TABELAS) {
  const rows = await fetchScoped(prod, spec, conferidos)
  conferidos[spec.table] = idsOf(rows)
  if (rows.length !== origem[spec.table].length) {
    divergencias.push(`${spec.table} DEV ${origem[spec.table].length} PROD ${rows.length}`)
  }
}
const { count: cards, error: cardsErr } = await prod
  .from('crm_cards')
  .select('id', { count: 'exact', head: true })
  .eq('empresa_id', EMPRESA)
assertOk(cardsErr, 'contar cards')
if (cards) divergencias.push(`crm_cards PROD ${cards}`)
if (divergencias.length) throw new Error(`Divergência: ${divergencias.join('; ')}`)
console.log('NASU em PROD igual ao DEV (sem cards).')
