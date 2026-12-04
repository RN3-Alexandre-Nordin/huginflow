/**
 * Critérios da Posição de Saldos.
 * Estoque próprio por local: produto resolvido ou local da empresa.
 * Saldo da empresa e poder de terceiros (consulta consolidada): produto resolvido.
 * Texto digitado sem UUID não conta como produto.
 *
 * @param {{
 *   aba?: string | null
 *   visao?: string | null
 *   skuId?: string | null
 *   skuTexto?: string | null
 *   localId?: string | null
 *   localDaEmpresa?: boolean
 * }} input
 * @returns {{ produto: string, local: string, consultar: boolean }}
 */
export function saldosCamposPendentes(input) {
  const aba = String(input.aba ?? 'proprio').trim()
  const visao = String(input.visao ?? 'por_local').trim() === 'total' ? 'total' : 'por_local'
  const skuId = String(input.skuId ?? '').trim()
  const skuTexto = String(input.skuTexto ?? '').trim()
  const localId = String(input.localId ?? '').trim()
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const skuOk = uuid.test(skuId)
  const localOk = Boolean(input.localDaEmpresa) && uuid.test(localId)
  const porLocal = aba === 'proprio' && visao === 'por_local'

  if (skuTexto && !skuOk) {
    const msg = 'Selecione um produto válido na lista de resultados.'
    return { produto: msg, local: '', consultar: false }
  }

  if (porLocal) {
    if (skuOk || localOk) return { produto: '', local: '', consultar: true }
    const msg = 'Informe um produto ou selecione um local específico.'
    return { produto: msg, local: msg, consultar: false }
  }

  if (!skuOk) {
    return { produto: 'Informe um produto para consultar.', local: '', consultar: false }
  }
  return { produto: '', local: '', consultar: true }
}
