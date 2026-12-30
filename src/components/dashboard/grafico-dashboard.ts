export type DashboardSerieGrafico = {
  id: string
  categoria: string
  valor: number
}

export const DASHBOARD_GRAFICO_CORES = [
  '#f97316',
  '#2BAADF',
  '#80B828',
  '#a78bfa',
  '#f43f5e',
  '#eab308',
  '#14b8a6',
  '#fb7185',
  '#94a3b8',
] as const

export function formatarValorGrafico(valor: number, unidade: string): string {
  if (unidade === 'BRL' || unidade === 'moeda') {
    return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  }
  if (unidade === 'dias') {
    return `${valor.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} d`
  }
  return valor.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
}

export function rotuloUnidadeGrafico(unidade: string): string {
  if (unidade === 'BRL' || unidade === 'moeda') return 'Valor (R$)'
  if (unidade === 'cards') return 'Cards'
  if (unidade === 'movimentacoes') return 'Movimentações'
  if (unidade === 'dias') return 'Dias'
  if (unidade === 'conversas') return 'Conversas'
  if (unidade === 'mensagens') return 'Mensagens'
  if (unidade === 'segundos') return 'Segundos'
  return unidade
}

export function ordenarSerieTemporal(
  series: readonly DashboardSerieGrafico[],
): DashboardSerieGrafico[] {
  return [...series].sort((a, b) => a.categoria.localeCompare(b.categoria) || a.id.localeCompare(b.id))
}

export function serieTemporalSemEventos(series: readonly DashboardSerieGrafico[]): boolean {
  return series.length > 0 && series.every((item) => item.valor === 0)
}

export function consolidarSeriesRosca(
  series: readonly DashboardSerieGrafico[],
  limite = 8,
): DashboardSerieGrafico[] {
  if (series.length <= limite) return [...series]
  const ordenadas = [...series].sort((a, b) => b.valor - a.valor || a.categoria.localeCompare(b.categoria))
  const principais = ordenadas.slice(0, limite)
  const restante = ordenadas.slice(limite).reduce((soma, item) => soma + item.valor, 0)
  if (restante <= 0) return principais
  return [...principais, { id: 'outros', categoria: 'Outros', valor: restante }]
}
