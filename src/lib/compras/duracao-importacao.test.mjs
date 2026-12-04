import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { formatarDuracaoImportacao } from './duracao-importacao.mjs'

describe('duração da importação', () => {
  it('mostra minutos, segundos e centésimos', () => {
    assert.equal(formatarDuracaoImportacao(0), '00:00,00')
    assert.equal(formatarDuracaoImportacao(12540), '00:12,54')
    assert.equal(formatarDuracaoImportacao(75432), '01:15,43')
  })
})
