/**
 * Planejamento de filtros do Cardex (Performance SaaS).
 * Fonte única para página + scripts/agent — evita OR(ilike)+sku_id que estoura timeout.
 */

/**
 * Padrão ILIKE seguro para PostgREST (hífen/especiais, ex.: DEST-011).
 * @param {string} term
 */
export function postgrestIlikePattern(term) {
  const clean = String(term ?? '')
    .trim()
    .replace(/"/g, '')
  if (!clean) return null
  return `"%${clean}%"`
}

/**
 * @typedef {'sku_ids' | 'pessoa_ids' | 'sku_or_pessoa' | 'documento_motivo' | 'none'} CardexSearchMode
 *
 * @typedef {{
 *   mode: CardexSearchMode
 *   skuIds: string[]
 *   pessoaIds: string[]
 *   likePat: string | null
 *   countMode: 'exact' | 'estimated'
 * }} CardexSearchPlan
 */

/**
 * Decide como filtrar est_movimentos a partir da busca livre.
 * Regra: se o termo resolveu SKU/pessoa, filtrar por ID (índice).
 * ILIKE em documento/motivo só quando não há match de cadastro.
 *
 * @param {{
 *   term?: string | null
 *   skuIdsFromQ?: string[]
 *   pessoaIdsFromQ?: string[]
 *   skuIdFilter?: string | null
 *   pessoaIdFilter?: string | null
 * }} input
 * @returns {CardexSearchPlan}
 */
export function planCardexTextSearch(input) {
  const term = String(input.term ?? '').trim()
  const skuIds = [...new Set((input.skuIdsFromQ ?? []).filter(Boolean))]
  const pessoaIds = [...new Set((input.pessoaIdsFromQ ?? []).filter(Boolean))]
  const skuIdFilter = input.skuIdFilter || null
  const pessoaIdFilter = input.pessoaIdFilter || null

  if (!term) {
    return {
      mode: 'none',
      skuIds: [],
      pessoaIds: [],
      likePat: null,
      countMode: 'exact',
    }
  }

  const likePat = postgrestIlikePattern(term)
  const useSku = skuIds.length > 0 && !skuIdFilter
  const usePessoa = pessoaIds.length > 0 && !pessoaIdFilter

  if (useSku && usePessoa) {
    return {
      mode: 'sku_or_pessoa',
      skuIds,
      pessoaIds,
      likePat: null,
      countMode: 'estimated',
    }
  }
  if (useSku) {
    return {
      mode: 'sku_ids',
      skuIds,
      pessoaIds: [],
      likePat: null,
      countMode: 'estimated',
    }
  }
  if (usePessoa) {
    return {
      mode: 'pessoa_ids',
      skuIds: [],
      pessoaIds,
      likePat: null,
      countMode: 'estimated',
    }
  }

  return {
    mode: 'documento_motivo',
    skuIds: [],
    pessoaIds: [],
    likePat,
    countMode: 'estimated',
  }
}

/**
 * Detecta plano legado perigoso (OR de ilike + ids) — não deve ser usado.
 * @param {string[]} orParts
 */
export function isUnsafeCardexOrPlan(orParts) {
  const parts = orParts || []
  const hasIlike = parts.some((p) => /ilike/i.test(p))
  const hasIdIn = parts.some((p) => /sku_id\.in|pessoa_id\.in/i.test(p))
  return hasIlike && hasIdIn
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * @param {string | null | undefined} value
 */
export function isIsoDate(value) {
  const m = ISO_DATE.exec(String(value ?? '').trim())
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

/**
 * Dias civis inclusivos em America/Sao_Paulo (UTC−03, sem horário de verão).
 * @param {string} de
 * @param {string} ate
 * @returns {{ start: string, end: string } | null}
 */
export function cardexDateBounds(de, ate) {
  if (!isIsoDate(de) || !isIsoDate(ate) || de > ate) return null
  const m = ISO_DATE.exec(ate)
  const next = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1))
  const endDay = next.toISOString().slice(0, 10)
  return {
    start: `${de}T00:00:00.000-03:00`,
    end: `${endDay}T00:00:00.000-03:00`,
  }
}

/**
 * Consulta sob demanda. Sem critério completo, não há leitura de est_movimentos.
 * movimento_id e lote_remessa_id são atalhos pontuais (PK / índice parcial).
 *
 * @param {{
 *   modo?: string | null
 *   de?: string | null
 *   ate?: string | null
 *   skuId?: string | null
 *   pedido?: string | null
 *   caixa?: string | null
 *   movimentoId?: string | null
 *   loteRemessaId?: string | null
 * }} input
 */
/**
 * Campos obrigatórios ainda vazios. Datas são obrigatórias em período e produto.
 * Em pedido e caixa as datas são opcionais; se uma for informada, o par precisa ser válido.
 * skuTexto preenchido sem UUID fica para a resolução de cadastro — não usa a mensagem de campo vazio.
 *
 * @param {{
 *   modo?: string | null
 *   de?: string | null
 *   ate?: string | null
 *   skuId?: string | null
 *   skuTexto?: string | null
 *   pedido?: string | null
 *   caixa?: string | null
 *   movimentoId?: string | null
 *   loteRemessaId?: string | null
 * }} input
 * @returns {Record<string, string>}
 */
export function cardexCamposPendentes(input) {
  const movimentoId = String(input.movimentoId ?? '').trim()
  const loteRemessaId = String(input.loteRemessaId ?? '').trim()
  if (UUID_RE.test(movimentoId) || UUID_RE.test(loteRemessaId)) return {}

  const modo = String(input.modo ?? '').trim()
  const de = String(input.de ?? '').trim()
  const ate = String(input.ate ?? '').trim()
  const skuId = String(input.skuId ?? '').trim()
  const skuTexto = String(input.skuTexto ?? '').trim()
  const pedido = String(input.pedido ?? '').trim()
  const caixa = String(input.caixa ?? '').trim()
  /** @type {Record<string, string>} */
  const fields = {}

  const datesRequired = modo === 'periodo' || modo === 'produto'
  const anyDate = Boolean(de || ate)
  const bounds = cardexDateBounds(de, ate)

  if (datesRequired || (anyDate && !bounds)) {
    if (!de && !ate) {
      const msg =
        modo === 'produto'
          ? 'Informe o produto e o período da consulta.'
          : 'Informe a data inicial e a data final.'
      fields.de = msg
      fields.ate = msg
    } else {
      if (!de || !isIsoDate(de)) fields.de = 'Informe a data inicial.'
      if (!ate || !isIsoDate(ate)) fields.ate = 'Informe a data final.'
      if (!fields.de && !fields.ate && de > ate) {
        fields.de = 'A data inicial não pode ser posterior à data final.'
        fields.ate = 'A data final não pode ser anterior à data inicial.'
      }
    }
  }

  if (modo === 'produto' && !UUID_RE.test(skuId)) {
    fields.sku = skuTexto
      ? 'Selecione um produto válido na lista de resultados.'
      : 'Informe o produto e o período da consulta.'
  }
  if (modo === 'pedido' && !pedido) fields.pedido = 'Informe o número do pedido.'
  if (modo === 'caixa' && !caixa) fields.caixa = 'Informe o código da caixa.'

  return fields
}

export function planCardexConsulta(input) {
  const movimentoId = String(input.movimentoId ?? '').trim()
  const loteRemessaId = String(input.loteRemessaId ?? '').trim()
  if (UUID_RE.test(movimentoId) || UUID_RE.test(loteRemessaId)) {
    return { run: true, reason: 'pinpoint', modo: null }
  }

  const modo = String(input.modo ?? '').trim()
  const skuId = String(input.skuId ?? '').trim()
  const pendencias = cardexCamposPendentes(input)
  const produtoSemUuid = modo === 'produto' && !UUID_RE.test(skuId)
  if (Object.keys(pendencias).length > 0 || produtoSemUuid) {
    return { run: false, reason: 'criterios', modo: modo || null, pendencias }
  }
  if (modo === 'periodo' || modo === 'produto' || modo === 'pedido' || modo === 'caixa') {
    return { run: true, reason: 'ok', modo, pendencias }
  }
  return { run: false, reason: 'criterios', modo: null, pendencias }
}

/**
 * Local de origem ou destino. Transferência não some quando o filtro é o destino.
 * @param {string | null | undefined} localId
 */
export function cardexLocalFiltroOr(localId) {
  const id = String(localId ?? '').trim()
  if (!UUID_RE.test(id)) return null
  return `local_id.eq.${id},local_destino_id.eq.${id}`
}

/**
 * Filtro keyset: página seguinte é estritamente anterior a (movimento_em, id).
 * @param {string | null | undefined} cursorEm
 * @param {string | null | undefined} cursorId
 */
export function cardexKeysetOr(cursorEm, cursorId) {
  const em = String(cursorEm ?? '').trim()
  const id = String(cursorId ?? '').trim()
  if (!em || !UUID_RE.test(id)) return null
  const stamp = new Date(em)
  if (Number.isNaN(stamp.getTime())) return null
  const iso = stamp.toISOString()
  return `movimento_em.lt.${iso},and(movimento_em.eq.${iso},id.lt.${id})`
}
