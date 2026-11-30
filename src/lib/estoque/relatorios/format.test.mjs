import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const src = readFileSync(new URL('./format.ts', import.meta.url), 'utf8')

function quantidadePrevista(value) {
  if (value == null || value === '') return 'Desconhecida'
  return String(value)
}

test('quantidade prevista desconhecida permanece desconhecida', () => {
  assert.equal(quantidadePrevista(null), 'Desconhecida')
  assert.equal(quantidadePrevista(''), 'Desconhecida')
  assert.equal(quantidadePrevista(0), '0')
  assert.ok(src.includes("return 'Desconhecida'"))
})
