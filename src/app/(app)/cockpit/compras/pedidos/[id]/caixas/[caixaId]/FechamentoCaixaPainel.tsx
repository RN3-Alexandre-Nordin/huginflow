'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  anotarDivergenciaCaixa,
  decidirFechamentoCaixa,
  efetivarFechamentoCaixa,
  listarLocaisDestinoCaixa,
  preverFechamentoCaixa,
  registrarProdutoDiferenteCaixa,
  solicitarFechamentoCaixa,
  type FechamentoCaixa,
  type PreviaFechamento,
  type ResultadoEfetivacao,
} from './fechamento-caixa-actions'

const TIPO: Record<string, string> = {
  falta: 'Falta',
  sobra: 'Sobra',
  produto_diferente: 'Produto diferente',
}

function numero(valor: number | null) {
  if (valor == null) return 'Não informada'
  return String(valor)
}

function textoPorUnidade(
  totais: PreviaFechamento['totais'] | undefined,
  campo: 'quantidade_recebivel' | 'quantidade_excedente' | 'quantidade_nao_recebida_saldo' | 'quantidade_faltante' | 'quantidade_movimentar',
) {
  const partes = (totais || [])
    .filter((total) => total[campo] != null && Number(total[campo]) !== 0)
    .map((total) => `${total[campo]} ${total.unidade}`)
  return partes.length > 0 ? partes.join(' e ') : null
}

