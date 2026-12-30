import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ERRO_CLASSE_ABC_INVALIDA,
  parseClasseAbc,
  parseClasseAbcFromForm,
  skuPayloadFromForm,
} from './constants.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

function formSku(extra = {}) {
  const fd = new FormData()
  fd.set('codigo', 'SKU-ABC')
  fd.set('nome', 'Item ABC')
  fd.set('tipo', 'produto')
  for (const [chave, valor] of Object.entries(extra)) fd.set(chave, valor)
  return fd
}

describe('P01 classificação ABC do SKU', () => {
  it('cria com A, B ou C e deixa nulo quando não classificado', () => {
    assert.equal(skuPayloadFromForm(formSku({ classe_abc: 'A' })).classe_abc, 'A')
    assert.equal(skuPayloadFromForm(formSku({ classe_abc: 'B' })).classe_abc, 'B')
    assert.equal(skuPayloadFromForm(formSku({ classe_abc: 'C' })).classe_abc, 'C')
    assert.equal(skuPayloadFromForm(formSku({ classe_abc: '' })).classe_abc, null)
  })

  it('edita a classificação e permite remover a existente', () => {
    const editado = skuPayloadFromForm(formSku({ classe_abc: 'B' }))
    assert.equal(editado.classe_abc, 'B')
    const removido = skuPayloadFromForm(formSku({ classe_abc: '' }))
    assert.equal(removido.classe_abc, null)
    assert.equal(parseClasseAbcFromForm(formSku({ classe_abc: '' })).value, null)
  })

  it('rejeita classificação inválida', () => {
    assert.equal(parseClasseAbc('D').ok, false)
    assert.equal(parseClasseAbc('AB').error, ERRO_CLASSE_ABC_INVALIDA)
    const invalido = parseClasseAbcFromForm(formSku({ classe_abc: 'Z' }))
    assert.equal(invalido.presente, true)
    assert.equal(invalido.error, ERRO_CLASSE_ABC_INVALIDA)
    assert.equal('classe_abc' in skuPayloadFromForm(formSku({ classe_abc: 'Z' })), false)
  })

  it('payload legado sem o campo não apaga classificação já gravada', () => {
    const legado = skuPayloadFromForm(formSku())
    assert.equal('classe_abc' in legado, false)
    assert.deepEqual(parseClasseAbcFromForm(formSku()), { presente: false })
  })

  it('create e update validam no servidor, filtram empresa e exigem permissão', () => {
    const actions = fonte('src/app/(app)/cockpit/cadastros/skus/actions.ts')
    assert.match(actions, /hasPermission\(me, 'skus', 'create'\)/)
    assert.match(actions, /hasPermission\(me, 'skus', 'edit'\)/)
    assert.match(actions, /parseClasseAbcFromForm\(formData\)/)
    assert.match(actions, /classeAbc\.presente && 'error' in classeAbc/)
    assert.match(actions, /\.eq\('empresa_id', empresaId\)/)
    assert.match(actions, /from\('cad_skus'\)/)
    assert.doesNotMatch(actions, /service_role|SERVICE_ROLE/)
  })
})
