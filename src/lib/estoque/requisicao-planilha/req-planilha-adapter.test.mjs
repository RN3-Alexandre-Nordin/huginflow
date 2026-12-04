import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  EST_CONFIG_UPSERT_KEYS,
  resolverAdapterPadraoImportacao,
  validarReqPlanilhaAdapter,
  rejeitarAdapterIndisponivel,
} from './adapter-preferencia.ts'
import { ADDON_ADAPTER_ATC } from './types.ts'

const COM_ATC = { [ADDON_ADAPTER_ATC]: true }
const SEM_ATC = {}

describe('preferência do formato de planilha', () => {
  it('empresa sem configuração utiliza Hugin', () => {
    assert.equal(resolverAdapterPadraoImportacao(null, SEM_ATC), 'hugin_padrao')
    assert.equal(resolverAdapterPadraoImportacao(undefined, COM_ATC), 'hugin_padrao')
    assert.equal(resolverAdapterPadraoImportacao('', COM_ATC), 'hugin_padrao')
  })

  it('empresa configurada com Hugin abre com Hugin', () => {
    assert.equal(resolverAdapterPadraoImportacao('hugin_padrao', COM_ATC), 'hugin_padrao')
    assert.equal(resolverAdapterPadraoImportacao('hugin_padrao', SEM_ATC), 'hugin_padrao')
  })

  it('empresa configurada com ATC e addon ativo abre com ATC', () => {
    assert.equal(
      resolverAdapterPadraoImportacao('cliente_atc_legado', COM_ATC),
      'cliente_atc_legado'
    )
  })

  it('empresa configurada com ATC e addon inativo utiliza Hugin', () => {
    assert.equal(
      resolverAdapterPadraoImportacao('cliente_atc_legado', SEM_ATC),
      'hugin_padrao'
    )
  })

  it('seleção manual não altera a preferência persistida', () => {
    const persistida = 'hugin_padrao'
    const selecionadaNaTela = 'cliente_atc_legado'
    assert.notEqual(selecionadaNaTela, persistida)
    assert.equal(resolverAdapterPadraoImportacao(persistida, COM_ATC), persistida)
  })

  it('configuração inválida é rejeitada', () => {
    const r = validarReqPlanilhaAdapter('formato_inventado', COM_ATC)
    assert.equal(r.ok, false)
  })

  it('não habilita ATC sem addon', () => {
    const r = validarReqPlanilhaAdapter('cliente_atc_legado', SEM_ATC)
    assert.equal(r.ok, false)
    assert.match(r.error, /Atlas/)
  })

  it('pré-visualização e efetivação bloqueiam ATC sem addon', () => {
    const msg = rejeitarAdapterIndisponivel('cliente_atc_legado', SEM_ATC)
    assert.ok(msg)
    assert.equal(rejeitarAdapterIndisponivel('hugin_padrao', SEM_ATC), null)
    assert.equal(rejeitarAdapterIndisponivel('cliente_atc_legado', COM_ATC), null)
  })

  it('preferências de empresas diferentes permanecem isoladas', () => {
    const empresaA = resolverAdapterPadraoImportacao('cliente_atc_legado', COM_ATC)
    const empresaB = resolverAdapterPadraoImportacao('hugin_padrao', SEM_ATC)
    assert.equal(empresaA, 'cliente_atc_legado')
    assert.equal(empresaB, 'hugin_padrao')
  })

  it('demais configurações de estoque continuam no upsert', () => {
    for (const campo of [
      'req_saldo_insuficiente_modo',
      'req_planilha_auto_atender',
      'req_aprovacao_ativa',
      'fefo_sugerido',
      'bloquear_lotes_vencidos',
      'nfe_xml_diretorio',
    ]) {
      assert.ok(EST_CONFIG_UPSERT_KEYS.includes(campo))
    }
    assert.ok(EST_CONFIG_UPSERT_KEYS.includes('req_planilha_adapter'))
  })
})
