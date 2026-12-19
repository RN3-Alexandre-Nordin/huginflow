/**
 * Bloco 9C — conexão real Hugin Flow ↔ Evolution ↔ WhatsApp em PRODUÇÃO.
 * Usa o canal "WhatsApp Teste Permanente" da empresa de teste, conectado por QR uma vez.
 * Este script nunca cria nem apaga a instância.
 *
 * 9C.1 Evolution responde · 9C.2 instância conectada · 9C.3 webhook aponta para o Hugin Flow
 * 9C.4 canal conectado e com IA desligada · 9C.5 envio real aceito pelo WhatsApp
 * 9C.6 entrada real: só com WHATSAPP_TEST_CLIENTE_INSTANCE (segundo número) no .env.production
 *
 * Saída: 0 = ok · 1 = falha · 3 = canal permanente ausente (etapa pulada)
 * Uso: node scripts/supabase/block9c-test-whatsapp-permanente-prod.mjs
 */
import { createClient } from '@supabase/supabase-js'
import { parse } from 'dotenv'
import { existsSync, readFileSync } from 'fs'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { getWebhookUrl } from './_platform-env.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../..')
const tenantFile = resolve(__dirname, 'out/prod-test-tenant.json')
const CANAL_NOME = 'WhatsApp Teste Permanente'

const env = parse(readFileSync(resolve(root, '.env.production')))
if (!existsSync(tenantFile)) {
  console.error('Empresa de teste ausente: rode a homologação PROD antes')
  process.exit(1)
}
const tenant = JSON.parse(readFileSync(tenantFile, 'utf8'))
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tests = {}
function pass(id, note) {
  tests[id] = { ok: true, note }
}
function fail(id, note) {
  tests[id] = { ok: false, note }
}
function skip(id, note) {
  tests[id] = { ok: true, skipped: true, note }
}

