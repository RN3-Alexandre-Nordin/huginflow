'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { apresentarDivergencia, type TomDivergencia } from '@/lib/compras/fechamento-divergencia-apresentacao'
import {
  decidirFechamentoCaixa,
  efetivarFechamentoCaixa,
  listarLocaisDestinoCaixa,
  preverFechamentoCaixa,
  solicitarFechamentoCaixa,
  type FechamentoCaixa,
  type PreviaFechamento,
  type ResultadoEfetivacao,
  type TotalFechamento,
} from './fechamento-caixa-actions'

const TOM: Record<TomDivergencia, string> = {
  falta: 'border-amber-500/40 bg-amber-500/15 text-amber-100',
  excesso_fisico: 'border-sky-500/40 bg-sky-500/15 text-sky-100',
  excesso_comercial: 'border-orange-500/40 bg-orange-500/15 text-orange-100',
  produto_diferente: 'border-violet-500/40 bg-violet-500/15 text-violet-100',
  previsto_nao_localizado: 'border-amber-500/40 bg-amber-500/15 text-amber-100',
  outro: 'border-[#ffffff14] bg-[#ffffff08] text-gray-200',
}

const PASSOS = [
  { id: 1, label: 'Análise', hint: 'Conferência e divergências' },
  { id: 2, label: 'Destino', hint: 'Local do recebimento' },
  { id: 3, label: 'Confirmação', hint: 'Prévia e efetivação' },
] as const

function numero(valor: number | null | undefined) {
  if (valor == null) return 'Não informada'
  return String(valor)
}

function textoPorUnidade(
  totais: TotalFechamento[] | undefined,
  campo: 'quantidade_recebivel' | 'quantidade_excedente' | 'quantidade_nao_recebida_saldo' | 'quantidade_faltante' | 'quantidade_movimentar',
) {
  const partes = (totais || [])
    .filter((total) => total[campo] != null && Number(total[campo]) !== 0)
    .map((total) => `${total[campo]} ${total.unidade}`)
  return partes.length > 0 ? partes.join(' e ') : null
}

function CampoNumero({ valor }: { valor: number | null | undefined }) {
  return <span>{numero(valor)}</span>
}

