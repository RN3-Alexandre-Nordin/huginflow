import type { BiReportFiltersInput } from './catalog'

/** Cliente Supabase mínimo — `rpc` retorna builder thenable, não Promise estrita. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = { rpc: (fn: string, args?: Record<string, unknown>) => any }

export const BI_PAGE_SIZE_DEFAULT = 50
export const BI_PAGE_SIZE_MAX = 200

const HEATMAP_DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const

function resolveBiReportPeriod(filters: BiReportFiltersInput): { inicio: string; fim: string } {
  const fimRaw = filters.data_fim?.trim() || ''
  let fim = fimRaw ? new Date(fimRaw) : new Date()
  if (fimRaw && !fimRaw.includes('T')) {
    fim = new Date(`${fimRaw}T00:00:00`)
    fim.setDate(fim.getDate() + 1)
    fim = new Date(fim.getTime() - 1)
  }

  const inicioRaw = filters.data_inicio?.trim() || ''
  let inicio = inicioRaw ? new Date(inicioRaw) : new Date(fim.getTime() - 7 * 24 * 60 * 60 * 1000)
  if (inicioRaw && !inicioRaw.includes('T')) {
    inicio = new Date(`${inicioRaw}T00:00:00`)
  }

  return { inicio: inicio.toISOString(), fim: fim.toISOString() }
}

async function runOmniHeatmapReport(
  empresaId: string,
  filters: BiReportFiltersInput,
  client: Sb,
  pageSize: number,
  offset: number,
) {
  const { inicio, fim } = resolveBiReportPeriod(filters)
  const { data, error } = await client.rpc('fn_analytics_traffic_heatmap', {
    p_empresa_id: empresaId,
    p_data_inicio: inicio,
    p_data_fim: fim,
    p_filtros: {
      departamento_ids: filters.departamento_id ? [filters.departamento_id] : [],
      canal_ids: filters.canal_id ? [filters.canal_id] : [],
    },
  })

  if (error) {
    return { rows: [], error: error.message, pageSize, offset }
  }

  const payload = data && typeof data === 'object' ? data : {}
  const cells = Array.isArray(payload.cells) ? payload.cells : []
  type HeatmapRow = { dia_semana: string; hora: number; count: number }
  const rows: HeatmapRow[] = cells.map((cell: Record<string, unknown>) => {
    const dow = Number(cell.dow ?? 0)
    return {
      dia_semana: HEATMAP_DOW[dow] ?? '?',
      hora: Number(cell.hour ?? 0),
      count: Number(cell.count ?? 0),
    }
  })
  rows.sort(
    (a: HeatmapRow, b: HeatmapRow) =>
      b.count - a.count || a.dia_semana.localeCompare(b.dia_semana) || a.hora - b.hora,
  )

  const mensagens = rows.reduce((sum: number, row: HeatmapRow) => sum + row.count, 0)
  return {
    rows: rows.slice(offset, offset + pageSize),
    resumo: {
      total_count: rows.length,
      mensagens,
      max_count: Number(payload.max_count ?? 0) || 0,
    },
    pageSize,
    offset,
  }
}

export async function runBiReport(
  slug: string,
  empresaId: string,
  filters: BiReportFiltersInput,
  client: Sb
): Promise<{
  rows: Record<string, unknown>[]
  resumo?: Record<string, unknown>
  error?: string
  pageSize: number
  offset: number
}> {
  const pageSize = Math.min(Math.max(filters.limit || BI_PAGE_SIZE_DEFAULT, 1), BI_PAGE_SIZE_MAX)
  const offset = Math.max(filters.offset || 0, 0)

  if (slug === 'omni-heatmap') {
    return runOmniHeatmapReport(empresaId, filters, client, pageSize, offset)
  }

  const filtros: Record<string, unknown> = {
    limit: pageSize,
    offset,
  }
  if (filters.data_inicio) filtros.data_inicio = filters.data_inicio
  if (filters.data_fim) filtros.data_fim = filters.data_fim
  if (filters.departamento_id) filtros.departamento_id = filters.departamento_id
  if (filters.canal_id) filtros.canal_id = filters.canal_id
  if (filters.pipeline_id) filtros.pipeline_id = filters.pipeline_id
  if (filters.responsavel_id) filtros.responsavel_id = filters.responsavel_id
  if (filters.min_cards != null) filtros.min_cards = filters.min_cards

  const { data, error } = await client.rpc('crm_rpc_relatorio', {
    p_empresa_id: empresaId,
    p_slug: slug,
    p_filtros: filtros,
  })

  if (error) {
    return { rows: [], error: error.message, pageSize, offset }
  }

  const payload = data && typeof data === 'object' ? data : {}
  if (payload.error) {
    return {
      rows: [],
      error: String(payload.error),
      pageSize,
      offset,
      resumo: payload.resumo,
    }
  }

  return {
    rows: Array.isArray(payload.rows) ? payload.rows : [],
    resumo: payload.resumo && typeof payload.resumo === 'object' ? payload.resumo : undefined,
    pageSize,
    offset,
  }
}
