'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Printer } from 'lucide-react'
import SearchableSelect from '@/components/SearchableSelect'
import { useVisibleInterval } from '@/hooks/useVisibleInterval'
import {
  abrirSessaoOperacional,
  encerrarSessaoOperacional,
} from '@/app/(app)/cockpit/print-session-server'

const RENOVACAO_MS = 40_000
const INATIVIDADE_MS = 15 * 60 * 1000

type Estacao = { id: string; codigo: string; nome: string }
type Impressora = {
  id: string
  codigo: string
  nome: string
  modelo: string | null
  classe: 'portatil' | 'mesa'
  bloqueada: boolean
  reservadaPorOutro: boolean
  selecionavel: boolean
  estacoesAutorizadas: string[]
}
type Sessao = {
  id: string
  estacao_id: string
  impressora_id: string
  impressora_classe: 'portatil' | 'mesa'
  status: 'ativa' | 'encerrada' | 'expirada' | 'revogada'
  identidade_fisica_ok: boolean
}
type Troca = {
  id: string
  estado: 'solicitada' | 'em_conexao' | 'falha' | 'confirmada' | 'cancelada' | 'recuperada'
  motivo: string | null
  agente_iniciou: boolean
  impressora_nova_id: string
  sessao_id: string
}
type TrocaAdmin = {
  id: string
  estado: string
  motivo: string | null
  estacao_codigo: string
  estacao_nome: string
  operador_nome: string | null
  impressora_anterior_codigo: string
  impressora_nova_codigo: string
  iniciada_em: string | null
  solicitada_em: string
  segundos_em_aberto: number
}
type Painel = {
  permissoes: { create: boolean; edit: boolean; delete: boolean; admin?: boolean }
  sessao: Sessao | null
  ultimaSituacao: string | null
  estacoes: Estacao[]
  impressoras: Impressora[]
  trocaAberta: Troca | null
  ultimaTroca: { estado: string; motivo: string | null } | null
  trabalhosBloqueados: boolean
  trocasAbertas: TrocaAdmin[]
}

type Fase = 'sem_sessao' | 'aberta' | 'expirada' | 'indisponivel'

const CLASSE: Record<string, string> = { portatil: 'Portátil', mesa: 'Mesa' }

function faseDe(painel: Painel | null, comunicacao: boolean): Fase {
  if (!comunicacao) return 'indisponivel'
  if (painel?.sessao?.status === 'ativa') return 'aberta'
  if (painel?.ultimaSituacao === 'expirada') return 'expirada'
  return 'sem_sessao'
}

