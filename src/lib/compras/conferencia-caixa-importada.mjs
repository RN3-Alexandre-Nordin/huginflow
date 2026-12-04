/** Navegação e apresentação da conferência de caixa importada. Não grava leitura nem estoque. */

import { normalizarCodigoEtiqueta } from './codigo-etiqueta.mjs'

/**
 * Item esgotado só quando a quantidade prevista da caixa é conhecida.
 * NULL não vira zero.
 */
export function itemIntegralmenteConferido(quantidadePrevista, quantidadeConferida) {
  if (quantidadePrevista == null || quantidadePrevista === '') return false
  const prevista = Number(quantidadePrevista)
  const conferida = Number(quantidadeConferida || 0)
  if (!Number.isFinite(prevista) || !Number.isFinite(conferida)) return false
  return conferida >= prevista
}

/** Fecha a etiqueta no Enter ou Esc novo. Ignora repetição e a tecla que já estava abaixada. */
export function eventoFechaEtiqueta(evento, abertoEm) {
  if (!evento || evento.repeat) return false
  if (evento.key !== 'Enter' && evento.key !== 'Escape') return false
  if (typeof evento.timeStamp === 'number' && typeof abertoEm === 'number' && evento.timeStamp < abertoEm) return false
  return true
}

const STATUS_CAIXA = {
  aberta: 'Aberta',
  lida: 'Recebida',
  cancelada: 'Cancelada',
}

/**
 * A interface segue só `com_config.planilha_pedido_modelo` da empresa autenticada.
 * O formato do código da caixa não escolhe o modelo.
 */
export function interfaceConferenciaCaixa({ modeloPlanilha }) {
  if (modeloPlanilha === 'atlas') return 'atlas'
  return 'convencional'
}

export function rotaDetalheCaixa(pedidoId, caixaId) {
  return `/cockpit/compras/pedidos/${pedidoId}/caixas/${caixaId}`
}

export function labelStatusCaixa(status) {
  return STATUS_CAIXA[status] || status || '—'
}

/** NULL permanece desconhecido. Zero só aparece quando a quantidade gravada é zero. */
export function labelQuantidadePrevista(quantidade) {
  if (quantidade == null || quantidade === '') return 'Não informada'
  const numero = Number(quantidade)
  if (!Number.isFinite(numero)) return 'Não informada'
  return String(numero)
}

/**
 * Consulta é leitura. Iniciar conferência exige caixa aberta e pedido ainda recebível.
 * Caixa lida ou cancelada não abre nova conferência.
 */
export function podeIniciarConferenciaCaixa({ statusCaixa, statusPedido }) {
  if (statusCaixa !== 'aberta') return false
  return statusPedido === 'aprovado' || statusPedido === 'recebido_parcial'
}

/** As duas descrições precisam existir e diferir, ignorando maiúsculas e espaços nas pontas. */
export function descricoesDivergentes(oficial, fornecedor) {
  const a = String(oficial ?? '').trim().toLowerCase()
  const b = String(fornecedor ?? '').trim().toLowerCase()
  if (!a || !b) return false
  return a !== b
}

/** Quantidade da foto só quando o texto traz um marcador explícito. */
export function quantidadeDaFoto(texto) {
  const achado = String(texto || '').match(/\b(?:QTD|QTY|QTDE|QUANTIDADE)\s*[:.]?\s*(\d+(?:[.,]\d+)?)/i)
  return achado ? achado[1] : null
}

/** Quantidade do código só com AI GS1 30 ou 37. Código comum não tem quantidade. */
export function quantidadeDoCodigoBarras(codigo) {
  const texto = String(codigo ?? '')
  if (!texto.includes('\u001d') && !texto.startsWith(']')) return null
  const achado = texto.match(/(?:^|\u001d)(?:30|37)(\d{1,8})(?:\u001d|$)/)
  return achado ? achado[1] : null
}

function quantidadeConfiavel(valor) {
  return quantidadeLeituraValida(valor) ? String(valor).trim().replace('.', ',') : ''
}

/**
 * OCR, depois código de barras, depois saldo pendente.
 * Previsto desconhecido ou saldo esgotado deixa o campo vazio.
 */
