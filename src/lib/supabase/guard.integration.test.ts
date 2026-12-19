import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { SUPABASE_PROJECT_REF } from './guard.ts'

const DEV = SUPABASE_PROJECT_REF.development

function jwt(payload: Record<string, string>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.signature`
}

function runNode(args: string[], env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  return spawnSync(process.execPath, args, {
    cwd,
    env,
    encoding: 'utf8',
  })
}

const baseEnv: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  PATHEXT: process.env.PATHEXT,
  SystemRoot: process.env.SystemRoot,
  COMSPEC: process.env.COMSPEC,
  NODE_ENV: 'production',
}

describe('integração da precedência de ambiente', () => {
  it('aplica a precedência de next build: production.local vence .env', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hugin-env-'))
    const anon = jwt({ ref: DEV, role: 'anon' })
    const url = `https://${DEV}.supabase.co`
    const valid = [
      'HUGINFLOW_ENV=development',
      `HUGINFLOW_SUPABASE_PROJECT_REF=${DEV}`,
      'NEXT_PUBLIC_HUGINFLOW_ENV=development',
      `NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF=${DEV}`,
      `NEXT_PUBLIC_SUPABASE_URL=${url}`,
      `SUPABASE_URL=${url}`,
      `NEXT_PUBLIC_SUPABASE_ANON_KEY=${anon}`,
      `SUPABASE_ANON_KEY=${anon}`,
    ].join('\n')
    writeFileSync(join(dir, '.env'), 'HUGINFLOW_ENV=production\nHUGINFLOW_SUPABASE_PROJECT_REF=' + DEV + '\n')
    writeFileSync(join(dir, '.env.production.local'), `${valid}\n`)
    try {
      const result = runNode(
        ['--experimental-strip-types', join(process.cwd(), 'scripts/assert-supabase-env.ts'), '--require-dev'],
        baseEnv,
        dir,
      )
      assert.equal(result.status, 0, result.stderr)
      assert.doesNotMatch(result.stderr, /eyJ/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('integração da publicação por branch', () => {
  const script = join(process.cwd(), 'scripts/ci/resolve-publish-env.mjs')

  it('develop não publica configuração PROD nem reutiliza secrets de PROD', () => {
    const output = join(tmpdir(), `hugin-publish-dev-${process.pid}.txt`)
    writeFileSync(output, '')
    const prodUrl = 'https://prod.example.invalid'
    const result = runNode([script], {
      ...baseEnv,
      GITHUB_REF: 'refs/heads/develop',
      PUBLISH_TARGET: 'production',
      GITHUB_OUTPUT: output,
      NEXT_PUBLIC_SUPABASE_URL: prodUrl,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
      NEXT_PUBLIC_SUPABASE_URL_DEV: `https://${DEV}.supabase.co`,
      NEXT_PUBLIC_SUPABASE_ANON_KEY_DEV: 'dev-anon',
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /não pode publicar a configuração production/)
    assert.equal(readFileSync(output, 'utf8').includes(prodUrl), false)
    assert.doesNotMatch(result.stderr, /prod-anon/)
    rmSync(output, { force: true })
  })

  it('develop sem secrets DEV falha e cita os nomes, mesmo com secrets PROD presentes', () => {
    const result = runNode([script], {
      ...baseEnv,
      GITHUB_REF: 'refs/heads/develop',
      NEXT_PUBLIC_SUPABASE_URL: 'https://prod.example.invalid',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /NEXT_PUBLIC_SUPABASE_URL_DEV/)
    assert.match(result.stderr, /NEXT_PUBLIC_SUPABASE_ANON_KEY_DEV/)
    assert.doesNotMatch(result.stderr, /prod-anon/)
    assert.doesNotMatch(result.stderr, /prod\.example/)
  })

  it('main não publica configuração DEV', () => {
    const result = runNode([script], {
      ...baseEnv,
      GITHUB_REF: 'refs/heads/main',
      PUBLISH_TARGET: 'development',
      NEXT_PUBLIC_SUPABASE_URL: 'https://prod.example.invalid',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'prod-anon',
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /não pode publicar a configuração development/)
    assert.doesNotMatch(result.stderr, /prod-anon/)
  })

  it('main sem secrets PROD falha e não aceita os secrets DEV', () => {
    const result = runNode([script], {
      ...baseEnv,
      GITHUB_REF: 'refs/heads/main',
      NEXT_PUBLIC_SUPABASE_URL_DEV: `https://${DEV}.supabase.co`,
      NEXT_PUBLIC_SUPABASE_ANON_KEY_DEV: 'dev-anon',
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /NEXT_PUBLIC_SUPABASE_URL/)
    assert.match(result.stderr, /NEXT_PUBLIC_SUPABASE_ANON_KEY/)
    assert.doesNotMatch(result.stderr, /dev-anon/)
  })
})
