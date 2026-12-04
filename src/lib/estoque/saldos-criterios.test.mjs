import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { saldosCamposPendentes } from './saldos-criterios.mjs'

const sku = '8c0cdf8b-a378-42fa-8614-13f6266ad759'
const local = '11111111-1111-4111-8111-111111111111'

describe('saldosCamposPendentes', () => {
  it('saldo por local exige produto ou local da empresa', () => {
    const vazio = saldosCamposPendentes({
      aba: 'proprio',
      visao: 'por_local',
      localDaEmpresa: false,
    })
    assert.equal(vazio.consultar, false)
    assert.match(vazio.produto, /produto ou selecione um local/)

    assert.equal(
      saldosCamposPendentes({
        aba: 'proprio',
        visao: 'por_local',
        skuId: sku,
        localDaEmpresa: false,
      }).consultar,
      true,
    )
    assert.equal(
      saldosCamposPendentes({
        aba: 'proprio',
        visao: 'por_local',
        localId: local,
        localDaEmpresa: true,
      }).consultar,
      true,
    )
    assert.equal(
      saldosCamposPendentes({
        aba: 'proprio',
        visao: 'por_local',
        skuId: sku,
        localId: local,
        localDaEmpresa: true,
      }).consultar,
      true,
    )
  })

  it('saldo da empresa e terceiros exigem produto', () => {
    const empresa = saldosCamposPendentes({ aba: 'proprio', visao: 'total' })
    assert.equal(empresa.consultar, false)
    assert.equal(empresa.produto, 'Informe um produto para consultar.')
    assert.equal(
      saldosCamposPendentes({ aba: 'proprio', visao: 'total', skuId: sku }).consultar,
      true,
    )
    const terceiros = saldosCamposPendentes({ aba: 'terceiros', visao: 'por_local' })
    assert.equal(terceiros.consultar, false)
    assert.equal(
      saldosCamposPendentes({ aba: 'terceiros', skuId: sku }).consultar,
      true,
    )
  })

  it('texto sem seleção não consulta', () => {
    const pend = saldosCamposPendentes({
      aba: 'proprio',
      visao: 'por_local',
      skuTexto: 'parafuso',
      localId: local,
      localDaEmpresa: true,
    })
    assert.equal(pend.consultar, false)
    assert.match(pend.produto, /Selecione um produto válido/)
  })
})
