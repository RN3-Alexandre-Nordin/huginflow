import {
  resolverDestinoCategoriaGrafico,
  serieGraficoEhOutros,
} from '@/lib/dashboard/navegacao'
import type { DashboardContextoAcesso } from '@/lib/dashboard/types'
import type { DashboardSerieGrafico } from './grafico-dashboard'

export function hrefCategoriaGrafico(params: {
  codigo: string
  serie: DashboardSerieGrafico
  hrefGeral?: string | null
  contexto?: DashboardContextoAcesso | null
}): string | null {
  return resolverDestinoCategoriaGrafico({
    codigo: params.codigo,
    contexto: params.contexto,
    serie: params.serie,
    hrefGeral: params.hrefGeral,
  })
}

export function hrefGeralGrafico(hrefGeral?: string | null): string | null {
  return hrefGeral || null
}

export { serieGraficoEhOutros }
