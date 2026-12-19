import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import {
  assertSupabaseEnvironment,
  decodeJwtPayload,
  SUPABASE_PROJECT_REF,
  SupabaseEnvError,
  type EnvMap,
} from './guard.ts'

const DEV = SUPABASE_PROJECT_REF.development
const PROD = SUPABASE_PROJECT_REF.production

function jwt(payload: Record<string, string>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.signature`
}

function envFor(appEnv: 'development' | 'production', overrides: EnvMap = {}): EnvMap {
  const ref = SUPABASE_PROJECT_REF[appEnv]
  const url = `https://${ref}.supabase.co`
  const anon = jwt({ ref, role: 'anon' })
  return {
    HUGINFLOW_ENV: appEnv,
    HUGINFLOW_SUPABASE_PROJECT_REF: ref,
    NEXT_PUBLIC_HUGINFLOW_ENV: appEnv,
    NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF: ref,
    NEXT_PUBLIC_SUPABASE_URL: url,
    SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
    SUPABASE_ANON_KEY: anon,
    ...overrides,
  }
}

function messageOf(run: () => void): string {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof SupabaseEnvError)
    return error.message
  }
  assert.fail('esperava falha fechada')
}

describe('decodificação JWT no browser', () => {
  const globalRecord = globalThis as { Buffer?: typeof Buffer }

  it('aceita JWT DEV sintético no contexto browser', () => {
    const validated = assertSupabaseEnvironment(envFor('development'), { context: 'browser' })
    assert.equal(validated.appEnv, 'development')
    assert.equal(validated.projectRef, DEV)
    assert.equal(validated.anonKeyRefVerified, true)
    assert.equal(validated.serviceRoleKey, undefined)
  })

  it('aceita JWT PROD sintético no contexto browser', () => {
    const validated = assertSupabaseEnvironment(envFor('production'), { context: 'browser' })
    assert.equal(validated.appEnv, 'production')
    assert.equal(validated.projectRef, PROD)
    assert.equal(validated.anonKeyRefVerified, true)
    assert.equal(validated.url, `https://${PROD}.supabase.co`)
  })

  it('decodifica sem Buffer', () => {
    const token = jwt({ ref: DEV, role: 'anon' })
    const original = globalRecord.Buffer
    delete globalRecord.Buffer
    try {
      const payload = decodeJwtPayload(token)
      assert.equal(payload?.ref, DEV)
      assert.equal(payload?.role, 'anon')
    } finally {
      globalRecord.Buffer = original
    }
  })

  it('decodifica com Buffer incompatível com base64url', () => {
    const token = jwt({ ref: DEV, role: 'anon' })
    const original = globalRecord.Buffer
    globalRecord.Buffer = {
      from() {
        throw new TypeError('Unknown encoding: base64url')
      },
    } as unknown as typeof Buffer
    try {
      const payload = decodeJwtPayload(token)
      assert.equal(payload?.ref, DEV)
      assert.equal(payload?.role, 'anon')
    } finally {
      globalRecord.Buffer = original
    }
  })

  it('retorna null para payload inválido', () => {
    assert.equal(decodeJwtPayload('a.!!!.c'), null)
    assert.equal(decodeJwtPayload('sem-pontos'), null)
    assert.equal(decodeJwtPayload(jwt({ ref: DEV, role: 'anon' }).replace(/\./g, '.x')), null)
  })

  it('recusa ref incorreto no browser', () => {
    const anon = jwt({ ref: PROD, role: 'anon' })
    const message = messageOf(() =>
      assertSupabaseEnvironment(
        envFor('development', { NEXT_PUBLIC_SUPABASE_ANON_KEY: anon }),
        { context: 'browser' },
      ),
    )
    assert.match(message, /chave anon/)
    assert.match(message, new RegExp(PROD))
    assert.match(message, new RegExp(DEV))
    assert.equal(message.includes(anon), false)
  })

  it('recusa role incorreta no browser', () => {
    const anon = jwt({ ref: DEV, role: 'authenticated' })
    const message = messageOf(() =>
      assertSupabaseEnvironment(
        envFor('development', { NEXT_PUBLIC_SUPABASE_ANON_KEY: anon }),
        { context: 'browser' },
      ),
    )
    assert.match(message, /role ausente, desconhecida ou incompatível/)
    assert.match(message, /anon/)
    assert.doesNotMatch(message, /authenticated/)
    assert.equal(message.includes(anon), false)
  })
})

