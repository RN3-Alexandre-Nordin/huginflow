import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { LEASE_AGENTE_MS } from '../../src/lib/print-agent/agent-session.ts'
import { HEARTBEAT_ONLINE_MS } from '../../src/lib/print-agent/heartbeat.ts'
import {
  avaliarDisponibilidadeImpressao,
  deveFecharModalEmissao,
  deveFecharPainelConexao,
  LEASE_OPERACIONAL_MS,
  mensagemListaImpressoras,
  type FatosDisponibilidade,
} from '../../src/lib/print-agent/disponibilidade.ts'

const agora = new Date('2026-12-16T12:00:00.000Z')

function fatos(parcial: Partial<FatosDisponibilidade>): FatosDisponibilidade {
  return {
    agora,
    sessao: {
      status: 'ativa',
      reservaAte: '2026-12-16T12:02:00.000Z',
      identidadeFisicaOk: true,
      leaseRenovadoEm: '2026-12-16T11:59:40.000Z',
    },
    ultimaSituacao: 'ativa',
    ultimoHeartbeatEm: '2026-12-16T11:59:00.000Z',
    estacaoAtiva: true,
    estacaoRevogadaEm: null,
    credencialAtiva: true,
    impressoraAtiva: true,
    impressoraBloqueada: false,
    impressoraAutorizada: true,
    trocaAberta: false,
    trocaEstado: null,
    trocaMotivo: null,
    ...parcial,
  }
}

