import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parsePedidoAtlasLinhas } from './planilha-pedido.mjs'
import {
  caixasCompartilhadasEntreEmbarques,
  codigosCaixaDoPedido,
  lerCelulaCaixa,
  normalizarCodigoCaixa,
  planejarCaixasFisicas,
  planejarComposicaoCaixas,
  separarCodigosCaixa,
} from './caixas-atlas.mjs'

describe('caixas Atlas', () => {
  it('mantém a coluna Caixa no contrato já homologado e só então separa os códigos', () => {
    const { linhas, erros } = parsePedidoAtlasLinhas([
      {
        Plant: 'BMX',
        'External Shipment ID': 'Q63413',
        Caixa: '12.345-6; 78/90',
        '0MATERIAL': '1625-0055-40',
        '0MATERIAL___T': 'Parafuso',
        DeliveryQty: '2',
        '0STRGE_BIN': 'A1',
        '0STOR_LOC': '01',
      },
    ])
    assert.equal(erros.length, 0)
    assert.equal(linhas[0].numero, 'Q63413')
    assert.equal(linhas[0].item, '1625-0055-40')
    assert.equal(linhas[0].quantidade, 2)
    assert.equal(linhas[0].codigoFornecedor, '12.345-6; 78/90')
    assert.deepEqual(codigosCaixaDoPedido(linhas), ['123456', '78', '90'])
  })

  it('não parte código com hífen quando não há delimitador inequívoco', () => {
    assert.deepEqual(separarCodigosCaixa('IMP-100'), ['IMP100'])
    assert.equal(normalizarCodigoCaixa(' cx-0007 '), 'CX0007')
    assert.equal(normalizarCodigoCaixa('KM6QC-A'), 'KM6QCA')
    assert.equal(normalizarCodigoCaixa('KM6QC A'), 'KM6QCA')
    assert.equal(normalizarCodigoCaixa('km6qc-a'), 'KM6QCA')
    assert.equal(normalizarCodigoCaixa('0007'), '0007')
  })

  it('reconhece caixa do mesmo pedido, bloqueia a de outro e não segue associando', () => {
    const plano = planejarCaixasFisicas(
      'pedido-a',
      ['AAA', 'BBB', 'CCC'],
      [
        { codigo: 'AAA', pedidoId: 'pedido-a', numeroPedido: 'Q1' },
        { codigo: 'BBB', pedidoId: 'pedido-b', numeroPedido: 'Q2' },
      ],
    )
    assert.deepEqual(
      plano.map((item) => item.resultado),
      ['vinculada', 'conflito', 'interrompida'],
    )
    assert.equal(plano[1].detalhe, 'Q2')
  })

  it('separa o par Atlas de cinco caracteres e preserva a máscara final e os zeros', () => {
    assert.deepEqual(separarCodigosCaixa('UPP58-'), ['UPP58'])
    assert.deepEqual(separarCodigosCaixa('UWG30-UWG31'), ['UWG30', 'UWG31'])
    assert.deepEqual(separarCodigosCaixa('VJN98-VKB01'), ['VJN98', 'VKB01'])
    assert.deepEqual(separarCodigosCaixa('00123-00456'), ['00123', '00456'])
    assert.equal(lerCelulaCaixa('UWG30-UWG31-UWG32').erro?.length > 0, true)
    assert.deepEqual(lerCelulaCaixa('UWG30-UWG31-UWG32').codigos, [])
    assert.equal(lerCelulaCaixa('UWG30-UWG3').erro?.length > 0, true)
  })

  it('grava quantidade só quando a linha tem uma caixa e não soma o mesmo vínculo', () => {
    const uma = planejarComposicaoCaixas(
      [{ item: '1613950300', quantidade: 1, codigoFornecedor: 'UPP58-', skuId: 'sku-1' }],
      [{ id: 'item-1', skuId: 'sku-1', quantidade: 1 }],
    )
    assert.deepEqual(uma.vinculos, [{ codigo: 'UPP58', pedidoItemId: 'item-1', quantidade: 1 }])

    const duas = planejarComposicaoCaixas(
      [{ item: '1614760510', quantidade: 2, codigoFornecedor: 'UWG30-UWG31', skuId: 'sku-2' }],
      [{ id: 'item-2', skuId: 'sku-2', quantidade: 2 }],
    )
    assert.equal(duas.linhasQtdDesconhecida, 1)
    assert.deepEqual(
      duas.vinculos.map((v) => v.quantidade),
      [null, null],
    )

    const repetida = planejarComposicaoCaixas(
      [
        { item: 'A', quantidade: 1, codigoFornecedor: 'UPP58-', skuId: 'sku-1' },
        { item: 'B', quantidade: 3, codigoFornecedor: 'UPP58-', skuId: 'sku-3' },
        { item: 'A', quantidade: 4, codigoFornecedor: 'UPP58-', skuId: 'sku-1' },
      ],
      [
        { id: 'item-1', skuId: 'sku-1', quantidade: 1 },
        { id: 'item-3', skuId: 'sku-3', quantidade: 3 },
      ],
    )
    assert.equal(repetida.vinculos.length, 2)
    assert.equal(repetida.erros.length, 1)

    const compartilhada = caixasCompartilhadasEntreEmbarques([
      { numero: 'Q1', codigoFornecedor: 'UPP58-' },
      { numero: 'Q2', codigoFornecedor: 'UPP58-' },
    ])
    assert.equal(compartilhada.compartilhadas[0].codigo, 'UPP58')
  })
})
