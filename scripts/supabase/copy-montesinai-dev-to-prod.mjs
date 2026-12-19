/**
 * Copia a empresa Monte Sinai Atacado de DEV para PROD.
 * Substitui as linhas dessa empresa em produção. Não mexe nas outras empresas.
 * Uso: node scripts/supabase/copy-montesinai-dev-to-prod.mjs
 */
import { createClient } from '@supabase/supabase-js'
import { parse } from 'dotenv'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const EMPRESA = '415854c0-84a4-489f-a357-2cc0142b6b65'
const SENHA_NOVA = 'hugin123@2026'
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
  { table: 'departamentos', by: 'empresa_id', pk: 'id' },
  { table: 'grupos_acesso', by: 'empresa_id', pk: 'id' },
  { table: 'usuarios', by: 'empresa_id', pk: 'id' },
  { table: 'usuarios_departamentos', byIn: ['usuario_id', 'usuarios'], pk: 'usuario_id,departamento_id' },
  { table: 'empresa_addons', by: 'empresa_id', pk: 'empresa_id,addon_codigo' },
  { table: 'pipelines', by: 'empresa_id', pk: 'id' },
  { table: 'pipeline_stages', byIn: ['pipeline_id', 'pipelines'], pk: 'id' },
  { table: 'pipeline_grupo_acesso', byIn: ['pipeline_id', 'pipelines'], pk: 'id' },
  { table: 'pipeline_stage_grupo_acesso', byIn: ['stage_id', 'pipeline_stages'], pk: 'id' },
  { table: 'crm_canais', by: 'empresa_id', pk: 'id' },
  { table: 'crm_canais_roteamento', by: 'org_id', pk: 'id' },
  { table: 'crm_leads', by: 'empresa_id', pk: 'id' },
  { table: 'cad_sku_familias', by: 'empresa_id', pk: 'id' },
  { table: 'cad_ativo_formulas_depreciacao', by: 'empresa_id', pk: 'id' },
  { table: 'cad_skus', by: 'empresa_id', pk: 'id' },
  { table: 'cad_servicos', by: 'empresa_id', pk: 'id' },
  { table: 'cad_locais_estoque', by: 'empresa_id', pk: 'id' },
  { table: 'cad_sku_depara', by: 'empresa_id', pk: 'id' },
  { table: 'cad_sku_unidade_conversao', by: 'empresa_id', pk: 'id' },
  { table: 'cad_ativos', by: 'empresa_id', pk: 'id' },
  { table: 'crm_cards', by: 'empresa_id', pk: 'id' },
  { table: 'crm_cards_history', by: 'empresa_id', pk: 'id' },
  { table: 'crm_card_files', by: 'empresa_id', pk: 'id' },
  { table: 'crm_interacoes', by: 'empresa_id', pk: 'id' },
  { table: 'crm_conversas', by: 'empresa_id', pk: 'id' },
  { table: 'crm_chat_threads', by: 'empresa_id', pk: 'id' },
  { table: 'crm_phone_active_speaker', by: 'empresa_id', pk: 'empresa_id,canal_id,external_id' },
  { table: 'chat_messages', by: 'empresa_id', pk: 'id' },
  { table: 'est_lotes_produto', by: 'empresa_id', pk: 'id' },
  { table: 'est_series', by: 'empresa_id', pk: 'id' },
  { table: 'est_config', by: 'empresa_id', pk: 'empresa_id' },
  { table: 'com_config', by: 'empresa_id', pk: 'empresa_id' },
  { table: 'est_entrada_lotes', by: 'empresa_id', pk: 'id' },
  { table: 'est_ajuste_lotes', by: 'empresa_id', pk: 'id' },
  { table: 'est_retirada_lotes', by: 'empresa_id', pk: 'id' },
  { table: 'est_transferencia_lotes', by: 'empresa_id', pk: 'id' },
  { table: 'est_remessa_lotes', by: 'empresa_id', pk: 'id' },
  { table: 'est_requisicoes', by: 'empresa_id', pk: 'id' },
  { table: 'est_movimentos', by: 'empresa_id', pk: 'id' },
  { table: 'est_entrada_itens', by: 'empresa_id', pk: 'id' },
  { table: 'est_ajuste_itens', by: 'empresa_id', pk: 'id' },
  { table: 'est_retirada_itens', by: 'empresa_id', pk: 'id' },
  { table: 'est_transferencia_itens', by: 'empresa_id', pk: 'id' },
  { table: 'est_remessa_itens', by: 'empresa_id', pk: 'id' },
  { table: 'est_requisicao_itens', by: 'empresa_id', pk: 'id' },
  { table: 'est_saldos', by: 'empresa_id', pk: 'id' },
  { table: 'est_saldos_poder_terceiros', by: 'empresa_id', pk: 'id' },
  { table: 'com_solicitacoes', by: 'empresa_id', pk: 'id' },
  { table: 'com_solicitacao_itens', by: 'empresa_id', pk: 'id' },
  { table: 'com_cotacoes', by: 'empresa_id', pk: 'id' },
  { table: 'com_cotacao_itens', by: 'empresa_id', pk: 'id' },
  { table: 'com_cotacao_fornecedores', by: 'empresa_id', pk: 'id' },
  { table: 'com_cotacao_propostas', by: 'empresa_id', pk: 'id' },
  { table: 'com_pedidos', by: 'empresa_id', pk: 'id' },
  { table: 'com_pedido_itens', by: 'empresa_id', pk: 'id' },
  { table: 'com_pedido_aprovacoes', by: 'empresa_id', pk: 'id' },
  { table: 'com_recebimentos', by: 'empresa_id', pk: 'id' },
  { table: 'com_recebimento_itens', by: 'empresa_id', pk: 'id' },
  { table: 'com_caixas', by: 'empresa_id', pk: 'id' },
  { table: 'com_caixa_itens', by: 'empresa_id', pk: 'id' },
  { table: 'com_importado_leituras', by: 'empresa_id', pk: 'id' },
  { table: 'com_notas', by: 'empresa_id', pk: 'id' },
  { table: 'com_nota_itens', by: 'empresa_id', pk: 'id' },
  { table: 'com_sku_custo_ultima', by: 'empresa_id', pk: 'empresa_id,sku_id' },
  { table: 'com_pre_titulos', by: 'empresa_id', pk: 'id' },
  { table: 'com_devolucoes', by: 'empresa_id', pk: 'id' },
  { table: 'com_devolucao_itens', by: 'empresa_id', pk: 'id' },
  { table: 'finance_contratos', by: 'empresa_id', pk: 'id' },
  { table: 'finance_contrato_servicos_extra', by: 'empresa_id', pk: 'id' },
  { table: 'finance_contas_receber', by: 'empresa_id', pk: 'id' },
  { table: 'finance_contas_receber_baixas', by: 'empresa_id', pk: 'id' },
  { table: 'finance_audit_log', by: 'empresa_id', pk: 'id' },
  { table: 'empresa_webhooks', by: 'empresa_id', pk: 'id' },
  { table: 'empresa_webhook_deliveries', by: 'empresa_id', pk: 'id' },
  { table: 'integration_outbox', by: 'empresa_id', pk: 'id' },
  { table: 'knowledge_sources', by: 'organization_id', pk: 'id' },
  { table: 'knowledge_base', by: 'organization_id', pk: 'id' },
]