async function evo(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${evoUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', apikey: evoToken },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

const { data: canal, error: canalErr } = await admin
  .from('crm_canais')
  .select('id, nome, status, provider_id, provider_token, settings, ia_config')
  .eq('empresa_id', tenant.empresa_id)
  .eq('provider', 'evolution')
  .eq('nome', CANAL_NOME)
  .maybeSingle()
if (canalErr) throw new Error(`canal: ${canalErr.message}`)
if (!canal) {
  console.log(`Canal "${CANAL_NOME}" não existe na empresa de teste; conecte um número por QR para ativar o 9C.`)
  process.exit(3)
}

const instance = canal.provider_id
const evoUrl = (canal.settings?.apiUrl || env.WHATSAPP_API_URL_PROD || 'https://evo.rn3.tec.br').replace(/\/$/, '')
const evoToken = canal.provider_token || env.WHATSAPP_API_TOKEN_PROD

const rootRes = await fetch(`${evoUrl}/`, { signal: AbortSignal.timeout(20_000) }).catch((e) => ({ ok: false, status: e.message }))
if (rootRes.ok) pass('9C.1', `Evolution responde em ${evoUrl}`)
else fail('9C.1', `Evolution sem resposta: ${rootRes.status}`)

const state = await evo(`/instance/connectionState/${instance}`)
const evoState = String(state.data?.instance?.state || state.data?.state || 'unknown').toLowerCase()
if (evoState === 'open') pass('9C.2', `instância ${instance} conectada`)
else fail('9C.2', `instância ${instance} em "${evoState}": escaneie o QR de novo em Canais Inbound`)

const expectedWebhook = getWebhookUrl(env, { production: true })
const webhook = await evo(`/webhook/find/${instance}`)
const wh = webhook.data?.webhook || webhook.data
const whEvents = Array.isArray(wh?.events) ? wh.events.map((e) => String(e).toUpperCase().replace(/\./g, '_')) : null
if (!webhook.ok) fail('9C.3', `webhook/find HTTP ${webhook.status}`)
else if (wh?.url !== expectedWebhook) fail('9C.3', `webhook aponta para ${wh?.url || 'nada'}; esperado ${expectedWebhook}`)
else if (wh?.enabled === false) fail('9C.3', 'webhook desligado na Evolution')
else if (whEvents && !whEvents.includes('MESSAGES_UPSERT')) fail('9C.3', 'webhook sem o evento MESSAGES_UPSERT')
else pass('9C.3', `webhook → ${expectedWebhook}`)

const iaLigada = canal.ia_config?.ativo !== false
if (canal.status !== 'connected') fail('9C.4', `canal no Hugin em "${canal.status}"`)
else if (iaLigada) fail('9C.4', 'IA ligada no canal de teste: desligue para não responder contatos reais')
else pass('9C.4', 'canal conectado no Hugin e IA desligada')

let ownerDigits = ''
if (evoState === 'open') {
  const inst = await evo(`/instance/fetchInstances?instanceName=${instance}`)
  const row = Array.isArray(inst.data) ? inst.data[0] : inst.data?.instance || inst.data
  ownerDigits = String(row?.ownerJid || row?.owner || '').split('@')[0].replace(/\D/g, '')
}
if (!ownerDigits) {
  fail('9C.5', 'número da instância não identificado; envio real não testado')
} else {
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  const sent = await evo(`/message/sendText/${instance}`, {
    method: 'POST',
    body: {
      number: ownerDigits,
      text: `[Teste automático Hugin Flow] conexão OK em ${stamp}. Pode ignorar.`,
      options: { delay: 0, linkPreview: false },
    },
  })
  const messageId = sent.data?.key?.id || sent.data?.messageId || sent.data?.data?.key?.id
  if (!sent.ok || !messageId) {
    fail('9C.5', `sendText HTTP ${sent.status}: ${JSON.stringify(sent.data).slice(0, 200)}`)
  } else {
    await sleep(4000)
    const found = await evo(`/chat/findMessages/${instance}`, {
      method: 'POST',
      body: { where: { key: { id: messageId } } },
    })
    const records = Array.isArray(found.data)
      ? found.data
      : found.data?.messages?.records || found.data?.records || []
    const status = records[0]?.status || records[0]?.MessageUpdate?.[0]?.status || sent.data?.status || 'enviada'
    pass('9C.5', `mensagem ${messageId} aceita pelo WhatsApp (${status})`)
  }
}

const clienteInstance = env.WHATSAPP_TEST_CLIENTE_INSTANCE?.trim()
if (!clienteInstance) {
  skip('9C.6', 'entrada real pulada: falta o segundo número (WHATSAPP_TEST_CLIENTE_INSTANCE)')
} else if (!ownerDigits) {
  fail('9C.6', 'entrada real não testada: número do canal desconhecido')
} else {
  const marker = `HUGIN-TESTE-${Date.now().toString(36).toUpperCase()}`
  const sent = await evo(`/message/sendText/${clienteInstance}`, {
    method: 'POST',
    body: { number: ownerDigits, text: `Teste automático de entrada ${marker}`, options: { delay: 0 } },
  })
  if (!sent.ok) {
    fail('9C.6', `cliente não enviou: HTTP ${sent.status}`)
  } else {
    let chegou = null
    for (let i = 0; i < 12 && !chegou; i += 1) {
      await sleep(5000)
      const { data } = await admin
        .from('crm_interacoes')
        .select('id, created_at')
        .eq('empresa_id', tenant.empresa_id)
        .ilike('content', `%${marker}%`)
        .limit(1)
      chegou = data?.[0] || null
    }
    if (chegou) pass('9C.6', `mensagem real ${marker} chegou no Hugin (${chegou.id})`)
    else fail('9C.6', `mensagem ${marker} não chegou no Hugin em 60s`)
  }
}

const ok = Object.values(tests).every((t) => t.ok)
console.log(JSON.stringify({ ok, canal: canal.nome, instance, evoState, tests }, null, 2))
process.exit(ok ? 0 : 1)
