import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { agruparConsulta, montarAlocacao, type EventoConsulta } from './consulta-recebimento.ts'

const evento = (itens: EventoConsulta['itens']): EventoConsulta => ({
  recebimentoId: 'rec-1',
  efetivadoEm: '2026-12-15T12:00:00.000Z',
  usuarioNome: 'Ana',
  itens,
})

describe('consulta de recebimento', () => {
  it('divide o mesmo item pelas leituras físicas sem repetir a quantidade comercial', () => {
    const alocacao = montarAlocacao({
      caixas: [
        { id: 'c1', codigo: 'CX-1' },
        { id: 'c2', codigo: 'CX-2' },
      ],
      quantidadeEvento: 10,
      leiturasIndisponiveis: false,
      leituras: [
        { id: 'l1', caixaId: 'c1', caixaCodigo: 'CX-1', caixaStatus: 'lida', quantidade: 4 },
        { id: 'l2', caixaId: 'c2', caixaCodigo: 'CX-2', caixaStatus: 'aberta', quantidade: 6 },
      ],
    })
    const grupos = agruparConsulta([
      evento([
        {
          recebimentoItemId: 'item-1',
          pedidoItemId: 'ped-1',
          skuCodigo: 'SKU-1',
          descricao: 'Parafuso',
          unidade: 'UN',
          quantidadeEvento: 10,
          destinos: [],
          alocacao,
        },
      ]),
    ])
    assert.equal(alocacao.tipo, 'por_leitura')
    assert.deepEqual(
      grupos.map((grupo) => [grupo.titulo, grupo.linhas.map((linha) => linha.quantidade)]),
      [
        ['CX-1', [4]],
        ['CX-2', [6]],
      ],
    )
    assert.equal(
      grupos.reduce((total, grupo) => total + grupo.linhas.reduce((soma, linha) => soma + Number(linha.quantidade), 0), 0),
      10,
    )
  })

  it('não replica a quantidade quando há várias caixas e nenhuma leitura', () => {
    const alocacao = montarAlocacao({
      caixas: [
        { id: 'c1', codigo: 'CX-1' },
        { id: 'c2', codigo: 'CX-2' },
      ],
      quantidadeEvento: 10,
      leituras: [],
      leiturasIndisponiveis: false,
    })
    const grupos = agruparConsulta([
      evento([
        {
          recebimentoItemId: 'item-1',
          pedidoItemId: 'ped-1',
          skuCodigo: 'SKU-1',
          descricao: 'Parafuso',
          unidade: 'UN',
          quantidadeEvento: 10,
          destinos: [],
          alocacao,
        },
      ]),
    ])
    assert.equal(grupos.length, 1)
    assert.equal(grupos[0]?.linhas.length, 1)
    assert.equal(grupos[0]?.linhas[0]?.quantidadeNaoAtribuida, true)
    assert.match(grupos[0]?.linhas[0]?.aviso || '', /CX-1/)
    assert.match(grupos[0]?.linhas[0]?.aviso || '', /CX-2/)
  })

  it('separa recebimento sem caixa de informação indisponível', () => {
    const grupos = agruparConsulta([
      evento([
        {
          recebimentoItemId: 'sem',
          pedidoItemId: 'ped-1',
          skuCodigo: 'SKU-A',
          descricao: 'A',
          unidade: 'UN',
          quantidadeEvento: 2,
          destinos: [],
          alocacao: montarAlocacao({
            caixas: [],
            quantidadeEvento: 2,
            leituras: [],
            leiturasIndisponiveis: false,
          }),
        },
        {
          recebimentoItemId: 'ind',
          pedidoItemId: 'ped-2',
          skuCodigo: 'SKU-B',
          descricao: 'B',
          unidade: 'UN',
          quantidadeEvento: 3,
          destinos: [],
          alocacao: montarAlocacao({
            caixas: null,
            quantidadeEvento: 3,
            leituras: [],
            leiturasIndisponiveis: false,
          }),
        },
      ]),
    ])
    assert.deepEqual(
      grupos.map((grupo) => grupo.titulo),
      ['Sem caixa', 'Informação de caixa indisponível'],
    )
  })

  it('mantém o mesmo SKU em caixas diferentes como linhas distintas', () => {
    const grupos = agruparConsulta([
      evento([
        {
          recebimentoItemId: 'a',
          pedidoItemId: 'p1',
          skuCodigo: 'SKU-1',
          descricao: 'Igual',
          unidade: 'UN',
          quantidadeEvento: 1,
          destinos: [],
          alocacao: montarAlocacao({
            caixas: [{ id: 'c1', codigo: 'CX-1' }],
            quantidadeEvento: 1,
            leiturasIndisponiveis: false,
            leituras: [{ id: 'l1', caixaId: 'c1', caixaCodigo: 'CX-1', caixaStatus: 'lida', quantidade: 1 }],
          }),
        },
        {
          recebimentoItemId: 'b',
          pedidoItemId: 'p2',
          skuCodigo: 'SKU-1',
          descricao: 'Igual',
          unidade: 'UN',
          quantidadeEvento: 2,
          destinos: [],
          alocacao: montarAlocacao({
            caixas: [{ id: 'c2', codigo: 'CX-2' }],
            quantidadeEvento: 2,
            leiturasIndisponiveis: false,
            leituras: [{ id: 'l2', caixaId: 'c2', caixaCodigo: 'CX-2', caixaStatus: 'lida', quantidade: 2 }],
          }),
        },
      ]),
    ])
    const linhas = grupos.flatMap((grupo) => grupo.linhas.map((linha) => [grupo.titulo, linha.skuCodigo, linha.quantidade]))
    assert.deepEqual(linhas, [
      ['CX-1', 'SKU-1', 1],
      ['CX-2', 'SKU-1', 2],
    ])
  })
})
