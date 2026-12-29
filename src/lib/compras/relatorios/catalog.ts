import type { LucideIcon } from 'lucide-react'
import {
  BarChart3,
  ShieldCheck,
  Truck,
  GitCompare,
  BadgeDollarSign,
  Undo2,
  Banknote,
  Hourglass,
  Hash,
  ShoppingCart,
} from 'lucide-react'

export type ComprasReportFilterKey =
  | 'periodo'
  | 'tipo'
  | 'sku_codigo'
  | 'situacao'
  | 'status'
  | 'fornecedor'
  | 'pedido'
  | 'caixa'
  | 'tipo_divergencia'

export type ComprasReportDef = {
  slug: string
  title: string
  description: string
  icon: LucideIcon
  filters: ComprasReportFilterKey[]
  columns: Array<{ key: string; label: string; format?: 'money' | 'number' | 'qtd' }>
  atlasOnly?: boolean
}

export const COMPRAS_REPORTS: ComprasReportDef[] = [
  {
    slug: 'compras-por-tipo',
    title: 'Compras por tipo',
    description: 'Pedidos do período, separados em material, consumo e serviço',
    icon: BarChart3,
    filters: ['periodo', 'tipo'],
    columns: [
      { key: 'data', label: 'Data' },
      { key: 'numero', label: 'Pedido' },
      { key: 'fornecedor', label: 'Fornecedor' },
      { key: 'tipo', label: 'Tipo' },
      { key: 'status', label: 'Status' },
      { key: 'valor', label: 'Valor', format: 'money' },
    ],
  },
  {
    slug: 'quem-liberou',
    title: 'Quem liberou',
    description: 'Quem aprovou ou recusou cada nível do pedido',
    icon: ShieldCheck,
    filters: ['periodo'],
    columns: [
      { key: 'pedido', label: 'Pedido' },
      { key: 'fornecedor', label: 'Fornecedor' },
      { key: 'nivel', label: 'Nível' },
      { key: 'quem', label: 'Quem' },
      { key: 'decisao', label: 'Decisão' },
      { key: 'motivo', label: 'Motivo' },
      { key: 'quando', label: 'Quando' },
    ],
  },
  {
    slug: 'a-chegar',
    title: 'A chegar',
    description: 'Material produtivo aprovado e ainda não recebido',
    icon: Truck,
    filters: [],
    columns: [
      { key: 'numero', label: 'Pedido' },
      { key: 'fornecedor', label: 'Fornecedor' },
      { key: 'previsao', label: 'Previsão' },
      { key: 'valor', label: 'Valor', format: 'money' },
    ],
  },
  {
    slug: 'divergencias',
    title: 'Divergências',
    description: 'Quantidade recebida diferente da quantidade do pedido',
    icon: GitCompare,
    filters: ['periodo', 'sku_codigo'],
    columns: [
      { key: 'data', label: 'Data' },
      { key: 'pedido', label: 'Pedido' },
      { key: 'item', label: 'Item' },
      { key: 'qtd_pedido', label: 'Qtd pedido', format: 'number' },
      { key: 'divergencia', label: 'Diferença', format: 'number' },
    ],
  },
  {
    slug: 'divergencias-caixa',
    title: 'Divergências por caixa',
    description: 'Divergências do fechamento efetivado da conferência por caixa',
    icon: GitCompare,
    atlasOnly: true,
    filters: ['periodo', 'fornecedor', 'pedido', 'caixa', 'sku_codigo', 'tipo_divergencia'],
    columns: [
      { key: 'pedido', label: 'Pedido' },
      { key: 'fornecedor', label: 'Fornecedor' },
      { key: 'caixa', label: 'Caixa' },
      { key: 'codigo', label: 'Código' },
      { key: 'descricao', label: 'Descrição' },
      { key: 'unidade', label: 'Unidade' },
      { key: 'qtd_prevista', label: 'Qtd prevista', format: 'qtd' },
      { key: 'qtd_fisica', label: 'Qtd física', format: 'number' },
      { key: 'qtd_recebida', label: 'Qtd recebida', format: 'number' },
      { key: 'qtd_divergente', label: 'Qtd divergente', format: 'number' },
      { key: 'tipo', label: 'Tipo' },
      { key: 'operador', label: 'Operador' },
      { key: 'aprovador', label: 'Aprovação' },
      { key: 'data_fechamento', label: 'Fechamento' },
      { key: 'observacao', label: 'Observações' },
    ],
  },
  {
    slug: 'preco-divergente',
    title: 'Preço divergente',
    description: 'Preço da nota diferente do preço do pedido',
    icon: BadgeDollarSign,
    filters: ['periodo', 'sku_codigo'],
    columns: [
      { key: 'nota', label: 'Nota' },
      { key: 'pedido', label: 'Pedido' },
      { key: 'item', label: 'Item' },
      { key: 'preco_pedido', label: 'Preço pedido', format: 'money' },
      { key: 'preco_nota', label: 'Preço nota', format: 'money' },
      { key: 'diferenca', label: 'Diferença', format: 'money' },
    ],
  },
  {
    slug: 'devolucoes',
    title: 'Devoluções',
    description: 'O que voltou ao fornecedor, com o motivo',
    icon: Undo2,
    filters: ['periodo', 'status'],
    columns: [
      { key: 'data', label: 'Data' },
      { key: 'numero', label: 'Devolução' },
      { key: 'fornecedor', label: 'Fornecedor' },
      { key: 'item', label: 'Item' },
      { key: 'quantidade', label: 'Qtd', format: 'number' },
      { key: 'motivo', label: 'Motivo' },
      { key: 'status', label: 'Status' },
    ],
  },
  {
    slug: 'custo-ultima-compra',
    title: 'Custo da última compra',
    description: 'Item mais frete rateado da última nota confirmada',
    icon: Banknote,
    filters: ['sku_codigo'],
    columns: [
      { key: 'sku', label: 'SKU' },
      { key: 'nome', label: 'Nome' },
      { key: 'valor', label: 'Custo', format: 'money' },
      { key: 'nota', label: 'Nota' },
      { key: 'atualizado', label: 'Atualizado' },
    ],
  },
  {
    slug: 'pre-titulos-parados',
    title: 'Pré-títulos parados',
    description: 'Notas confirmadas que ainda aguardam o contas a pagar',
    icon: Hourglass,
    filters: [],
    columns: [
      { key: 'numero', label: 'Pré-título' },
      { key: 'fornecedor', label: 'Fornecedor' },
      { key: 'nota', label: 'Nota' },
      { key: 'valor', label: 'Valor', format: 'money' },
      { key: 'vencimento', label: 'Vencimento' },
      { key: 'dias', label: 'Dias' },
    ],
  },
  {
    slug: 'onde-esta-serie',
    title: 'Onde está a série',
    description: 'Cada peça em estoque, em terceiro ou baixada',
    icon: Hash,
    filters: ['sku_codigo', 'situacao'],
    columns: [
      { key: 'sku', label: 'SKU' },
      { key: 'nome', label: 'Nome' },
      { key: 'numero', label: 'Série' },
      { key: 'situacao', label: 'Situação' },
      { key: 'onde', label: 'Onde' },
    ],
  },
  {
    slug: 'necessidade-compras',
    title: 'Necessidade de Compras',
    description:
      'SKUs elegíveis à reposição, com saldo disponível, requisições, compras pendentes e quantidade sugerida',
    icon: ShoppingCart,
    filters: ['sku_codigo', 'fornecedor'],
    columns: [
      { key: 'sku', label: 'SKU' },
      { key: 'descricao', label: 'Descrição' },
      { key: 'classe_abc', label: 'ABC' },
      { key: 'fornecedor', label: 'Fornecedor padrão' },
      { key: 'unidade_estoque', label: 'Unidade' },
      { key: 'saldo_atual', label: 'Saldo atual', format: 'number' },
      { key: 'estoque_minimo', label: 'Estoque mínimo', format: 'number' },
      { key: 'ponto_reposicao', label: 'Ponto de reposição', format: 'number' },
      { key: 'estoque_maximo', label: 'Estoque máximo', format: 'number' },
      { key: 'lead_time_dias', label: 'Lead time' },
      { key: 'qtd_pendente', label: 'Compras pendentes aprovadas', format: 'number' },
      { key: 'qtd_aguardando_aprovacao', label: 'Compras aguardando aprovação', format: 'number' },
      { key: 'qtd_prevista_horizonte', label: 'Compras dentro do horizonte', format: 'number' },
      { key: 'qtd_requisicoes_pendentes', label: 'Requisições pendentes', format: 'number' },
      { key: 'saldo_disponivel', label: 'Saldo disponível', format: 'number' },
      { key: 'posicao_projetada', label: 'Posição no horizonte', format: 'number' },
      { key: 'posicao_total', label: 'Posição total', format: 'number' },
      { key: 'proxima_chegada', label: 'Próxima chegada' },
      { key: 'quantidade_sugerida', label: 'Quantidade sugerida', format: 'number' },
      { key: 'situacao', label: 'Situação' },
    ],
  },
]

export function getComprasReportBySlug(slug: string): ComprasReportDef | undefined {
  return COMPRAS_REPORTS.find((r) => r.slug === slug)
}

export const COMPRAS_RESUMO_LABEL: Record<string, string> = {
  total_count: 'Linhas',
  total_valor: 'Valor',
  aprovados: 'Aprovados',
  recusados: 'Recusados',
  faltas: 'Faltas',
  sobras: 'Sobras físicas',
  produtos_diferentes: 'Produtos diferentes',
  saldo_comercial: 'Não recebidas por saldo',
  total_quantidade: 'Quantidade',
  comprar: 'Comprar',
  acompanhar: 'Acompanhar',
  avaliar: 'Avaliar',
  incompletos: 'Cadastro incompleto',
  criticos: 'Estoque crítico',
}
