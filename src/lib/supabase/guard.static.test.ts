import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { SUPABASE_PROJECT_REF } from './guard.ts'

const PROD = SUPABASE_PROJECT_REF.production

describe('inspeção estática do pacote', () => {
  it('preserva scripts de build e gera carimbo também em dev:prod', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>
      dependencies: Record<string, string>
    }
    assert.match(pkg.scripts['build:dev'], /--require-dev/)
    assert.match(pkg.scripts['start:dev'], /--require-dev/)
    assert.match(pkg.scripts.build, /assert-supabase-env/)
    assert.match(pkg.scripts.start, /--require-stamp/)
    assert.match(pkg.scripts.dev, /--require-dev/)
    assert.match(pkg.scripts['dev:prod'], /npm run build:dev && npm run start:dev/)
    assert.equal(pkg.dependencies['@next/env'], '16.4.6')
    assert.equal(pkg.scripts['homologacao:prod'], 'node scripts/supabase/run-homologacao-prod.mjs')
  })

  it('o guard de ambiente usa o carregador oficial do Next', () => {
    const source = readFileSync('scripts/assert-supabase-env.ts', 'utf8')
    assert.match(source, /loadEnvConfig/)
    assert.match(source, /@next\/env/)
    assert.match(source, /createRequire/)
    assert.doesNotMatch(source, /split\('\\n'\)/)
  })

  it('o workflow compartilhado não fixa produção nem reutiliza secret de PROD na imagem', () => {
    const workflow = readFileSync('.github/workflows/docker-publish.yml', 'utf8')
    const buildJob = workflow.split('deploy-prod:')[0]
    assert.match(buildJob, /resolve-publish-env\.mjs/)
    assert.match(buildJob, /NEXT_PUBLIC_SUPABASE_URL_DEV/)
    assert.match(buildJob, /NEXT_PUBLIC_SUPABASE_ANON_KEY_DEV/)
    assert.doesNotMatch(buildJob, /HUGINFLOW_ENV=production/)
    assert.doesNotMatch(buildJob, new RegExp(PROD))
    assert.match(buildJob, /steps\.env\.outputs\.supabase_url/)
    assert.match(workflow, /github\.ref == 'refs\/heads\/main'/)
    assert.match(workflow, /github\.ref == 'refs\/heads\/develop'/)
    assert.doesNotMatch(workflow, /SUPABASE_SERVICE_ROLE_KEY/)
    const buildArgs = workflow.split('build-args: |').slice(1).map((chunk) => {
      const lines: string[] = []
      for (const line of chunk.split('\n')) {
        if (!line.trim()) continue
        if (!line.includes('steps.env.outputs.')) break
        lines.push(line)
      }
      return lines.join('\n')
    })
    assert.equal(buildArgs.length, 2)
    for (const block of buildArgs) {
      assert.match(block, /steps\.env\.outputs\.supabase_url/)
      assert.doesNotMatch(block, /secrets\./)
    }
  })

  it('a imagem não recebe service role e o contexto Docker ignora segredos', () => {
    const dockerfile = readFileSync('Dockerfile', 'utf8')
    assert.match(dockerfile, /ARG HUGINFLOW_ENV/)
    assert.match(dockerfile, /npm run build/)
    assert.match(dockerfile, /huginflow-build-stamp\.json/)
    assert.match(dockerfile, /CMD \["node", "server\.js"\]/)
    assert.doesNotMatch(dockerfile, /SERVICE_ROLE/)
    const ignore = readFileSync('.dockerignore', 'utf8')
    assert.match(ignore, /^\.env$/m)
    assert.match(ignore, /^\.env\.\*$/m)
    assert.match(ignore, /^\.next$/m)
    const compose = readFileSync('docker-compose.yml', 'utf8')
    assert.match(compose, /NEXT_PUBLIC_SUPABASE_URL:/)
    assert.match(compose, /HUGINFLOW_ENV:/)
    assert.match(compose, /--env-file \.env\.local/)
    assert.match(compose, /path: \.env\.local/)
    const gitignore = readFileSync('.gitignore', 'utf8')
    assert.match(gitignore, /^!\.env\.example$/m)
    const prod = readFileSync('docker-compose.prod.yml', 'utf8')
    assert.doesNotMatch(prod, /!reset/)
    assert.doesNotMatch(prod, /^\s*build:/m)
    assert.match(prod, /image: ghcr\.io\/rn3-alexandre-nordin\/huginflow:latest/)
    assert.equal(prod.split('HUGINFLOW_WEBHOOK_URL_PROD=').length - 1, 1)
    assert.match(prod, /traefik\.enable=true/)
    assert.match(prod, /rn3net/)
    assert.match(prod, new RegExp(PROD))
    const config = readFileSync('next.config.ts', 'utf8')
    assert.match(config, /COMPILED_BUILD_STAMP_KEY/)
    assert.match(config, /rmSync/)
    const workflow = readFileSync('.github/workflows/docker-publish.yml', 'utf8')
    const envSource = readFileSync('src/lib/supabase/env.ts', 'utf8')
    assert.match(envSource, /process\.env\.HUGINFLOW_COMPILED_BUILD_STAMP/)
    assert.doesNotMatch(envSource, /process\.env\[COMPILED_BUILD_STAMP_KEY\]/)
    const devJob = workflow.split('build-and-push-prod:')[0]
    assert.match(devJob, /environment: development/)
    assert.match(devJob, /secrets\.NEXT_PUBLIC_SUPABASE_URL_DEV/)
    assert.doesNotMatch(devJob, /secrets\.NEXT_PUBLIC_SUPABASE_URL[^\w_]/)
    const prodJob = workflow.split('build-and-push-prod:')[1]?.split('deploy-prod:')[0] ?? ''
    assert.match(prodJob, /environment: production/)
    assert.doesNotMatch(prodJob, /SUPABASE_URL_DEV/)
    assert.match(workflow, /deploy-prod:[\s\S]*environment: production/)
  })
})