export function sugerirQuantidadeLeitura({
  quantidadeOcr,
  quantidadeCodigo,
  quantidadePrevista,
  quantidadeConferida,
}) {
  const ocr = quantidadeConfiavel(quantidadeOcr)
  if (ocr) return ocr
  const codigo = quantidadeConfiavel(quantidadeCodigo)
  if (codigo) return codigo
  if (quantidadePrevista == null || quantidadePrevista === '') return ''
  const prevista = Number(quantidadePrevista)
  const conferida = Number(quantidadeConferida || 0)
  if (!Number.isFinite(prevista) || !Number.isFinite(conferida)) return ''
  const saldo = Math.round((prevista - conferida) * 10000) / 10000
  if (!(saldo > 0)) return ''
  return String(saldo).replace('.', ',')
}

export const AVISO_EXCEDENTE_CAIXA = 'A quantidade encontrada ultrapassa a quantidade prevista da caixa. Deseja registrar integralmente a quantidade física? O recebimento será definido no fechamento.'
export const AVISO_EXCEDENTE_COMERCIAL = 'A quantidade encontrada ultrapassa o saldo comercial do item. Deseja registrar integralmente a quantidade física? O recebimento será definido no fechamento.'

/** Limite da caixa. Saldo comercial só o backend conhece nesta leitura. */
export function motivoExcedenteCaixa({ quantidade, quantidadePrevista, quantidadeConferida }) {
  if (!quantidadeLeituraValida(quantidade)) return null
  if (quantidadePrevista == null || quantidadePrevista === '') return null
  const pedida = Number(String(quantidade).trim().replace(',', '.'))
  const prevista = Number(quantidadePrevista)
  const conferida = Number(quantidadeConferida || 0)
  if (!Number.isFinite(prevista) || !Number.isFinite(conferida)) return null
  const saldo = Math.round((prevista - conferida) * 10000) / 10000
  return pedida > saldo ? 'caixa' : null
}

export function motivoExcedenteDaRecusa(mensagem) {
  const texto = String(mensagem || '')
  if (texto.includes('saldo pendente desta caixa')) return 'caixa'
  if (texto.includes('saldo do item no pedido')) return 'comercial'
  return null
}

export function quantidadeNormalizada(valor) {
  return String(valor ?? '').trim().replace(',', '.')
}

/** A autorização vale só para esta leitura. Qualquer campo diferente a invalida. */
export function autorizacaoExcedenteConfere(autorizacao, atual) {
  if (!autorizacao || !atual) return false
  return autorizacao.pedidoId === atual.pedidoId
    && autorizacao.caixaId === atual.caixaId
    && autorizacao.pedidoItemId === atual.pedidoItemId
    && autorizacao.codigoLido === atual.codigoLido
    && autorizacao.quantidade === quantidadeNormalizada(atual.quantidade)
    && autorizacao.requisicaoId === atual.requisicaoId
}

/** Quantidade informada pelo operador. Não assume 1. Precisão de quatro casas. */
export function quantidadeLeituraValida(valor) {
  const texto = String(valor ?? '').trim().replace(',', '.')
  if (!texto || !/^\d+(\.\d+)?$/.test(texto)) return false
  const numero = Number(texto)
  if (!(numero > 0) || !Number.isFinite(numero)) return false
  if (numero >= 10000000000) return false
  return Math.abs(numero - Math.round(numero * 10000) / 10000) < 1e-9
}

/** Repetir o registro de uma ocorrência já retirada não a devolve à lista. */
export function incluirOcorrenciaFora(lista, ocorrencia) {
  const base = Array.isArray(lista) ? lista : []
  if (!ocorrencia?.id) return base
  const semEsta = base.filter((item) => item.id !== ocorrencia.id)
  if (ocorrencia.retirada) return semEsta
  return [...semEsta, ocorrencia]
}

/**
 * SKUs distintos e somas. Quantidade nula não entra na soma e torna o previsto parcial.
 * Unidades diferentes não são somadas.
 */
export function resumirConferenciaCaixa({ itens, leituras }) {
  const lista = itens || []
  const lidas = leituras || []
  const skus = new Set(lista.map((item) => item.skuId || item.sku).filter(Boolean))
  const unidades = new Set(lista.map((item) => item.unidade).filter(Boolean))
  const conhecidas = lista.filter((item) => item.quantidade != null && item.quantidade !== '')
  const incompativeis = unidades.size > 1
  const soma = (rows, campo) => rows.reduce((total, row) => total + Number(row[campo] || 0), 0)
  return {
    skusPrevistos: skus.size,
    unidadesPrevistas: incompativeis ? null : soma(conhecidas, 'quantidade'),
    unidadesIncompativeis: incompativeis,
    previstoParcial: conhecidas.length > 0 && conhecidas.length !== lista.length,
    previstoDesconhecido: lista.length > 0 && conhecidas.length === 0,
    itensConferidos: lidas.length,
    unidadesConferidas: incompativeis ? null : soma(lidas, 'quantidade'),
  }
}

