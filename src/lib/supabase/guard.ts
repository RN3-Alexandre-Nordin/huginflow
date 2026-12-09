/**
 * Proteção contra mistura de projetos Supabase.
 *
 * O ambiente da aplicação é HUGINFLOW_ENV (development | production),
 * independente de NODE_ENV: homologação e produção podem ambos rodar
 * `next start` com NODE_ENV=production.
 *
 * O project ref esperado vem de HUGINFLOW_SUPABASE_PROJECT_REF e precisa
 * coincidir com o catálogo fixo do ambiente declarado.
 *
 * Chaves opacas (sem JWT com claim `ref`): a associação ao projeto NÃO é
 * comprovada. Não há consulta externa nem heurística. A inicialização para
 * (fail closed) até existir uma chave JWT com `ref` verificável.
 * Service role nunca entra em validação de browser.
 */

export const SUPABASE_PROJECT_REF = {
  development: 'vujqukqsfwmoezwyuoum',
  production: 'zmypzexefjbovuknjlid',
} as const

export type AppEnvironment = keyof typeof SUPABASE_PROJECT_REF

export type GuardContext = 'build' | 'server' | 'browser' | 'command'

export class SupabaseEnvError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SupabaseEnvError'
  }
}

export type EnvMap = Record<string, string | undefined>

export interface BuildStamp {
  appEnv: AppEnvironment
  projectRef: string
  /** 1 = carimbo desta geração. Outro valor é tratado como obsoleto. */
  version: number
}

export interface ValidatedSupabaseEnv {
  appEnv: AppEnvironment
  projectRef: string
  url: string
  anonKey: string
  serviceRoleKey?: string
  /** true só quando o JWT da anon key trouxe `ref` igual ao projeto. */
  anonKeyRefVerified: boolean
  serviceRoleRefVerified: boolean
}

export const BUILD_STAMP_VERSION = 1

/** Base64url via atob + TextDecoder. Node 22 e o browser expõem ambos; sem Buffer. */
function decodeBase64Url(segment: string): string {
  const pad = segment.length % 4 === 0 ? '' : '='.repeat(4 - (segment.length % 4))
  const b64 = segment.replace(/-/g, '+').replace(/_/g, '/') + pad
  const binary = atob(b64)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

export function decodeJwtPayload(token: string): { ref?: string; role?: string } | null {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const json = decodeBase64Url(parts[1])
    const payload = JSON.parse(json) as { ref?: unknown; role?: unknown }
    if (!payload || typeof payload !== 'object') return null
    const ref = typeof payload.ref === 'string' ? payload.ref : undefined
    const role = typeof payload.role === 'string' ? payload.role : undefined
    if (!ref && !role) return null
    return { ref, role }
  } catch {
    return null
  }
}

export function projectRefFromUrl(url: string): string | null {
  try {
    const host = new URL(url).hostname
    const match = host.match(/^([a-z0-9]+)\.supabase\.co$/i)
    return match?.[1] ?? null
  } catch {
    return null
  }
}

export function parseAppEnvironment(raw: string | undefined, source = 'HUGINFLOW_ENV'): AppEnvironment {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === 'development' || value === 'dev') return 'development'
  if (value === 'production' || value === 'prod') return 'production'
  throw new SupabaseEnvError(
    `[supabase-env] ${source} ausente ou inválido. Defina development ou production. NODE_ENV não escolhe o ambiente.`,
  )
}

function required(env: EnvMap, key: string): string {
  const value = env[key]?.trim()
  if (!value) {
    throw new SupabaseEnvError(`[supabase-env] Configuração obrigatória ausente: ${key}.`)
  }
  return value
}

function sameOrAbsent(env: EnvMap, primary: string, alias: string, label: string): string {
  const a = env[primary]?.trim() || ''
  const b = env[alias]?.trim() || ''
  if (a && b && a !== b) {
    throw new SupabaseEnvError(
      `[supabase-env] Conflito entre ${primary} e ${alias} (${label}). Nenhum dos dois foi escolhido. A inicialização foi interrompida.`,
    )
  }
  return a || b
}

