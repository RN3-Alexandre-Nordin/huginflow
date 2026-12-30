'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  MapPin,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react'
import LotePicker, { type AlocacaoLoteFefo } from '@/components/estoque/LotePicker'
import CampoSerie from '@/components/estoque/CampoSerie'
import { localEfetivoAtendimento } from '@/lib/estoque/local-atendimento'
import ImprimirRequisicaoButton from './ImprimirRequisicaoButton'
import AlterarStatusRequisicao from './AlterarStatusRequisicao'
import {
  atenderRequisicaoAction,
  transicionarStatusRequisicaoAction,
  vincularSkuItemRequisicaoAction,
} from '../actions'

export type ItemAtendimentoUi = {
  id: string
  sku_id: string | null
  sku_codigo: string
  sku_nome: string
  aguardando_sku?: boolean
  unidade: string
  quantidade_pedida: number
  quantidade_atendida: number
  quantidade_pendente: number
  status_item: string
  local_id: string | null
  local_codigo?: string | null
  local_temporario?: boolean
  controla_lote?: boolean
  controla_serie?: boolean
}

type SaldoProp = { sku_id: string; local_id: string; quantidade: number }

interface Props {
  requisicaoId: string
  empresaId: string
  status: string
  canApprove: boolean
  canAtender: boolean
  canRetornarAprovacao: boolean
  canDesfazerSeparacao: boolean
  locais: Array<{ id: string; codigo: string; nome: string; eh_principal: boolean }>
  modoSaldo: string
  itens: ItemAtendimentoUi[]
  saldos: SaldoProp[]
  bloquearVencidos?: boolean
}

