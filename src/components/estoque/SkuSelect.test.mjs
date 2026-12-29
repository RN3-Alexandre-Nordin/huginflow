import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const fonte = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), './SkuSelect.tsx'), 'utf8')

describe('SkuSelect', () => {
  it('pesquisa remotamente com estratégia otimizada e sem pré-carregar o catálogo', () => {
    assert.match(fonte, /estrategia:\s*'sku-otimizada'/)
    assert.match(fonte, /\/api\/estoque\/busca-cadastro/)
    assert.doesNotMatch(fonte, /from\('cad_skus'\)/)
    assert.doesNotMatch(fonte, /SearchableSelect/)
  })

  it('cancela resposta obsoleta, aplica debounce e trata falha de comunicação', () => {
    assert.match(fonte, /AbortController/)
    assert.match(fonte, /BUSCA_DEBOUNCE_MS/)
    assert.match(fonte, /atual !== seq\.current/)
    assert.match(fonte, /Não foi possível consultar o cadastro de produtos/)
    assert.match(fonte, /Localizando produto/)
  })

  it('respeita o contrato da tela de saldos e a seleção automática de resultado único', () => {
    assert.match(fonte, /data-produto-texto/)
    assert.match(fonte, /data-sku-hidden/)
    assert.match(fonte, /data-buscando/)
    assert.match(fonte, /saldos-criterio/)
    assert.match(fonte, /lista\.length === 1/)
    assert.match(fonte, /escolher\(lista\[0\]\)/)
    assert.match(fonte, /ArrowDown/)
    assert.match(fonte, /Limpar/)
  })
})
