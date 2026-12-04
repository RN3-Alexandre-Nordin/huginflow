/**
 * Filtros de autocomplete de SKU e local (Cardex e Posição de Saldos).
 * PostgREST não ordena por prioridade numa única cláusula OR.
 * Código e prefixo vão numa consulta; a descrição (ou o nome do local)
 * só é consultada quando essa primeira não devolve linha.
 */

export const BUSCA_LIMITE = 8
export const SKU_MIN_CHARS = 3
export const LOCAL_MIN_CHARS = 2

export function termoLivre(value) {
  return String(value ?? '')
    .trim()
    .replace(/["(),]/g, '')
}

/**
 * Igualdade e prefixo de código oficial e código de barras.
 * @param {string} term
 * @returns {string | null}
 */
export function filtroCodigosSku(term) {
  const t = termoLivre(term)
  if (t.length < SKU_MIN_CHARS) return null
  const q = `"${t}"`
  const prefixo = `"${t}%"`
  return `codigo.eq.${q},codigo_barras.eq.${q},codigo.ilike.${prefixo},codigo_barras.ilike.${prefixo}`
}

/**
 * @param {string} term
 * @returns {string | null}
 */
export function filtroNomeSku(term) {
  const t = termoLivre(term)
  if (t.length < SKU_MIN_CHARS) return null
  return `%${t}%`
}

/**
 * @param {string} term
 * @returns {string | null}
 */
export function filtroCodigosLocal(term) {
  const t = termoLivre(term)
  if (t.length < LOCAL_MIN_CHARS) return null
  const q = `"${t}"`
  return `codigo.eq.${q},codigo.ilike."${t}%"`
}

/**
 * @param {string} term
 * @returns {string | null}
 */
export function filtroNomeLocal(term) {
  const t = termoLivre(term)
  if (t.length < LOCAL_MIN_CHARS) return null
  return `%${t}%`
}

/**
 * @param {{ codigo?: string | null, codigo_barras?: string | null, nome?: string | null }} item
 * @param {string} term
 */
export function prioridadeCodigo(item, term) {
  const t = termoLivre(term).toLowerCase()
  const codigo = String(item?.codigo ?? '').toLowerCase()
  const barras = String(item?.codigo_barras ?? '').toLowerCase()
  if (t && codigo === t) return 0
  if (t && barras && barras === t) return 1
  if (t && codigo.startsWith(t)) return 2
  if (t && barras && barras.startsWith(t)) return 3
  return 4
}

/**
 * @template T
 * @param {T[]} rows
 * @param {string} term
 * @returns {T[]}
 */
export function ordenarPorCodigo(rows, term) {
  return [...(rows ?? [])].sort((a, b) => {
    const diff = prioridadeCodigo(a, term) - prioridadeCodigo(b, term)
    if (diff !== 0) return diff
    return String(a?.codigo ?? '').localeCompare(String(b?.codigo ?? ''))
  })
}
