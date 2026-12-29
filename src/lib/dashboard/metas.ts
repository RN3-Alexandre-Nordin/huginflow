import { obterComponenteCatalogoDashboard } from './catalog.ts'
import type { DashboardMetaDirecao, DashboardSinalizacao } from './types.ts'

export const DASH_META_DIRECOES = ['maior_pior', 'menor_pior'] as const

export type DashMetaLimites = {
  valor: number
  limite_atencao: number
  limite_critico: number
  direcao: DashboardMetaDirecao
}

export type DashSinalizacaoMeta = {
  sinalizacao: DashboardSinalizacao
  texto: string
}

const CAMPOS_META = ['direcao', 'limite_atencao', 'limite_critico', 'valor'] as const

function objeto(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function numeroFinito(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const numero = Number(value)
    return Number.isFinite(numero) ? numero : null
  }
  return null
}

export function componenteAdmiteMetas(codigo: unknown): boolean {
  const catalogo = obterComponenteCatalogoDashboard(codigo)
  if (!catalogo) return false
  if (catalogo.categoria === 'lista_operacional' || catalogo.categoria === 'lista_acompanhamento') {
    return false
  }
  return catalogo.suporteMetas === true && catalogo.formatoValor !== 'lista'
}

export function limitesMetasCoerentes(metas: DashMetaLimites): boolean {
  if (metas.direcao === 'maior_pior') {
    return metas.valor <= metas.limite_atencao && metas.limite_atencao <= metas.limite_critico
  }
  return metas.limite_critico <= metas.limite_atencao && metas.limite_atencao <= metas.valor
}

export function lerMetasComponente(
  bruto: unknown,
  codigo: unknown,
): { ok: true; metas: DashMetaLimites | null } | { ok: false; error: string } {
  if (bruto == null) {
    return { ok: true, metas: null }
  }

  if (!componenteAdmiteMetas(codigo)) {
    return { ok: false, error: 'Metas só podem ser configuradas em indicadores numéricos.' }
  }

  const registro = objeto(bruto)
  if (!registro) {
    return { ok: false, error: 'Configuração de metas inválida.' }
  }

  const chaves = Object.keys(registro).sort()
  if (chaves.join(',') !== [...CAMPOS_META].sort().join(',')) {
    return { ok: false, error: 'Informe meta, limite de atenção, limite crítico e direção.' }
  }

  const valor = numeroFinito(registro.valor)
  const limiteAtencao = numeroFinito(registro.limite_atencao)
  const limiteCritico = numeroFinito(registro.limite_critico)
  const direcao = typeof registro.direcao === 'string' ? registro.direcao.trim() : ''

  if (valor == null || limiteAtencao == null || limiteCritico == null) {
    return { ok: false, error: 'Os limites da meta devem ser números válidos.' }
  }
  if (direcao !== 'maior_pior' && direcao !== 'menor_pior') {
    return { ok: false, error: 'Direção de avaliação da meta inválida.' }
  }

  const metas: DashMetaLimites = {
    valor,
    limite_atencao: limiteAtencao,
    limite_critico: limiteCritico,
    direcao,
  }
  if (!limitesMetasCoerentes(metas)) {
    return { ok: false, error: 'Os limites da meta estão incoerentes com a direção de avaliação.' }
  }

  return { ok: true, metas }
}

export function avaliarSinalizacaoMeta(params: {
  valor: unknown
  metas: DashMetaLimites | null | undefined
  estado?: string | null
}): DashSinalizacaoMeta {
  if (params.estado && params.estado !== 'ok') {
    return { sinalizacao: 'neutro', texto: 'Sem avaliação' }
  }
  if (!params.metas) {
    return { sinalizacao: 'neutro', texto: 'Sem meta configurada' }
  }
  if (typeof params.valor !== 'number' || !Number.isFinite(params.valor)) {
    return { sinalizacao: 'neutro', texto: 'Sem avaliação' }
  }

  const valor = params.valor
  const atencao = params.metas.limite_atencao
  const critico = params.metas.limite_critico
  const direcao = params.metas.direcao

  if (direcao === 'maior_pior') {
    if (valor >= critico) return { sinalizacao: 'vermelho', texto: 'Crítico' }
    if (valor >= atencao) return { sinalizacao: 'amarelo', texto: 'Atenção' }
    if (valor <= params.metas.valor) return { sinalizacao: 'verde', texto: 'Dentro da meta' }
    return { sinalizacao: 'verde', texto: 'Normal' }
  }

  if (valor <= critico) return { sinalizacao: 'vermelho', texto: 'Crítico' }
  if (valor <= atencao) return { sinalizacao: 'amarelo', texto: 'Atenção' }
  if (valor >= params.metas.valor) return { sinalizacao: 'verde', texto: 'Dentro da meta' }
  return { sinalizacao: 'verde', texto: 'Normal' }
}
