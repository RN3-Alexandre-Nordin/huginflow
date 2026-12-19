import {
  assertSupabaseEnvironment,
  BUILD_STAMP_VERSION,
  decodeJwtPayload,
  type BuildStamp,
  type ValidatedSupabaseEnv,
} from './guard'

type StampFs = {
  existsSync: (path: string) => boolean
  readFileSync: (path: string, encoding: 'utf8') => string
  writeFileSync: (path: string, data: string, encoding: 'utf8') => void
}

function nodeBuiltin<T>(id: 'fs' | 'path'): T {
  const getter = (process as { getBuiltinModule?: (name: string) => T }).getBuiltinModule
  if (!getter) {
    throw new Error('[supabase-env] leitura do carimbo exige o runtime Node.js')
  }
  return getter(id)
}

/** Nome inline pelo Next em `next.config` `env`. Faz parte do bundle, não do arquivo externo. */
export const COMPILED_BUILD_STAMP_KEY = 'HUGINFLOW_COMPILED_BUILD_STAMP'

function stampFiles(): string[] {
  const { join } = nodeBuiltin<{ join: (...parts: string[]) => string }>('path')
  return [
    join(process.cwd(), 'huginflow-build-stamp.json'),
    join(process.cwd(), 'src', 'lib', 'supabase', 'build-stamp.json'),
  ]
}

let cached: ValidatedSupabaseEnv | null = null

export function resetSupabaseEnvCache() {
  cached = null
}

export function parseBuildStamp(value: unknown): BuildStamp | null {
  if (!value || typeof value !== 'object') return null
  const parsed = value as Partial<BuildStamp>
  if (parsed.appEnv !== 'development' && parsed.appEnv !== 'production') return null
  if (typeof parsed.projectRef !== 'string' || !parsed.projectRef) return null
  const version = typeof parsed.version === 'number' ? parsed.version : 0
  return { appEnv: parsed.appEnv, projectRef: parsed.projectRef, version }
}

export function readCompiledBuildStamp(): BuildStamp | null {
  // Acesso estático: o Next substitui esta referência pelo literal da build.
  // process.env[chave] não é incorporado e um valor de runtime ocuparia o lugar do carimbo.
  const raw = process.env.HUGINFLOW_COMPILED_BUILD_STAMP
  if (!raw) return null
  try {
    return parseBuildStamp(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

export function readBuildStamp(): BuildStamp | null {
  const { existsSync, readFileSync } = nodeBuiltin<StampFs>('fs')
  for (const file of stampFiles()) {
    if (!existsSync(file)) continue
    try {
      return parseBuildStamp(JSON.parse(readFileSync(file, 'utf8')) as unknown)
    } catch {
      return null
    }
  }
  return null
}

export function writeBuildStampFile(stamp: Pick<BuildStamp, 'appEnv' | 'projectRef'>) {
  const body: BuildStamp = {
    appEnv: stamp.appEnv,
    projectRef: stamp.projectRef,
    version: BUILD_STAMP_VERSION,
  }
  const { writeFileSync } = nodeBuiltin<StampFs>('fs')
  writeFileSync(stampFiles()[1], `${JSON.stringify(body)}\n`, 'utf8')
}

function validate(): ValidatedSupabaseEnv {
  const checkBuildStamp = process.env.NODE_ENV === 'production'
  return assertSupabaseEnvironment(process.env, {
    context: 'server',
    checkBuildStamp,
    buildStamp: checkBuildStamp ? readBuildStamp() : null,
    compiledStamp: checkBuildStamp ? readCompiledBuildStamp() : undefined,
    requireCompiledStamp: checkBuildStamp,
  })
}

function getValidated(): ValidatedSupabaseEnv {
  if (!cached) cached = validate()
  return cached
}

export function getServerSupabaseUrl(): string {
  return getValidated().url
}

export function getServerSupabaseAnonKey(): string {
  return getValidated().anonKey
}

export function getServerSupabaseServiceRoleKey(): string {
  const serviceRoleKey = getValidated().serviceRoleKey
  if (!serviceRoleKey) {
    throw new Error('[supabase-env] SUPABASE_SERVICE_ROLE_KEY ausente nas variáveis de ambiente.')
  }
  return serviceRoleKey
}

export function getValidatedAppEnvironment() {
  return getValidated().appEnv
}

export function isValidatedDevelopment(): boolean {
  return getValidated().appEnv === 'development'
}

export function getSupabaseCredentialDiagnostics() {
  const validated = getValidated()
  return {
    urlRef: validated.projectRef,
    anonRef: validated.anonKeyRefVerified ? validated.projectRef : null,
    keysAligned: validated.anonKeyRefVerified,
    appEnv: validated.appEnv,
    serviceRoleRefVerified: validated.serviceRoleRefVerified,
  }
}

export function getSupabaseProjectRef(url: string): string | null {
  try {
    const host = new URL(url).hostname
    return host.match(/^([a-z0-9]+)\.supabase\.co$/i)?.[1] ?? null
  } catch {
    return null
  }
}

export function decodeJwtRef(jwt: string): string | null {
  return decodeJwtPayload(jwt)?.ref ?? null
}