const ATIVAS = TABELAS

function assertOk(error, contexto) {
  if (error) throw new Error(`${contexto}: ${error.message}`)
}

async function fetchAll(client, table, apply) {
  const page = 500
  const rows = []
  for (let from = 0; ; from += page) {
    let query = client.from(table).select('*').range(from, from + page - 1)
    query = apply(query)
    const { data, error } = await query
    assertOk(error, `ler ${table}`)
    rows.push(...(data ?? []))
    if (!data || data.length < page) break
  }
  return rows
}

async function fetchScoped(client, spec, cache) {
  if (spec.by) {
    return fetchAll(client, spec.table, (query) => query.eq(spec.by, EMPRESA))
  }
  const [col, parent] = spec.byIn
  const ids = cache[parent]
  if (!ids?.length) return []
  const rows = []
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100)
    rows.push(...(await fetchAll(client, spec.table, (query) => query.in(col, slice))))
  }
  return rows
}

function idsOf(rows) {
  return rows.map((row) => row.id).filter(Boolean)
}

async function gravar(spec, rows) {
  if (!rows.length) return
  const size = spec.table === 'knowledge_base' ? 20 : 150
  const payload = spec.table === 'est_movimentos'
    ? rows.map((row) => ({ ...row, remessa_item_id: null }))
    : rows
  for (let i = 0; i < payload.length; i += size) {
    const chunk = payload.slice(i, i + size)
    const { error } = await prod.from(spec.table).upsert(chunk, { onConflict: spec.pk })
    assertOk(error, `gravar ${spec.table}`)
  }
}

