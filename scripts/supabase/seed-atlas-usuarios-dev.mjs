/**
 * Cria logins e pessoas (funcionário) da Atlas no Supabase DEV.
 * Senha inicial temporária; must_change_password = true.
 * Uso: node scripts/supabase/seed-atlas-usuarios-dev.mjs
 */
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

function loadEnv(path) {
  const text = readFileSync(path, 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 1) continue
    const key = trimmed.slice(0, eq)
    let value = trimmed.slice(eq + 1)
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (!process.env[key]) process.env[key] = value
  }
}

loadEnv(new URL('../../.env.local', import.meta.url))

const EMPRESA_ID = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
const SENHA = 'Atlas#2026'

const PERM_OPERACAO = {
  skus: ['view', 'create', 'edit'],
  leads: ['view', 'create', 'edit'],
  estoque: ['view', 'create', 'edit'],
  estoque_locais: ['view', 'create', 'edit'],
  estoque_ajustes: ['view', 'create', 'edit'],
  estoque_entradas: ['view', 'create', 'edit'],
  estoque_remessas: ['view', 'create', 'edit'],
  estoque_retiradas: ['view', 'create', 'edit'],
  estoque_relatorios: ['view'],
  estoque_atendimento: ['create', 'edit'],
  estoque_requisicoes: ['view', 'create', 'edit', 'delete'],
  estoque_transferencias: ['view', 'create'],
}

const CONTAS = [
  { email: 'jhonatas.camargo@atlascopco.com', nome: 'Jhonatas Camargo', papel: 'admin' },
  { email: 'pedro.vasco@atlascopco.com', nome: 'Pedro Vasco', papel: 'admin' },
  { email: 'ademilson.rosa@atlascopco.com', nome: 'Ademilson Rosa', papel: 'operador' },
  { email: 'wagner.paula@atlascopco.com', nome: 'Wagner Paula', papel: 'operador' },
  { email: 'adriana.ramalho@atlascopco.com', nome: 'Adriana Ramalho', papel: 'operador' },
]

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Faltam NEXT_PUBLIC_SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}
if (!url.includes('vujqukqsfwmoezwyuoum')) {
  console.error('Recusa: este script só roda no Supabase DEV.')
  process.exit(1)
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

async function grupo(nome, isAdmin, template, permissoes) {
  const { data: existente, error: lerErr } = await db
    .from('grupos_acesso')
    .select('id')
    .eq('empresa_id', EMPRESA_ID)
    .eq('nome', nome)
    .maybeSingle()
  if (lerErr) throw new Error(lerErr.message)
  if (existente?.id) return existente.id

  const { data, error } = await db
    .from('grupos_acesso')
    .insert({
      empresa_id: EMPRESA_ID,
      nome,
      descricao: isAdmin
        ? 'Administradores da empresa Atlas'
        : 'Operação de estoque da Atlas',
      is_admin: isAdmin,
      cockpit_template: template,
      permissoes,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id
}

async function pessoa(conta) {
  const { data: existente, error: lerErr } = await db
    .from('crm_leads')
    .select('id, papeis')
    .eq('empresa_id', EMPRESA_ID)
    .ilike('email', conta.email)
    .maybeSingle()
  if (lerErr) throw new Error(lerErr.message)
  if (existente?.id) {
    const papeis = Array.isArray(existente.papeis) ? existente.papeis : []
    if (!papeis.includes('funcionario')) {
      const { error } = await db
        .from('crm_leads')
        .update({ papeis: [...papeis, 'funcionario'], ativo: true })
        .eq('id', existente.id)
        .eq('empresa_id', EMPRESA_ID)
      if (error) throw new Error(error.message)
    }
    return existente.id
  }

  const { data, error } = await db
    .from('crm_leads')
    .insert({
      empresa_id: EMPRESA_ID,
      nome: conta.nome,
      email: conta.email,
      natureza: 'pf',
      papeis: ['funcionario'],
      ativo: true,
      status_relacionamento: 'ativo',
      preferencia_contato: 'email',
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id
}

async function login(conta, grupoId) {
  const { data: perfil, error: lerErr } = await db
    .from('usuarios')
    .select('id')
    .eq('empresa_id', EMPRESA_ID)
    .ilike('email', conta.email)
    .maybeSingle()
  if (lerErr) throw new Error(lerErr.message)
  if (perfil?.id) return 'ja_existia'

  const { data: authData, error: authError } = await db.auth.admin.createUser({
    email: conta.email,
    password: SENHA,
    email_confirm: true,
    user_metadata: { nome_completo: conta.nome, role_global: conta.papel },
  })
  if (authError) throw new Error(`${conta.email}: ${authError.message}`)

  const authUserId = authData.user.id
  const { error } = await db.from('usuarios').insert({
    id: authUserId,
    auth_user_id: authUserId,
    email: conta.email,
    nome_completo: conta.nome,
    empresa_id: EMPRESA_ID,
    role_global: conta.papel,
    grupo_id: grupoId,
    must_change_password: true,
    ativo: true,
  })
  if (error) {
    await db.auth.admin.deleteUser(authUserId)
    throw new Error(`${conta.email}: ${error.message}`)
  }
  return 'criado'
}

const grupoAdmin = await grupo('Administradores', true, 'auto', {})
const grupoOperacao = await grupo('Usuários', false, 'operador_estoque', PERM_OPERACAO)

for (const conta of CONTAS) {
  const grupoId = conta.papel === 'admin' ? grupoAdmin : grupoOperacao
  const pessoaId = await pessoa(conta)
  const status = await login(conta, grupoId)
  console.log(`${status}\t${conta.papel}\t${conta.email}\tpessoa ${pessoaId}`)
}
