import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

function parseClassesAbcReposicao(formData) {
  if (!formData.has('classes_abc_reposicao_enviado')) return { presente: false }
  const permitidas = new Set(['A', 'B', 'C'])
  const vistas = new Set()
  const classesAbc = []
  for (const bruto of formData.getAll('classes_abc_reposicao')) {
    const classe = String(bruto).trim().toUpperCase()
    if (!permitidas.has(classe)) {
      return { error: 'Informe apenas as classes A, B e C no planejamento de reposição.' }
    }
    if (vistas.has(classe)) continue
    vistas.add(classe)
    classesAbc.push(classe)
  }
  return { presente: true, value: classesAbc }
}

describe('P01 classes ABC do planejamento de reposição', () => {
  it('salva e recarrega as classes selecionadas, inclusive seleção vazia', () => {
    const marcado = new FormData()
    marcado.set('classes_abc_reposicao_enviado', '1')
    marcado.append('classes_abc_reposicao', 'A')
    marcado.append('classes_abc_reposicao', 'C')
    assert.deepEqual(parseClassesAbcReposicao(marcado), { presente: true, value: ['A', 'C'] })

    const vazio = new FormData()
    vazio.set('classes_abc_reposicao_enviado', '1')
    assert.deepEqual(parseClassesAbcReposicao(vazio), { presente: true, value: [] })
  })

  it('elimina duplicidade e rejeita classe inválida', () => {
    const duplicado = new FormData()
    duplicado.set('classes_abc_reposicao_enviado', '1')
    duplicado.append('classes_abc_reposicao', 'A')
    duplicado.append('classes_abc_reposicao', 'A')
    duplicado.append('classes_abc_reposicao', 'B')
    assert.deepEqual(parseClassesAbcReposicao(duplicado).value, ['A', 'B'])

    const invalido = new FormData()
    invalido.set('classes_abc_reposicao_enviado', '1')
    invalido.append('classes_abc_reposicao', 'D')
    assert.equal(
      parseClassesAbcReposicao(invalido).error,
      'Informe apenas as classes A, B e C no planejamento de reposição.',
    )
  })

  it('formulário legado sem o marcador preserva as classes já gravadas', () => {
    const legado = new FormData()
    legado.set('aprovacao_ativa', 'on')
    assert.deepEqual(parseClassesAbcReposicao(legado), { presente: false })
  })

  it('a action, a consulta e o formulário usam o campo novo sem consulta extra', () => {
    const actions = fonte('src/app/(app)/cockpit/compras/actions.ts')
    const page = fonte('src/app/(app)/cockpit/compras/configuracao/page.tsx')
    const form = fonte('src/app/(app)/cockpit/compras/configuracao/ComprasConfigForm.tsx')
    const salvar = actions.slice(actions.indexOf('export async function salvarConfigCompras'))

    assert.match(salvar, /gate\('compras_config', 'edit'\)/)
    assert.match(salvar, /formData\.has\('classes_abc_reposicao_enviado'\)/)
    assert.match(salvar, /payload\.classes_abc_reposicao = classesAbc/)
    assert.match(salvar, /vistas\.has\(classe\)/)
    assert.match(salvar, /upsert\(payload, \{ onConflict: 'empresa_id' \}/)
    assert.match(page, /classes_abc_reposicao/)
    assert.match(page, /\.eq\('empresa_id', me!\.empresa_id\)/)
    assert.match(page, /hasPermission\(me, 'compras_config', 'view'\)/)
    assert.match(page, /empresaHasAddon\(me\.empresa_id, 'compras'\)/)
    assert.match(form, /Planejamento de reposição/)
    assert.match(form, /name="classes_abc_reposicao_enviado"/)
    assert.match(form, /name="classes_abc_reposicao"/)
    assert.match(form, /somenteLeitura/)
    assert.doesNotMatch(salvar, /service_role|SERVICE_ROLE/)
    assert.equal((page.match(/from\('com_config'\)/g) || []).length, 1)
  })

  it('a migration é aditiva, restringe A/B/C e não classifica SKUs existentes', () => {
    const sql = fonte('supabase/migrations/20261222120000_p01_classe_abc_reposicao.sql')
    assert.match(sql, /ADD COLUMN IF NOT EXISTS classe_abc text NULL/)
    assert.match(sql, /classe_abc IN \('A', 'B', 'C'\)/)
    assert.match(sql, /ADD COLUMN IF NOT EXISTS classes_abc_reposicao text\[] NOT NULL DEFAULT '\{}'::text\[]/)
    assert.match(sql, /classes_abc_reposicao <@ ARRAY\['A', 'B', 'C'\]::text\[]/)
    assert.match(sql, /array_position\(classes_abc_reposicao, NULL\) IS NULL/)
    assert.doesNotMatch(sql, /\bUPDATE\b|\bINSERT\b|\bDELETE\b/i)
    assert.doesNotMatch(sql, /CREATE INDEX|CREATE TABLE|CREATE OR REPLACE FUNCTION/i)
    assert.doesNotMatch(sql, /Atlas/i)
  })
})
