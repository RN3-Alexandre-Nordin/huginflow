import { espelharPedidoFunil as real } from '../espelhar-funil.ts'

export async function espelharPedidoFunil(client, pedidoId) {
  globalThis.__espelhosImportacao.push(pedidoId)
  return real(client, pedidoId)
}
