/** Local padrão do SKU a partir do bin informado pelo adaptador. Não grava pedido, saldo nem movimento. */

export function codigoLocalInformado(bin) {
  const codigo = String(bin ?? '').trim().toUpperCase()
  return codigo || 'BRANCO'
}

export function agruparLocaisSku(linhas) {
  const grupos = new Map()
  for (const linha of linhas || []) {
    const codigo = String(linha.item || '').trim()
    if (!codigo) continue
    const atual = grupos.get(codigo) || { descricao: '', locais: new Set() }
    if (!atual.descricao && linha.descricao) atual.descricao = String(linha.descricao)
    atual.locais.add(codigoLocalInformado(linha.binOrigem))
    grupos.set(codigo, atual)
  }
  return grupos
}

function cadastroDe(cadastro, codigo) {
  if (!cadastro) return null
  if (typeof cadastro.get === 'function') return cadastro.get(codigo) || null
  return cadastro[codigo] || null
}

/**
 * Prévia por SKU. Vários locais na planilha exigem escolha.
 * Local padrão já preenchido e diferente não é sobrescrito sem decisão.
 */
export function avaliarLocaisImportacao({ grupos, cadastro }) {
  const divergencias = []
  const automaticos = []
  for (const [codigo, info] of grupos || []) {
    const opcoes = [...info.locais]
    const sku = cadastroDe(cadastro, codigo)
    const atual = sku?.localPadraoCodigo ? String(sku.localPadraoCodigo).trim().toUpperCase() : ''
    const descricao = sku?.descricao || info.descricao || ''
    if (opcoes.length > 1 || (atual && opcoes.some((local) => local !== atual))) {
      divergencias.push({
        codigo,
        descricao,
        atual: atual || null,
        opcoes,
      })
      continue
    }
    if (!sku || !atual) {
      automaticos.push({ codigo, local: opcoes[0], quando: sku ? 'preencher' : 'novo' })
    }
  }
  return { divergencias, automaticos }
}

export function locaisAusentes(grupos, locaisExistentes) {
  const existentes = new Set(
    [...(locaisExistentes || [])].map((codigo) => String(codigo || '').trim().toUpperCase()).filter(Boolean),
  )
  const ausentes = new Set()
  for (const info of grupos?.values?.() || []) {
    for (const local of info.locais) {
      if (!existentes.has(local)) ausentes.add(local)
    }
  }
  return [...ausentes]
}

/**
 * Decisão explícita: "manter" conserva o local atual.
 * Qualquer outro valor precisa ser uma opção apresentada.
 */
export function fecharPlanoLocal({ divergencias, automaticos, decisoes }) {
  const escolhas = decisoes || {}
  const updates = []
  const avisos = []
  const pendentes = []
  for (const item of automaticos || []) {
    if (item.quando === 'novo') continue
    updates.push({ codigo: item.codigo, local: item.local, acao: 'preencher' })
    avisos.push(`Local padrão de ${item.codigo} definido como ${item.local}.`)
  }
  for (const item of divergencias || []) {
    const escolha = String(escolhas[item.codigo] ?? '').trim()
    if (!escolha) {
      pendentes.push(item.codigo)
      continue
    }
    if (escolha === 'manter') {
      if (!item.atual) {
        return { error: `O SKU ${item.codigo} não tem local padrão para manter.` }
      }
      avisos.push(
        `Local padrão de ${item.codigo} mantido em ${item.atual}. A planilha informou ${item.opcoes.join(', ')}.`,
      )
      continue
    }
    const local = escolha.toUpperCase()
    if (!item.opcoes.includes(local)) {
      return { error: `A escolha de local do SKU ${item.codigo} não está entre as opções da planilha.` }
    }
    if (item.atual && local === item.atual) {
      avisos.push(`Local padrão de ${item.codigo} mantido em ${item.atual}.`)
      continue
    }
    updates.push({ codigo: item.codigo, local, acao: item.atual ? 'atualizar' : 'definir' })
    avisos.push(
      item.atual
        ? `Local padrão de ${item.codigo} atualizado de ${item.atual} para ${local}.`
        : `Local padrão de ${item.codigo} definido como ${local}.`,
    )
  }
  if (pendentes.length) {
    return { error: 'Defina o local padrão de cada SKU com divergência antes de importar.', pendentes }
  }
  return { updates, avisos }
}
