export type TipoReversao = 'sku' | 'caixa' | 'pedido'

export type LinhaReversao = {
  recebimento_item_id: string
  leitura_id: string | null
  caixa_id: string | null
  caixa_codigo?: string | null
  sku_id?: string | null
  sku_codigo?: string | null
  sku_descricao?: string | null
  quantidade_comercial: number | string | null
  quantidade_estoque: number | string | null
  unidade_comercial: string | null
  unidade_estoque: string | null
  local_id: string | null
  local_nome?: string | null
  cenario: string | null
  movimento_original_id?: string | null
}

export type OrigemReversao = {
  leitura_id?: string | null
  caixa_id?: string | null
  disponivel?: number | string | null
  local_id?: string | null
  unidade_comercial?: string | null
  unidade_estoque?: string | null
  fator?: number | string | null
  origem?: string | null
}

export type PlanoReversao = {
  ok?: boolean
  pedido?: string | null
  tipo?: string | null
  status_anterior?: string | null
  status_previsto?: string | null
  caixas?: Array<{ id?: string; codigo?: string | null }>
  linhas?: LinhaReversao[]
  impedimentos?: string[]
  etiquetas?: Array<{ id?: string; status?: string | null; leitura_id?: string | null }>
  assinatura?: string | null
  origens?: OrigemReversao[]
  quantidade_recebida?: number | string | null
  quantidade_revertida?: number | string | null
  quantidade_liquida?: number | string | null
  quantidade_solicitada?: number | string | null
  unidade?: string | null
}

export function assinaturaImpacto(linhas: LinhaReversao[] | null | undefined) {
  return (linhas || [])
    .map((linha) =>
      [
        linha.recebimento_item_id,
        linha.leitura_id || '',
        linha.caixa_id || '',
        Number(linha.quantidade_comercial),
        linha.quantidade_estoque == null ? '' : Number(linha.quantidade_estoque),
        linha.local_id || '',
        linha.cenario || '',
      ].join('|'),
    )
    .sort()
    .join('\n')
}

export function impactosDiferem(anterior: string, linhas: LinhaReversao[] | null | undefined) {
  return anterior !== assinaturaImpacto(linhas)
}

/** Soma só dentro da mesma unidade. Unidades diferentes ficam em linhas separadas. */
export function totaisPorUnidade(
  linhas: LinhaReversao[] | null | undefined,
  campo: 'quantidade_comercial' | 'quantidade_estoque',
  unidade: 'unidade_comercial' | 'unidade_estoque',
) {
  const totais = new Map<string, number>()
  for (const linha of linhas || []) {
    const valor = linha[campo]
    if (valor == null || valor === '') continue
    const quantidade = Number(valor)
    if (!Number.isFinite(quantidade)) continue
    const um = (linha[unidade] || '—').trim() || '—'
    totais.set(um, (totais.get(um) || 0) + quantidade)
  }
  return [...totais.entries()].map(([um, quantidade]) => ({ unidade: um, quantidade }))
}

export function houveEntradaEstoque(linhas: LinhaReversao[] | null | undefined) {
  return (linhas || []).some((linha) => linha.cenario === 'com_estoque')
}

export function semEntradaEstoque(linhas: LinhaReversao[] | null | undefined) {
  const lista = linhas || []
  return lista.length > 0 && lista.every((linha) => linha.cenario === 'sem_estoque')
}

export const ROTULO_TIPO: Record<TipoReversao, string> = {
  sku: 'SKU recebido',
  caixa: 'Caixa inteira',
  pedido: 'Pedido inteiro',
}
