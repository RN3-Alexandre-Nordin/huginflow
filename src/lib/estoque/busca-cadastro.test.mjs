import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  BUSCA_LIMITE,
  filtroCodigosLocal,
  filtroCodigosSku,
  filtroNomeLocal,
  filtroNomeSku,
  ordenarPorCodigo,
  prioridadeCodigo,
} from './busca-cadastro.mjs'

describe('busca-cadastro', () => {
  it('não monta filtro curto e limita a descrição ao nome', () => {
    assert.equal(filtroCodigosSku('ab'), null)
    assert.equal(filtroNomeSku('ab'), null)
    const codigos = filtroCodigosSku('810')
    assert.match(codigos, /codigo\.eq\."810"/)
    assert.match(codigos, /codigo_barras\.ilike\."810%"/)
    assert.doesNotMatch(codigos, /nome/)
    assert.equal(filtroNomeSku('810'), '%810%')
    assert.equal(BUSCA_LIMITE, 8)
  })

  it('local exige dois caracteres e não pesquisa nome junto do código', () => {
    assert.equal(filtroCodigosLocal('a'), null)
    const codigos = filtroCodigosLocal('AL')
    assert.match(codigos, /codigo\.eq\."AL"/)
    assert.match(codigos, /codigo\.ilike\."AL%"/)
    assert.doesNotMatch(codigos, /nome/)
    assert.equal(filtroNomeLocal('AL'), '%AL%')
  })

  it('prioriza código exato, barras, prefixo e deixa descrição por último', () => {
    const rows = ordenarPorCodigo(
      [
        { codigo: 'ZZ-9', nome: '810 especial', codigo_barras: null },
        { codigo: '810-2', nome: 'prefixo', codigo_barras: null },
        { codigo: 'OUTRO', nome: 'barras', codigo_barras: '810' },
        { codigo: '810', nome: 'exato', codigo_barras: null },
      ],
      '810',
    )
    assert.deepEqual(
      rows.map((row) => row.codigo),
      ['810', 'OUTRO', '810-2', 'ZZ-9'],
    )
    assert.equal(prioridadeCodigo(rows[0], '810'), 0)
    assert.equal(prioridadeCodigo({ codigo: 'X', codigo_barras: '810' }, '810'), 1)
  })
})
