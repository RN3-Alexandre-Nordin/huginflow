import { DASH_NOME_MAX } from '@/lib/dashboard/configuracao'

export const DASH_SUFIXO_COPIA = ' (cópia)'

export function nomeDashboardCopia(nome: string): string {
  const base = nome.trim() || 'Dashboard'
  if (base.length + DASH_SUFIXO_COPIA.length <= DASH_NOME_MAX) {
    return `${base}${DASH_SUFIXO_COPIA}`
  }
  return `${base.slice(0, DASH_NOME_MAX - DASH_SUFIXO_COPIA.length).trimEnd()}${DASH_SUFIXO_COPIA}`
}
