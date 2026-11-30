import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  agruparLinhasPedido,
  filtrarEmbarquesAtlasJaImportados,
  parsePedidoAtlasLinhas,
  parsePedidoCsv,
} from './planilha-pedido.mjs'

describe('parsePedidoCsv', () => {
  it('lê duas linhas do mesmo pedido', () => {
    const csv = `numero,fornecedor,previsao,tipo,item,quantidade,unidade,preco
PO-1,ACME,2026-10-01,produtivo,NB-01,2,UN,3500
PO-1,ACME,2026-10-01,produtivo,MOU-1,2,UN,80`
    const { linhas, erros } = parsePedidoCsv(csv)
    assert.equal(erros.length, 0)
    assert.equal(linhas.length, 2)
    assert.equal(linhas[0].preco, 3500)
    assert.equal(linhas[1].item, 'MOU-1')
  })

  it('guarda o código do fornecedor quando a coluna existe', () => {
    const csv = `numero,fornecedor,item,quantidade,codigo_fornecedor
PO-3,ACME,1625-0055-40,1,IMP-100
PO-3,ACME,1625-0055-41,2,IMP-100`
    const { linhas, erros } = parsePedidoCsv(csv)
    assert.equal(erros.length, 0)
    assert.equal(linhas[0].codigoFornecedor, 'IMP-100')
    assert.equal(linhas[1].codigoFornecedor, 'IMP-100')
  })

  it('rejeita tipo desconhecido', () => {
    const csv = `numero,fornecedor,tipo,item,quantidade
PO-2,ACME,aluguel,X,1`
    const { linhas, erros } = parsePedidoCsv(csv)
    assert.equal(linhas.length, 0)
    assert.equal(erros.length, 1)
  })
})

function linhaAtlas(parcial) {
  return {
    Plant: 'BR01',
    'External Shipment ID': 'Q63413',
    Caixa: 'CX1',
    '0MATERIAL': '1625-0055-40',
    '0MATERIAL___T': 'Parafuso',
    DeliveryQty: '4',
    '0STRGE_BIN': 'BIN-A',
    '0STOR_LOC': 'SL1',
    ...parcial,
  }
}

describe('parsePedidoAtlasLinhas', () => {
  it('agrupa pelo External Shipment ID e mantém o mesmo material em linhas separadas', () => {
    const { linhas, erros } = parsePedidoAtlasLinhas([
      linhaAtlas({}),
      linhaAtlas({ Caixa: 'CX2', '0MATERIAL': '1625-0055-40', '0MATERIAL___T': 'Parafuso', DeliveryQty: '1' }),
      linhaAtlas({ 'External Shipment ID': 'Q61937', '0MATERIAL': '1625-0055-41', '0MATERIAL___T': 'Porca', DeliveryQty: '2' }),
    ])
    assert.equal(erros.length, 0)
    const grupos = agruparLinhasPedido(linhas)
    assert.equal(grupos.size, 2)
    assert.equal(grupos.get('Q63413').length, 2)
    assert.deepEqual(
      grupos.get('Q63413').map((linha) => linha.item),
      ['1625-0055-40', '1625-0055-40'],
    )
    assert.equal(grupos.get('Q61937')[0].item, '1625-0055-41')
  })

  it('mantém a vírgula da descrição na mesma linha', () => {
    const { linhas, erros } = parsePedidoAtlasLinhas([
      linhaAtlas({
        '0MATERIAL___T': 'HOSE M26X1,5 X 1000 X M26X1,5',
        DeliveryQty: '3',
      }),
      linhaAtlas({
        'External Shipment ID': 'Q61937',
        '0MATERIAL': 'VALV-1',
        '0MATERIAL___T': 'SAFETY VALVE 11,5 BAR',
        DeliveryQty: '1',
      }),
    ])
    assert.equal(erros.length, 0)
    assert.equal(linhas.length, 2)
    assert.equal(linhas[0].unidade, '')
    assert.equal(linhas[0].descricao, 'HOSE M26X1,5 X 1000 X M26X1,5')
    assert.equal(linhas[0].quantidade, 3)
    assert.equal(linhas[0].item, '1625-0055-40')
    assert.equal(linhas[1].descricao, 'SAFETY VALVE 11,5 BAR')
    assert.equal(linhas[1].quantidade, 1)
  })

  it('ignora rodapé e linha sem External Shipment ID', () => {
    const { linhas, erros } = parsePedidoAtlasLinhas([
      linhaAtlas({}),
      linhaAtlas({ Plant: 'Total', 'External Shipment ID': '', '0MATERIAL': '', '0MATERIAL___T': '', DeliveryQty: '' }),
      linhaAtlas({
        Plant: '',
        'External Shipment ID': '',
        '0MATERIAL': '',
        '0MATERIAL___T': 'Filtros aplicados: Q63413, Q61937, Q62486',
        DeliveryQty: '',
      }),
    ])
    assert.equal(erros.length, 0)
    assert.equal(linhas.length, 1)
    assert.equal(linhas[0].numero, 'Q63413')
  })

  it('aceita planilha sem a coluna Delivery Number', () => {
    const { linhas, erros } = parsePedidoAtlasLinhas([linhaAtlas({})])
    assert.equal(erros.length, 0)
    assert.equal(linhas.length, 1)
    assert.equal(linhas[0].numero, 'Q63413')
    assert.equal(Object.hasOwn(linhas[0], 'deliveryNumber'), false)
  })

  it('rejeita embarque sem material ou quantidade', () => {
    const { linhas, erros } = parsePedidoAtlasLinhas([
      linhaAtlas({ '0MATERIAL': '', DeliveryQty: '2' }),
      linhaAtlas({ 'External Shipment ID': 'Q61937', DeliveryQty: '0' }),
    ])
    assert.equal(linhas.length, 0)
    assert.equal(erros.length, 2)
    assert.match(erros[0], /Q63413/)
    assert.match(erros[0], /material/)
    assert.match(erros[1], /Q61937/)
  })

  it('trata External Shipment ID já importado como aviso e segue com os embarques novos', () => {
    const { linhas } = parsePedidoAtlasLinhas([
      linhaAtlas({ 'External Shipment ID': 'Q63413' }),
      linhaAtlas({ 'External Shipment ID': 'Q61937', '0MATERIAL': '1625-0055-41' }),
      linhaAtlas({ 'External Shipment ID': 'Q63413', Caixa: 'CX9', DeliveryQty: '1' }),
    ])
    const filtrado = filtrarEmbarquesAtlasJaImportados(linhas, ['Q63413'])
    assert.equal('error' in filtrado, false)
    assert.equal(filtrado.linhas.length, 1)
    assert.equal(filtrado.linhas[0].numero, 'Q61937')
    assert.deepEqual(filtrado.ignorados, ['Q63413'])

    const todos = filtrarEmbarquesAtlasJaImportados(linhas, ['Q63413', 'Q61937'])
    assert.equal(todos.linhas.length, 0)
    assert.deepEqual(todos.ignorados, ['Q63413', 'Q61937'])
  })
})
