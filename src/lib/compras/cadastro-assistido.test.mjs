import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classificarCodigoPlanilha,
  conversaoAusente,
  unidadesConfirmadas,
} from './cadastro-assistido.mjs'

test('unidades iguais preenchem venda, compra e estoque', () => {
  const r = unidadesConfirmadas('un', 'UN')
  assert.equal(r.unidade_venda, 'UN')
  assert.equal(r.unidade_compra, 'UN')
  assert.equal(r.unidade_estoque, 'UN')
  assert.equal(r.exigeConversao, undefined)
})

test('unidades diferentes exigem conversão e não inventam fator', () => {
  const r = unidadesConfirmadas('CX', 'UN')
  assert.equal(r.exigeConversao, true)
  assert.equal('fator' in r, false)
})

test('código oficial vence de/para; sem match fica inexistente', () => {
  assert.equal(classificarCodigoPlanilha({ codigo: 'A', skuOficial: { id: '1' }, skuDepara: { id: '2' } }).situacao, 'oficial')
  assert.equal(classificarCodigoPlanilha({ codigo: 'A', skuDepara: { id: '2' } }).situacao, 'depara')
  assert.equal(classificarCodigoPlanilha({ codigo: 'A', descricao: 'Parafuso' }).situacao, 'inexistente')
})

test('conversão bloqueia só quando as unidades divergem e não há fator', () => {
  assert.equal(conversaoAusente('UN', 'UN', false), false)
  assert.equal(conversaoAusente('CX', 'UN', false), true)
  assert.equal(conversaoAusente('CX', 'UN', true), false)
})