async function apagar(spec, cache) {
  if (spec.by) {
    const { error, count } = await prod.from(spec.table).delete({ count: 'exact' }).eq(spec.by, EMPRESA)
    assertOk(error, `apagar ${spec.table}`)
    return count ?? 0
  }
  const [col, parent] = spec.byIn
  const ids = cache[parent]
  if (!ids?.length) return 0
  let removed = 0
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100)
    const { error, count } = await prod.from(spec.table).delete({ count: 'exact' }).in(col, slice)
    assertOk(error, `apagar ${spec.table}`)
    removed += count ?? 0
  }
  return removed
}

async function garantirAuth(usuarios) {
  const criados = []
  for (const usuario of usuarios) {
    const ids = [...new Set([usuario.id, usuario.auth_user_id].filter(Boolean))]
    for (const id of ids) {
      const { data, error } = await prod.auth.admin.getUserById(id)
      if (error && !/not found/i.test(error.message)) assertOk(error, `auth ${usuario.email}`)
      if (data?.user) continue
      const email = id === usuario.id ? usuario.email : `${id.slice(0, 8)}+${usuario.email}`
      const { error: criarErr } = await prod.auth.admin.createUser({
        id,
        email,
        password: SENHA_NOVA,
        email_confirm: true,
      })
      assertOk(criarErr, `criar login ${email}`)
      criados.push(email)
    }
  }
  return criados
}

async function anularCiclos() {
  const ajustes = [
    ['est_movimentos', { remessa_item_id: null }],
    ['est_entrada_itens', { movimento_id: null }],
    ['est_ajuste_itens', { movimento_id: null }],
    ['est_retirada_itens', { movimento_id: null }],
    ['est_transferencia_itens', { movimento_id: null }],
    ['est_remessa_itens', { movimento_saida_id: null }],
    ['com_caixas', { recebimento_id: null }],
    ['com_importado_leituras', { recebimento_id: null }],
  ]
  for (const [table, patch] of ajustes) {
    const { error } = await prod.from(table).update(patch).eq('empresa_id', EMPRESA)
    assertOk(error, `anular ${table}`)
  }
}

const { data: empresaDev, error: empresaErr } = await dev
  .from('empresas')
  .select('*')
  .eq('id', EMPRESA)
  .single()
assertOk(empresaErr, 'empresa DEV')
if (!/monte sinai/i.test(empresaDev.nome ?? '')) {
  throw new Error(`Empresa inesperada: ${empresaDev.nome}`)
}

const origem = {}
const cacheIds = {}
for (const spec of ATIVAS) {
  origem[spec.table] = await fetchScoped(dev, spec, cacheIds)
  cacheIds[spec.table] = idsOf(origem[spec.table])
  if (spec.table === 'pipeline_stages') cacheIds.pipeline_stages = idsOf(origem.pipeline_stages)
  console.log(`DEV ${spec.table}: ${origem[spec.table].length}`)
}

const criados = await garantirAuth(origem.usuarios)
console.log(`Logins novos em produção: ${criados.length}`)

const { id: empresaId, ...empresaResto } = empresaDev
const { error: empresaUpErr } = await prod.from('empresas').update(empresaResto).eq('id', empresaId)
assertOk(empresaUpErr, 'atualizar empresa')

const prodIds = {}
for (const spec of ATIVAS) {
  prodIds[spec.table] = idsOf(await fetchScoped(prod, spec, prodIds))
}

await anularCiclos()

for (const spec of [...ATIVAS].reverse()) {
  const removed = await apagar(spec, prodIds)
  console.log(`PROD apagou ${spec.table}: ${removed}`)
}

for (const spec of ATIVAS) {
  await gravar(spec, origem[spec.table])
  console.log(`PROD gravou ${spec.table}: ${origem[spec.table].length}`)
}

for (const row of origem.est_movimentos ?? []) {
  if (!row.remessa_item_id) continue
  const { error } = await prod
    .from('est_movimentos')
    .update({ remessa_item_id: row.remessa_item_id })
    .eq('id', row.id)
    .eq('empresa_id', EMPRESA)
  assertOk(error, `religar remessa do movimento ${row.id}`)
}

const { count: addonsLigados, error: addonErr } = await prod
  .from('empresa_addons')
  .select('addon_codigo', { count: 'exact', head: true })
  .eq('empresa_id', EMPRESA)
  .eq('enabled', true)
assertOk(addonErr, 'contar addons')
console.log(`Addons ligados na Monte Sinai em produção: ${addonsLigados}`)
console.log('Cópia concluída.')