export default function AtendimentoPanel({
  requisicaoId,
  empresaId,
  status,
  canApprove,
  canAtender,
  canRetornarAprovacao,
  canDesfazerSeparacao,
  locais,
  modoSaldo,
  itens,
  saldos,
  bloquearVencidos = false,
}: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [localBaixaId, setLocalBaixaId] = useState(
    locais.find((l) => l.eh_principal)?.id || locais[0]?.id || ''
  )
  const [feedback, setFeedback] = useState<{
    tipo: 'erro' | 'sucesso' | 'alerta'
    texto: string
  } | null>(null)
  const [alocacoesPorItem, setAlocacoesPorItem] = useState<
    Record<string, AlocacaoLoteFefo[]>
  >({})
  const [seriesPorItem, setSeriesPorItem] = useState<Record<string, string[]>>({})

  const pendentes = useMemo(
    () => itens.filter((i) => Number(i.quantidade_pendente) > 0 && i.status_item !== 'pulado'),
    [itens]
  )

  const saldoNoLocalEfetivo = useMemo(() => {
    const map: Record<string, number> = {}
    for (const s of saldos) {
      const chave = `${s.sku_id}:${s.local_id}`
      map[chave] = (map[chave] || 0) + Number(s.quantidade)
    }
    return (skuId: string | null, localItemId: string | null) => {
      if (!skuId) return 0
      const localId = localEfetivoAtendimento(localItemId, localBaixaId)
      return map[`${skuId}:${localId}`] || 0
    }
  }, [saldos, localBaixaId])

  const [qtds, setQtds] = useState<Record<string, string>>({})

  const qtdsSeedKey = useMemo(
    () =>
      itens
        .map((i) => {
          const localId = localEfetivoAtendimento(i.local_id, localBaixaId)
          const saldo = i.sku_id ? saldoNoLocalEfetivo(i.sku_id, i.local_id) : 0
          return `${i.id}:${i.quantidade_pendente}:${i.status_item}:${localId}:${saldo}`
        })
        .join('|'),
    [localBaixaId, itens, saldoNoLocalEfetivo]
  )

  useEffect(() => {
    const next: Record<string, string> = {}
    for (const it of itens) {
      if (Number(it.quantidade_pendente) <= 0 || it.status_item === 'pulado' || it.aguardando_sku || !it.sku_id) continue
      const saldo = it.sku_id ? saldoNoLocalEfetivo(it.sku_id, it.local_id) : 0
      const max = Math.min(Number(it.quantidade_pendente), Math.max(0, saldo))
      next[it.id] = String(max)
    }
    setQtds(next)
    setAlocacoesPorItem({})
  }, [qtdsSeedKey, itens, saldoNoLocalEfetivo])

  function handleTransition(
    novoStatus: 'pendente_aprovacao' | 'aprovada' | 'rejeitada' | 'cancelada'
  ) {
    setFeedback(null)
    startTransition(async () => {
      const res = await transicionarStatusRequisicaoAction(requisicaoId, novoStatus)
      if ('error' in res && res.error) {
        setFeedback({ tipo: 'erro', texto: res.error })
      } else {
        setFeedback({ tipo: 'sucesso', texto: `Status atualizado para "${novoStatus}".` })
        router.refresh()
      }
    })
  }

  function handleAtender() {
    setFeedback(null)
    const itensAtender = pendentes
      .filter((it) => !it.aguardando_sku && !it.local_temporario)
      .map((it) => ({
        item_id: it.id,
        quantidade: parseFloat((qtds[it.id] || '0').replace(',', '.')),
        controla_lote: Boolean(it.controla_lote),
        sku_codigo: it.sku_codigo,
      }))
      .filter((i) => Number.isFinite(i.quantidade) && i.quantidade > 0)

    if (itensAtender.length === 0) {
      const temLocalTemporario = pendentes.some((it) => it.local_temporario)
      setFeedback({
        tipo: 'erro',
        texto: temLocalTemporario
          ? 'Locais temporários não podem ser utilizados para atendimento de requisições.'
          : 'Informe a quantidade a atender em pelo menos um item (maior que zero e dentro do saldo do local).',
      })
      return
    }

    const alocsPayload: Record<string, AlocacaoLoteFefo[]> = {}
    for (const it of itensAtender) {
      if (!it.controla_lote) continue
      const alocs = (alocacoesPorItem[it.item_id] || []).filter(
        (a) => Number(a.quantidade) > 0 && a.lote_produto_id
      )
      if (alocs.length === 0) {
        setFeedback({
          tipo: 'erro',
          texto: `SKU ${it.sku_codigo}: informe ao menos um lote produto (FEFO).`,
        })
        return
      }
      const soma = alocs.reduce((s, a) => s + Number(a.quantidade), 0)
      if (Math.abs(soma - it.quantidade) > 1e-9) {
        setFeedback({
          tipo: 'erro',
          texto: `SKU ${it.sku_codigo}: soma dos lotes (${soma}) deve igualar a qtd a atender (${it.quantidade}).`,
        })
        return
      }
      alocsPayload[it.item_id] = alocs
    }
    for (const it of itensAtender) {
      const origem = pendentes.find((p) => p.id === it.item_id)
      if (!origem?.controla_serie) continue
      const series = seriesPorItem[it.item_id] || []
      if (series.length !== it.quantidade) {
        setFeedback({
          tipo: 'erro',
          texto: `SKU ${origem.sku_codigo}: marque uma série para cada unidade (${it.quantidade}).`,
        })
        return
      }
    }

    startTransition(async () => {
      const res = await atenderRequisicaoAction(
        requisicaoId,
        localBaixaId,
        itensAtender.map(({ item_id, quantidade }) => ({ item_id, quantidade })),
        Object.keys(alocsPayload).length > 0 ? alocsPayload : null,
        seriesPorItem
      )
      if ('error' in res) {
        setFeedback({ tipo: 'erro', texto: res.error || 'Erro desconhecido.' })
        return
      }

      if (res.sucesso) {
        setFeedback({ tipo: 'sucesso', texto: res.mensagem })
        router.refresh()
      } else {
        setFeedback({ tipo: 'erro', texto: res.mensagem || 'Falha ao atender requisição.' })
      }
    })
  }

  const modoLabel =
    modoSaldo === 'nao_atende_requisicao'
      ? 'Bloquear atendimento inteiro se qualquer item faltar saldo'
      : modoSaldo === 'pula_item'
        ? 'Pular itens sem saldo e atender os demais'
        : 'Atender parcial com saldo disponível e manter pendente'

  const podeAtenderAgora =
    (status === 'aprovada' || status === 'em_separacao' || status === 'atendida_parcial') && canAtender && pendentes.length > 0
  const podeCancelarSeparacao =
    status === 'em_separacao' && itens.every((it) => Number(it.quantidade_atendida) <= 0)
  const temQuantidadeAtendida = itens.some((it) => Number(it.quantidade_atendida) > 0)
  const temQuantidadePendente = itens.some((it) => Number(it.quantidade_pendente) > 0)
  const destinoSeparacao =
    status !== 'em_separacao'
      ? null
      : !temQuantidadeAtendida
        ? 'aprovada'
        : temQuantidadePendente
          ? 'atendida_parcial'
          : null

  const localAtual = locais.find((l) => l.id === localBaixaId)

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs flex items-start gap-3 border animate-in fade-in duration-300 ${
            feedback.tipo === 'sucesso'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
              : feedback.tipo === 'alerta'
                ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                : 'bg-red-500/10 border-red-500/20 text-red-400'
          }`}
        >
          {feedback.tipo === 'sucesso' && <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />}
          {feedback.tipo === 'alerta' && <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />}
          {feedback.tipo === 'erro' && <XCircle className="h-4 w-4 shrink-0 mt-0.5" />}
          <div>{feedback.texto}</div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#121820] shadow-xl">
        <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">
              Ações da requisição
            </p>
            <p className="text-sm font-medium text-white">Operações disponíveis</p>
            <p className="text-[11px] leading-snug text-gray-500">
              Política de saldo:{' '}
              <span className="text-gray-300">{modoLabel}</span>
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            {podeAtenderAgora && (
              <div className="w-full sm:w-56">
                <label className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                  <MapPin className="h-3 w-3 text-emerald-400" />
                  Local de baixa
                </label>
                <select
                  value={localBaixaId}
                  onChange={(e) => setLocalBaixaId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[#ffffff15] bg-[#0A0A0A] px-3 text-xs text-white focus:border-emerald-500/40 focus:outline-none"
                >
                  {locais.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.codigo} — {l.nome}
                      {l.eh_principal ? ' ★' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <ImprimirRequisicaoButton
                requisicaoId={requisicaoId}
                status={status}
                canAtender={canAtender}
              />
              <AlterarStatusRequisicao
                requisicaoId={requisicaoId}
                status={status}
                canRetornarAprovacao={canRetornarAprovacao}
                canDesfazerSeparacao={canDesfazerSeparacao}
                destinoSeparacao={destinoSeparacao}
              />
              {status === 'rascunho' && (
                <button
                  type="button"
                  onClick={() => handleTransition('pendente_aprovacao')}
                  disabled={isPending}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-purple-600 px-4 text-xs font-semibold text-white shadow-lg shadow-purple-500/20 transition hover:bg-purple-500 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  Enviar para aprovação
                </button>
              )}

              {status === 'pendente_aprovacao' && canApprove && (
                <>
                  <Link
                    href="/cockpit/estoque/requisicoes/aprovacao"
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 text-xs font-medium text-emerald-400 transition hover:bg-emerald-500/15"
                  >
                    Abrir fila
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleTransition('aprovada')}
                    disabled={isPending}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Aprovar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm('Confirma a rejeição desta requisição?')) {
                        handleTransition('rejeitada')
                      }
                    }}
                    disabled={isPending}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-orange-600 px-4 text-xs font-semibold text-white transition hover:bg-orange-500 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Rejeitar
                  </button>
                </>
              )}

              {podeAtenderAgora && (
                <button
                  type="button"
                  onClick={handleAtender}
                  disabled={isPending}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-xs font-semibold text-white shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  {isPending ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      Baixando…
                    </>
                  ) : (
                    <>
                      <ArrowDownToLine className="h-3.5 w-3.5" />
                      Atender seleção
                    </>
                  )}
                </button>
              )}

              {(['rascunho', 'pendente_aprovacao', 'aprovada'].includes(status) || podeCancelarSeparacao) && (
                <button
                  type="button"
                  onClick={() => {
                    if (confirm('Cancelar esta requisição?')) handleTransition('cancelada')
                  }}
                  disabled={isPending}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-4 text-xs font-semibold text-red-300 transition hover:bg-red-500/15 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Cancelar
                </button>
              )}
            </div>
          </div>
        </div>

        {podeAtenderAgora && (
          <div className="border-t border-[#ffffff08]">
            {pendentes.some((it) => it.local_temporario) && (
              <div className="border-b border-amber-500/20 bg-amber-500/10 px-5 py-3 text-[11px] leading-snug text-amber-300">
                Há item vinculado a local temporário. O atendimento nesse local está bloqueado e o vínculo não foi alterado.
              </div>
            )}
            <div className="flex flex-col gap-1 border-b border-[#ffffff08] bg-[#0A0A0A]/60 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold text-white">Atendimento deste ciclo</p>
                <p className="text-[11px] text-gray-500">
                  Ajuste as quantidades. O que não atender agora permanece pendente.
                </p>
              </div>
              {localAtual && (
                <p className="text-[10px] font-mono text-emerald-400/90">
                  Saldo exibido · {localAtual.codigo}
                </p>
              )}
            </div>

            <div className="hidden grid-cols-[minmax(0,1.6fr)_7rem_7rem_10rem] gap-3 border-b border-[#ffffff08] bg-[#0e1319] px-5 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-gray-500 md:grid">
              <span>SKU / produto</span>
              <span className="text-right">Pendente</span>
              <span className="text-right">Saldo local</span>
              <span className="text-right">Qtd a atender</span>
            </div>

            <ul className="divide-y divide-[#ffffff06]">
              {pendentes.map((it) => {
                const localEfetivoId = localEfetivoAtendimento(it.local_id, localBaixaId)
                const localIncompativel = Boolean(it.local_id && it.local_temporario)
                const saldo = !localIncompativel && it.sku_id ? saldoNoLocalEfetivo(it.sku_id, it.local_id) : 0
                const max = Math.min(Number(it.quantidade_pendente), Math.max(0, saldo))
                const semSaldo = saldo <= 0
                const parcialSaldo = !semSaldo && saldo < Number(it.quantidade_pendente)
                const qtdNum = parseFloat((qtds[it.id] || '0').replace(',', '.'))
                const controlaLote = Boolean(it.controla_lote)
                const controlaSerie = Boolean(it.controla_serie)

                return (
                  <li key={it.id} className="space-y-3 px-5 py-3.5">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.6fr)_7rem_7rem_10rem] md:items-center md:gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-sm font-semibold text-white">
                          {it.sku_codigo}
                          {controlaLote && (
                            <span className="ml-1.5 text-[10px] font-medium text-amber-400/80">
                              · lote
                            </span>
                          )}
                        </p>
                        <p className="truncate text-[11px] text-gray-500">{it.sku_nome}</p>
                        {localIncompativel && (
                          <p className="mt-1 text-[11px] leading-snug text-amber-300">
                            Local {it.local_codigo || 'vinculado'} é temporário e não pode atender esta requisição.
                            O vínculo permanece como está.
                          </p>
                        )}
                        {it.aguardando_sku && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <Link
                              href={`/cockpit/cadastros/skus/novo?codigo=${encodeURIComponent(it.sku_codigo)}&controla_estoque=1&requisicao_item=${it.id}&voltar=${encodeURIComponent(`/cockpit/estoque/requisicoes/${requisicaoId}`)}`}
                              className="text-[11px] font-semibold text-[#2BAADF] hover:underline"
                            >
                              Cadastrar SKU
                            </Link>
                            <button
                              type="button"
                              onClick={() => {
                                setFeedback(null)
                                startTransition(async () => {
                                  const res = await vincularSkuItemRequisicaoAction(it.id)
                                  if ('error' in res && res.error) {
                                    setFeedback({ tipo: 'erro', texto: res.error })
                                  } else {
                                    setFeedback({ tipo: 'sucesso', texto: 'SKU vinculado à requisição.' })
                                    router.refresh()
                                  }
                                })
                              }}
                              className="text-[11px] font-semibold text-gray-300 hover:text-white"
                            >
                              Vincular SKU já cadastrado
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between md:block md:text-right">
                        <span className="text-[10px] uppercase text-gray-600 md:hidden">
                          Pendente
                        </span>
                        <p className="font-mono text-sm tabular-nums text-amber-400">
                          {it.quantidade_pendente}
                          <span className="ml-1 text-[10px] text-gray-600">{it.unidade}</span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between md:block md:text-right">
                        <span className="text-[10px] uppercase text-gray-600 md:hidden">
                          Saldo local
                        </span>
                        <p
                          className={`font-mono text-sm tabular-nums ${
                            it.aguardando_sku
                              ? 'text-gray-500'
                              : semSaldo
                              ? 'text-red-400'
                              : parcialSaldo
                                ? 'text-amber-300'
                                : 'text-gray-300'
                          }`}
                        >
                          {it.aguardando_sku ? '—' : saldo}
                          <span className="ml-1 text-[10px] text-gray-600">{it.unidade}</span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 md:justify-end">
                        <span className="text-[10px] uppercase text-gray-600 md:hidden">
                          Qtd a atender
                        </span>
                        {it.aguardando_sku ? (
                          <span className="text-[11px] text-amber-300">Cadastre o SKU para liberar a saída</span>
                        ) : (
                        <div className="flex w-full max-w-[10rem] items-center overflow-hidden rounded-xl border border-[#ffffff15] bg-[#0A0A0A] focus-within:border-emerald-500/40 md:w-auto">
                          <input
                            type="number"
                            min={0}
                            max={max}
                            step="any"
                            value={qtds[it.id] ?? '0'}
                            onChange={(e) =>
                              setQtds((prev) => ({ ...prev, [it.id]: e.target.value }))
                            }
                            disabled={semSaldo || isPending}
                            className="h-10 w-full min-w-0 bg-transparent px-3 text-right font-mono text-sm tabular-nums text-white outline-none disabled:opacity-40"
                          />
                          <span className="shrink-0 border-l border-[#ffffff10] px-2.5 text-[10px] font-medium text-gray-500">
                            {it.unidade}
                          </span>
                        </div>
                        )}
                      </div>

                      {!it.aguardando_sku && localIncompativel && (
                        <p className="col-span-full flex items-center gap-1.5 text-[10px] text-amber-300 md:col-span-1 md:col-start-4 md:justify-end">
                          <AlertTriangle className="h-3 w-3" />
                          Local temporário incompatível
                        </p>
                      )}
                      {!it.aguardando_sku && !localIncompativel && semSaldo && (
                        <p className="col-span-full flex items-center gap-1.5 text-[10px] text-red-400/90 md:col-span-1 md:col-start-4 md:justify-end">
                          <AlertTriangle className="h-3 w-3" />
                          Sem saldo neste local
                        </p>
                      )}
                      {!it.aguardando_sku && !semSaldo && max < Number(it.quantidade_pendente) && (
                        <p className="col-span-full text-[10px] text-gray-600 md:col-span-1 md:col-start-4 md:text-right">
                          Máx. neste ciclo: {max} {it.unidade}
                        </p>
                      )}
                    </div>

                    {controlaSerie && !localIncompativel && it.sku_id && localEfetivoId && (
                      <div className="px-1">
                        <CampoSerie
                          skuId={it.sku_id}
                          localId={localEfetivoId}
                          varios
                          selecionadas={seriesPorItem[it.id] || []}
                          onToggle={(serieId, marcado) =>
                            setSeriesPorItem((prev) => {
                              const atual = prev[it.id] || []
                              const proximas = marcado
                                ? [...atual, serieId]
                                : atual.filter((id) => id !== serieId)
                              return { ...prev, [it.id]: proximas }
                            })
                          }
                        />
                      </div>
                    )}
                    {controlaLote &&
                      !localIncompativel &&
                      it.sku_id &&
                      empresaId &&
                      localEfetivoId &&
                      Number.isFinite(qtdNum) &&
                      qtdNum > 0 && (
                        <LotePicker
                          empresaId={empresaId}
                          skuId={it.sku_id}
                          localId={localEfetivoId}
                          quantidade={qtdNum}
                          value={alocacoesPorItem[it.id] || []}
                          onChange={(alocacoes) =>
                            setAlocacoesPorItem((prev) => ({
                              ...prev,
                              [it.id]: alocacoes,
                            }))
                          }
                          bloquearVencidos={bloquearVencidos}
                          disabled={isPending || semSaldo}
                        />
                      )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
