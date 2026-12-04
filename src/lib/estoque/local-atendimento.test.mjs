/**
 * Disponibilidade de requisição sem saldo de local temporário.
 * Rodar: node --experimental-strip-types --import ./src/lib/estoque/requisicao-planilha/register-ts-ext.mjs --test src/lib/estoque/local-atendimento.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { alocarLotesFefo, somarSaldoSkuLocal } from './alocar-lotes-fefo.ts'
import {
  localEfetivoAtendimento,
  localElegivelParaAtendimento,
  saldoElegivelAtendimento,
} from './local-atendimento.ts'

function cliente({ local, saldos, erroLocal = null, consultas = null }) {
  return {
    from(table) {
      if (consultas) consultas.push(table)
      const api = {
        select() { return api },
        eq() { return api },
        not() { return api },
        gt() { return api },
        in() { return api },
        limit() { return api },
        maybeSingle: async () => ({
          data: table === 'cad_locais_estoque' ? local : null,
          error: table === 'cad_locais_estoque' ? erroLocal : null,
        }),
        then(resolve, reject) {
          return Promise.resolve({
            data: table === 'est_saldos' ? saldos : [],
            error: null,
          }).then(resolve, reject)
        },
      }
      return api
    },
  }
}

const saldoLote = [{
  quantidade: 8,
  lote_produto_id: 'lote-1',
  est_lotes_produto: { id: 'lote-1', numero_lote: 'L1', data_validade: '2026-12-01' },
}]

describe('saldo elegível para atendimento', () => {
  it('local definitivo usa só o saldo daquele local', () => {
    const definitivo = saldoElegivelAtendimento(4, { encontrado: true, ativo: true, temporario: false })
    const temporario = saldoElegivelAtendimento(6, { encontrado: true, ativo: true, temporario: true })
    assert.equal(definitivo + temporario, 4)
  })

  it('local ausente, inativo ou sem classificação não é elegível', () => {
    assert.equal(localElegivelParaAtendimento(null), false)
    assert.equal(localElegivelParaAtendimento(undefined), false)
    assert.equal(localElegivelParaAtendimento({ encontrado: false, ativo: true, temporario: false }), false)
    assert.equal(localElegivelParaAtendimento({ encontrado: true, ativo: false, temporario: false }), false)
    assert.equal(localElegivelParaAtendimento({ encontrado: true, ativo: true, temporario: true }), false)
    assert.equal(localElegivelParaAtendimento({ encontrado: true, ativo: true, temporario: false }), true)
    assert.equal(localElegivelParaAtendimento({ ativo: true, temporario: false }), false)
    assert.equal(localElegivelParaAtendimento({ encontrado: true, temporario: false }), false)
    assert.equal(localElegivelParaAtendimento({ encontrado: true, ativo: true }), false)
    assert.equal(localElegivelParaAtendimento({ temporario: false }), false)
    assert.equal(localElegivelParaAtendimento({}), false)
    assert.equal(saldoElegivelAtendimento(20, null), 0)
    assert.equal(saldoElegivelAtendimento(20, { encontrado: true, ativo: false, temporario: false }), 0)
    assert.equal(saldoElegivelAtendimento(20, { temporario: true }), 0)
    assert.equal(saldoElegivelAtendimento(7, { temporario: false }), 0)
    assert.equal(saldoElegivelAtendimento(7, { encontrado: true, ativo: true, temporario: false }), 7)
  })

  it('item vinculado usa o próprio local, não o local geral de baixa', () => {
    const geral = 'local-baixa'
    const vinculado = 'local-item'
    const efetivo = localEfetivoAtendimento(vinculado, geral)
    const semVinculo = localEfetivoAtendimento(null, geral)
    assert.equal(efetivo, vinculado)
    assert.equal(semVinculo, geral)
    assert.equal(localEfetivoAtendimento(null, null), '')
    const saldos = [
      { sku_id: 'sku', local_id: geral, quantidade: 2 },
      { sku_id: 'sku', local_id: vinculado, quantidade: 9 },
    ]
    const saldo = (localId) => saldos
      .filter((s) => s.local_id === localId)
      .reduce((acc, s) => acc + s.quantidade, 0)
    assert.equal(saldo(localEfetivoAtendimento(vinculado, geral)), 9)
    assert.equal(saldo(localEfetivoAtendimento(null, geral)), 2)
  })
})

describe('FEFO e local temporário', () => {
  it('não aloca saldo de local temporário', async () => {
    const r = await alocarLotesFefo(cliente({ local: { temporario: true }, saldos: saldoLote }), {
      empresa_id: 'emp',
      sku_id: 'sku',
      local_id: 'loc-temp',
      quantidade: 5,
    })
    assert.equal(r.quantidade_alocada, 0)
    assert.equal(r.quantidade_faltante, 5)
    assert.deepEqual(r.alocacoes, [])
  })

  it('aloca saldo de local definitivo', async () => {
    const r = await alocarLotesFefo(cliente({ local: { ativo: true, temporario: false }, saldos: saldoLote }), {
      empresa_id: 'emp',
      sku_id: 'sku',
      local_id: 'loc-def',
      quantidade: 5,
    })
    assert.equal(r.quantidade_alocada, 5)
    assert.equal(r.alocacoes[0].lote_produto_id, 'lote-1')
  })

  it('local ausente e falha de consulta não viram saldo insuficiente', async () => {
    await assert.rejects(
      () => alocarLotesFefo(cliente({ local: null, saldos: saldoLote }), {
        empresa_id: 'emp', sku_id: 'sku', local_id: 'sumiu', quantidade: 5,
      }),
      (err) => err.codigo === 'LOCAL_AUSENTE',
    )
    await assert.rejects(
      () => somarSaldoSkuLocal(cliente({ local: null, saldos: [{ quantidade: 4 }] }), {
        empresa_id: 'emp', sku_id: 'sku', local_id: 'sumiu',
      }),
      (err) => err.codigo === 'LOCAL_AUSENTE',
    )
    await assert.rejects(
      () => alocarLotesFefo(cliente({ local: null, saldos: saldoLote, erroLocal: { message: 'timeout' } }), {
        empresa_id: 'emp', sku_id: 'sku', local_id: 'loc', quantidade: 5,
      }),
      (err) => err.codigo === 'FALHA_CONSULTA_LOCAL',
    )
  })

  it('local inativo não é tratado como falta de saldo', async () => {
    await assert.rejects(
      () => alocarLotesFefo(cliente({ local: { ativo: false, temporario: false }, saldos: saldoLote }), {
        empresa_id: 'emp', sku_id: 'sku', local_id: 'loc-off', quantidade: 5,
      }),
      (err) => err.codigo === 'LOCAL_INATIVO',
    )
  })

  it('não consulta o cadastro de novo quando a classificação já veio carregada', async () => {
    const consultas = []
    const r = await alocarLotesFefo(cliente({
      local: { ativo: true, temporario: true },
      saldos: saldoLote,
      consultas,
    }), {
      empresa_id: 'emp',
      sku_id: 'sku',
      local_id: 'loc-def',
      quantidade: 3,
      classificacao: { encontrado: true, ativo: true, temporario: false },
    })
    assert.equal(r.quantidade_alocada, 3)
    assert.equal(consultas.includes('cad_locais_estoque'), false)
    assert.equal(consultas.includes('est_saldos'), true)
  })
})

describe('migration est_atender_requisicao', () => {
  const sql = readFileSync(
    new URL('../../../supabase/migrations/20261201190000_est_atender_requisicao_local_temporario.sql', import.meta.url),
    'utf8',
  )

  it('trava o local resolvido e rejeita temporário antes do movimento', () => {
    const inicio = sql.indexOf("v_local := NULLIF")
    const movimento = sql.lastIndexOf('est_registrar_movimento_atomico')
    const bloco = sql.slice(inicio, movimento)
    assert.ok(inicio > 0 && movimento > inicio)
    assert.match(bloco, /FROM public\.cad_locais_estoque l/)
    assert.match(bloco, /FOR UPDATE/)
    assert.match(bloco, /COALESCE\(l\.ativo, true\)/)
    assert.match(bloco, /l\.empresa_id = p_empresa_id/)
    assert.match(bloco, /temporario/)
    assert.match(sql, /LOCAL_TEMPORARIO: Locais temporários não podem ser utilizados para atendimento de requisições/)
    assert.equal(sql.includes('MESSAGE ='), false)
    assert.equal(sql.includes("role_global = 'superadmin'"), false)
    const travaLocais = sql.indexOf('ORDER BY l.id')
    const loop = sql.indexOf('FOR v_op IN')
    assert.ok(travaLocais > 0 && travaLocais < loop)
    assert.equal(sql.includes('CREATE OR REPLACE FUNCTION public.est_registrar_movimento_atomico'), false)
  })
})