/** Rótulo do total previsto. Quantidade desconhecida não vira zero. */
export function rotuloUnidadesPrevistas(resumo) {
  if (resumo?.previstoDesconhecido) return 'Não informada'
  if (!resumo || resumo.unidadesIncompativeis) return 'Unidades incompatíveis'
  const total = resumo.unidadesPrevistas ?? 0
  return `${total}${resumo.previstoParcial ? ' (parcial)' : ''}`
}

/**
 * De-para ativo do fornecedor, depois código oficial exato.
 * SKUs diferentes bloqueiam a identificação automática. Sem aproximação.
 */
export function decidirIdentificacaoCodigo({ deparaSkuIds, oficialSkuIds }) {
  const depara = [...new Set((deparaSkuIds || []).filter(Boolean))]
  const oficial = [...new Set((oficialSkuIds || []).filter(Boolean))]
  if (depara.length > 1) {
    return { status: 'ambiguo', mensagem: 'O código corresponde a mais de um SKU deste fornecedor.' }
  }
  if (oficial.length > 1) {
    return { status: 'ambiguo', mensagem: 'O código corresponde a mais de um SKU oficial.' }
  }
  if (depara.length === 1 && oficial.length === 1 && depara[0] !== oficial[0]) {
    return {
      status: 'divergencia',
      mensagem: 'O de-para e o código oficial identificam SKUs diferentes. A identificação automática foi bloqueada.',
    }
  }
  if (depara.length === 1) {
    return { status: 'identificado', skuId: depara[0], origem: 'alternativo', aprender: false }
  }
  if (oficial.length === 1) {
    return { status: 'identificado', skuId: oficial[0], origem: 'sku', aprender: false }
  }
  return { status: 'desconhecido' }
}

/**
 * Mesmas recusas de com_confirmar_leitura_caixa_importada.
 * Código oficial de outro SKU, de-para de outro SKU, conflito entre os dois e ambiguidade
 * bloqueiam antes do aprendizado. Código oficial do SKU escolhido não cria de-para.
 */
export function classificarConflitoLeitura({ deparaSkuIds, oficialDeste, oficialOutro, skuId, aprender, origemInformada }) {
  const depara = [...new Set((deparaSkuIds || []).filter(Boolean))]
  if (depara.length > 1) return { erro: 'O código corresponde a mais de um SKU deste fornecedor.' }
  if (oficialDeste && oficialOutro) return { erro: 'O código corresponde a mais de um SKU oficial.' }
  if (depara.length === 1 && depara[0] !== skuId && oficialDeste) {
    return { erro: 'O de-para e o código oficial identificam SKUs diferentes.' }
  }
  if (depara.length === 1 && depara[0] !== skuId) {
    return { erro: 'Este código já está associado a outro SKU deste fornecedor.' }
  }
  if (depara.length === 1 && depara[0] === skuId && oficialOutro) {
    return { erro: 'O de-para e o código oficial identificam SKUs diferentes.' }
  }
  if (oficialOutro && !oficialDeste) return { erro: 'Este código é o código oficial de outro SKU.' }
  if (depara.length === 1 && depara[0] === skuId) return { origem: 'alternativo', aprender: false }
  if (oficialDeste && !oficialOutro) return { origem: 'sku', aprender: false }
  if (aprender && origemInformada === 'manual') return { origem: 'manual', aprender: true }
  if (aprender) return { origem: 'ocr', aprender: true }
  return { erro: 'O código não identifica o SKU desta caixa.' }
}

/**
 * Espelho da origem manual de com_registrar_produto_fora_caixa.
 * Prioridade igual à identificação: de-para do fornecedor, depois código oficial.
 * Código desconhecido exige SKU ativo cadastrado, termo correspondente e confirmação explícita.
 * Não autoriza gravar de-para.
 */