function assertSupabaseUrl(url: string, expected: string, source: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new SupabaseEnvError(
      `[supabase-env] ${source} não é uma URL de projeto Supabase reconhecível. A inicialização foi interrompida.`,
    )
  }
  const hostOk = /^[a-z0-9]+\.supabase\.co$/i.test(parsed.hostname)
  const pathOk = parsed.pathname === '/' || parsed.pathname === ''
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !hostOk ||
    !pathOk
  ) {
    throw new SupabaseEnvError(
      `[supabase-env] ${source} precisa ser HTTPS no formato https://<ref>.supabase.co. A inicialização foi interrompida.`,
    )
  }
  const ref = parsed.hostname.split('.')[0]
  if (ref !== expected) {
    throw new SupabaseEnvError(
      `[supabase-env] ${source} aponta para o projeto ${ref}, mas o projeto esperado é ${expected}. A inicialização foi interrompida.`,
    )
  }
}

function assertKey(
  key: string,
  expected: string,
  source: string,
  expectedRole: 'anon' | 'service_role',
): { verified: true; role: 'anon' | 'service_role' } {
  const payload = decodeJwtPayload(key)
  if (!payload?.ref) {
    throw new SupabaseEnvError(
      `[supabase-env] ${source} não tem project ref JWT verificável. A associação ao projeto não foi comprovada e a inicialização foi interrompida.`,
    )
  }
  if (payload.role !== expectedRole) {
    throw new SupabaseEnvError(
      `[supabase-env] ${source} possui role ausente, desconhecida ou incompatível. O papel esperado é ${expectedRole}.`,
    )
  }
  if (payload.ref !== expected) {
    throw new SupabaseEnvError(
      `[supabase-env] ${source} pertence ao projeto ${payload.ref}, mas o projeto esperado é ${expected}. A inicialização foi interrompida.`,
    )
  }
  return { verified: true, role: expectedRole }
}

export function assertBuildStamp(
  stamp: BuildStamp | null,
  live: { appEnv: AppEnvironment; projectRef: string },
  compiled?: BuildStamp | null,
) {
  if (compiled === null || !stamp) {
    throw new SupabaseEnvError(
      '[supabase-env] Carimbo da build ausente. A configuração pública incorporada na build não pode ser conferida com o runtime. A inicialização foi interrompida.',
    )
  }
  if (stamp.version !== BUILD_STAMP_VERSION || (compiled && compiled.version !== BUILD_STAMP_VERSION)) {
    throw new SupabaseEnvError(
      '[supabase-env] Carimbo da build obsoleto. O artefato não corresponde a esta geração de identificação. A inicialização foi interrompida.',
    )
  }
  if (
    compiled &&
    (compiled.appEnv !== stamp.appEnv || compiled.projectRef !== stamp.projectRef)
  ) {
    throw new SupabaseEnvError(
      `[supabase-env] Carimbo da build obsoleto. O arquivo externo (${stamp.appEnv}, projeto ${stamp.projectRef}) não corresponde ao artefato compilado (${compiled.appEnv}, projeto ${compiled.projectRef}). A inicialização foi interrompida.`,
    )
  }
  // Com carimbo compilado presente, o arquivo externo não substitui a identidade da build.
  const bound = compiled === undefined ? stamp : compiled
  if (bound.appEnv !== live.appEnv || bound.projectRef !== live.projectRef) {
    throw new SupabaseEnvError(
      `[supabase-env] Divergência entre build (${bound.appEnv}, projeto ${bound.projectRef}) e runtime (${live.appEnv}, projeto ${live.projectRef}). A inicialização foi interrompida.`,
    )
  }
}

