import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apresentarDivergencia } from './fechamento-divergencia-apresentacao.ts'

const catalogo = { sku: 'SKU-1', descricao: 'Parafuso', unidade: 'UN' }

describe('apresentação das divergências do fechamento', () => {
  it('mostra falta com quantidades e unidade do item da composição', () => {
    const linha = apresentarDivergencia(
      {
        tipo: 'falta',
        pedido_item_id: 'a',
        quantidade_prevista: 10,
        quantidade_encontrada: 6,
        diferenca: 4,
        codigo_lido: null,
        descricao_informada: null,
        sku_codigo: null,
      },
      catalogo,
    )
    assert.equal(linha.rotulo, 'Falta')
    assert.equal(linha.tom, 'falta')
    assert.equal(linha.sku, 'SKU-1')
    assert.equal(linha.descricao, 'Parafuso')
    assert.equal(linha.prevista, '10')
    assert.equal(linha.conferida, '6')
    assert.equal(linha.divergente, '4')
    assert.equal(linha.unidade, 'UN')
  })

  it('trata sobra já classificada como excesso físico', () => {
    const linha = apresentarDivergencia(
      {
        tipo: 'sobra',
        pedido_item_id: 'a',
        quantidade_prevista: 2,
        quantidade_encontrada: 5,
        diferenca: 3,
        codigo_lido: null,
        descricao_informada: null,
        sku_codigo: 'SKU-9',
      },
      catalogo,
    )
    assert.equal(linha.rotulo, 'Excesso físico')
    assert.equal(linha.tom, 'excesso_fisico')
    assert.equal(linha.sku, 'SKU-9')
    assert.equal(linha.divergente, '3')
  })

  it('preserva excesso comercial quando a classificação já existir', () => {
    const linha = apresentarDivergencia({
      tipo: 'excesso_comercial',
      pedido_item_id: null,
      quantidade_prevista: 1,
      quantidade_encontrada: 4,
      diferenca: 3,
      codigo_lido: null,
      descricao_informada: 'Peça',
      sku_codigo: 'COM-1',
    })
    assert.equal(linha.tom, 'excesso_comercial')
    assert.equal(linha.rotulo, 'Excesso comercial')
  })

  it('lista produto diferente já registrado sem transformar prevista nula em zero', () => {
    const linha = apresentarDivergencia({
      tipo: 'produto_diferente',
      pedido_item_id: null,
      quantidade_prevista: null,
      quantidade_encontrada: 3,
      diferenca: null,
      codigo_lido: 'LIDO-9',
      descricao_informada: 'Item fora da caixa',
      sku_codigo: null,
    })
    assert.equal(linha.tom, 'produto_diferente')
    assert.equal(linha.sku, 'LIDO-9')
    assert.equal(linha.descricao, 'Item fora da caixa')
    assert.equal(linha.prevista, 'Não informada')
    assert.equal(linha.conferida, '3')
    assert.equal(linha.divergente, 'Não informada')
    assert.equal(linha.unidade, 'Não informada')
  })

  it('recupera a unidade gravada no histórico de produto fora da composição', () => {
    const linha = apresentarDivergencia({
      tipo: 'produto_diferente',
      pedido_item_id: null,
      quantidade_prevista: null,
      quantidade_encontrada: 2,
      diferenca: null,
      codigo_lido: 'ALT-1',
      descricao_informada: 'Parafuso especial',
      sku_codigo: 'SKU-7',
      observacao: 'Unidade: CX',
    })
    assert.equal(linha.sku, 'SKU-7')
    assert.equal(linha.descricao, 'Parafuso especial')
    assert.equal(linha.unidade, 'CX')
  })

  it('mostra produto previsto sem leitura com quantidade encontrada zero e diferença não mensurável', () => {
    const linha = apresentarDivergencia({
      tipo: 'previsto_nao_localizado',
      pedido_item_id: 'a',
      quantidade_prevista: null,
      quantidade_encontrada: 0,
      diferenca: null,
      codigo_lido: null,
      descricao_informada: 'Item sem quantidade',
      sku_codigo: 'SKU-NULL',
      unidade: 'UN',
    }, catalogo)
    assert.equal(linha.rotulo, 'Produto previsto não localizado — quantidade prevista não informada')
    assert.equal(linha.tom, 'previsto_nao_localizado')
    assert.equal(linha.sku, 'SKU-NULL')
    assert.equal(linha.descricao, 'Item sem quantidade')
    assert.equal(linha.prevista, 'Não informada')
    assert.equal(linha.conferida, '0')
    assert.equal(linha.divergente, 'Não mensurável')
    assert.equal(linha.unidade, 'UN')
    const historico = apresentarDivergencia({
      tipo: 'previsto_nao_localizado',
      pedido_item_id: 'a',
      quantidade_prevista: null,
      quantidade_encontrada: 0,
      diferenca: null,
      codigo_lido: null,
      descricao_informada: 'Item sem quantidade',
      sku_codigo: 'SKU-NULL',
      unidade: 'UN',
    })
    assert.equal(historico.descricao, 'Item sem quantidade')
  })

  it('prioriza código e descrição históricos do previsto não localizado', () => {
    const linha = apresentarDivergencia({
      tipo: 'previsto_nao_localizado',
      pedido_item_id: 'a',
      quantidade_prevista: null,
      quantidade_encontrada: 0,
      diferenca: null,
      codigo_lido: 'SKU-HIST',
      descricao_informada: 'Descrição no fechamento',
      sku_codigo: 'SKU-ATUAL',
      unidade: 'CX',
    }, { sku: 'SKU-CAT', descricao: 'Descrição atual', unidade: 'UN' })
    assert.equal(linha.sku, 'SKU-HIST')
    assert.equal(linha.descricao, 'Descrição no fechamento')
    assert.equal(linha.unidade, 'CX')
    assert.equal(linha.divergente, 'Não mensurável')
    const semCodigo = apresentarDivergencia({
      tipo: 'previsto_nao_localizado',
      pedido_item_id: 'a',
      quantidade_prevista: null,
      quantidade_encontrada: 0,
      diferenca: null,
      codigo_lido: '   ',
      descricao_informada: 'Somente descrição',
      sku_codigo: null,
    })
    assert.equal(semCodigo.sku, 'Não informado')
    assert.equal(semCodigo.descricao, 'Somente descrição')
  })

  it('prioriza a unidade histórica estruturada e não depende da observação', () => {
    const linha = apresentarDivergencia({
      tipo: 'produto_diferente',
      pedido_item_id: null,
      quantidade_prevista: null,
      quantidade_encontrada: 2,
      diferenca: null,
      codigo_lido: 'ALT-1',
      descricao_informada: 'Parafuso especial',
      sku_codigo: 'SKU-7',
      unidade: 'CX',
      observacao: 'nota do operador',
    }, catalogo)
    assert.equal(linha.unidade, 'CX')
  })
})