export function autorizarIdentificacaoManual({
  deparaSkuIds,
  oficialSkuIds,
  resolvidoAtivo = true,
  skuId,
  skuCadastrado = true,
  skuAtivo = true,
  termoConfere = false,
  confirmacaoExplicita = false,
}) {
  if (!skuCadastrado) return { ok: false, motivo: 'nao_cadastrado' }
  if (!skuAtivo) return { ok: false, motivo: 'inativo' }
  const depara = [...new Set((deparaSkuIds || []).filter(Boolean))]
  const oficial = [...new Set((oficialSkuIds || []).filter(Boolean))]
  if (depara.length > 1) return { ok: false, motivo: 'ambiguo' }
  let resolvido = null
  if (depara.length === 1) resolvido = depara[0]
  else if (oficial.length > 1) return { ok: false, motivo: 'ambiguo' }
  else if (oficial.length === 1) resolvido = oficial[0]
  if (resolvido) {
    if (!resolvidoAtivo) return { ok: false, motivo: 'inativo' }
    if (resolvido !== skuId) return { ok: false, motivo: 'outro_sku' }
    return { ok: true, motivo: 'mesmo_sku' }
  }
  if (!confirmacaoExplicita || !termoConfere) return { ok: false, motivo: 'termo' }
  return { ok: true, motivo: 'desconhecido' }
}

/** Pesquisa manual só na caixa. Item já integral continua selecionável para quantidade adicional. Previsto nulo não é zero. */
export function filtrarCandidatosManuais(itens, termo) {
  const texto = String(termo || '').trim().toLowerCase()
  const codigo = normalizarCodigoEtiqueta(termo)
  return (itens || []).filter((item) => {
    if (!texto) return true
    const codigoItem = normalizarCodigoEtiqueta(item.sku || item.codigo)
    const descricoes = [item.descricao, item.descricaoOficial].map((valor) => String(valor || '').toLowerCase())
    const casaCodigo = Boolean(codigo) && codigoItem.includes(codigo)
    const casaTexto = descricoes.some((valor) => valor.includes(texto))
    return casaCodigo || casaTexto
  })
}

/** Linha mais longa com letras. Serve de pista da pesquisa, nunca de confirmação. */
export function descricaoDaFoto(texto) {
  const linhas = String(texto || '')
    .split(/\r?\n/)
    .map((linha) => linha.trim())
    .filter(Boolean)
    .filter((linha) => /[A-Za-zÀ-ÿ]{3,}/.test(linha))
    .filter((linha) => !/^(QTD|QTY|QTDE|QUANTIDADE)\b/i.test(linha))
  if (!linhas.length) return ''
  linhas.sort((a, b) => b.length - a.length)
  return linhas[0].slice(0, 120)
}

/** Reduz a imagem só quando passa do limite. Mantém a proporção. */
export function dimensoesParaOcr(largura, altura, maximo = 1600) {
  const w = Number(largura)
  const h = Number(altura)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { largura: 0, altura: 0, redimensionar: false }
  }
  const maior = Math.max(w, h)
  if (maior <= maximo) return { largura: Math.round(w), altura: Math.round(h), redimensionar: false }
  const escala = maximo / maior
  return {
    largura: Math.max(1, Math.round(w * escala)),
    altura: Math.max(1, Math.round(h * escala)),
    redimensionar: true,
  }
}

export function saldoPendenteCaixa(quantidadePrevista, quantidadeConferida) {
  if (quantidadePrevista == null || quantidadePrevista === '') return null
  const prevista = Number(quantidadePrevista)
  const conferida = Number(quantidadeConferida || 0)
  if (!Number.isFinite(prevista) || !Number.isFinite(conferida)) return null
  return Math.round((prevista - conferida) * 10000) / 10000
}

export function motivoConferenciaBloqueada({ statusCaixa, statusPedido }) {
  if (podeIniciarConferenciaCaixa({ statusCaixa, statusPedido })) return null
  if (statusCaixa === 'cancelada') {
    return 'Esta caixa foi cancelada. Não é possível iniciar uma nova conferência.'
  }
  if (statusCaixa === 'lida') {
    return 'Esta caixa já foi recebida. Não é possível iniciar uma nova conferência.'
  }
  if (statusPedido && statusPedido !== 'aprovado' && statusPedido !== 'recebido_parcial') {
    return 'O pedido não está em conferência. A caixa fica só para consulta.'
  }
  return 'Esta caixa não está aberta para conferência.'
}