describe('ambiente coerente', () => {
  it('aceita DEV', () => {
    const validated = assertSupabaseEnvironment(envFor('development'))
    assert.equal(validated.appEnv, 'development')
    assert.equal(validated.projectRef, DEV)
    assert.equal(validated.anonKeyRefVerified, true)
  })

  it('aceita PROD', () => {
    const validated = assertSupabaseEnvironment(envFor('production'))
    assert.equal(validated.appEnv, 'production')
    assert.equal(validated.projectRef, PROD)
  })
})

describe('mistura browser e servidor', () => {
  it('recusa browser DEV com servidor PROD', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(
        envFor('development', {
          SUPABASE_URL: `https://${PROD}.supabase.co`,
        }),
      ),
    )
    assert.match(message, /projetos diferentes/)
    assert.match(message, new RegExp(DEV))
    assert.match(message, new RegExp(PROD))
  })

  it('recusa browser PROD com servidor DEV', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(
        envFor('production', {
          NEXT_PUBLIC_SUPABASE_URL: `https://${DEV}.supabase.co`,
        }),
      ),
    )
    assert.match(message, /projetos diferentes/)
  })
})

describe('projeto e ambiente', () => {
  it('recusa service role de outro projeto', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(
        envFor('development', {
          SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: PROD, role: 'service_role' }),
        }),
      ),
    )
    assert.match(message, /SUPABASE_SERVICE_ROLE_KEY/)
    assert.match(message, new RegExp(PROD))
  })

  it('recusa ambiente declarado incompatível com o projeto', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(
        envFor('development', {
          HUGINFLOW_ENV: 'production',
          NEXT_PUBLIC_HUGINFLOW_ENV: 'production',
        }),
      ),
    )
    assert.match(message, /incompatível/)
  })

  it('recusa configuração obrigatória ausente', () => {
    const message = messageOf(() => assertSupabaseEnvironment({}))
    assert.match(message, /HUGINFLOW_ENV/)
  })

  it('recusa chave opaca sem afirmar associação', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('development', { SUPABASE_ANON_KEY: 'sb_publishable_opaca', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_opaca' })),
    )
    assert.match(message, /não foi comprovada/)
    assert.doesNotMatch(message, /sb_publishable_opaca/)
  })
})

describe('build e runtime', () => {
  it('recusa divergência do carimbo', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('production'), {
        checkBuildStamp: true,
        buildStamp: { appEnv: 'development', projectRef: DEV, version: 1 },
      }),
    )
    assert.match(message, /Divergência entre build/)
    assert.match(message, /development/)
    assert.match(message, /production/)
  })
})

describe('comando DEV', () => {
  it('recusa PROD no comando de homologação', () => {
    const prod = envFor('production', {
      SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: PROD, role: 'service_role' }),
    })
    const result = spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/assert-supabase-env.ts', '--require-dev'],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...prod,
          HUGINFLOW_SUPABASE_GUARD_SKIP_FILES: '1',
        } as NodeJS.ProcessEnv,
        encoding: 'utf8',
      },
    )
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /recusou o ambiente production/)
    assert.doesNotMatch(result.stderr, /eyJ/)
    assert.equal(result.stderr.includes(prod.SUPABASE_SERVICE_ROLE_KEY!), false)
  })
})

describe('segredos nas mensagens', () => {
  it('não inclui anon key nem service role', () => {
    const anon = jwt({ ref: PROD, role: 'anon' })
    const service = jwt({ ref: PROD, role: 'service_role' })
    const message = messageOf(() =>
      assertSupabaseEnvironment(
        envFor('development', {
          NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
          SUPABASE_ANON_KEY: anon,
          SUPABASE_SERVICE_ROLE_KEY: service,
        }),
      ),
    )
    assert.doesNotMatch(message, /eyJ/)
    assert.equal(message.includes(anon), false)
    assert.equal(message.includes(service), false)
  })
})

