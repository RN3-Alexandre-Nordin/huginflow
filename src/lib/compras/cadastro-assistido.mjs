/** Regras puras do cadastro assistido na importação (seção 17). */

export function unidadesIguais(compra, estoque) {
  const a = String(compra || '').trim().toUpperCase()
  const b = String(estoque || '').trim().toUpperCase()
  return Boolean(a) && a === b
}

/** Compra = estoque: os três campos de UM do SKU recebem a mesma unidade. */
export function unidadesConfirmadas(compra, estoque) {
  const umCompra = String(compra || '').trim().toUpperCase()
  const umEstoque = String(estoque || '').trim().toUpperCase()
  if (!umCompra || !umEstoque) return { error: 'Confirme as unidades de compra e estoque.' }
  if (unidadesIguais(umCompra, umEstoque)) {
    return { unidade_venda: umCompra, unidade_compra: umCompra, unidade_estoque: umCompra }
  }
  return {
    unidade_venda: umCompra,
    unidade_compra: umCompra,
    unidade_estoque: umEstoque,
    exigeConversao: true,
  }
}

/**
 * Classifica o código da planilha.
 * Não inventa código de etiqueta a partir da descrição.
 */
export function classificarCodigoPlanilha(input) {
  const codigo = String(input.codigo || '').trim()
  if (!codigo) return { situacao: 'invalido' }
  if (input.skuOficial) return { situacao: 'oficial', sku: input.skuOficial }
  if (input.skuDepara) return { situacao: 'depara', sku: input.skuDepara }
  return { situacao: 'inexistente', codigo, descricao: String(input.descricao || '').trim() }
}

export function conversaoAusente(unidadeLinha, unidadeEstoque, temFator) {
  const origem = String(unidadeLinha || '').trim().toUpperCase()
  const destino = String(unidadeEstoque || '').trim().toUpperCase()
  if (!origem || !destino || origem === destino) return false
  return !temFator
}
