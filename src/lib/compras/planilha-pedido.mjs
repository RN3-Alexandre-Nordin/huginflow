export function parsePedidoCsv(csv) {
  const TIPOS = ['produtivo', 'consumo', 'servico']
  const rows = String(csv || '')
    .split(/\r?\n/)
    .map((r) => r.split(',').map((c) => c.trim().replace(/^"|"$/g, '')))
    .filter((r) => r.some((c) => c.length > 0))

  if (rows.length < 2) return { linhas: [], erros: ['Planilha sem linhas de pedido.'] }

  const header = rows[0].map((h) => h.toLowerCase())
  const idx = (name) => header.indexOf(name)
  const iNumero = idx('numero')
  const iFornecedor = idx('fornecedor')
  const iPrev = idx('previsao')
  const iTipo = idx('tipo')
  const iItem = idx('item')
  const iQtd = idx('quantidade')
  const iUn = idx('unidade')
  const iPreco = idx('preco')
  const iCodigoFornecedor = idx('codigo_fornecedor')
  const iDescricao = idx('descricao')

  if ([iNumero, iFornecedor, iItem, iQtd].some((i) => i < 0)) {
    return {
      linhas: [],
      erros: [
        'Cabeçalho obrigatório: numero, fornecedor, item, quantidade. Opcionais: previsao, tipo, unidade, preco, codigo_fornecedor.',
      ],
    }
  }

  const num = (raw) => {
    const t = String(raw || '').trim()
    const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
    return Number.isFinite(n) ? n : 0
  }

  const linhas = []
  const erros = []
  rows.slice(1).forEach((cells, i) => {
    const linha = i + 2
    const numero = cells[iNumero] || ''
    const fornecedor = cells[iFornecedor] || ''
    const item = cells[iItem] || ''
    const quantidade = num(cells[iQtd])
    if (!numero || !fornecedor || !item || !(quantidade > 0)) {
      erros.push(`Linha ${linha}: numero, fornecedor, item e quantidade são obrigatórios.`)
      return
    }
    const tipoRaw = (iTipo >= 0 ? cells[iTipo] : '') || 'produtivo'
    if (!TIPOS.includes(tipoRaw)) {
      erros.push(`Linha ${linha}: tipo deve ser produtivo, consumo ou servico.`)
      return
    }
    linhas.push({
      linha,
      numero,
      fornecedor,
      previsao: iPrev >= 0 && cells[iPrev] ? String(cells[iPrev]).slice(0, 10) : null,
      tipo: tipoRaw,
      item,
      quantidade,
      unidade: (iUn >= 0 && cells[iUn]) || 'UN',
      preco: iPreco >= 0 ? num(cells[iPreco]) : 0,
      codigoFornecedor:
        iCodigoFornecedor >= 0 ? String(cells[iCodigoFornecedor] || '').trim() : '',
      descricao: iDescricao >= 0 ? String(cells[iDescricao] || '').trim() : '',
    })
  })
  return { linhas, erros }
}

const CABECALHOS_ATLAS = [
  'Plant',
  'External Shipment ID',
  'Caixa',
  '0MATERIAL',
  '0MATERIAL___T',
  'DeliveryQty',
  '0STRGE_BIN',
  '0STOR_LOC',
]

function numeroPlanilha(raw) {
  const t = String(raw ?? '').trim()
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) ? n : 0
}

function linhaAtlasVazia(valores) {
  return valores.every((valor) => !String(valor ?? '').trim())
}

function embarqueIgnorado(numero) {
  if (!numero) return true
  return /^(total|filtros aplicados)\b/i.test(numero)
}

function registrosAtlas(rows) {
  const lista = Array.isArray(rows) ? rows : []
  if (!lista.length) return { erro: 'Planilha Atlas sem linhas de pedido.' }

  if (Array.isArray(lista[0])) {
    const header = lista[0].map((celula) => String(celula ?? '').trim())
    const faltando = CABECALHOS_ATLAS.filter((nome) => header.indexOf(nome) < 0)
    if (faltando.length) {
      return { erro: `Cabeçalho Atlas incompleto. Faltam: ${faltando.join(', ')}.` }
    }
    const idx = Object.fromEntries(CABECALHOS_ATLAS.map((nome) => [nome, header.indexOf(nome)]))
    return {
      registros: lista.slice(1).map((cells, i) => ({
        linha: i + 2,
        get: (nome) => String(cells[idx[nome]] ?? '').trim(),
        valores: cells,
      })),
    }
  }

  const chaves = new Set(lista.flatMap((row) => Object.keys(row || {}).map((chave) => chave.trim())))
  const faltando = CABECALHOS_ATLAS.filter((nome) => !chaves.has(nome))
  if (faltando.length) {
    return { erro: `Cabeçalho Atlas incompleto. Faltam: ${faltando.join(', ')}.` }
  }
  return {
    registros: lista.map((row, i) => {
      const normalizado = {}
      for (const [chave, valor] of Object.entries(row || {})) normalizado[chave.trim()] = valor
      return {
        linha: i + 2,
        get: (nome) => String(normalizado[nome] ?? '').trim(),
        valores: Object.values(normalizado),
      }
    }),
  }
}

export function parsePedidoAtlasLinhas(rows) {
  const extraido = registrosAtlas(rows)
  if (extraido.erro) return { linhas: [], erros: [extraido.erro] }

  const linhas = []
  const erros = []
  for (const registro of extraido.registros) {
    if (linhaAtlasVazia(registro.valores)) continue
    const numero = registro.get('External Shipment ID')
    if (embarqueIgnorado(numero)) continue
    const item = registro.get('0MATERIAL')
    const quantidade = numeroPlanilha(registro.get('DeliveryQty'))
    if (!item || !(quantidade > 0)) {
      erros.push(
        `Pedido ${numero}, linha ${registro.linha}: falta o código do material ou a quantidade. Esta linha não entrou.`,
      )
      continue
    }
    linhas.push({
      linha: registro.linha,
      numero,
      fornecedor: '',
      previsao: null,
      tipo: 'produtivo',
      item,
      quantidade,
      unidade: '',
      preco: 0,
      codigoFornecedor: registro.get('Caixa'),
      descricao: registro.get('0MATERIAL___T'),
      planta: registro.get('Plant'),
      binOrigem: registro.get('0STRGE_BIN'),
      localOrigem: registro.get('0STOR_LOC'),
    })
  }
  return { linhas, erros }
}

export function filtrarEmbarquesAtlasJaImportados(linhas, numerosExistentes) {
  const existentes = new Set(
    (numerosExistentes || []).map((numero) => String(numero || '').trim()).filter(Boolean),
  )
  const novas = []
  const ignorados = []
  const vistos = new Set()
  for (const linha of linhas || []) {
    const numero = String(linha.numero || '').trim()
    if (existentes.has(numero)) {
      if (!vistos.has(numero)) {
        vistos.add(numero)
        ignorados.push(numero)
      }
      continue
    }
    novas.push(linha)
  }
  return { linhas: novas, ignorados }
}

export function agruparLinhasPedido(linhas) {
  const map = new Map()
  for (const linha of linhas) {
    const key = String(linha.numero || '').trim()
    const atual = map.get(key) || []
    atual.push(linha)
    map.set(key, atual)
  }
  return map
}

