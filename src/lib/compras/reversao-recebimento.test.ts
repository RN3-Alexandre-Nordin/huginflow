import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  assinaturaImpacto,
  houveEntradaEstoque,
  impactosDiferem,
  semEntradaEstoque,
  totaisPorUnidade,
  type LinhaReversao,
} from './reversao-recebimento.ts'

const linha = (parcial: Partial<LinhaReversao>): LinhaReversao => ({
  recebimento_item_id: 'item',
  leitura_id: null,
  caixa_id: null,
  quantidade_comercial: 1,
  quantidade_estoque: null,
  unidade_comercial: 'UN',
  unidade_estoque: null,
  local_id: null,
  cenario: 'sem_estoque',
  ...parcial,
})

describe('reversão de recebimento', () => {
  it('não soma quantidades de unidades diferentes', () => {
    const totais = totaisPorUnidade(
      [
        linha({ quantidade_comercial: 2, unidade_comercial: 'UN' }),
        linha({ quantidade_comercial: 3, unidade_comercial: 'KG' }),
        linha({ quantidade_comercial: 4, unidade_comercial: 'UN' }),
      ],
      'quantidade_comercial',
      'unidade_comercial',
    )
    assert.deepEqual(totais, [
      { unidade: 'UN', quantidade: 6 },
      { unidade: 'KG', quantidade: 3 },
    ])
  })

  it('detecta mudança de impacto entre a simulação e a execução', () => {
    const base = [linha({ quantidade_comercial: 2, leitura_id: 'l1' })]
    const assinatura = assinaturaImpacto(base)
    assert.equal(impactosDiferem(assinatura, base), false)
    assert.equal(impactosDiferem(assinatura, [linha({ quantidade_comercial: 1, leitura_id: 'l1' })]), true)
  })

  it('separa recebimento sem entrada de estoque', () => {
    assert.equal(semEntradaEstoque([linha({ cenario: 'sem_estoque' })]), true)
    assert.equal(houveEntradaEstoque([linha({ cenario: 'com_estoque', quantidade_estoque: 2 })]), true)
    assert.equal(semEntradaEstoque([linha({ cenario: 'com_estoque' })]), false)
  })
})
