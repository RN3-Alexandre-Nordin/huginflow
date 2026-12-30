import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  avaliarImpressaoRequisicao,
  podeConfirmarInicioSeparacao,
  rotuloStatusRequisicao,
} from './requisicao-picking.ts'
import { atenderRequisicao } from './processar-requisicao.ts'

const root = new URL('../../../', import.meta.url)

function src(rel) {
  return readFileSync(new URL(rel, root), 'utf8')
}

describe('P03 — separação de requisição', () => {
  it('permite imprimir e reimprimir requisição em separação', () => {
    const decisao = avaliarImpressaoRequisicao('em_separacao')
    assert.equal(decisao.ok, true)
    assert.equal(decisao.ok && decisao.avisoNaoAprovada, false)
    assert.equal(rotuloStatusRequisicao('em_separacao'), 'Em separação')
  })

  it('pede confirmação de início só em aprovada ou parcial', () => {
    assert.equal(podeConfirmarInicioSeparacao('aprovada'), true)
    assert.equal(podeConfirmarInicioSeparacao('atendida_parcial'), true)
    assert.equal(podeConfirmarInicioSeparacao('em_separacao'), false)
    assert.equal(podeConfirmarInicioSeparacao('rascunho'), false)
    assert.equal(podeConfirmarInicioSeparacao('pendente_aprovacao'), false)
    assert.equal(podeConfirmarInicioSeparacao('atendida_total'), false)
  })

  it('o atendimento em JS aceita em_separacao e preserva aprovada e parcial', async () => {
    const statuses = []
    const client = {
      from(table) {
        const b = {
          select() { return b },
          eq() { return b },
          in() { return b },
          order() { return b },
          maybeSingle: async () => ({ data: null, error: null }),
          single: async () => {
            if (table === 'est_requisicoes') {
              return { data: { id: 'req-1', status: statuses.shift(), numero: 'REQ-1' }, error: null }
            }
            return { data: null, error: { message: 'missing' } }
          },
          then(resolve, reject) {
            return Promise.resolve({ data: [], error: null }).then(resolve, reject)
          },
        }
        return b
      },
      rpc: async () => ({ data: { sucesso: false, mensagem: 'rpc' }, error: null }),
    }

    statuses.push('em_separacao')
    const emSep = await atenderRequisicao(
      { empresa_id: 'emp-1', requisicao_id: 'req-1', usuario_id: 'u1' },
      client,
    )
    assert.equal(emSep.sucesso, false)
    assert.doesNotMatch(emSep.mensagem, /não pode ser atendida no momento/)

    statuses.push('rascunho')
    const rascunho = await atenderRequisicao(
      { empresa_id: 'emp-1', requisicao_id: 'req-1', usuario_id: 'u1' },
      client,
    )
    assert.equal(rascunho.sucesso, false)
    assert.match(rascunho.mensagem, /não pode ser atendida no momento/)
  })

  it('a migration é aditiva e preserva o motor de atendimento', () => {
    const sql = src('supabase/migrations/20261222160000_p03_requisicao_em_separacao.sql')
    assert.match(sql, /em_separacao/)
    assert.match(sql, /separacao_iniciada_em/)
    assert.match(sql, /separacao_iniciada_por/)
    assert.match(sql, /iniciar_separacao/)
    assert.match(sql, /v_status NOT IN \('aprovada', 'atendida_parcial', 'em_separacao'\)/)
    assert.match(sql, /hugin.req_transicao/)
    assert.match(sql, /pg_advisory_xact_lock/)
    assert.match(sql, /FOR UPDATE/)
    assert.match(sql, /AUDITORIA_REQUISICAO_PROTEGIDA/)
    assert.match(sql, /est_registrar_movimento_atomico/)
    assert.doesNotMatch(sql, /CREATE TABLE/)
    assert.doesNotMatch(sql, /DROP FUNCTION/)
  })

  it('a action de início usa a intenção da RPC e não envia usuário do navegador', () => {
    const actions = src('src/app/(app)/cockpit/estoque/requisicoes/actions.ts')
    assert.match(actions, /iniciarSeparacaoRequisicaoAction/)
    assert.match(actions, /p_intencao: 'iniciar_separacao'/)
    assert.doesNotMatch(actions, /separacao_iniciada_por/)
    const processar = src('src/lib/estoque/processar-requisicao.ts')
    assert.match(processar, /req.status !== 'em_separacao'/)
  })

  it('a UI cobre badge, filtro, fila, relatório e modal de confirmação', () => {
    const lista = src('src/app/(app)/cockpit/estoque/requisicoes/page.tsx')
    const detalhe = src('src/app/(app)/cockpit/estoque/requisicoes/[id]/page.tsx')
    const painel = src('src/app/(app)/cockpit/estoque/requisicoes/[id]/AtendimentoPanel.tsx')
    const imprimir = src('src/app/(app)/cockpit/estoque/requisicoes/[id]/ImprimirRequisicaoButton.tsx')
    const cockpit = src('src/app/(app)/cockpit/estoque-cockpit-actions.ts')
    const relatorio = src('src/components/estoque/relatorios/ReportFiltersForm.tsx')

    assert.match(lista, /Em separação/)
    assert.match(lista, /em_separacao/)
    assert.match(detalhe, /Em separação/)
    assert.match(painel, /status === 'em_separacao'/)
    assert.match(painel, /Atender seleção/)
    assert.match(imprimir, /Iniciar separação/)
    assert.match(imprimir, /Deseja alterar a situação desta requisição para Em separação\?/)
    assert.match(imprimir, /Somente imprimir/)
    assert.match(imprimir, /Confirmar separação/)
    assert.match(imprimir, /picking-list/)
    assert.match(cockpit, /'em_separacao'/)
    assert.match(relatorio, /em_separacao/)
  })
})
