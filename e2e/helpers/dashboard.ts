import { randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { assertDevTestTarget, getTestEmail, getTestTenantId } from './env'

type Cleanup = () => Promise<void>

export type DashboardUserFixture = {
  id: string
  email: string
  password: string
  nome: string
  tenantId: string
  cleanup: Cleanup
}

/** Dashboard ativo de outro tenant no DEV, usado só para tentativa de leitura cruzada. */
export const DASHBOARD_ALHEIO_DEV_ID = 'ed443f2c-de07-4c97-aee1-2197b9aabe74'

function requireEnv(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Fixture de dashboard exige ${name}`)
  return value
}

function adminClient() {
  if (process.env.TEST_ALLOW_MUTATIONS !== '1') {
    throw new Error('Fixture mutável de dashboard exige TEST_ALLOW_MUTATIONS=1')
  }
  assertDevTestTarget()
  return createClient(requireEnv('NEXT_PUBLIC_SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

let helperAdmin: DashboardUserFixture | null = null

async function sessaoAdmin() {
  if (process.env.TEST_ALLOW_MUTATIONS !== '1') {
    throw new Error('Fixture mutável de dashboard exige TEST_ALLOW_MUTATIONS=1')
  }
  assertDevTestTarget()
  if (!helperAdmin) {
    throw new Error('Sessão helper de dashboard ainda não foi preparada')
  }
  const client = createClient(
    requireEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
  const login = await client.auth.signInWithPassword({
    email: helperAdmin.email,
    password: helperAdmin.password,
  })
  if (login.error || !login.data.user) {
    throw new Error(`Sessão admin de dashboard: ${login.error?.message ?? 'ausente'}`)
  }
  return client
}

async function perfilTeste(admin: SupabaseClient) {
  const { data, error } = await admin
    .from('usuarios')
    .select('id, empresa_id, role_global, email')
    .eq('email', getTestEmail())
    .eq('empresa_id', getTestTenantId())
    .single()
  if (error || !data?.empresa_id) throw new Error(`Perfil de teste: ${error?.message ?? 'ausente'}`)
  if (data.role_global === 'superadmin') {
    throw new Error('Testes de dashboard não podem usar superadmin')
  }
  if (data.empresa_id !== getTestTenantId()) {
    throw new Error('TEST_TENANT_ID difere do perfil de teste')
  }
  return data
}

async function criarUsuario(opts: {
  admin: boolean
  prefixo: string
  permissoes?: Record<string, string[]>
}): Promise<DashboardUserFixture> {
  const admin = adminClient()
  const me = await perfilTeste(admin)
  const suffix = randomUUID().replaceAll('-', '').slice(0, 10)
  const email = `${opts.prefixo}-${suffix}@teste.huginflow.com`
  const password = `V05!${randomUUID()}aA`
  const nome = `${opts.prefixo} ${suffix}`
  let groupId = ''
  let authId = ''
  let usuarioId = ''

  const cleanup: Cleanup = async () => {
    if (usuarioId && helperAdmin) {
      const sessao = await sessaoAdmin()
      await sessao
        .from('dash_usuario_configuracoes')
        .delete()
        .eq('empresa_id', me.empresa_id)
        .eq('usuario_id', usuarioId)
      await sessao.auth.signOut()
    }
    if (usuarioId) {
      await admin.from('usuarios').delete().eq('id', usuarioId).eq('empresa_id', me.empresa_id)
    }
    if (authId) await admin.auth.admin.deleteUser(authId)
    if (groupId) await admin.from('grupos_acesso').delete().eq('id', groupId).eq('empresa_id', me.empresa_id)
  }

  try {
    const { data: group, error: groupError } = await admin
      .from('grupos_acesso')
      .insert({
        empresa_id: me.empresa_id,
        nome: `[v05-dash] ${opts.prefixo} ${suffix}`,
        descricao: 'Fixture efêmera de dashboard',
        is_admin: opts.admin,
        permissoes: opts.permissoes ?? (opts.admin ? {} : { estoque: ['view'], estoque_requisicoes: ['view'] }),
      })
      .select('id')
      .single()
    if (groupError) throw groupError
    groupId = group.id

    const { data: auth, error: authError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { nome_completo: nome, role_global: opts.admin ? 'admin' : 'operador' },
    })
    if (authError || !auth.user) throw authError ?? new Error('Auth user ausente')
    authId = auth.user.id

    const { data: usuario, error: userError } = await admin
      .from('usuarios')
      .insert({
        id: authId,
        auth_user_id: authId,
        email,
        nome_completo: nome,
        empresa_id: me.empresa_id,
        role_global: opts.admin ? 'admin' : 'operador',
        grupo_id: groupId,
        ativo: true,
        must_change_password: false,
      })
      .select('id')
      .single()
    if (userError) throw userError
    usuarioId = usuario.id

    return { id: usuarioId, email, password, nome, tenantId: me.empresa_id, cleanup }
  } catch (error) {
    await cleanup().catch(() => {})
    throw error
  }
}

export async function createDashboardAdminFixture() {
  return criarUsuario({ admin: true, prefixo: 'v05-dash-admin' })
}

export async function prepararSessaoHelperDashboard() {
  if (!helperAdmin) helperAdmin = await createDashboardAdminFixture()
}

export async function encerrarSessaoHelperDashboard() {
  if (!helperAdmin) return
  const atual = helperAdmin
  await atual.cleanup()
  helperAdmin = null
}

export async function createDashboardOperadorFixture() {
  return criarUsuario({
    admin: false,
    prefixo: 'v05-dash-oper',
    permissoes: { estoque: ['view'], estoque_requisicoes: ['view'], skus: ['view'] },
  })
}

export async function createDashboardBuscaFixtures(quantidade: number) {
  const usuarios: DashboardUserFixture[] = []
  try {
    for (let i = 1; i <= quantidade; i += 1) {
      usuarios.push(
        await criarUsuario({
          admin: false,
          prefixo: `v05busca${String(i).padStart(2, '0')}`,
          permissoes: { estoque: ['view'], estoque_requisicoes: ['view'], skus: ['view'] },
        }),
      )
    }
    return {
      usuarios,
      termo: 'v05busca',
      cleanup: async () => {
        for (const usuario of usuarios) await usuario.cleanup()
      },
    }
  } catch (error) {
    for (const usuario of usuarios) await usuario.cleanup().catch(() => {})
    throw error
  }
}

export async function snapshotAssociacoesUsuarioTeste() {
  const admin = adminClient()
  const me = await perfilTeste(admin)
  const sessao = await sessaoAdmin()
  const { data, error } = await sessao
    .from('dash_usuario_configuracoes')
    .select('dashboard_id, inicial')
    .eq('empresa_id', me.empresa_id)
    .eq('usuario_id', me.id)
  await sessao.auth.signOut()
  if (error) throw new Error(`Snapshot de associações: ${error.message}`)
  return {
    usuarioId: me.id as string,
    empresaId: me.empresa_id as string,
    rows: (data ?? []).map((item) => ({
      dashboard_id: String(item.dashboard_id),
      inicial: Boolean(item.inicial),
    })),
  }
}

export async function assertAssociacoesUsuarioTesteIntactas(
  snapshot: Awaited<ReturnType<typeof snapshotAssociacoesUsuarioTeste>>,
) {
  const sessao = await sessaoAdmin()
  const { data, error } = await sessao
    .from('dash_usuario_configuracoes')
    .select('dashboard_id, inicial')
    .eq('empresa_id', snapshot.empresaId)
    .eq('usuario_id', snapshot.usuarioId)
  await sessao.auth.signOut()
  if (error) throw new Error(`Leitura de associações: ${error.message}`)
  const atuais = (data ?? [])
    .map((item) => `${item.dashboard_id}:${item.inicial ? 1 : 0}`)
    .sort()
  const esperadas = snapshot.rows.map((item) => `${item.dashboard_id}:${item.inicial ? 1 : 0}`).sort()
  if (atuais.join('|') !== esperadas.join('|')) {
    throw new Error('Associações reais do usuário de teste foram alteradas')
  }
}

export async function contarAssociacoesDashboard(dashboardId: string, empresaId: string) {
  const sessao = await sessaoAdmin()
  const { data, error } = await sessao
    .from('dash_usuario_configuracoes')
    .select('usuario_id')
    .eq('empresa_id', empresaId)
    .eq('dashboard_id', dashboardId)
  await sessao.auth.signOut()
  if (error) throw new Error(`Contagem de vínculos: ${error.message}`)
  return (data ?? []).length
}

export async function limparDashboardsPorNome(empresaId: string, nomes: string[]) {
  const sessao = await sessaoAdmin()
  const { data, error } = await sessao
    .from('dash_configuracoes')
    .select('id, ativo, nome')
    .eq('empresa_id', empresaId)
    .like('nome', 'V05 dash%')
  if (error) {
    await sessao.auth.signOut()
    throw new Error(`Lista cleanup dashboards: ${error.message}`)
  }
  for (const row of data ?? []) {
    if (row.ativo) {
      await sessao
        .from('dash_configuracoes')
        .update({ ativo: false })
        .eq('id', row.id)
        .eq('empresa_id', empresaId)
    }
    await sessao.from('dash_configuracoes').delete().eq('id', row.id).eq('empresa_id', empresaId).eq('ativo', false)
  }
  await sessao.auth.signOut()
}