describe('role da chave', () => {
  it('recusa role ausente na chave anon', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('development', {
        NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt({ ref: DEV }),
        SUPABASE_ANON_KEY: jwt({ ref: DEV }),
      })),
    )
    assert.match(message, /role ausente, desconhecida ou incompatível/)
    assert.match(message, /anon/)
  })

  it('recusa role desconhecida', () => {
    const anon = jwt({ ref: DEV, role: 'authenticated' })
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('development', {
        NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
        SUPABASE_ANON_KEY: anon,
      })),
    )
    assert.match(message, /incompatível/)
    assert.doesNotMatch(message, /authenticated/)
    assert.equal(message.includes(anon), false)
  })

  it('recusa chave anon usada como service role', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('development', {
        SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: DEV, role: 'anon' }),
      })),
    )
    assert.match(message, /SUPABASE_SERVICE_ROLE_KEY/)
    assert.match(message, /service_role/)
  })
})

describe('build pública', () => {
  it('recusa URL pública ausente mesmo com URL de servidor', () => {
    const env = envFor('development')
    delete env.NEXT_PUBLIC_SUPABASE_URL
    const message = messageOf(() => assertSupabaseEnvironment(env, { context: 'build' }))
    assert.match(message, /NEXT_PUBLIC_SUPABASE_URL/)
  })

  it('recusa anon key pública ausente durante a build', () => {
    const env = envFor('development')
    delete env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    const message = messageOf(() => assertSupabaseEnvironment(env, { context: 'build' }))
    assert.match(message, /NEXT_PUBLIC_SUPABASE_ANON_KEY/)
  })

  it('recusa URL que não é HTTPS no formato do projeto', () => {
    const httpUrl = `http://${DEV}.supabase.co`
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('development', {
        NEXT_PUBLIC_SUPABASE_URL: httpUrl,
        SUPABASE_URL: httpUrl,
      })),
    )
    assert.match(message, /HTTPS/)
    assert.equal(message.includes(httpUrl), false)
  })
})

describe('carimbo compilado', () => {
  it('recusa carimbo ausente', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('production'), {
        checkBuildStamp: true,
        buildStamp: null,
      }),
    )
    assert.match(message, /ausente/)
  })

  it('recusa carimbo obsoleto', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('production'), {
        checkBuildStamp: true,
        buildStamp: { appEnv: 'production', projectRef: PROD, version: 0 },
      }),
    )
    assert.match(message, /obsoleto/)
  })

  it('recusa arquivo externo incompatível com o artefato compilado', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('production'), {
        checkBuildStamp: true,
        requireCompiledStamp: true,
        buildStamp: { appEnv: 'production', projectRef: PROD, version: 1 },
        compiledStamp: { appEnv: 'development', projectRef: DEV, version: 1 },
      }),
    )
    assert.match(message, /obsoleto/)
    assert.match(message, /artefato compilado/)
  })

  it('recusa artefato sem carimbo compilado', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('production'), {
        checkBuildStamp: true,
        requireCompiledStamp: true,
        buildStamp: { appEnv: 'production', projectRef: PROD, version: 1 },
        compiledStamp: null,
      }),
    )
    assert.match(message, /ausente/)
  })

  it('não trata variável de runtime como carimbo compilado', () => {
    const message = messageOf(() =>
      assertSupabaseEnvironment(envFor('production', {
        HUGINFLOW_COMPILED_BUILD_STAMP: JSON.stringify({
          appEnv: 'production',
          projectRef: PROD,
          version: 1,
        }),
      }), {
        checkBuildStamp: true,
        requireCompiledStamp: true,
        buildStamp: { appEnv: 'production', projectRef: PROD, version: 1 },
        compiledStamp: null,
      }),
    )
    assert.match(message, /ausente/)
  })
})