describe('disponibilidade operacional da impressão', () => {
  it('mantém as janelas de heartbeat e lease', () => {
    assert.equal(HEARTBEAT_ONLINE_MS, 90_000)
    assert.equal(LEASE_AGENTE_MS, 40_000)
    assert.equal(LEASE_OPERACIONAL_MS, LEASE_AGENTE_MS)
  })

  it('1. HuginFlow respondendo não torna o agente online', () => {
    const resultado = avaliarDisponibilidadeImpressao(
      fatos({ ultimoHeartbeatEm: null, credencialAtiva: true, estacaoAtiva: true }),
    )
    assert.equal(resultado.codigo, 'agente_offline')
    assert.equal(resultado.presencaAgente, 'sem_comunicacao')
    assert.equal(resultado.impressaoDisponivel, false)
    assert.equal(resultado.identidadeFisicaAtual, false)
  })

  it('2. heartbeat vencido com sessão lógica aberta não confirma a identidade atual', () => {
    const resultado = avaliarDisponibilidadeImpressao(
      fatos({ ultimoHeartbeatEm: '2026-12-16T11:58:00.000Z' }),
    )
    assert.equal(resultado.codigo, 'agente_offline')
    assert.equal(resultado.sessaoOperacional, 'ativa')
    assert.equal(resultado.identidadeFisicaRegistrada, true)
    assert.equal(resultado.identidadeFisicaAtual, false)
    assert.equal(resultado.impressaoDisponivel, false)
  })

  it('3. agente online com impressora ainda sem identidade fica aguardando conexão', () => {
    const resultado = avaliarDisponibilidadeImpressao(
      fatos({
        sessao: {
          status: 'ativa',
          reservaAte: '2026-12-16T12:02:00.000Z',
          identidadeFisicaOk: false,
          leaseRenovadoEm: null,
        },
      }),
    )
    assert.equal(resultado.codigo, 'aguardando_conexao')
    assert.equal(resultado.rotulo, 'Aguardando conexão da impressora')
    assert.equal(resultado.impressaoDisponivel, false)
  })

  it('4. impressora disponível só com sessão, lease, agente, identidade, autorização e sem bloqueio', () => {
    const resultado = avaliarDisponibilidadeImpressao(fatos({}))
    assert.equal(resultado.codigo, 'impressora_disponivel')
    assert.equal(resultado.rotulo, 'Impressora disponível')
    assert.equal(resultado.impressaoDisponivel, true)
    assert.equal(resultado.identidadeFisicaAtual, true)
    assert.equal(resultado.leaseValido, true)
  })

  it('5. perda de comunicação do agente depois da conexão derruba a disponibilidade', () => {
    const conectada = avaliarDisponibilidadeImpressao(fatos({}))
    assert.equal(conectada.impressaoDisponivel, true)
    const perdida = avaliarDisponibilidadeImpressao(fatos({ ultimoHeartbeatEm: '2026-12-16T11:50:00.000Z' }))
    assert.equal(perdida.codigo, 'agente_offline')
    assert.equal(perdida.identidadeFisicaAtual, false)
    assert.equal(perdida.impressaoDisponivel, false)
  })

  it('6. impressora atual única autorizada não usa a mensagem de lista vazia', () => {
    assert.equal(
      mensagemListaImpressoras({
        estacaoSelecionada: true,
        selecionaveis: 0,
        autorizadasIds: ['atual'],
        atualId: 'atual',
      }),
      'A impressora selecionada é a única impressora autorizada para esta estação.',
    )
    assert.match(
      mensagemListaImpressoras({
        estacaoSelecionada: true,
        selecionaveis: 0,
        autorizadasIds: [],
        atualId: null,
      }) ?? '',
      /Nenhuma impressora ativa e autorizada/,
    )
  })

  it('7 e 8. o painel fecha sozinho só depois da impressora pedida ficar disponível', () => {
    assert.equal(
      deveFecharPainelConexao({
        acompanhando: true,
        impressaoDisponivel: false,
        sessaoId: 's1',
        sessaoAlvo: 's1',
      }),
      false,
    )
    assert.equal(
      deveFecharPainelConexao({
        acompanhando: true,
        impressaoDisponivel: true,
        sessaoId: 's1',
        sessaoAlvo: 's1',
      }),
      true,
    )
    assert.equal(
      deveFecharPainelConexao({
        acompanhando: false,
        impressaoDisponivel: true,
        sessaoId: 's1',
        sessaoAlvo: 's1',
      }),
      false,
    )
  })

  it('9 e 10. o modal fecha no envio e permanece em falha ou resultado indeterminado', () => {
    assert.equal(deveFecharModalEmissao('enviado'), true)
    assert.equal(deveFecharModalEmissao('falha_segura'), false)
    assert.equal(deveFecharModalEmissao('indeterminado'), false)
    assert.equal(deveFecharModalEmissao('em_execucao'), false)
  })

  it('lease vencido, troca e bloqueio impedem a impressão com o motivo real', () => {
    const lease = avaliarDisponibilidadeImpressao(fatos({
      sessao: {
        status: 'ativa',
        reservaAte: '2026-12-16T12:02:00.000Z',
        identidadeFisicaOk: true,
        leaseRenovadoEm: '2026-12-16T11:58:00.000Z',
      },
    }))
    assert.equal(lease.codigo, 'impressao_bloqueada')
    assert.equal(lease.motivo, 'lease_invalido')
    assert.equal(lease.identidadeFisicaAtual, false)

    const troca = avaliarDisponibilidadeImpressao(fatos({ trocaAberta: true, trocaEstado: 'falha', trocaMotivo: 'porta_ocupada' }))
    assert.equal(troca.motivo, 'porta_ocupada')

    const bloqueio = avaliarDisponibilidadeImpressao(fatos({ impressoraBloqueada: true }))
    assert.equal(bloqueio.motivo, 'impressora_bloqueada')

    const validando = avaliarDisponibilidadeImpressao(fatos({
      sessao: {
        status: 'ativa',
        reservaAte: '2026-12-16T12:02:00.000Z',
        identidadeFisicaOk: false,
        leaseRenovadoEm: '2026-12-16T11:59:50.000Z',
      },
    }))
    assert.equal(validando.codigo, 'validando_impressora')

    const expirada = avaliarDisponibilidadeImpressao(fatos({
      sessao: {
        status: 'ativa',
        reservaAte: '2026-12-16T11:59:00.000Z',
        identidadeFisicaOk: true,
        leaseRenovadoEm: '2026-12-16T11:59:40.000Z',
      },
    }))
    assert.equal(expirada.codigo, 'sessao_expirada')

    const encerrada = avaliarDisponibilidadeImpressao(fatos({
      sessao: {
        status: 'encerrada',
        reservaAte: '2026-12-16T12:02:00.000Z',
        identidadeFisicaOk: true,
        leaseRenovadoEm: '2026-12-16T11:59:40.000Z',
      },
    }))
    assert.equal(encerrada.codigo, 'sessao_encerrada')
  })
})
