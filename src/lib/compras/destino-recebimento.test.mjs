/**
 * H08-C: rótulos e contrato da migration de recebimento temporário com movimento.
 * node --experimental-strip-types --import ./src/lib/estoque/requisicao-planilha/register-ts-ext.mjs --test src/lib/compras/destino-recebimento.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { rotuloDestinoHistorico, rotuloDestinoLeitura } from './destino-recebimento.ts'

const historicoApi = readFileSync(
  'src/app/api/compras/pedidos/[id]/historico-recebimentos/route.ts',
  'utf8',
)
const fechamentoPainel = readFileSync(
  'src/app/(app)/cockpit/compras/pedidos/[id]/caixas/[caixaId]/FechamentoCaixaPainel.tsx',
  'utf8',
)
const historicoUi = readFileSync(
  'src/app/(app)/cockpit/compras/pedidos/[id]/HistoricoRecebimentos.tsx',
  'utf8',
)

const migration = readFileSync(
  'supabase/migrations/20261201200000_com_caixa_temporario_movimento.sql',
  'utf8',
)
const transferencia = readFileSync('src/lib/estoque/operacoes-avancadas.ts', 'utf8')
const atendimento = readFileSync(
  'supabase/migrations/20261201190000_est_atender_requisicao_local_temporario.sql',
  'utf8',
)

describe('rótulo do histórico', () => {
  it('preserva recebimento temporário antigo sem movimento', () => {
    assert.equal(
      rotuloDestinoHistorico({ temporario: true, codigo_temporario: 'TMP-1', movimentou: false }),
      'TMP-1 (temporário, sem entrada de estoque)',
    )
  })

  it('mostra destino temporário quando houve entrada', () => {
    assert.equal(
      rotuloDestinoHistorico({
        temporario: true,
        codigo_temporario: 'TMP-1',
        nome: 'Doca',
        movimentou: true,
        quantidade_movimentada: 4,
        unidade_estoque: 'UN',
      }),
      'TMP-1 · Doca (temporário, 4 UN)',
    )
  })

  it('não trata movimento sem quantidade como ausência de entrada', () => {
    assert.equal(
      rotuloDestinoHistorico({
        temporario: true,
        codigo_temporario: 'TMP-1',
        nome: 'Doca',
        movimentou: true,
        quantidade_movimentada: null,
      }),
      'TMP-1 · Doca (temporário, quantidade movimentada indisponível)',
    )
  })

  it('não trata informação ausente como ausência de movimento', () => {
    assert.equal(
      rotuloDestinoHistorico({ temporario: true, codigo_temporario: 'TMP-1' }),
      'TMP-1 (temporário, informação de movimento indisponível)',
    )
    assert.equal(
      rotuloDestinoHistorico({ temporario: true, codigo_temporario: 'TMP-1', movimentou: null }),
      'TMP-1 (temporário, informação de movimento indisponível)',
    )
  })

  it('soma visual de várias leituras no mesmo destino pela quantidade movimentada', () => {
    assert.equal(
      rotuloDestinoHistorico({
        temporario: true,
        codigo_temporario: 'TMP-1',
        movimentou: true,
        quantidade_movimentada: 7,
        unidade_estoque: 'UN',
      }),
      'TMP-1 (temporário, 7 UN)',
    )
  })

  it('mantém local definitivo pelo nome', () => {
    assert.equal(rotuloDestinoHistorico({ nome: 'Almox', movimentou: true, quantidade_movimentada: 2, unidade_estoque: 'UN' }), 'Almox · 2 UN')
  })
})

describe('rótulo da leitura', () => {
  it('não chama de sem entrada uma leitura com movimento', () => {
    assert.equal(
      rotuloDestinoLeitura({
        codigoTemporario: 'TMP-1',
        localNome: 'Doca',
        movimentoSituacao: 'disponivel',
      }),
      'TMP-1 · Doca (temporário)',
    )
  })

  it('preserva leitura histórica sem movimento', () => {
    assert.equal(
      rotuloDestinoLeitura({ codigoTemporario: 'TMP-1', movimentoSituacao: 'ausente' }),
      'TMP-1 (temporário, sem entrada de estoque)',
    )
  })
})

describe('migration H08-C', () => {
  it('versão 2 da prévia movimenta a quantidade aceita no local temporário', () => {
    assert.match(migration, /'versao', 2/)
    assert.match(migration, /linha->>'fator_conversao' = '1' THEN \(linha->>'quantidade'\)::numeric/)
    assert.match(migration, /THEN v_local\.id::text/)
    assert.doesNotMatch(migration, /THEN 0 ELSE NULL END/)
  })

  it('reutiliza o motor de entrada sem tipo novo', () => {
    assert.match(migration, /v_modalidade IN \('padrao', 'temporario'\)/)
    assert.match(migration, /p_tipo => 'entrada'/)
    assert.match(migration, /public\.est_registrar_movimento_atomico/)
    assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.est_registrar_movimento_atomico/)
  })

  it('rejeita destino convencional com os dois campos e preserva os estados anteriores', () => {
    const inicio = migration.indexOf('ADD CONSTRAINT com_importado_leituras_destino_check')
    const fim = migration.indexOf('CREATE OR REPLACE FUNCTION public.com_caixa_plano_fechamento')
    const check = migration.slice(inicio, fim)
    assert.match(check, /local_id IS NOT NULL\s+AND local_temporario IS NULL/)
    assert.match(check, /local_id IS NULL\s+AND local_temporario IS NOT NULL/)
    assert.doesNotMatch(check, /local_id IS NOT NULL\s+OR local_temporario IS NOT NULL/)
    assert.match(
      check,
      /local_id IS NOT NULL\s+AND local_temporario IS NOT NULL\s+AND caixa_id IS NOT NULL\s+AND recebimento_id IS NOT NULL\s+AND quantidade_recebida IS NOT NULL\s+AND quantidade_recebida > 0/,
    )
    assert.doesNotMatch(
      check.slice(check.indexOf('local_temporario IS NOT NULL')),
      /movimento_id IS NOT NULL/,
    )
    assert.match(check, /recebimento_id IS NULL\s+AND movimento_id IS NULL\s+AND lote_entrada_id IS NULL\s+AND alocado_em IS NULL\s+AND local_id IS NULL\s+AND local_temporario IS NULL/)
    assert.match(migration, /Nao reescreve leituras historicas/)
  })

  it('quantidade movimentada vem do cardex e não da quantidade comercial', () => {
    const view = migration.slice(migration.indexOf('CREATE OR REPLACE VIEW public.com_vw_pedido_historico_recebimentos'))
    assert.match(view, /JOIN public\.est_movimentos m/)
    assert.match(view, /m\.empresa_id = l2\.empresa_id/)
    assert.match(view, /s\.unidade_estoque/)
    assert.match(view, /SELECT DISTINCT m\.id, m\.quantidade/)
    assert.match(view, /'quantidade_movimentada', y\.quantidade_movimentada/)
    assert.match(view, /'movimentou', y\.movimentou/)
    assert.doesNotMatch(view, /sum\(l\.quantidade_recebida\)/i)
    assert.match(view, /mov\.id IS NULL/)
  })
})

describe('contrato da API até a interface', () => {
  it('propaga movimentou e a quantidade movimentada', () => {
    assert.match(historicoApi, /movimentou\?: boolean \| null/)
    assert.match(historicoApi, /quantidade_movimentada\?: number \| string \| null/)
    assert.match(historicoApi, /movimentou: destino\.movimentou \?\? null/)
    assert.match(historicoApi, /quantidade_movimentada: destino\.quantidade_movimentada \?\? null/)
    assert.match(historicoUi, /rotuloDestinoHistorico\(destino\)/)
  })

  it('não usa a contagem de movimentos como quantidade de produto', () => {
    assert.doesNotMatch(fechamentoPainel, /numero\(resultado\.movimentos\)/)
    assert.match(fechamentoPainel, /Movimentações de estoque: \{resultado\.movimentos\}/)
    assert.match(fechamentoPainel, /quantidade_movimentar/)
  })
})

describe('fluxos preservados', () => {
  it('transferência não consulta a classificação temporário', () => {
    const inicio = transferencia.indexOf('export async function processarLoteTransferencia')
    const trecho = inicio >= 0 ? transferencia.slice(inicio, inicio + 12000) : transferencia
    assert.equal(trecho.includes('temporario'), false)
    assert.match(trecho, /p_tipo: 'transferencia'/)
  })

  it('não altera o bloqueio de requisição do H08-B', () => {
    assert.match(atendimento, /IF v_local_temporario IS TRUE THEN/)
    assert.doesNotMatch(migration, /est_atender_requisicao/)
  })
})