export default function FechamentoCaixaPainel({
  pedidoId,
  caixaId,
  pedidoNumero,
  codigoCaixa,
  ativo,
  caixaAberta,
  outrasJanelas,
  composicao,
  inicial,
  onOcupacao,
  onEncerrada,
}: {
  pedidoId: string
  caixaId: string
  pedidoNumero: string
  codigoCaixa: string
  ativo: boolean
  caixaAberta: boolean
  outrasJanelas?: boolean
  composicao?: { pedidoItemId: string; sku: string; descricao: string; unidade: string }[]
  inicial: FechamentoCaixa | null
  onOcupacao?: (ocupado: boolean) => void
  onEncerrada?: () => void
}) {
  const [fechamento, setFechamento] = useState<FechamentoCaixa | null>(inicial)
  const [erro, setErro] = useState<string | null>(null)
  const [erroLocais, setErroLocais] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [popup, setPopup] = useState(false)
  const [passo, setPasso] = useState<1 | 2 | 3>(1)
  const [notaDecisao, setNotaDecisao] = useState('')
  const [modalidade, setModalidade] = useState<'padrao' | 'temporario' | 'nenhum'>('padrao')
  const [localId, setLocalId] = useState('')
  const [locais, setLocais] = useState<{ id: string; codigo: string; nome: string }[]>([])
  const [previa, setPrevia] = useState<PreviaFechamento | null>(null)
  const [resultado, setResultado] = useState<ResultadoEfetivacao | null>(null)
  const [requisicaoId, setRequisicaoId] = useState(() => crypto.randomUUID())
  const [assinaturaConfirmada, setAssinaturaConfirmada] = useState<string | null>(null)
  const previaSeq = useRef(0)
  const emCurso = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const fecharRef = useRef<() => void>(() => {})
  const router = useRouter()

  useEffect(() => {
    onOcupacao?.(popup)
  }, [popup, onOcupacao])

  useEffect(() => () => onOcupacao?.(false), [onOcupacao])

  useEffect(() => {
    if (!popup) return
    const anterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()
    return () => {
      document.body.style.overflow = anterior
    }
  }, [popup])

  useEffect(() => {
    if (fechamento?.status !== 'aprovada') return
    let vivo = true
    listarLocaisDestinoCaixa().then((lista) => {
      if (!vivo) return
      if (lista.error) {
        setErroLocais(lista.error)
        setLocais([])
        return
      }
      setErroLocais(null)
      setLocais(lista.locais)
    })
    return () => {
      vivo = false
    }
  }, [fechamento?.status])

  useEffect(() => {
    if (!popup) return
    const tecla = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        fecharRef.current()
        return
      }
      if (event.key !== 'Enter') return
      const alvo = event.target as HTMLElement | null
      const tag = alvo?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (tag === 'BUTTON' && alvo?.getAttribute('type') === 'submit') return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  }, [popup])

  function iniciarCurso() {
    if (emCurso.current) return false
    emCurso.current = true
    setOcupado(true)
    return true
  }

  function encerrarCurso() {
    emCurso.current = false
    setOcupado(false)
  }

  function fecharSePermitido() {
    if (emCurso.current || ocupado) return
    setPopup(false)
  }
  fecharRef.current = fecharSePermitido

  async function solicitar() {
    if (!iniciarCurso()) return
    setErro(null)
    const resposta = await solicitarFechamentoCaixa(pedidoId, caixaId)
    encerrarCurso()
    if (resposta.error || !resposta.fechamento) {
      setErro(resposta.error || 'Não foi possível solicitar o fechamento.')
      return
    }
    setFechamento(resposta.fechamento)
    descartarPrevia()
    setNotaDecisao('')
    setPasso(1)
  }

  function abrir() {
    if (!ativo || outrasJanelas || popup || emCurso.current) return
    setErro(null)
    setPasso(1)
    setPopup(true)
    void solicitar()
  }

  async function decidir(decisao: 'aprovar' | 'rejeitar') {
    if (!fechamento || !iniciarCurso()) return
    setErro(null)
    const resposta = await decidirFechamentoCaixa(pedidoId, caixaId, fechamento.id, decisao, notaDecisao)
    encerrarCurso()
    if (resposta.error || !resposta.fechamento) {
      setErro(resposta.error || 'Não foi possível registrar a decisão.')
      return
    }
    setFechamento(resposta.fechamento)
    descartarPrevia()
    if (decisao === 'rejeitar') setPopup(false)
    else setPasso(2)
  }

  function descartarPrevia() {
    previaSeq.current += 1
    setPrevia(null)
    setPasso((atual) => (atual === 3 ? 2 : atual))
  }

  async function prever() {
    if (!fechamento || !iniciarCurso()) return
    if (modalidade === 'temporario' && !localId) {
      encerrarCurso()
      setErro('Escolha o local temporário.')
      return
    }
    const seq = previaSeq.current + 1
    previaSeq.current = seq
    const tentativaId = fechamento.id
    const modalidadePedida = modalidade
    const localPedido = modalidadePedida === 'temporario' ? localId || null : null
    setErro(null)
    const resposta = await preverFechamentoCaixa(caixaId, tentativaId, modalidadePedida, localPedido)
    if (seq !== previaSeq.current) {
      encerrarCurso()
      return
    }
    encerrarCurso()
    if (modalidadePedida !== modalidade || localPedido !== (modalidade === 'temporario' ? localId || null : null) || tentativaId !== fechamento.id) return
    if (resposta.error || !resposta.previa) {
      setErro(resposta.error || 'Não foi possível montar a prévia.')
      return
    }
    setPrevia(resposta.previa)
    if (resposta.previa.bloqueios.length === 0) setPasso(3)
  }

  async function confirmar() {
    if (!fechamento || !previa?.assinatura_previa || !previa.tentativa_id || previa.bloqueios.length > 0) return
    if (!iniciarCurso()) return
    const tentativaId = previa.tentativa_id
    const previaConfirmada = previa
    const requisicao =
      assinaturaConfirmada === previaConfirmada.assinatura_previa ? requisicaoId : crypto.randomUUID()
    if (requisicao !== requisicaoId) setRequisicaoId(requisicao)
    setAssinaturaConfirmada(previaConfirmada.assinatura_previa)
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
    encerrarCurso()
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
    onEncerrada?.()
    setResultado(resposta.resultado)
    setAssinaturaConfirmada(null)
    setRequisicaoId(crypto.randomUUID())
    setPopup(false)
    router.replace('/cockpit/compras/pedidos?caixa_encerrada=1')
  }

  const aberto = fechamento?.status === 'em_analise'
  const liberada = Boolean(fechamento?.proxima_etapa) && fechamento?.status === 'aprovada'
  const concluido = Boolean(resultado?.ok)
  const mutacaoPendente = ocupado
  const catalogo = new Map((composicao || []).map((item) => [item.pedidoItemId, item]))

  function voltar() {
    if (mutacaoPendente) return
    if (passo === 3) {
      descartarPrevia()
      setPasso(2)
      return
    }
    if (passo === 2) setPasso(1)
  }

  return (
    <>
      {ativo && !concluido ? (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={ocupado || popup || outrasJanelas}
            onClick={abrir}
            className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            Solicitar fechamento
          </button>
        </div>
      ) : null}

      {popup ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-2 sm:items-center sm:p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target !== event.currentTarget) return
            fecharSePermitido()
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="fechamento-caixa-titulo"
            tabIndex={-1}
            className="flex max-h-[min(100dvh-1rem,52rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#ffffff14] bg-[#111111] shadow-2xl outline-none"
          >
            <header className="shrink-0 border-b border-[#ffffff0a] px-4 py-3 sm:px-6">
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">Fechamento da caixa</p>
              <h2 id="fechamento-caixa-titulo" className="text-base font-semibold text-white">Pedido {pedidoNumero || '—'} · Caixa {codigoCaixa}</h2>
              {concluido ? (
                <p className="mt-1 text-xs text-gray-500">Resultado da efetivação.</p>
              ) : (
                <ol className="mt-3 grid grid-cols-3 gap-1.5" aria-label="Etapas do fechamento">
                  {PASSOS.map((item) => {
                    const atual = item.id === passo
                    return (
                      <li
                        key={item.id}
                        aria-current={atual ? 'step' : undefined}
                        className={`rounded-xl border px-2 py-2 ${atual ? 'border-[#2BAADF]/25 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]' : 'border-transparent text-gray-400'}`}
                      >
                        <span className="block text-xs font-semibold sm:text-sm">{item.id}. {item.label}</span>
                        <span className="mt-0.5 hidden text-[10px] leading-snug text-gray-500 sm:block">{item.hint}</span>
                      </li>
                    )
                  })}
                </ol>
              )}
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
              {erro ? <p className="mb-3 text-sm text-amber-200" role="alert">{erro}</p> : null}

              {concluido && resultado ? (
                <div className="space-y-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-4 text-sm text-emerald-100">
                  <p className="text-base font-semibold text-white">Caixa {resultado.caixa || codigoCaixa} encerrada.</p>
                  {resultado.sem_recebimento ? (
                    <p>Fechamento sem recebimento comercial e sem movimentação de estoque.</p>
                  ) : (
                    <p>Quantidade comercial recebida: {textoPorUnidade(resultado.totais, 'quantidade_recebivel') || numero(resultado.quantidade_recebida ?? null)}.</p>
                  )}
                  {resultado.destino ? <p>Destino: {resultado.destino}.</p> : null}
                  {resultado.modalidade === 'temporario' && textoPorUnidade(resultado.totais, 'quantidade_movimentar') ? (
                    <p>Entrada no local temporário: {textoPorUnidade(resultado.totais, 'quantidade_movimentar')}. Esse saldo permanece indisponível para requisições.</p>
                  ) : null}
                  {resultado.modalidade === 'temporario' && !textoPorUnidade(resultado.totais, 'quantidade_movimentar') && resultado.movimentos != null ? (
                    <p>A quantidade movimentada não está disponível nesta confirmação. Movimentações de estoque: {resultado.movimentos}. Esse saldo permanece indisponível para requisições.</p>
                  ) : null}
                  {resultado.movimentos != null && !(resultado.modalidade === 'temporario' && !textoPorUnidade(resultado.totais, 'quantidade_movimentar')) ? (
                    <p>Movimentações de estoque: {resultado.movimentos}.</p>
                  ) : null}
                  {resultado.pedido_status ? <p>Situação do pedido: {resultado.pedido_status}.</p> : null}
                  {textoPorUnidade(resultado.totais, 'quantidade_excedente') ? <p>Excedente físico não recebido: {textoPorUnidade(resultado.totais, 'quantidade_excedente')}.</p> : null}
                  {textoPorUnidade(resultado.totais, 'quantidade_nao_recebida_saldo') ? <p>Não recebida por saldo comercial: {textoPorUnidade(resultado.totais, 'quantidade_nao_recebida_saldo')}.</p> : null}
                </div>
              ) : null}

              {!concluido && passo === 1 ? (
                <div className="space-y-4">
                  {fechamento?.status === 'rejeitada' ? (
                    <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
                      Análise rejeitada em {new Date(fechamento.decidida_em || fechamento.solicitada_em).toLocaleString('pt-BR')}. Corrija a conferência e solicite o fechamento de novo. O histórico permanece.
                    </p>
                  ) : null}
                  {fechamento?.status === 'invalidada' ? (
                    <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
                      A composição ou as leituras mudaram depois desta análise. Solicite o fechamento de novo.
                    </p>
                  ) : null}
                  {liberada && caixaAberta && fechamento?.decisao === 'sem_divergencia' ? (
                    <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
                      Nenhuma divergência nesta tentativa. A escolha do destino fica liberada. A caixa continua aberta.
                    </p>
                  ) : null}
                  {liberada && caixaAberta && fechamento?.decisao === 'aprovada' ? (
                    <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
                      Divergências aprovadas. A escolha do destino fica liberada. A caixa continua aberta e nenhum recebimento foi gerado.
                    </p>
                  ) : null}
                  {liberada && !caixaAberta ? (
                    <p className="rounded-xl border border-[#ffffff14] px-4 py-3 text-sm text-gray-300">Esta análise já foi registrada.</p>
                  ) : null}

                  {fechamento && fechamento.itens.length > 0 ? (
                    <ul className="space-y-2" aria-label="Divergências identificadas">
                      {fechamento.itens.map((item) => {
                        const linha = apresentarDivergencia(item, item.pedido_item_id ? catalogo.get(item.pedido_item_id) : null)
                        return (
                          <li key={item.id} className="rounded-xl border border-[#ffffff0a] px-3 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${TOM[linha.tom]}`}>{linha.rotulo}</span>
                              <span className="font-mono text-xs text-[#2BAADF]">{linha.sku}</span>
                            </div>
                            <p className="mt-1 text-sm text-white">{linha.descricao}</p>
                            <p className="mt-1 text-xs leading-relaxed text-gray-400">
                              Prevista {linha.prevista} · Conferida {linha.conferida} · Divergente {linha.divergente} · {linha.unidade}
                            </p>
                          </li>
                        )
                      })}
                    </ul>
                  ) : null}

                  {aberto ? (
                    <label className="block text-[10px] font-black uppercase tracking-widest text-gray-600">
                      Observação da decisão (opcional)
                      <input value={notaDecisao} onChange={(event) => setNotaDecisao(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 text-sm font-normal normal-case tracking-normal text-white" />
                    </label>
                  ) : null}
                </div>
              ) : null}

              {!concluido && passo === 2 ? (
                <div className="space-y-4">
                  <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">Destino da caixa</p>
                  {erroLocais ? <p className="text-sm text-amber-200" role="alert">{erroLocais}</p> : null}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button type="button" disabled={ocupado} onClick={() => { setModalidade('padrao'); descartarPrevia() }} className={`rounded-xl border px-3 py-3 text-left text-sm disabled:opacity-50 ${modalidade === 'padrao' ? 'border-[#2BAADF]/40 text-[#2BAADF]' : 'border-[#ffffff14] text-gray-300'}`}>Locais padrão dos SKUs</button>
                    <button type="button" disabled={ocupado} onClick={() => { setModalidade('temporario'); descartarPrevia() }} className={`rounded-xl border px-3 py-3 text-left text-sm disabled:opacity-50 ${modalidade === 'temporario' ? 'border-[#2BAADF]/40 text-[#2BAADF]' : 'border-[#ffffff14] text-gray-300'}`}>Local temporário cadastrado</button>
                  </div>
                  {modalidade === 'temporario' ? (
                    <label className="block text-[10px] font-black uppercase tracking-widest text-gray-600">
                      Local cadastrado
                      <select value={localId} disabled={ocupado} onChange={(event) => { setLocalId(event.target.value); descartarPrevia() }} className="mt-1 h-10 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 text-sm font-normal normal-case tracking-normal text-white disabled:opacity-50">
                        <option value="">Selecione</option>
                        {locais.map((local) => <option key={local.id} value={local.id}>{local.codigo} · {local.nome}</option>)}
                      </select>
                      {locais.length === 0 && !erroLocais ? (
                        <p className="mt-2 text-sm font-normal normal-case tracking-normal text-amber-200">Nenhum local temporário ativo cadastrado.</p>
                      ) : null}
                    </label>
                  ) : null}
                  {ocupado ? <p className="text-sm text-gray-300">Processando a prévia…</p> : null}
                  {previa && previa.bloqueios.length > 0 ? (
                    <div className="space-y-1 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3" role="alert">
                      <p className="text-sm font-semibold text-red-100">Bloqueios impeditivos. A confirmação permanece indisponível.</p>
                      {previa.bloqueios.map((item) => <p key={item} className="text-sm text-amber-100">{item}</p>)}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-400">A etapa seguinte abre somente depois de uma prévia válida.</p>
                  )}
                </div>
              ) : null}

              {!concluido && passo === 3 && previa ? (
                <PreviaEstruturada previa={previa} />
              ) : null}
            </div>

            <footer className="shrink-0 border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-4 py-3 sm:px-6">
              <div className={`flex flex-wrap items-center gap-2 ${passo === 1 && aberto && !concluido ? 'justify-between' : 'justify-end'}`}>
                {concluido ? (
                  <button type="button" onClick={() => setPopup(false)} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">Concluir</button>
                ) : (
                  <>
                    {passo !== 1 ? (
                      <button type="button" disabled={mutacaoPendente} onClick={fecharSePermitido} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-100 disabled:opacity-50">Cancelar</button>
                    ) : null}
                    {passo > 1 ? (
                      <button type="button" disabled={mutacaoPendente} onClick={voltar} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-100 disabled:opacity-50">Voltar</button>
                    ) : null}
                    {passo === 1 && aberto ? (
                      <>
                        <button type="button" disabled={mutacaoPendente} onClick={() => void decidir('rejeitar')} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-red-500/20 hover:bg-red-500 disabled:opacity-50">Rejeitar</button>
                        <button type="button" disabled={mutacaoPendente} onClick={() => void decidir('aprovar')} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Aceitar</button>
                      </>
                    ) : null}
                    {passo === 1 && liberada ? (
                      <button type="button" disabled={mutacaoPendente} onClick={() => setPasso(2)} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Avançar</button>
                    ) : null}
                    {passo === 1 && (fechamento?.status === 'invalidada' || fechamento?.status === 'rejeitada') ? (
                      <button type="button" disabled={mutacaoPendente} onClick={() => void solicitar()} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Solicitar novamente</button>
                    ) : null}
                    {passo === 2 ? (
                      <button type="button" disabled={ocupado || (modalidade === 'temporario' && !localId)} onClick={() => void prever()} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                        {ocupado ? 'Processando…' : 'Avançar'}
                      </button>
                    ) : null}
                    {passo === 3 && previa && previa.bloqueios.length === 0 ? (
                      <button type="button" disabled={ocupado} onClick={() => void confirmar()} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                        {ocupado ? 'Processando…' : 'Confirmar fechamento'}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </footer>
          </div>
        </div>
      ) : null}
    </>
  )
}

function PreviaEstruturada({ previa }: { previa: PreviaFechamento }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-300">Pedido {previa.pedido} · Caixa {previa.caixa}</p>
      {previa.modalidade === 'nenhum' ? (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-3 text-sm font-semibold text-amber-100">Fechamento sem recebimento comercial. Não haverá recebimento nem movimentação de estoque.</p>
      ) : null}
      {previa.modalidade === 'temporario' ? (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-3 text-sm font-semibold text-amber-100">
          Destino temporário {previa.local_temporario || 'não informado'}. A quantidade comercial aceita entra nesse local e permanece indisponível para requisições.
        </p>
      ) : null}
      {previa.bloqueios.length > 0 ? (
        <div className="space-y-1 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3" role="alert">
          <p className="text-sm font-semibold text-red-100">Bloqueios impeditivos. A confirmação permanece indisponível.</p>
          {previa.bloqueios.map((item) => <p key={item} className="text-sm text-amber-100">{item}</p>)}
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {previa.totais.map((total) => (
          <div key={total.unidade} className="rounded-xl border border-[#ffffff0a] px-3 py-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">Unidade {total.unidade}</p>
            <dl className="mt-2 grid grid-cols-1 gap-1 text-sm text-gray-200">
              <div className="flex justify-between gap-3"><dt>A receber</dt><dd><CampoNumero valor={total.quantidade_recebivel} /></dd></div>
              <div className="flex justify-between gap-3"><dt>A movimentar</dt><dd><CampoNumero valor={total.quantidade_movimentar} /></dd></div>
              <div className="flex justify-between gap-3"><dt>Excedente físico</dt><dd><CampoNumero valor={total.quantidade_excedente} /></dd></div>
              <div className="flex justify-between gap-3"><dt>Não recebida por saldo</dt><dd><CampoNumero valor={total.quantidade_nao_recebida_saldo} /></dd></div>
              <div className="flex justify-between gap-3"><dt>Faltante</dt><dd><CampoNumero valor={total.quantidade_faltante} /></dd></div>
            </dl>
          </div>
        ))}
      </div>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[64rem] text-left text-sm text-gray-200">
          <thead className="text-[10px] uppercase tracking-widest text-gray-500">
            <tr>
              <th className="py-2 pr-3">SKU</th>
              <th className="py-2 pr-3">Descrição</th>
              <th className="py-2 pr-3">Física</th>
              <th className="py-2 pr-3">Comercial aceita</th>
              <th className="py-2 pr-3">Excedente</th>
              <th className="py-2 pr-3">Não recebida</th>
              <th className="py-2 pr-3">Faltante</th>
              <th className="py-2 pr-3">Unidade</th>
              <th className="py-2 pr-3">A movimentar</th>
              <th className="py-2">Destino</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ffffff08]">
            {previa.linhas.map((linha, index) => (
              <tr key={`${index}:${linha.sku}:${linha.local_codigo ?? ''}:${linha.quantidade_fisica}`}>
                <td className="py-2 pr-3 font-mono text-[#2BAADF]">{linha.sku}</td>
                <td className="py-2 pr-3">{linha.descricao}</td>
                <td className="py-2 pr-3">{linha.quantidade_fisica}</td>
                <td className="py-2 pr-3">{linha.quantidade}</td>
                <td className="py-2 pr-3">{linha.quantidade_excedente}</td>
                <td className="py-2 pr-3">{linha.quantidade_nao_recebida_saldo}</td>
                <td className="py-2 pr-3">{numero(linha.quantidade_faltante)}</td>
                <td className="py-2 pr-3">{linha.unidade_estoque || 'Não informada'}</td>
                <td className="py-2 pr-3">{numero(linha.quantidade_movimentar)}</td>
                <td className="py-2">{linha.local_codigo ? `${linha.local_codigo}${linha.local_nome ? ` · ${linha.local_nome}` : ''}` : 'Não informado'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">
        {previa.linhas.map((linha, index) => (
          <li key={`${index}:${linha.sku}:${linha.local_codigo ?? ''}:${linha.quantidade_fisica}`} className="rounded-xl border border-[#ffffff0a] p-3 text-sm text-gray-200">
            <p className="font-mono text-[#2BAADF]">{linha.sku}</p>
            <p className="text-white">{linha.descricao}</p>
            <p>Física {linha.quantidade_fisica} · Comercial aceita {linha.quantidade}</p>
            <p>Excedente {linha.quantidade_excedente} · Não recebida {linha.quantidade_nao_recebida_saldo} · Faltante {numero(linha.quantidade_faltante)}</p>
            <p>Unidade {linha.unidade_estoque || 'Não informada'} · A movimentar {numero(linha.quantidade_movimentar)}</p>
            <p>Destino {linha.local_codigo ? `${linha.local_codigo}${linha.local_nome ? ` · ${linha.local_nome}` : ''}` : 'Não informado'}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}
