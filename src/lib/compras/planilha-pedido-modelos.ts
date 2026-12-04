/** Layouts de planilha de pedido. Cada código novo entra aqui; a empresa escolhe um em Compras → Configuração. */
export const MODELOS_PLANILHA_PEDIDO = [
  {
    codigo: 'hugin_padrao',
    label: 'Padrão Hugin Flow',
    hint: 'Colunas: numero, fornecedor, item, quantidade. Opcionais: previsao, tipo, unidade, preco, codigo_fornecedor, descricao.',
  },
  {
    codigo: 'atlas',
    label: 'Atlas',
    hint: 'Aba Export: Plant, External Shipment ID, Caixa, 0MATERIAL, 0MATERIAL___T, DeliveryQty, 0STRGE_BIN, 0STOR_LOC.',
  },
] as const

export type PlanilhaPedidoModeloCodigo = (typeof MODELOS_PLANILHA_PEDIDO)[number]['codigo']

export const PLANILHA_PEDIDO_MODELO_PADRAO: PlanilhaPedidoModeloCodigo = 'hugin_padrao'

export function modeloPlanilhaPedido(codigo: string | null | undefined) {
  return MODELOS_PLANILHA_PEDIDO.find((m) => m.codigo === codigo) ?? null
}

export function isModeloPlanilhaPedido(codigo: string): codigo is PlanilhaPedidoModeloCodigo {
  return MODELOS_PLANILHA_PEDIDO.some((m) => m.codigo === codigo)
}
