import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  agruparLocaisSku,
  avaliarLocaisImportacao,
  codigoLocalInformado,
  fecharPlanoLocal,
  locaisAusentes,
} from './local-padrao-sku.mjs'

describe('local padrão do SKU', () => {
  it('usa BRANCO quando a coluna vem vazia e não escolhe sozinho locais diferentes', () => {
    assert.equal(codigoLocalInformado(''), 'BRANCO')
    assert.equal(codigoLocalInformado(' a1 '), 'A1')
    const grupos = agruparLocaisSku([
      { item: 'SKU1', descricao: 'Parafuso', binOrigem: '' },
      { item: 'SKU1', descricao: 'Parafuso', binOrigem: 'A1' },
      { item: 'SKU2', descricao: 'Porca', binOrigem: 'B2' },
    ])
    const cadastro = new Map([
      ['SKU1', { descricao: 'Parafuso', localPadraoCodigo: 'ATUAL' }],
      ['SKU2', { descricao: 'Porca', localPadraoCodigo: '' }],
    ])
    const avaliacao = avaliarLocaisImportacao({ grupos, cadastro })
    assert.equal(avaliacao.divergencias.length, 1)
    assert.deepEqual(avaliacao.divergencias[0].opcoes.sort(), ['A1', 'BRANCO'])
    assert.equal(avaliacao.automaticos[0].codigo, 'SKU2')
    assert.equal(avaliacao.automaticos[0].local, 'B2')
    assert.deepEqual(locaisAusentes(grupos, ['BRANCO']), ['A1', 'B2'])
  })

  it('exige decisão para divergência e não sobrescreve ao manter', () => {
    const divergencias = [{ codigo: 'SKU1', descricao: 'Parafuso', atual: 'ATUAL', opcoes: ['A1'] }]
    const semDecisao = fecharPlanoLocal({ divergencias, automaticos: [], decisoes: {} })
    assert.equal(semDecisao.pendentes[0], 'SKU1')
    const mantido = fecharPlanoLocal({ divergencias, automaticos: [], decisoes: { SKU1: 'manter' } })
    assert.equal(mantido.updates.length, 0)
    assert.match(mantido.avisos[0], /mantido em ATUAL/)
    const atualizado = fecharPlanoLocal({ divergencias, automaticos: [], decisoes: { SKU1: 'A1' } })
    assert.equal(atualizado.updates[0].local, 'A1')
    assert.equal(atualizado.updates[0].acao, 'atualizar')
  })
})
