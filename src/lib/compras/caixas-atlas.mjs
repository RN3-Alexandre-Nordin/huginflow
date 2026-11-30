/** Apêndice da planilha Atlas. Não cria pedido nem item. */

export function normalizarCodigoCaixa(texto) {
  return String(texto ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

/**
 * Lê a célula Caixa da Atlas.
 * Dois identificadores de cinco caracteres separados por hífen são duas caixas.
 * Máscara final (`UPP58-`) é uma caixa. `;`, `|`, `/` e quebra de linha separam.
 * Hífen fora desse par não divide. Espaço não divide.
 * @returns {{ bruto: string, codigos: string[], erro: string | null }}
 */
export function lerCelulaCaixa(texto) {
  const bruto = String(texto ?? '').trim()
  if (!bruto) return { bruto, codigos: [], erro: null }
  const partes = /[;|/\n\r]/.test(bruto) ? bruto.split(/[;|/\n\r]+/) : [bruto]
  const codigos = []
  const vistos = new Set()
  const incluir = (codigo) => {
    if (!codigo || vistos.has(codigo)) return
    vistos.add(codigo)
    codigos.push(codigo)
  }
  for (const parte of partes) {
    const trecho = parte.trim()
    if (!trecho) continue
    const compacto = trecho.toUpperCase().replace(/\s+/g, '')
    const par = compacto.match(/^([A-Z0-9]{5})-([A-Z0-9]{5})$/)
    if (par) {
      incluir(par[1])
      incluir(par[2])
      continue
    }
    if (/^[A-Z0-9]{5}-$/.test(compacto)) {
      incluir(compacto.slice(0, 5))
      continue
    }
    if (
      /^[A-Z0-9]{5}(?:-[A-Z0-9]{5}){2,}$/.test(compacto) ||
      /^[A-Z0-9]{5}-[A-Z0-9]+$/.test(compacto)
    ) {
      return {
        bruto,
        codigos: [],
        erro: `A célula de caixa "${bruto}" é ambígua. Nenhuma caixa foi criada a partir dela.`,
      }
    }
    incluir(normalizarCodigoCaixa(trecho))
  }
  return { bruto, codigos, erro: null }
}

/** Códigos inequívocos. Célula ambígua devolve lista vazia; o erro fica em `lerCelulaCaixa`. */
export function separarCodigosCaixa(texto) {
  return lerCelulaCaixa(texto).codigos
}

export function codigosCaixaDoPedido(linhas) {
  const codigos = []
  const vistos = new Set()
  for (const linha of linhas || []) {
    const lida = lerCelulaCaixa(linha?.codigoFornecedor)
    if (lida.erro) continue
    for (const codigo of lida.codigos) {
      if (vistos.has(codigo)) continue
      vistos.add(codigo)
      codigos.push(codigo)
    }
  }
  return codigos
}

/** Caixa presente em mais de um External Shipment ID na mesma planilha. */
export function caixasCompartilhadasEntreEmbarques(linhas) {
  const porCodigo = new Map()
  const ambiguas = []
  for (const linha of linhas || []) {
    const numero = String(linha?.numero || '').trim()
    const lida = lerCelulaCaixa(linha?.codigoFornecedor)
    if (lida.erro) {
      ambiguas.push({ numero, bruto: lida.bruto, erro: lida.erro })
      continue
    }
    for (const codigo of lida.codigos) {
      const donos = porCodigo.get(codigo) || new Set()
      if (numero) donos.add(numero)
      porCodigo.set(codigo, donos)
    }
  }
  const compartilhadas = []
  for (const [codigo, donos] of porCodigo) {
    if (donos.size > 1) compartilhadas.push({ codigo, numeros: [...donos] })
  }
  return { ambiguas, compartilhadas }
}

/**
 * Uma linha com uma caixa grava a quantidade da linha.
 * Uma linha com várias caixas grava quantidade nula: a distribuição física não veio na planilha.
 * O mesmo par caixa + item do pedido não se repete e não soma quantidade.
 * @param {Array<{ item?: string, quantidade?: number, codigoFornecedor?: string, skuId?: string | null }>} linhas
 * @param {Array<{ id: string, skuId: string, quantidade: number }>} itensPedido
 */
export function planejarComposicaoCaixas(linhas, itensPedido) {
  const livres = (itensPedido || []).map((item) => ({ ...item, usado: false }))
  const vinculos = new Map()
  const erros = []
  let linhasQtdDesconhecida = 0
  const linhasDistribuicao = []
  for (const linha of linhas || []) {
    const lida = lerCelulaCaixa(linha?.codigoFornecedor)
    if (lida.erro) {
      erros.push(lida.erro)
      continue
    }
    if (!lida.codigos.length) continue
    const skuId = linha?.skuId || null
    if (!skuId) {
      erros.push(`O item ${linha?.item || ''} não tem SKU no pedido para vincular à caixa.`)
      continue
    }
    const qtdLinha = Number(linha?.quantidade)
    const candidatos = livres.filter((item) => item.skuId === skuId && !item.usado)
    const item =
      candidatos.find((candidato) => Number(candidato.quantidade) === qtdLinha) || candidatos[0]
    if (!item) {
      erros.push(`O item ${linha?.item || skuId} não tem linha correspondente no pedido.`)
      continue
    }
    item.usado = true
    const quantidade = lida.codigos.length === 1 ? qtdLinha : null
    if (lida.codigos.length > 1) {
      linhasQtdDesconhecida += 1
      linhasDistribuicao.push(linha?.linha ?? null)
    }
    for (const codigo of lida.codigos) {
      const chave = `${codigo}|${item.id}`
      const atual = vinculos.get(chave)
      if (!atual) {
        vinculos.set(chave, { codigo, pedidoItemId: item.id, quantidade })
        continue
      }
      const igual =
        atual.quantidade === quantidade ||
        (atual.quantidade == null && quantidade == null)
      if (!igual) {
        erros.push(
          `A caixa ${codigo} já tem outra quantidade prevista para o mesmo item. A quantidade não foi somada.`,
        )
      }
    }
  }
  const lista = [...vinculos.values()]
  return {
    vinculos: lista,
    erros,
    linhasQtdDesconhecida,
    linhasDistribuicao,
    vinculosQtdIndefinida: lista.filter((vinculo) => vinculo.quantidade == null).length,
  }
}

/**
 * @param {string} pedidoId
 * @param {string[]} codigos
 * @param {{ codigo: string, pedidoId: string, numeroPedido?: string }[]} existentes
 */
export function planejarCaixasFisicas(pedidoId, codigos, existentes) {
  const porCodigo = new Map((existentes || []).map((row) => [row.codigo, row]))
  const plano = []
  let parar = false
  for (const codigo of codigos || []) {
    if (parar) {
      plano.push({ codigo, resultado: 'interrompida', detalhe: 'A associação parou num conflito anterior.' })
      continue
    }
    const atual = porCodigo.get(codigo)
    if (atual && atual.pedidoId === pedidoId) {
      plano.push({ codigo, resultado: 'vinculada', detalhe: null })
      continue
    }
    if (atual && atual.pedidoId !== pedidoId) {
      plano.push({
        codigo,
        resultado: 'conflito',
        detalhe: atual.numeroPedido || atual.pedidoId,
      })
      parar = true
      continue
    }
    plano.push({ codigo, resultado: 'criar', detalhe: null })
    porCodigo.set(codigo, { codigo, pedidoId })
  }
  return plano
}