export default function FechamentoCaixaPainel({
  pedidoId,
  caixaId,
  ativo,
  inicial,
  onOcupacao,
}: {
  pedidoId: string
  caixaId: string
  ativo: boolean
  inicial: FechamentoCaixa | null
  onOcupacao?: (ocupado: boolean) => void
}) {
  const [fechamento, setFechamento] = useState<FechamentoCaixa | null>(inicial)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [codigo, setCodigo] = useState('')
  const [descricao, setDescricao] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const [notaProduto, setNotaProduto] = useState('')
  const [notaDecisao, setNotaDecisao] = useState('')
  const [modalidade, setModalidade] = useState<'padrao' | 'temporario' | 'nenhum'>('padrao')
  const [localId, setLocalId] = useState('')
  const [locais, setLocais] = useState<{ id: string; codigo: string; nome: string }[]>([])
  const [previa, setPrevia] = useState<PreviaFechamento | null>(null)
  const [resultado, setResultado] = useState<ResultadoEfetivacao | null>(null)
  const [requisicaoId, setRequisicaoId] = useState(() => crypto.randomUUID())
  const [assinaturaConfirmada, setAssinaturaConfirmada] = useState<string | null>(null)
  const previaSeq = useRef(0)

  useEffect(() => {
    onOcupacao?.(ocupado)
  }, [ocupado, onOcupacao])

  useEffect(() => {
    if (fechamento?.status !== 'aprovada') return
    listarLocaisDestinoCaixa().then((lista) => {
      if (!lista.error) setLocais(lista.locais)
    })
  }, [fechamento?.status])

  async function solicitar() {
    setOcupado(true)
    setErro(null)
    const resultado = await solicitarFechamentoCaixa(pedidoId, caixaId)
    setOcupado(false)
    if (resultado.error || !resultado.fechamento) {
      setErro(resultado.error || 'Não foi possível solicitar o fechamento.')
      return
    }
    setFechamento(resultado.fechamento)
    descartarPrevia()
    setNotaDecisao('')
  }

  async function registrarProduto(event: FormEvent) {
    event.preventDefault()
    if (!fechamento) return
    const qtd = Number(quantidade.replace(',', '.'))
    if (!Number.isFinite(qtd) || qtd <= 0) {
      setErro('Informe a quantidade encontrada.')
      return
    }
    setOcupado(true)
    setErro(null)
    const resultado = await registrarProdutoDiferenteCaixa({
      pedidoId,
      caixaId,
      fechamentoId: fechamento.id,
      codigo,
      descricao,
      quantidade: qtd,
      observacao: notaProduto,
    })
    setOcupado(false)
    if (resultado.error || !resultado.fechamento) {
      setErro(resultado.error || 'Não foi possível registrar o produto.')
      return
    }
    setFechamento(resultado.fechamento)
    setCodigo('')
    setDescricao('')
    setQuantidade('')
    setNotaProduto('')
  }

  async function anotar(itemId: string, observacao: string) {
    setErro(null)
    const resultado = await anotarDivergenciaCaixa(pedidoId, caixaId, itemId, observacao)
    if (resultado.error || !resultado.fechamento) {
      setErro(resultado.error || 'Não foi possível gravar a observação.')
      return
    }
    setFechamento(resultado.fechamento)
  }

  async function decidir(decisao: 'aprovar' | 'rejeitar') {
    if (!fechamento) return
    setOcupado(true)
    setErro(null)
    const resultado = await decidirFechamentoCaixa(pedidoId, caixaId, fechamento.id, decisao, notaDecisao)
    setOcupado(false)
    if (resultado.error || !resultado.fechamento) {
      setErro(resultado.error || 'Não foi possível registrar a decisão.')
      return
    }
    setFechamento(resultado.fechamento)
    descartarPrevia()
  }

  function descartarPrevia() {
    previaSeq.current += 1
    setPrevia(null)
  }

  async function prever() {
    if (!fechamento) return
    const seq = previaSeq.current + 1
    previaSeq.current = seq
    const tentativaId = fechamento.id
    const modalidadePedida = modalidade
    const localPedido = modalidadePedida === 'temporario' ? localId || null : null
    setOcupado(true)
    setErro(null)
    const resposta = await preverFechamentoCaixa(caixaId, tentativaId, modalidadePedida, localPedido)
    setOcupado(false)
    if (seq !== previaSeq.current) return
    if (modalidadePedida !== modalidade || localPedido !== (modalidade === 'temporario' ? localId || null : null) || tentativaId !== fechamento.id) return
    if (resposta.error || !resposta.previa) {
      setErro(resposta.error || 'Não foi possível montar a prévia.')
      return
    }
    setPrevia(resposta.previa)
  }

  async function confirmar() {
    if (!fechamento || !previa?.assinatura_previa || !previa.tentativa_id) return
    const tentativaId = previa.tentativa_id
    const previaConfirmada = previa
    const requisicao =
      assinaturaConfirmada === previaConfirmada.assinatura_previa ? requisicaoId : crypto.randomUUID()
    if (requisicao !== requisicaoId) setRequisicaoId(requisicao)
    setAssinaturaConfirmada(previaConfirmada.assinatura_previa)
    setOcupado(true)
    setErro(null)
    const resposta = await efetivarFechamentoCaixa(
      pedidoId,
      caixaId,
      tentativaId,
      previaConfirmada.modalidade,
      previaConfirmada.local_id,
      requisicao,
      previaConfirmada.assinatura_previa,
    )
    setOcupado(false)
    if (resposta.error || !resposta.resultado?.ok) {
      const mensagem = resposta.error || 'O fechamento não foi efetivado.'
      if (mensagem.toLowerCase().includes('prévia')) {
        descartarPrevia()
        setErro('A prévia não corresponde mais ao fechamento. Consulte a prévia de novo e confirme o resultado apresentado.')
        return
      }
      setErro(mensagem)
      return
    }
    setResultado(resposta.resultado)
    setAssinaturaConfirmada(null)
    setRequisicaoId(crypto.randomUUID())
  }

  const aberto = fechamento?.status === 'em_analise'
  const liberada = fechamento?.status === 'aprovada'

  return (
    <section className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">Fechamento da caixa</h2>
          <p className="mt-1 text-xs text-gray-500">A solicitação calcula as divergências. A caixa permanece aberta e o estoque não se movimenta.</p>
        </div>
        {ativo ? (
          <button
            type="button"
            disabled={ocupado}
            onClick={solicitar}
            className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            Solicitar fechamento
          </button>
        ) : null}
      </div>

      {erro ? <p className="mt-3 text-sm text-amber-200">{erro}</p> : null}

      {fechamento?.status === 'rejeitada' ? (
        <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          Análise rejeitada em {new Date(fechamento.decidida_em || fechamento.solicitada_em).toLocaleString('pt-BR')}. Corrija a conferência e solicite o fechamento de novo. O histórico permanece.
        </p>
      ) : null}
      {fechamento?.status === 'invalidada' ? (
        <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          A composição ou as leituras mudaram depois desta análise. Solicite o fechamento de novo.
        </p>
      ) : null}
      {liberada && fechamento?.decisao === 'sem_divergencia' ? (
        <p className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          Nenhuma divergência nesta tentativa. A escolha do destino fica liberada. A caixa continua aberta.
        </p>
      ) : null}
      {liberada && fechamento?.decisao === 'aprovada' ? (
        <p className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          Divergências aprovadas. A escolha do destino fica liberada. A caixa continua aberta e nenhum recebimento foi gerado.
        </p>
      ) : null}

      {fechamento && fechamento.itens.length > 0 ? (
        <ul className="mt-4 divide-y divide-[#ffffff08]">
          {fechamento.itens.map((item) => (
            <li key={item.id} className="space-y-2 py-3">
              <p className="text-sm font-semibold text-white">{TIPO[item.tipo] || item.tipo}</p>
              {item.tipo === 'produto_diferente' ? (
                <p className="text-sm text-gray-300">
                  {item.codigo_lido || 'Sem código'}
                  {item.sku_codigo ? ` · SKU ${item.sku_codigo}` : ''}
                  {item.descricao_informada ? ` · ${item.descricao_informada}` : ''}
                  {' · '}Encontrada {numero(item.quantidade_encontrada)}
                </p>
              ) : (
                <p className="text-sm text-gray-300">
                  Prevista {numero(item.quantidade_prevista)} · Encontrada {numero(item.quantidade_encontrada)} · Diferença {numero(item.diferenca)}
                </p>
              )}
              {aberto ? (
                <label className="block text-[10px] font-black uppercase tracking-widest text-gray-600">
                  Observação
                  <input
                    defaultValue={item.observacao || ''}
                    onBlur={(event) => {
                      if ((item.observacao || '') !== event.target.value.trim()) anotar(item.id, event.target.value)
                    }}
                    className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 text-sm font-normal normal-case tracking-normal text-white"
                  />
                </label>
              ) : item.observacao ? (
                <p className="text-sm text-gray-400">{item.observacao}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {aberto ? (
        <form onSubmit={registrarProduto} className="mt-4 grid gap-3 rounded-xl border border-[#ffffff0a] p-4 sm:grid-cols-2">
          <p className="text-sm font-semibold text-white sm:col-span-2">Produto diferente da composição</p>
          <label className="text-[10px] font-black uppercase tracking-widest text-gray-600">
            Código lido
            <input value={codigo} onChange={(event) => setCodigo(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 font-mono text-sm font-normal normal-case tracking-normal text-white" />
          </label>
          <label className="text-[10px] font-black uppercase tracking-widest text-gray-600">
            Descrição
            <input value={descricao} onChange={(event) => setDescricao(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 text-sm font-normal normal-case tracking-normal text-white" />
          </label>
          <label className="text-[10px] font-black uppercase tracking-widest text-gray-600">
            Quantidade encontrada
            <input value={quantidade} onChange={(event) => setQuantidade(event.target.value)} inputMode="decimal" className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 font-mono text-sm font-normal normal-case tracking-normal text-white" />
          </label>
          <label className="text-[10px] font-black uppercase tracking-widest text-gray-600">
            Observação
            <input value={notaProduto} onChange={(event) => setNotaProduto(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 text-sm font-normal normal-case tracking-normal text-white" />
          </label>
          <div className="sm:col-span-2">
            <button type="submit" disabled={ocupado} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-100">Registrar ocorrência</button>
          </div>
        </form>
      ) : null}

      {aberto ? (
        <div className="mt-4 space-y-3 border-t border-[#ffffff08] pt-4">
          <label className="block text-[10px] font-black uppercase tracking-widest text-gray-600">
            Observação da decisão
            <input value={notaDecisao} onChange={(event) => setNotaDecisao(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 text-sm font-normal normal-case tracking-normal text-white" />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={ocupado} onClick={() => decidir('rejeitar')} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-100">Rejeitar e voltar à conferência</button>
            <button type="button" disabled={ocupado} onClick={() => decidir('aprovar')} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">Aprovar divergências</button>
          </div>
        </div>
      ) : null}

      {liberada && !resultado ? (
        <div className="mt-4 space-y-4 border-t border-[#ffffff08] pt-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">Destino da caixa</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={ocupado} onClick={() => { setModalidade('padrao'); descartarPrevia() }} className={`rounded-xl border px-3 py-3 text-left text-sm ${modalidade === 'padrao' ? 'border-[#2BAADF]/40 text-[#2BAADF]' : 'border-[#ffffff14] text-gray-300'}`}>Locais padrão dos SKUs</button>
            <button type="button" disabled={ocupado} onClick={() => { setModalidade('temporario'); descartarPrevia() }} className={`rounded-xl border px-3 py-3 text-left text-sm ${modalidade === 'temporario' ? 'border-[#2BAADF]/40 text-[#2BAADF]' : 'border-[#ffffff14] text-gray-300'}`}>Local temporário</button>
          </div>
          {modalidade === 'temporario' ? (
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-600">
              Local cadastrado
              <select value={localId} onChange={(event) => { setLocalId(event.target.value); descartarPrevia() }} className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 text-sm font-normal normal-case tracking-normal text-white">
                <option value="">Selecione</option>
                {locais.map((local) => <option key={local.id} value={local.id}>{local.codigo} · {local.nome}</option>)}
              </select>
            </label>
          ) : null}
          <button type="button" disabled={ocupado} onClick={prever} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-100">Ver prévia</button>
          {previa ? (
            <div className="space-y-3 rounded-xl border border-[#ffffff0a] p-4">
              <p className="text-sm text-gray-300">Pedido {previa.pedido} · Caixa {previa.caixa} · A receber {textoPorUnidade(previa.totais, 'quantidade_recebivel') || numero(previa.quantidade_recebivel)}</p>
              {previa.modalidade === 'nenhum' ? (
                <p className="text-sm text-amber-100">Esta caixa será encerrada com as divergências aprovadas. Não haverá recebimento comercial nem movimentação de estoque.</p>
              ) : null}
              {textoPorUnidade(previa.totais, 'quantidade_excedente') ? <p className="text-sm text-amber-200">Excedente não recebido: {textoPorUnidade(previa.totais, 'quantidade_excedente')}. A sobra física da caixa não entra no estoque.</p> : null}
              {textoPorUnidade(previa.totais, 'quantidade_nao_recebida_saldo') ? <p className="text-sm text-amber-200">Não recebida por saldo comercial: {textoPorUnidade(previa.totais, 'quantidade_nao_recebida_saldo')}. Essa quantidade física permanece fora do recebimento.</p> : null}
              {textoPorUnidade(previa.totais, 'quantidade_faltante') ? <p className="text-sm text-gray-300">Faltante: {textoPorUnidade(previa.totais, 'quantidade_faltante')}.</p> : null}
              {previa.modalidade === 'temporario' ? <p className="text-sm text-amber-100">Não haverá entrada no estoque disponível.</p> : null}
              <ul className="divide-y divide-[#ffffff08]">
                {previa.linhas.map((linha) => (
                  <li key={linha.sku} className="py-2 text-sm text-gray-200">
                    <span className="font-mono text-[#2BAADF]">{linha.sku}</span> · {linha.descricao}
                    {' · '}Física {linha.quantidade_fisica} · A receber {linha.quantidade} · Excedente {linha.quantidade_excedente}
                    {linha.quantidade_nao_recebida_saldo > 0 ? ` · Não recebida por saldo ${linha.quantidade_nao_recebida_saldo}` : ''}
                    {linha.quantidade_faltante != null ? ` · Faltante ${linha.quantidade_faltante}` : ''}
                    {linha.unidade_estoque ? ` · ${linha.unidade_estoque}` : ''}
                    {linha.quantidade_movimentar != null ? ` · movimentar ${linha.quantidade_movimentar} ${linha.unidade_estoque || ''}` : ''}
                    {linha.local_codigo ? ` · ${linha.local_codigo}` : ''}
                  </li>
                ))}
              </ul>
              {previa.bloqueios.length > 0 ? previa.bloqueios.map((item) => <p key={item} className="text-sm text-amber-200">{item}</p>) : (
                <button type="button" disabled={ocupado} onClick={confirmar} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {ocupado ? 'Processando…' : 'Confirmar fechamento da caixa'}
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {resultado?.ok ? (
        <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          Caixa {resultado.caixa} encerrada.
          {resultado.sem_recebimento ? ' Não houve recebimento comercial nem movimentação de estoque.' : ` Recebimento gerado. Quantidade recebida ${textoPorUnidade(resultado.totais, 'quantidade_recebivel') || numero(resultado.quantidade_recebida ?? null)}.`}
          {textoPorUnidade(resultado.totais, 'quantidade_excedente') ? ` Excedente não recebido ${textoPorUnidade(resultado.totais, 'quantidade_excedente')}.` : ''}
          {textoPorUnidade(resultado.totais, 'quantidade_nao_recebida_saldo') ? ` Não recebida por saldo comercial ${textoPorUnidade(resultado.totais, 'quantidade_nao_recebida_saldo')}.` : ''}
          {resultado.destino ? ` Destino ${resultado.destino}.` : ''}
          {resultado.movimentos ? ` Movimentos ${resultado.movimentos}.` : ''}
          {resultado.pedido_status ? ` Situação do pedido: ${resultado.pedido_status}.` : ''}
        </div>
      ) : null}
    </section>
  )
}
