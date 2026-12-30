import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const root = new URL('../../../', import.meta.url)

function src(rel) {
  return readFileSync(new URL(rel, root), 'utf8')
}

describe('REQ-01 — observação e transições de requisição', () => {
  it('a migration cria RPC de observação, auditoria e retornos sem mexer no atendimento', () => {
    const sql = src('supabase/migrations/20261230110000_req01_observacao_transicoes.sql')
    assert.match(sql, /est_atualizar_observacao_requisicao/)
    assert.match(sql, /est_requisicao_transicoes/)
    assert.match(sql, /retornar_aprovacao/)
    assert.match(sql, /desfazer_separacao/)
    assert.match(sql, /p_motivo text DEFAULT NULL/)
    assert.match(sql, /pg_advisory_xact_lock/)
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
    assert.match(sql, /HISTORICO_TRANSICAO_PROTEGIDO/)
    assert.match(sql, /REVOKE UPDATE ON TABLE public.est_requisicoes FROM authenticated/)
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public.est_atender_requisicao/)
    assert.doesNotMatch(sql, /est_registrar_movimento_atomico/)
    assert.doesNotMatch(sql, /UPDATE public.est_saldos/)
  })

  it('a tela de detalhe edita observação existente e vazia, sem duplicar o campo', () => {
    const detalhe = src('src/app/(app)/cockpit/estoque/requisicoes/[id]/page.tsx')
    const obs = src('src/app/(app)/cockpit/estoque/requisicoes/[id]/ObservacaoRequisicao.tsx')
    const form = src('src/app/(app)/cockpit/estoque/requisicoes/novo/RequisicaoForm.tsx')
    assert.match(obs, /Observação \/ Finalidade do Pedido/)
    assert.match(obs, /Salvar observação/)
    assert.match(obs, /observacao \?\? ''/)
    assert.match(detalhe, /ObservacaoRequisicao/)
    assert.match(detalhe, /req_aprovacao_ativa/)
    assert.match(detalhe, /Decisão registrada/)
    assert.match(detalhe, /Workflow/)
    assert.doesNotMatch(detalhe, /Workflow \/ Observação/)
    assert.match(form, /Observação \/ Finalidade do Pedido/)
  })

  it('as actions usam RPC e não fazem UPDATE direto em est_requisicoes', () => {
    const actions = src('src/app/(app)/cockpit/estoque/requisicoes/actions.ts')
    assert.match(actions, /est_atualizar_observacao_requisicao/)
    assert.match(actions, /p_intencao: 'retornar_aprovacao'/)
    assert.match(actions, /p_intencao: 'desfazer_separacao'/)
    assert.match(actions, /p_motivo: motivoLimpo/)
    assert.doesNotMatch(actions, /from\('est_requisicoes'\)/)
  })

  it('o painel preserva ações operacionais e exige motivo no retorno', () => {
    const painel = src('src/app/(app)/cockpit/estoque/requisicoes/[id]/AtendimentoPanel.tsx')
    const alterar = src('src/app/(app)/cockpit/estoque/requisicoes/[id]/AlterarStatusRequisicao.tsx')
    assert.match(painel, /Atender seleção/)
    assert.match(painel, /AlterarStatusRequisicao/)
    assert.match(alterar, /Alterar status/)
    assert.match(alterar, /Motivo/)
    assert.match(alterar, /Confirmar retorno/)
    assert.match(alterar, /Status atual/)
    assert.match(alterar, /Destino/)
    assert.match(alterar, /disabled=\{isPending\}/)
  })
})
