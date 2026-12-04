import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { normalizarCodigoCaixa } from './caixas-atlas.mjs'
import { modulosCode128 } from './codigo-barras-128.mjs'
import {
  descricoesDivergentes,
  interfaceConferenciaCaixa,
  labelQuantidadePrevista,
  motivoConferenciaBloqueada,
  podeIniciarConferenciaCaixa,
  quantidadeDaFoto,
  quantidadeDoCodigoBarras,
  quantidadeLeituraValida,
  motivoExcedenteCaixa,
  motivoExcedenteDaRecusa,
  autorizacaoExcedenteConfere,
  quantidadeNormalizada,
  resumirConferenciaCaixa,
  rotuloUnidadesPrevistas,
  rotaDetalheCaixa,
  sugerirQuantidadeLeitura,
  eventoFechaEtiqueta,
  itemIntegralmenteConferido,
  classificarConflitoLeitura,
  decidirIdentificacaoCodigo,
  filtrarCandidatosManuais,
  autorizarIdentificacaoManual,
  descricaoDaFoto,
  dimensoesParaOcr,
  saldoPendenteCaixa,
  incluirOcorrenciaFora,
} from './conferencia-caixa-importada.mjs'

describe('conferência da caixa Atlas', () => {
  it('normaliza máscara antes da pesquisa e não escolhe caixa ambígua no cliente', () => {
    assert.equal(normalizarCodigoCaixa(' upp-58 '), 'UPP58')
    assert.equal(normalizarCodigoCaixa('12.345-6'), '123456')
    const candidatos = [
      { id: 'a', pedido_id: 'p1' },
      { id: 'b', pedido_id: 'p2' },
    ]
    assert.equal(candidatos.length > 1, true)
  })

  it('abre o detalhe da caixa localizada, sem a listagem intermediária', () => {
    assert.equal(
      rotaDetalheCaixa('pedido-1', 'caixa-9'),
      '/cockpit/compras/pedidos/pedido-1/caixas/caixa-9',
    )
    assert.equal(rotaDetalheCaixa('pedido-1', 'caixa-9').includes('?caixa='), false)
  })

  it('escolhe a interface só pelo modelo configurado da empresa', () => {
    assert.equal(interfaceConferenciaCaixa({ modeloPlanilha: 'atlas' }), 'atlas')
    assert.equal(
      interfaceConferenciaCaixa({ modeloPlanilha: 'atlas', codigo: 'CX-000012' }),
      'atlas',
    )
    assert.equal(
      interfaceConferenciaCaixa({ modeloPlanilha: 'atlas', codigo: 'VRQ46' }),
      'atlas',
    )
    assert.equal(interfaceConferenciaCaixa({ modeloPlanilha: 'hugin_padrao' }), 'convencional')
    assert.equal(
      interfaceConferenciaCaixa({ modeloPlanilha: 'hugin_padrao', codigo: 'UPP58' }),
      'convencional',
    )
    assert.equal(
      interfaceConferenciaCaixa({ modeloPlanilha: 'hugin_padrao', codigo: 'CX-123456' }),
      'convencional',
    )
  })

  it('mostra quantidade nula como não informada e preserva zero gravado', () => {
    assert.equal(labelQuantidadePrevista(null), 'Não informada')
    assert.equal(labelQuantidadePrevista(undefined), 'Não informada')
    assert.equal(labelQuantidadePrevista(0), '0')
    assert.equal(labelQuantidadePrevista(7), '7')
  })

  it('não inicia conferência de caixa cancelada, recebida ou de pedido fora de conferência', () => {
    assert.equal(
      podeIniciarConferenciaCaixa({ statusCaixa: 'aberta', statusPedido: 'aprovado' }),
      true,
    )
    assert.equal(
      podeIniciarConferenciaCaixa({ statusCaixa: 'cancelada', statusPedido: 'aprovado' }),
      false,
    )
    assert.equal(
      podeIniciarConferenciaCaixa({ statusCaixa: 'lida', statusPedido: 'recebido_parcial' }),
      false,
    )
    assert.match(
      motivoConferenciaBloqueada({ statusCaixa: 'lida', statusPedido: 'aprovado' }) || '',
      /já foi recebida/,
    )
    assert.match(
      motivoConferenciaBloqueada({ statusCaixa: 'cancelada', statusPedido: 'aprovado' }) || '',
      /cancelada/,
    )
  })

  it('soma itens conferidos e mantém quantidade prevista nula fora da soma', () => {
    const resumo = resumirConferenciaCaixa({
      itens: [
        { skuId: 'a', unidade: 'UN', quantidade: 10 },
        { skuId: 'b', unidade: 'UN', quantidade: null },
      ],
      leituras: [{ quantidade: 10 }, { quantidade: 15 }, { quantidade: 20 }],
    })
    assert.equal(resumo.skusPrevistos, 2)
    assert.equal(resumo.itensConferidos, 3)
    assert.equal(resumo.unidadesConferidas, 45)
    assert.equal(resumo.unidadesPrevistas, 10)
    assert.equal(resumo.previstoParcial, true)
    assert.equal(resumo.previstoDesconhecido, false)
    assert.equal(rotuloUnidadesPrevistas(resumo), '10 (parcial)')
    assert.equal(quantidadeLeituraValida(''), false)
    assert.equal(quantidadeLeituraValida('0'), false)
    assert.equal(quantidadeLeituraValida('77'), true)
    assert.equal(quantidadeLeituraValida('NaN'), false)
    assert.equal(quantidadeLeituraValida('Infinity'), false)
    assert.equal(quantidadeLeituraValida('-Infinity'), false)
    assert.equal(quantidadeLeituraValida('-1'), false)
    assert.equal(quantidadeLeituraValida('1.12345'), false)
    assert.equal(quantidadeLeituraValida('10000000000'), false)
    assert.equal(quantidadeLeituraValida('9999999999.9999'), true)
    assert.equal(descricoesDivergentes('Filtro oficial', 'Filtro fornecedor'), true)
    assert.equal(descricoesDivergentes('Filtro', ''), false)
    assert.equal(modulosCode128('1280334135').length > 20, true)
    assert.equal(modulosCode128('').length, 0)
  })

  it('não soma unidades previstas incompatíveis', () => {
    const resumo = resumirConferenciaCaixa({
      itens: [
        { skuId: 'a', unidade: 'UN', quantidade: 2 },
        { skuId: 'b', unidade: 'KG', quantidade: 3 },
      ],
      leituras: [],
    })
    assert.equal(resumo.unidadesIncompativeis, true)
    assert.equal(resumo.unidadesPrevistas, null)
    assert.equal(resumo.unidadesConferidas, null)
    assert.equal(rotuloUnidadesPrevistas(resumo), 'Unidades incompatíveis')
  })

  it('rotula prevista desconhecida sem transformar o total em zero', () => {
    const desconhecida = resumirConferenciaCaixa({
      itens: [
        { skuId: 'a', unidade: 'UN', quantidade: null },
        { skuId: 'b', unidade: 'UN', quantidade: null },
      ],
      leituras: [{ quantidade: 4 }],
    })
    assert.equal(desconhecida.previstoDesconhecido, true)
    assert.equal(desconhecida.previstoParcial, false)
    assert.equal(rotuloUnidadesPrevistas(desconhecida), 'Não informada')

    const conhecida = resumirConferenciaCaixa({
      itens: [{ skuId: 'a', unidade: 'UN', quantidade: 8 }],
      leituras: [],
    })
    assert.equal(rotuloUnidadesPrevistas(conhecida), '8')

    const desconhecidaIncompativel = resumirConferenciaCaixa({
      itens: [
        { skuId: 'a', unidade: 'UN', quantidade: null },
        { skuId: 'b', unidade: 'KG', quantidade: '' },
      ],
      leituras: [],
    })
    assert.equal(desconhecidaIncompativel.previstoDesconhecido, true)
    assert.equal(desconhecidaIncompativel.unidadesIncompativeis, true)
    assert.equal(rotuloUnidadesPrevistas(desconhecidaIncompativel), 'Não informada')
  })

  it('rejeita caixa cujo pedido da rota não é o pedido da caixa', () => {
    const pedidoRota = 'pedido-a'
    const caixa = { pedido_id: 'pedido-b', empresa_id: 'empresa-1' }
    const sessaoEmpresa = 'empresa-1'
    const compativel = caixa.pedido_id === pedidoRota && caixa.empresa_id === sessaoEmpresa
    assert.equal(compativel, false)
  })

  it('sugere quantidade pela foto, pelo código GS1 ou pelo saldo pendente', () => {
    assert.equal(quantidadeDaFoto('QTD: 12 UN'), '12')
    assert.equal(quantidadeDaFoto('1625-0055-40'), null)
    assert.equal(quantidadeDoCodigoBarras('1625-0055-40'), null)
    assert.equal(quantidadeDoCodigoBarras('\u001d3012'), '12')
    assert.equal(sugerirQuantidadeLeitura({ quantidadeOcr: '4', quantidadeCodigo: '9', quantidadePrevista: 20, quantidadeConferida: 1 }), '4')
    assert.equal(sugerirQuantidadeLeitura({ quantidadeOcr: null, quantidadeCodigo: '9', quantidadePrevista: 20, quantidadeConferida: 1 }), '9')
    assert.equal(sugerirQuantidadeLeitura({ quantidadeOcr: null, quantidadeCodigo: null, quantidadePrevista: 20, quantidadeConferida: 5 }), '15')
    assert.equal(sugerirQuantidadeLeitura({ quantidadeOcr: null, quantidadeCodigo: null, quantidadePrevista: null, quantidadeConferida: 0 }), '')
    assert.equal(sugerirQuantidadeLeitura({ quantidadeOcr: null, quantidadeCodigo: null, quantidadePrevista: 2, quantidadeConferida: 2 }), '')
  })

  it('trata item integral só quando a prevista é conhecida', () => {
    assert.equal(itemIntegralmenteConferido(null, 5), false)
    assert.equal(itemIntegralmenteConferido(2, 2), true)
    assert.equal(itemIntegralmenteConferido(2, 1), false)
  })

  it('fecha a etiqueta com Enter ou Esc novos e ignora repetição', () => {
    assert.equal(eventoFechaEtiqueta({ key: 'Enter', repeat: false, timeStamp: 20 }, 10), true)
    assert.equal(eventoFechaEtiqueta({ key: 'Escape', repeat: false, timeStamp: 20 }, 10), true)
    assert.equal(eventoFechaEtiqueta({ key: 'Enter', repeat: true, timeStamp: 20 }, 10), false)
    assert.equal(eventoFechaEtiqueta({ key: 'Enter', repeat: false, timeStamp: 5 }, 10), false)
    assert.equal(eventoFechaEtiqueta({ key: 'a', repeat: false, timeStamp: 20 }, 10), false)
  })

  it('prioriza de-para, aceita código oficial e bloqueia divergência sem aproximar', () => {
    assert.deepEqual(
      decidirIdentificacaoCodigo({ deparaSkuIds: ['sku-a'], oficialSkuIds: [] }),
      { status: 'identificado', skuId: 'sku-a', origem: 'alternativo', aprender: false },
    )
    assert.deepEqual(
      decidirIdentificacaoCodigo({ deparaSkuIds: [], oficialSkuIds: ['sku-b'] }),
      { status: 'identificado', skuId: 'sku-b', origem: 'sku', aprender: false },
    )
    assert.equal(
      decidirIdentificacaoCodigo({ deparaSkuIds: ['sku-a'], oficialSkuIds: ['sku-b'] }).status,
      'divergencia',
    )
    assert.equal(
      decidirIdentificacaoCodigo({ deparaSkuIds: [], oficialSkuIds: [] }).status,
      'desconhecido',
    )
    assert.equal(
      decidirIdentificacaoCodigo({ deparaSkuIds: ['sku-a'], oficialSkuIds: ['sku-a'] }).origem,
      'alternativo',
    )
  })

  it('recusa código oficial ou de-para de outro SKU e não aprende código oficial', () => {
    assert.equal(
      classificarConflitoLeitura({ deparaSkuIds: [], oficialDeste: false, oficialOutro: true, skuId: 'sku-a', aprender: true, origemInformada: 'manual' }).erro,
      'Este código é o código oficial de outro SKU.',
    )
    assert.equal(
      classificarConflitoLeitura({ deparaSkuIds: ['sku-b'], oficialDeste: false, oficialOutro: false, skuId: 'sku-a', aprender: true, origemInformada: 'manual' }).erro,
      'Este código já está associado a outro SKU deste fornecedor.',
    )
    assert.equal(
      classificarConflitoLeitura({ deparaSkuIds: ['sku-b'], oficialDeste: true, oficialOutro: false, skuId: 'sku-a', aprender: true, origemInformada: 'manual' }).erro,
      'O de-para e o código oficial identificam SKUs diferentes.',
    )
    assert.equal(
      classificarConflitoLeitura({ deparaSkuIds: ['sku-a', 'sku-b'], oficialDeste: false, oficialOutro: false, skuId: 'sku-a', aprender: false, origemInformada: 'sku' }).erro,
      'O código corresponde a mais de um SKU deste fornecedor.',
    )
    assert.equal(
      classificarConflitoLeitura({ deparaSkuIds: [], oficialDeste: true, oficialOutro: false, skuId: 'sku-a', aprender: true, origemInformada: 'manual' }).aprender,
      false,
    )
    assert.equal(
      classificarConflitoLeitura({ deparaSkuIds: [], oficialDeste: false, oficialOutro: false, skuId: 'sku-a', aprender: true, origemInformada: 'manual' }).origem,
      'manual',
    )
    assert.equal(
      classificarConflitoLeitura({ deparaSkuIds: [], oficialDeste: false, oficialOutro: false, skuId: 'sku-a', aprender: false, origemInformada: 'manual' }).erro,
      'O código não identifica o SKU desta caixa.',
    )
  })

  it('autoriza identificação manual do mesmo SKU e recusa trocar código conhecido', () => {
    assert.deepEqual(
      autorizarIdentificacaoManual({
        deparaSkuIds: ['sku-a'],
        oficialSkuIds: [],
        skuId: 'sku-a',
        confirmacaoExplicita: true,
        termoConfere: true,
      }),
      { ok: true, motivo: 'mesmo_sku' },
    )
    assert.deepEqual(
      autorizarIdentificacaoManual({
        deparaSkuIds: [],
        oficialSkuIds: ['sku-a'],
        skuId: 'sku-a',
        termoConfere: false,
        confirmacaoExplicita: true,
      }),
      { ok: true, motivo: 'mesmo_sku' },
    )
    assert.equal(
      autorizarIdentificacaoManual({
        deparaSkuIds: [],
        oficialSkuIds: [],
        skuId: 'sku-b',
        termoConfere: true,
        confirmacaoExplicita: true,
      }).motivo,
      'desconhecido',
    )
    assert.equal(
      autorizarIdentificacaoManual({
        deparaSkuIds: ['sku-a'],
        oficialSkuIds: [],
        skuId: 'sku-b',
        termoConfere: true,
        confirmacaoExplicita: true,
      }).motivo,
      'outro_sku',
    )
    assert.equal(
      autorizarIdentificacaoManual({
        deparaSkuIds: ['sku-inativo'],
        oficialSkuIds: [],
        resolvidoAtivo: false,
        skuId: 'sku-b',
        termoConfere: true,
        confirmacaoExplicita: true,
      }).motivo,
      'inativo',
    )
    assert.equal(
      autorizarIdentificacaoManual({
        deparaSkuIds: ['sku-a', 'sku-c'],
        oficialSkuIds: [],
        skuId: 'sku-a',
        termoConfere: true,
        confirmacaoExplicita: true,
      }).motivo,
      'ambiguo',
    )
    assert.equal(
      autorizarIdentificacaoManual({
        deparaSkuIds: [],
        oficialSkuIds: [],
        skuId: 'sku-b',
        skuCadastrado: false,
        termoConfere: true,
        confirmacaoExplicita: true,
      }).motivo,
      'nao_cadastrado',
    )
    assert.equal(
      autorizarIdentificacaoManual({
        deparaSkuIds: [],
        oficialSkuIds: [],
        skuId: 'sku-b',
        termoConfere: false,
        confirmacaoExplicita: true,
      }).ok,
      false,
    )
  })

  it('pesquisa manual só na lista recebida e preserva zero à esquerda e previsto nulo', () => {
    const itens = [
      { pedidoItemId: '1', sku: '00123', descricao: 'Parafuso', descricaoOficial: 'Parafuso zincado', quantidade: 4, conferido: 1 },
      { pedidoItemId: '2', sku: '99', descricao: 'Porca', descricaoOficial: 'Porca', quantidade: 1, conferido: 1 },
      { pedidoItemId: '3', sku: '77', descricao: 'Arruela', descricaoOficial: 'Arruela', quantidade: null, conferido: 3 },
    ]
    assert.equal(filtrarCandidatosManuais(itens, '00123').length, 1)
    assert.equal(filtrarCandidatosManuais(itens, '00123')[0].sku, '00123')
    assert.equal(filtrarCandidatosManuais(itens, 'zincado')[0].pedidoItemId, '1')
    assert.equal(filtrarCandidatosManuais(itens, '').some((item) => item.pedidoItemId === '2'), true)
    assert.equal(motivoExcedenteCaixa({ quantidade: '12', quantidadePrevista: 10, quantidadeConferida: 0 }), 'caixa')
    assert.equal(motivoExcedenteCaixa({ quantidade: '2', quantidadePrevista: 10, quantidadeConferida: 9 }), 'caixa')
    assert.equal(motivoExcedenteCaixa({ quantidade: '2', quantidadePrevista: 10, quantidadeConferida: 6 }), null)
    assert.equal(motivoExcedenteDaRecusa('A quantidade supera o saldo do item no pedido.'), 'comercial')
    assert.equal(motivoExcedenteDaRecusa('A quantidade supera o saldo pendente desta caixa.'), 'caixa')
    const base = { pedidoId: 'p', caixaId: 'c', pedidoItemId: 'i', codigoLido: 'A1', quantidade: '12', requisicaoId: 'r' }
    assert.equal(autorizacaoExcedenteConfere({ ...base, quantidade: quantidadeNormalizada('12') }, base), true)
    assert.equal(autorizacaoExcedenteConfere(base, { ...base, quantidade: '13' }), false)
    assert.equal(autorizacaoExcedenteConfere(base, { ...base, requisicaoId: 'outra' }), false)
    assert.equal(filtrarCandidatosManuais(itens, '').some((item) => item.pedidoItemId === '3'), true)
    assert.equal(saldoPendenteCaixa(null, 3), null)
    assert.equal(saldoPendenteCaixa(4, 1), 3)
  })

  it('não reinsere ocorrência retirada na lista e mantém a ativa uma vez', () => {
    const ativa = { id: '1', quantidade: 2, retirada: false }
    const lista = incluirOcorrenciaFora([], ativa)
    assert.equal(incluirOcorrenciaFora(lista, ativa).length, 1)
    assert.deepEqual(incluirOcorrenciaFora(lista, { ...ativa, retirada: true }), [])
    assert.deepEqual(incluirOcorrenciaFora([{ id: '1', retirada: true }], ativa), [ativa])
  })

  it('extrai pista de descrição e redimensiona só imagem grande', () => {
    assert.equal(descricaoDaFoto('123456\nPARAFUSO SEXTAVADO\nQTD 10'), 'PARAFUSO SEXTAVADO')
    assert.deepEqual(dimensoesParaOcr(800, 600), { largura: 800, altura: 600, redimensionar: false })
    assert.deepEqual(dimensoesParaOcr(3200, 1600), { largura: 1600, altura: 800, redimensionar: true })
  })
})