export function assertSupabaseEnvironment(
  env: EnvMap,
  options: {
    context?: GuardContext
    requireDev?: boolean
    checkBuildStamp?: boolean
    buildStamp?: BuildStamp | null
    /** Carimbo incorporado no bundle. `null` exige presença e falha se faltar. */
    compiledStamp?: BuildStamp | null
    requireCompiledStamp?: boolean
  } = {},
): ValidatedSupabaseEnv {
  const context = options.context ?? 'server'
  const appEnv = parseAppEnvironment(env.HUGINFLOW_ENV)
  const projectRef = required(env, 'HUGINFLOW_SUPABASE_PROJECT_REF')
  const catalogRef = SUPABASE_PROJECT_REF[appEnv]
  if (projectRef !== catalogRef) {
    throw new SupabaseEnvError(
      `[supabase-env] Ambiente declarado ${appEnv} é incompatível com o projeto configurado ${projectRef}. O projeto esperado para esse ambiente é ${catalogRef}.`,
    )
  }

  if (options.requireDev && appEnv !== 'development') {
    throw new SupabaseEnvError(
      `[supabase-env] Comando de homologação DEV recusou o ambiente ${appEnv}.`,
    )
  }

  const publicEnv = env.NEXT_PUBLIC_HUGINFLOW_ENV?.trim()
  if (!publicEnv) {
    throw new SupabaseEnvError('[supabase-env] Configuração obrigatória ausente: NEXT_PUBLIC_HUGINFLOW_ENV.')
  }
  const publicAppEnv = parseAppEnvironment(publicEnv, 'NEXT_PUBLIC_HUGINFLOW_ENV')
  if (publicAppEnv !== appEnv) {
    throw new SupabaseEnvError(
      `[supabase-env] NEXT_PUBLIC_HUGINFLOW_ENV (${publicAppEnv}) diverge de HUGINFLOW_ENV (${appEnv}). A inicialização foi interrompida.`,
    )
  }

  const publicRef = required(env, 'NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF')
  if (publicRef !== projectRef) {
    throw new SupabaseEnvError(
      `[supabase-env] NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF (${publicRef}) diverge do projeto de runtime ${projectRef}. A inicialização foi interrompida.`,
    )
  }

  if (context !== 'browser') {
    const serverUrl = env.SUPABASE_URL?.trim() || ''
    const publicUrl = env.NEXT_PUBLIC_SUPABASE_URL?.trim() || ''
    if (serverUrl && publicUrl && serverUrl !== publicUrl) {
      const serverRef = projectRefFromUrl(serverUrl) ?? 'desconhecido'
      const clientRef = projectRefFromUrl(publicUrl) ?? 'desconhecido'
      throw new SupabaseEnvError(
        `[supabase-env] Browser e servidor apontam para projetos diferentes (NEXT_PUBLIC_SUPABASE_URL=${clientRef}, SUPABASE_URL=${serverRef}). Nenhum par foi selecionado.`,
      )
    }
    const serverKey = env.SUPABASE_ANON_KEY?.trim() || ''
    const publicKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || ''
    if (serverKey && publicKey && serverKey !== publicKey) {
      throw new SupabaseEnvError(
        '[supabase-env] SUPABASE_ANON_KEY e NEXT_PUBLIC_SUPABASE_ANON_KEY são diferentes. Nenhum par foi selecionado.',
      )
    }
  }

  const requirePublic = context === 'browser' || context === 'build'
  const url = requirePublic
    ? required(env, 'NEXT_PUBLIC_SUPABASE_URL')
    : sameOrAbsent(env, 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'URL') ||
      (() => {
        throw new SupabaseEnvError(
          '[supabase-env] Configuração obrigatória ausente: NEXT_PUBLIC_SUPABASE_URL ou SUPABASE_URL.',
        )
      })()

  const anonKey = requirePublic
    ? required(env, 'NEXT_PUBLIC_SUPABASE_ANON_KEY')
    : sameOrAbsent(env, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY', 'anon key') ||
      (() => {
        throw new SupabaseEnvError(
          '[supabase-env] Configuração obrigatória ausente: NEXT_PUBLIC_SUPABASE_ANON_KEY ou SUPABASE_ANON_KEY.',
        )
      })()

  assertSupabaseUrl(url, projectRef, 'URL do Supabase')
  const anon = assertKey(anonKey, projectRef, 'chave anon', 'anon')

  let serviceRoleKey: string | undefined
  let serviceRoleRefVerified = false
  const serviceRole = env.SUPABASE_SERVICE_ROLE_KEY?.trim() || ''
  if (context === 'browser') {
    if (serviceRole) {
      throw new SupabaseEnvError(
        '[supabase-env] SUPABASE_SERVICE_ROLE_KEY não pode estar disponível no browser.',
      )
    }
  } else if (serviceRole) {
    assertKey(serviceRole, projectRef, 'SUPABASE_SERVICE_ROLE_KEY', 'service_role')
    serviceRoleKey = serviceRole
    serviceRoleRefVerified = true
  }

  if (options.checkBuildStamp) {
    const compiled = options.requireCompiledStamp ? (options.compiledStamp ?? null) : options.compiledStamp
    assertBuildStamp(options.buildStamp ?? null, { appEnv, projectRef }, compiled)
  }

  return {
    appEnv,
    projectRef,
    url,
    anonKey,
    serviceRoleKey,
    anonKeyRefVerified: anon.verified,
    serviceRoleRefVerified,
  }
}
