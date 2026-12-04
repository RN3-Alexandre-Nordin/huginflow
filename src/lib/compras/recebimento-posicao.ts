export type SituacaoRecebimento = 'pendente' | 'parcial' | 'recebido' | 'excedente'

export function situacaoRecebimento(pedido: number, recebido: number): SituacaoRecebimento {
  if (recebido <= 0) return 'pendente'
  if (recebido < pedido) return 'parcial'
  if (recebido === pedido) return 'recebido'
  return 'excedente'
}

export const SITUACAO_RECEBIMENTO_LABEL: Record<SituacaoRecebimento, string> = {
  pendente: 'Pendente',
  parcial: 'Parcial',
  recebido: 'Recebido',
  excedente: 'Excedente',
}

export function percentual(pedido: number, recebido: number) {
  if (pedido <= 0) return null
  return (recebido / pedido) * 100
}