export default function PrintSessionIndicator() {
  const [aberto, setAberto] = useState(false)
  const [painel, setPainel] = useState<Painel | null>(null)
  const [comunicacao, setComunicacao] = useState(true)
  const [estacaoId, setEstacaoId] = useState('')
  const [impressoraId, setImpressoraId] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [enviando, setEnviando] = useState(false)
  const atividade = useRef(Date.now())
  const emVoo = useRef(false)
  const painelRef = useRef<Painel | null>(null)
  painelRef.current = painel

  const consultar = useCallback(async () => {
    const resposta = await fetch('/api/print-agent/session', { cache: 'no-store' })
    if (!resposta.ok) {
      setComunicacao(resposta.status !== 401 && resposta.status !== 403 ? false : true)
      if (resposta.status === 503 || resposta.status >= 500) setComunicacao(false)
      return null
    }
    const dados = (await resposta.json()) as Painel
    setPainel(dados)
    setComunicacao(true)
    if (dados.sessao) {
      setEstacaoId(dados.sessao.estacao_id)
      setImpressoraId(dados.sessao.impressora_id)
    }
    return dados
  }, [])

  useEffect(() => {
    void consultar().catch(() => setComunicacao(false))
    const marcar = () => {
      atividade.current = Date.now()
    }
    window.addEventListener('pointerdown', marcar)
    window.addEventListener('keydown', marcar)
    return () => {
      window.removeEventListener('pointerdown', marcar)
      window.removeEventListener('keydown', marcar)
    }
  }, [consultar])

  const renovar = useCallback(async () => {
    if (document.visibilityState !== 'visible') return
    const atual = painelRef.current
    if (!atual?.permissoes.edit || !atual.sessao) return
    if (Date.now() - atividade.current > INATIVIDADE_MS) return
    if (emVoo.current) return
    emVoo.current = true
    try {
      const consulta = await consultar()
      if (!consulta?.sessao || consulta.sessao.status !== 'ativa') return
      const resposta = await fetch('/api/print-agent/session', { method: 'POST', cache: 'no-store' })
      if (!resposta.ok) {
        if (resposta.status === 409) {
          setPainel((prev) => (prev ? { ...prev, sessao: null, ultimaSituacao: 'expirada' } : prev))
          setComunicacao(true)
        } else {
          setComunicacao(false)
        }
        return
      }
      const dados = (await resposta.json()) as { sessao: Sessao }
      setPainel((prev) => (prev ? { ...prev, sessao: dados.sessao, ultimaSituacao: 'ativa' } : prev))
      setComunicacao(true)
    } catch {
      setComunicacao(false)
    } finally {
      emVoo.current = false
    }
  }, [consultar])

  useVisibleInterval(renovar, RENOVACAO_MS, Boolean(painel?.sessao && painel.permissoes.edit))
  useVisibleInterval(() => {
    void consultar().catch(() => setComunicacao(false))
  }, 5000, Boolean(aberto && painel?.trocaAberta))

  const fase = faseDe(painel, comunicacao)
  const rotulo =
    fase === 'aberta' ? 'Sessão de impressão' : fase === 'expirada' ? 'Sessão expirada' : fase === 'indisponivel' ? 'Impressão sem comunicação' : 'Sem sessão de impressão'
  const estacao = painel?.estacoes.find((item) => item.id === painel.sessao?.estacao_id)
  const impressora = painel?.impressoras.find((item) => item.id === painel.sessao?.impressora_id)
  const estacaoTravada = painel?.sessao?.estacao_id ?? ''
  const impressorasSelecionaveis = (painel?.impressoras ?? []).filter((item) => {
    if (!item.selecionavel) return false
    if (item.id === painel?.sessao?.impressora_id) return false
    const estacao = estacaoTravada || estacaoId
    return Boolean(estacao) && item.estacoesAutorizadas.includes(estacao)
  })
  const indisponiveis = (painel?.impressoras ?? []).filter((item) => {
    const estacao = estacaoTravada || estacaoId
    if (!estacao || !item.estacoesAutorizadas.includes(estacao)) return false
    return !item.selecionavel || item.id === painel?.sessao?.impressora_id
  })
  const troca = painel?.trocaAberta ?? null

  async function abrir() {
    if (!estacaoId || !impressoraId) return
    setEnviando(true)
    setMensagem('')
    if (!painel?.sessao) {
      const resultado = await abrirSessaoOperacional(estacaoId, impressoraId)
      setEnviando(false)
      if (!resultado.ok) {
        setMensagem('Não foi possível abrir a sessão.')
        await consultar()
        return
      }
      await consultar()
      return
    }
    const resposta = await fetch('/api/print-agent/session/swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessaoId: painel.sessao.id, impressoraId }),
    })
    const corpo = (await resposta.json().catch(() => null)) as { mensagem?: string; erro?: string } | null
    setEnviando(false)
    await consultar()
    if (!resposta.ok) {
      setMensagem(corpo?.mensagem || 'A troca não foi aceita. A sessão anterior permanece ativa.')
      return
    }
    setMensagem('Troca solicitada. Aguardando o agente conectar a nova impressora. A sessão anterior continua ativa.')
  }

  async function cancelarTroca() {
    if (!troca || troca.estado !== 'solicitada' || troca.agente_iniciou) return
    setEnviando(true)
    const resposta = await fetch('/api/print-agent/session/swap/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trocaId: troca.id }),
    })
    const corpo = (await resposta.json().catch(() => null)) as { erro?: string } | null
    setEnviando(false)
    await consultar()
    setMensagem(resposta.ok ? 'Troca cancelada. A sessão anterior permanece ativa.' : corpo?.erro === 'cancelamento_inseguro' ? 'O agente já iniciou a conexão. O cancelamento não é seguro.' : 'Não foi possível cancelar a troca.')
  }

  async function encerrar() {
    if (!painel?.sessao) return
    setEnviando(true)
    const resultado = await encerrarSessaoOperacional(painel.sessao.id)
    setEnviando(false)
    if (!resultado.ok) {
      setMensagem('Não foi possível encerrar a sessão.')
      return
    }
    setPainel((prev) => (prev ? { ...prev, sessao: null, ultimaSituacao: 'encerrada' } : prev))
    setMensagem('')
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setAberto((valor) => !valor)}
        className={`inline-flex items-center gap-2 rounded-xl border px-2.5 py-2 text-xs font-semibold ${
          fase === 'aberta'
            ? 'border-[#2BAADF]/30 bg-[#2BAADF]/10 text-[#2BAADF]'
            : fase === 'expirada'
              ? 'border-amber-400/30 bg-amber-400/10 text-amber-200'
              : fase === 'indisponivel'
                ? 'border-red-400/30 bg-red-400/10 text-red-300'
                : 'border-[#ffffff10] bg-[#ffffff05] text-gray-400'
        }`}
        aria-haspopup="dialog"
        aria-expanded={aberto}
        data-testid="print-session-indicator"
        data-print-fase={fase}
      >
        <Printer className="h-4 w-4" aria-hidden />
        <span className="hidden sm:inline">{rotulo}</span>
      </button>
      {aberto && (
        <div
          role="dialog"
          aria-label="Sessão operacional de impressão"
          className="absolute right-0 z-40 mt-2 w-[22rem] rounded-2xl border border-[#ffffff10] bg-[#111111] p-4 shadow-2xl"
        >
          <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">Impressão</p>
          <p className="mt-1 text-sm text-gray-300">{rotulo}</p>
          {fase === 'aberta' && painel?.sessao && (
            <dl className="mt-3 space-y-1 text-xs text-gray-400">
              <div>Estação: {estacao ? `${estacao.nome} · ${estacao.codigo}` : painel.sessao.estacao_id}</div>
              <div>
                Impressora: {impressora ? `${impressora.nome} · ${impressora.codigo}` : painel.sessao.impressora_id}
              </div>
              <div>Modelo: {impressora?.modelo || 'Não informado'}</div>
              <div>Classe: {CLASSE[painel.sessao.impressora_classe] ?? painel.sessao.impressora_classe}</div>
              <div>Situação da sessão: aberta</div>
              <div>Identidade física ainda não verificada.</div>
              <div>Impressão ainda indisponível.</div>
              <div className="text-gray-500">A estação permanece a mesma. A troca não pede novo código de ativação.</div>
              {painel.trabalhosBloqueados && <div>Novos trabalhos estão bloqueados enquanto a troca estiver aberta.</div>}
            </dl>
          )}
          {troca && (
            <div className="mt-3 space-y-1 text-xs text-amber-100">
              <div>Estado da troca: {troca.estado}</div>
              {troca.estado === 'solicitada' && <div>Aguardando o agente iniciar a conexão física.</div>}
              {troca.estado === 'em_conexao' && <div>O agente está conectando a nova impressora.</div>}
              {troca.estado === 'falha' && <div>Falha na conexão{troca.motivo ? `: ${troca.motivo}` : ''}.</div>}
              {painel?.ultimaTroca?.estado === 'confirmada' && <div>Troca confirmada pelo servidor.</div>}
            </div>
          )}
          {!troca && painel?.ultimaTroca?.estado === 'confirmada' && (
            <p className="mt-3 text-xs text-[#2BAADF]">Última troca confirmada pelo servidor.</p>
          )}
          {(painel?.trocasAbertas?.length ?? 0) > 0 && (
            <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-2 text-[11px] text-amber-100">
              <p>Troca em aberto. A resolução exige ação administrativa auditada e validação física. Não há expiração automática.</p>
              <ul className="mt-2 space-y-1">
                {painel?.trocasAbertas.map((item) => (
                  <li key={item.id}>
                    {item.estacao_nome} · {item.estacao_codigo} · {item.operador_nome || 'operador'} · {item.impressora_anterior_codigo} → {item.impressora_nova_codigo} · {item.estado} · {item.segundos_em_aberto}s
                    {item.motivo ? ` · ${item.motivo}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {fase === 'expirada' && (
            <p className="mt-3 text-xs text-amber-200/90">A sessão expirou. Abra outra quando for operar. Nada foi reaberto automaticamente.</p>
          )}
          {fase === 'indisponivel' && (
            <p className="mt-3 text-xs text-red-300">Sem comunicação com o servidor. A renovação não foi confirmada.</p>
          )}
          <div className="mt-4 space-y-3">
            {painel?.sessao ? (
              <p className="text-xs text-gray-400">Estação: {estacao ? `${estacao.nome} · ${estacao.codigo}` : painel.sessao.estacao_id}</p>
            ) : (
            <SearchableSelect
              value={estacaoId}
              onChange={setEstacaoId}
              options={(painel?.estacoes ?? []).map((item) => ({
                value: item.id,
                label: `${item.nome} · ${item.codigo}`,
                searchText: `${item.nome} ${item.codigo}`,
              }))}
              placeholder="Estação com credencial ativa"
            />
            )}
            <SearchableSelect
              value={impressoraId}
              onChange={setImpressoraId}
              options={impressorasSelecionaveis.map((item) => ({
                value: item.id,
                label: `${item.nome} · ${item.codigo} · ${item.modelo || 'Sem modelo'} · ${CLASSE[item.classe]}`,
                searchText: `${item.nome} ${item.codigo} ${item.modelo ?? ''} ${item.classe}`,
              }))}
              placeholder="Impressora da empresa"
            />
            {indisponiveis.length > 0 && (
              <ul className="space-y-1 text-[11px] text-gray-500">
                {indisponiveis.map((item) => (
                  <li key={item.id}>
                    {item.nome} · {item.codigo} · {item.reservadaPorOutro ? 'reservada por outra sessão ou troca' : item.id === painel?.sessao?.impressora_id ? 'impressora atual' : 'bloqueada'}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {mensagem && <p className="mt-3 text-xs text-amber-200">{mensagem}</p>}
          <div className="mt-4 flex justify-end gap-2">
            {painel?.sessao && painel.permissoes.delete && (
              <button
                type="button"
                disabled={enviando}
                onClick={() => {
                  if (window.confirm('Encerrar a sessão operacional?')) void encerrar()
                }}
                className="rounded-xl border border-[#ffffff14] px-3 py-2 text-xs text-gray-300"
              >
                Encerrar
              </button>
            )}
            {troca?.estado === 'solicitada' && !troca.agente_iniciou && painel?.permissoes.delete && painel.permissoes.create && (
              <button type="button" disabled={enviando} onClick={() => void cancelarTroca()} className="rounded-xl border border-[#ffffff14] px-3 py-2 text-xs text-gray-300">
                Cancelar troca
              </button>
            )}
            {((painel?.sessao && painel.permissoes.delete && painel.permissoes.create && !troca) ||
              (!painel?.sessao && painel?.permissoes.create)) && (
              <button
                type="button"
                disabled={enviando || !estacaoId || !impressoraId}
                onClick={() => {
                  if (painel?.sessao && impressoraId === painel.sessao.impressora_id) return
                  void abrir()
                }}
                className="rounded-xl bg-[#2BAADF] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
              >
                {painel?.sessao ? 'Solicitar troca' : 'Abrir sessão'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
