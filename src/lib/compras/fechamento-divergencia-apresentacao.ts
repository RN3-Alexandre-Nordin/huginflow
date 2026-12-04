export type ItemDivergenciaApresentacao = {
  tipo: string
  pedido_item_id: string | null
  quantidade_prevista: number | null
  quantidade_encontrada: number | null
  diferenca: number | null
  codigo_lido: string | null
  descricao_informada: string | null
  sku_codigo: string | null
  unidade?: string | null
  observacao?: string | null
}

export type CatalogoDivergencia = {
  sku: string
  descricao: string
  unidade: string
}

export type TomDivergencia = 'falta' | 'excesso_fisico' | 'excesso_comercial' | 'produto_diferente' | 'previsto_nao_localizado' | 'outro'

export type LinhaDivergenciaApresentacao = {
  tipo: string
  rotulo: string
  tom: TomDivergencia
  sku: string
  descricao: string
  prevista: string
  conferida: string
  divergente: string
  unidade: string
}

const CLASSE: Record<string, { rotulo: string; tom: TomDivergencia }> = {
  falta: { rotulo: 'Falta', tom: 'falta' },
  sobra: { rotulo: 'Excesso físico', tom: 'excesso_fisico' },
  excesso_fisico: { rotulo: 'Excesso físico', tom: 'excesso_fisico' },
  excesso_comercial: { rotulo: 'Excesso comercial', tom: 'excesso_comercial' },
  produto_diferente: { rotulo: 'Produto diferente da composição', tom: 'produto_diferente' },
  previsto_nao_localizado: {
    rotulo: 'Produto previsto não localizado — quantidade prevista não informada',
    tom: 'previsto_nao_localizado',
  },
}

function textoQuantidade(valor: number | null | undefined) {
  if (valor == null || Number.isNaN(Number(valor))) return 'Não informada'
  return String(valor)
}

function textoPresente(valor: string | null | undefined) {
  const texto = valor?.trim()
  return texto ? texto : null
}

export function apresentarDivergencia(
  item: ItemDivergenciaApresentacao,
  catalogo?: CatalogoDivergencia | null,
): LinhaDivergenciaApresentacao {
  const classe = CLASSE[item.tipo] || { rotulo: item.tipo, tom: 'outro' as const }
  const skuCatalogo = textoPresente(catalogo?.sku) && catalogo?.sku !== '—' ? catalogo?.sku : null
  const unidadeLegada = textoPresente(item.observacao)?.match(/^Unidade:\s*(.+)$/)?.[1]?.trim() || null
  const unidadeHistorica = textoPresente(item.unidade) || unidadeLegada
  const historico = item.tipo === 'previsto_nao_localizado'
  const skuAtual = textoPresente(item.sku_codigo) || skuCatalogo || textoPresente(item.codigo_lido) || 'Não informado'
  const descricaoAtual = textoPresente(catalogo?.descricao) || textoPresente(item.descricao_informada) || 'Não informada'
  return {
    tipo: item.tipo,
    rotulo: classe.rotulo,
    tom: classe.tom,
    sku: historico
      ? textoPresente(item.codigo_lido) || textoPresente(item.sku_codigo) || skuCatalogo || 'Não informado'
      : skuAtual,
    descricao: historico
      ? textoPresente(item.descricao_informada) || textoPresente(catalogo?.descricao) || 'Não informada'
      : descricaoAtual,
    prevista: textoQuantidade(item.quantidade_prevista),
    conferida: textoQuantidade(item.quantidade_encontrada),
    divergente: item.tipo === 'previsto_nao_localizado' ? 'Não mensurável' : textoQuantidade(item.diferenca),
    unidade: unidadeHistorica || textoPresente(catalogo?.unidade) || 'Não informada',
  }
}
