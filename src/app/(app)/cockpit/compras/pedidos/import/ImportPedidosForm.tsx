'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, FolderSearch, Loader2 } from 'lucide-react'
import { importarPedidosPlanilha, reclassificarPendenciasImportacao } from '@/app/(app)/cockpit/compras/actions'
import { formatarDuracaoImportacao } from '@/lib/compras/duracao-importacao.mjs'
import { buildModeloPedidoXlsx } from '@/lib/compras/planilha-pedido-modelo'
import {
  associarCodigoImportacao,
  confirmarConversaoImportacao,
  confirmarSkuRapidoImportacao,
} from './assistido-actions'
import { criarLocalPorCodigo } from '@/app/(app)/cockpit/estoque/locais/actions'

type Fase = 'pronto' | 'importando' | 'pendencias' | 'locais' | 'concluida' | 'incompleta'

type LinhaRelatorio = { descricao: string; quantidade: number }

type ErroRelatorio = {
  numero: string | null
  linha: number | null
  sku: string | null
  caixa: string | null
  motivo: string
  etapa: string
  gravado: string
}

type DetalheRelatorio = {
  numero: string
  situacao: 'importado' | 'existente' | 'parcial' | 'rejeitado'
  caixasCadastradas: number
  caixasExistentes: number
  caixasRejeitadas: number
  vinculosCadastrados: number
  vinculosExistentes: number
  vinculosRejeitados: number
  avisos: string[]
  erros: string[]
}

type Relatorio = {
  pedidos: { importados: number; existentes: number; parciais: number; rejeitados: number }
  caixas: { cadastradas: number; existentes: number; rejeitadas: number }
  composicao: { cadastrados: number; existentes: number; rejeitados: number }
  avisos: {
    linhasQtdDesconhecida: number
    linhasDistribuicao?: Array<number | null>
    vinculosQtdIndefinida: number
    pedidosSemCaixa: string[]
    outros: string[]
  }
  erros: ErroRelatorio[]
  detalhes: DetalheRelatorio[]
}

type DivergenciaLocal = {
  codigo: string
  descricao: string
  atual: string | null
  opcoes: string[]
}

type Pendencia = {
  codigo: string
  descricao: string
  unidade: string
  situacao: 'inexistente' | 'sem_conversao'
  skuId?: string
  skuCodigo?: string
  unidadeEstoque?: string
}

export default function ImportPedidosForm({
  modeloCodigo,
  modeloLabel,
  modeloHint,
}: {
  modeloCodigo: string
  modeloLabel: string
  modeloHint: string
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const ocupado = useRef(false)
  const tick = useRef<number | null>(null)
  const medicao = useRef({ inicio: 0, esperaMs: 0, esperaDesde: 0 })
  const [arquivo, setArquivo] = useState<string>('')
  const [erro, setErro] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [fase, setFase] = useState<Fase>('pronto')
  const [relatorio, setRelatorio] = useState<Relatorio | null>(null)
  const [tempoProcessamento, setTempoProcessamento] = useState<number | null>(null)
  const [tempoEspera, setTempoEspera] = useState<number | null>(null)
  const [tempoBackend, setTempoBackend] = useState<number | null>(null)
  const [decorrido, setDecorrido] = useState<number | null>(null)
  const [continuacao, setContinuacao] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pendencias, setPendencias] = useState<Pendencia[]>([])
  const [locaisPendentes, setLocaisPendentes] = useState<{ ausentes: string[]; divergencias: DivergenciaLocal[] } | null>(null)
  const [decisoesLocal, setDecisoesLocal] = useState<Record<string, string>>({})
  const [aberta, setAberta] = useState<string | null>(null)
  const [nome, setNome] = useState('')
  const [umCompra, setUmCompra] = useState('UN')
  const [umEstoque, setUmEstoque] = useState('UN')
  const [fator, setFator] = useState('')
  const [generica, setGenerica] = useState(false)
  const [skuExistente, setSkuExistente] = useState('')

  useEffect(() => {
    return () => {
      if (tick.current) window.clearInterval(tick.current)
    }
  }, [])

  function pararTick() {
    if (tick.current) window.clearInterval(tick.current)
    tick.current = null
  }

  function lerProcessamento() {
    const m = medicao.current
    const esperaViva = m.esperaDesde ? performance.now() - m.esperaDesde : 0
    return Math.max(0, performance.now() - m.inicio - m.esperaMs - esperaViva)
  }

  function iniciarMedicao() {
    pararTick()
    medicao.current = { inicio: performance.now(), esperaMs: 0, esperaDesde: 0 }
    setTempoProcessamento(null)
    setTempoEspera(null)
    setTempoBackend(null)
    setDecorrido(0)
    tick.current = window.setInterval(() => setDecorrido(lerProcessamento()), 100)
  }

  function pausarEsperaHumana() {
    if (!medicao.current.inicio || medicao.current.esperaDesde) return
    medicao.current.esperaDesde = performance.now()
    const ateAqui = lerProcessamento()
    setDecorrido(ateAqui)
    setTempoProcessamento(ateAqui)
  }

  function retomarProcessamento() {
    if (!medicao.current.esperaDesde) return
    medicao.current.esperaMs += performance.now() - medicao.current.esperaDesde
    medicao.current.esperaDesde = 0
  }

  function encerrarMedicao() {
    pararTick()
    if (medicao.current.esperaDesde) {
      medicao.current.esperaMs += performance.now() - medicao.current.esperaDesde
      medicao.current.esperaDesde = 0
    }
    const total = medicao.current.inicio ? lerProcessamento() : 0
    setDecorrido(total)
    setTempoProcessamento(total)
    setTempoEspera(medicao.current.esperaMs)
  }

  function limparArquivo() {
    if (fileRef.current) fileRef.current.value = ''
    setArquivo('')
  }

  function novaImportacao() {
    pararTick()
    medicao.current = { inicio: 0, esperaMs: 0, esperaDesde: 0 }
    ocupado.current = false
    setLoading(false)
    setErro(null)
    setOk(null)
    setFase('pronto')
    setRelatorio(null)
    setPendencias([])
    setLocaisPendentes(null)
    setDecisoesLocal({})
    setTempoProcessamento(null)
    setTempoEspera(null)
    setTempoBackend(null)
    setDecorrido(null)
    setContinuacao(false)
    setAberta(null)
    limparArquivo()
  }

  function baixarModelo() {
    const buf = buildModeloPedidoXlsx()
    const blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'modelo_pedido_huginflow.xlsx'
    a.click()
    URL.revokeObjectURL(url)
  }

  async function atualizarPendencias() {
    const file = fileRef.current?.files?.[0]
    if (!file) {
      setErro('A planilha não está mais disponível. Escolha o arquivo de novo.')
      return
    }
    const fd = new FormData()
    fd.set('arquivo', file)
    const res = await reclassificarPendenciasImportacao(fd)
    if ('error' in res && res.error) {
      setErro(res.error)
      return
    }
    const lista = res.pendencias ?? []
    setPendencias(lista)
    setAberta(null)
    if (lista.length) {
      setOk(null)
      setRelatorio(null)
      setFase('pendencias')
      setErro('A importação aguarda a resolução das pendências cadastrais. Nenhum pedido novo foi gravado.')
    } else {
      setErro(null)
      setOk('Pendências resolvidas. A importação continua com o arquivo já escolhido.')
      await executarImportacao(true)
    }
  }

  async function executarImportacao(retomando = false, decisoes = decisoesLocal) {
    if (ocupado.current) return
    const file = fileRef.current?.files?.[0]
    if (!file) {
      setErro('Escolha a planilha de pedidos.')
      setFase('pronto')
      return
    }
    ocupado.current = true
    setLoading(true)
    setFase('importando')
    setErro(null)
    setOk(null)
    setRelatorio(null)
    setContinuacao(retomando)
    if (!retomando) iniciarMedicao()
    else retomarProcessamento()
    const fd = new FormData()
    fd.set('arquivo', file)
    fd.set('decisoes_local', JSON.stringify(decisoes))
    let aguardando = false
    try {
      const res = await importarPedidosPlanilha(fd)
      if ('diagnostico' in res && res.diagnostico) setTempoBackend(res.diagnostico.totalMs)
      if ('pendencias' in res && res.pendencias?.length) {
        aguardando = true
        pausarEsperaHumana()
        setPendencias(res.pendencias)
        setLocaisPendentes(null)
        setRelatorio(null)
        setFase('pendencias')
        setErro('A importação aguarda a resolução das pendências cadastrais. Nenhum pedido novo foi gravado.')
        return
      }
      if ('locais' in res && res.locais) {
        aguardando = true
        pausarEsperaHumana()
        setLocaisPendentes(res.locais)
        setPendencias([])
        setRelatorio(null)
        setFase('locais')
        setErro(res.error || 'Confirme os locais antes de gravar. Nenhum pedido novo foi gravado.')
        return
      }
      if ('error' in res && res.error && !('relatorio' in res && res.relatorio)) {
        setErro(res.error)
        setFase('incompleta')
        return
      }
      setPendencias([])
      setLocaisPendentes(null)
      const quadro: Relatorio | null = 'relatorio' in res && res.relatorio ? res.relatorio : null
      setRelatorio(quadro)
      if (res.parcial || res.ok === false) {
        setErro('A gravação não foi completa. O que já entrou permanece e pode ser retomado.')
        setFase('incompleta')
        return
      }
      setErro(null)
      setFase('concluida')
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'A importação falhou antes de concluir.')
      setFase('incompleta')
    } finally {
      ocupado.current = false
      setLoading(false)
      setContinuacao(false)
      if (!aguardando) encerrarMedicao()
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (fase === 'concluida' || fase === 'importando' || fase === 'pendencias' || fase === 'locais') return
    await executarImportacao(false)
  }

  return (
    <form
      onSubmit={onSubmit}
      className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ffffff08] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-white">{modeloLabel}</h2>
          <p className="text-xs text-gray-500">{modeloHint}</p>
        </div>
        {modeloCodigo === 'hugin_padrao' ? (
          <button
            type="button"
            onClick={baixarModelo}
            className="inline-flex items-center gap-2 rounded-xl border border-[#2BAADF]/30 bg-[#2BAADF]/10 px-3 py-2 text-xs font-semibold text-[#2BAADF] hover:bg-[#2BAADF]/20"
          >
            <Download className="h-3.5 w-3.5" />
            Baixar planilha padrão
          </button>
        ) : null}
      </div>

      <div className="p-5">
        <div className="flex items-center gap-2 rounded-xl border border-[#ffffff15] bg-[#0A0A0A] px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-sm text-gray-300">
            {arquivo || 'Nenhum arquivo escolhido'}
          </span>
          <button
            type="button"
            disabled={fase === 'importando' || fase === 'pendencias' || fase === 'concluida'}
            onClick={() => fileRef.current?.click()}
            title="Escolher arquivo"
            aria-label="Escolher arquivo de pedidos"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#2BAADF] hover:bg-[#2BAADF]/10 disabled:opacity-40"
          >
            <FolderSearch className="h-5 w-5" />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            className="hidden"
            disabled={fase === 'importando' || fase === 'pendencias' || fase === 'concluida'}
            onChange={(e) => {
              if (fase === 'importando' || fase === 'pendencias' || fase === 'locais' || fase === 'concluida') return
              setArquivo(e.target.files?.[0]?.name || '')
              setErro(null)
              setOk(null)
              setRelatorio(null)
              setFase('pronto')
            }}
          />
        </div>

        {fase === 'importando' && (
          <p className="mt-3 text-sm text-[#9fd7f2]">
            Validando e gravando os registros. Aguarde. {formatarDuracaoImportacao(decorrido || 0)}
          </p>
        )}
        {fase === 'pendencias' && (
          <p className="mt-3 text-sm text-amber-200">
            A importação aguarda a resolução das pendências cadastrais. O tempo de decisão não entra na medição do sistema
            {tempoProcessamento != null ? ` (${formatarDuracaoImportacao(tempoProcessamento)} de processamento até aqui)` : ''}.
          </p>
        )}
        {erro && <p className="mt-3 text-sm text-red-300">{erro}</p>}
        {ok && <p className="mt-3 text-sm text-emerald-300">{ok}</p>}
        {relatorio && (fase === 'concluida' || fase === 'incompleta') && (
          <RelatorioImportacao
            relatorio={relatorio}
            tempoProcessamento={tempoProcessamento}
            tempoEspera={tempoEspera}
            tempoBackend={tempoBackend}
            integral={fase === 'concluida'}
          />
        )}
        {pendencias.map((item) => {
          const aberto = aberta === item.codigo
          const unidadesDiferentes = umCompra.trim().toUpperCase() !== umEstoque.trim().toUpperCase()
          return (
            <div key={`${item.situacao}-${item.codigo}`} className="mt-3 rounded-xl border border-[#ffffff14] p-3">
              <p className="text-sm text-white">
                {item.codigo}
                {item.descricao ? ` — ${item.descricao}` : ''}
              </p>
              <p className="text-xs text-gray-500">
                {item.situacao === 'inexistente'
                  ? `Unidade na planilha: ${item.unidade}. O código não é um SKU desta empresa.`
                  : `Falta conversão de ${item.unidade} para ${item.unidadeEstoque} no SKU ${item.skuCodigo}.`}
              </p>
              {aberto ? (
                <div className="mt-3 space-y-2">
                  {item.situacao === 'inexistente' ? (
                    <>
                      <input
                        value={nome}
                        onChange={(e) => setNome(e.target.value)}
                        placeholder="Nome do SKU"
                        className="w-full rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block text-[11px] text-gray-400">
                          Unidade de compra
                          <input value={umCompra} onChange={(e) => setUmCompra(e.target.value)} className="mt-1 w-full rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white" />
                        </label>
                        <label className="block text-[11px] text-gray-400">
                          Unidade de estoque
                          <input value={umEstoque} onChange={(e) => setUmEstoque(e.target.value)} className="mt-1 w-full rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white" />
                        </label>
                      </div>
                      {unidadesDiferentes ? (
                        <div className="grid grid-cols-2 gap-2">
                          <input value={fator} onChange={(e) => setFator(e.target.value)} placeholder="Fator" className="rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white" />
                          <label className="flex items-center gap-2 text-xs text-gray-400">
                            <input type="checkbox" checked={generica} onChange={(e) => setGenerica(e.target.checked)} />
                            Conversão genérica
                          </label>
                        </div>
                      ) : null}
                      <button
                        type="button"
                        className="rounded-lg bg-[#2BAADF] px-3 py-2 text-xs font-semibold text-white"
                        onClick={async () => {
                          const gravado = await confirmarSkuRapidoImportacao({
                            codigo: item.codigo,
                            nome,
                            unidadeCompra: umCompra,
                            unidadeEstoque: umEstoque,
                            fator: Number(fator.replace(',', '.')),
                            conversaoGenerica: generica,
                          })
                          if (gravado.error && !gravado.reclassificar) {
                            setErro(gravado.error)
                            return
                          }
                          await atualizarPendencias()
                        }}
                      >
                        Confirmar cadastro
                      </button>
                      <input
                        value={skuExistente}
                        onChange={(e) => setSkuExistente(e.target.value)}
                        placeholder="Código do SKU já cadastrado"
                        className="w-full rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white"
                      />
                      <button
                        type="button"
                        className="rounded-lg border border-[#2BAADF]/40 px-3 py-2 text-xs font-semibold text-[#2BAADF]"
                        onClick={async () => {
                          const gravado = await associarCodigoImportacao({
                            codigoParceiro: item.codigo,
                            skuCodigo: skuExistente,
                          })
                          if (gravado.error) {
                            setErro(gravado.error)
                            return
                          }
                          await atualizarPendencias()
                        }}
                      >
                        Associar ao SKU existente
                      </button>
                    </>
                  ) : (
                    <>
                      <input value={fator} onChange={(e) => setFator(e.target.value)} placeholder="Fator" className="w-full rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-sm text-white" />
                      <label className="flex items-center gap-2 text-xs text-gray-400">
                        <input type="checkbox" checked={generica} onChange={(e) => setGenerica(e.target.checked)} />
                        Conversão genérica da empresa
                      </label>
                      <button
                        type="button"
                        className="rounded-lg bg-[#2BAADF] px-3 py-2 text-xs font-semibold text-white"
                        onClick={async () => {
                          const gravado = await confirmarConversaoImportacao({
                            skuId: item.skuId || '',
                            origem: item.unidade,
                            destino: item.unidadeEstoque || '',
                            fator: Number(fator.replace(',', '.')),
                            generica,
                          })
                          if (gravado.error) {
                            setErro(gravado.error)
                            return
                          }
                          await atualizarPendencias()
                        }}
                      >
                        Confirmar conversão
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  className="mt-2 text-xs font-semibold text-[#2BAADF]"
                  onClick={() => {
                    setAberta(item.codigo)
                    setNome(item.descricao || item.codigo)
                    setUmCompra(item.unidade || 'UN')
                    setUmEstoque(item.unidadeEstoque || item.unidade || 'UN')
                    setFator('')
                    setGenerica(false)
                    setSkuExistente('')
                    setErro(null)
                  }}
                >
                  {item.situacao === 'inexistente' ? 'Cadastro rápido' : 'Informar conversão'}
                </button>
              )}
            </div>
          )
        })}
        {locaisPendentes ? (
          <div className="mt-4 space-y-3 rounded-xl border border-amber-500/30 p-3">
            <p className="text-sm text-amber-100">Locais da planilha Atlas. Nada é gravado antes da confirmação.</p>
            {locaisPendentes.ausentes.map((codigo) => (
              <div key={codigo} className="flex items-center justify-between gap-3">
                <p className="text-sm text-white">Local inexistente: {codigo}</p>
                <button
                  type="button"
                  className="rounded-lg bg-[#2BAADF] px-3 py-2 text-xs font-semibold text-white"
                  onClick={async () => {
                    const gravado = await criarLocalPorCodigo({ codigo, nome: codigo })
                    if (gravado.error) {
                      setErro(gravado.error)
                      return
                    }
                    await executarImportacao(true, decisoesLocal)
                  }}
                >
                  Cadastrar local
                </button>
              </div>
            ))}
            {locaisPendentes.divergencias.map((item) => (
              <fieldset key={item.codigo} className="space-y-2 rounded-lg border border-[#ffffff14] p-3">
                <legend className="px-1 text-sm text-white">{item.codigo}{item.descricao ? ` — ${item.descricao}` : ''}</legend>
                <p className="text-xs text-gray-400">Local padrão atual: {item.atual || 'nenhum'}</p>
                <p className="text-xs text-gray-400">Planilha: {item.opcoes.join(', ')}</p>
                {item.atual ? (
                  <label className="flex items-center gap-2 text-sm text-gray-200">
                    <input
                      type="radio"
                      name={`local-${item.codigo}`}
                      checked={decisoesLocal[item.codigo] === 'manter'}
                      onChange={() => setDecisoesLocal((atual) => ({ ...atual, [item.codigo]: 'manter' }))}
                    />
                    Manter {item.atual}
                  </label>
                ) : null}
                {item.opcoes.filter((opcao) => opcao !== item.atual).map((opcao) => (
                  <label key={opcao} className="flex items-center gap-2 text-sm text-gray-200">
                    <input
                      type="radio"
                      name={`local-${item.codigo}`}
                      checked={decisoesLocal[item.codigo] === opcao}
                      onChange={() => setDecisoesLocal((atual) => ({ ...atual, [item.codigo]: opcao }))}
                    />
                    Atualizar para {opcao}
                  </label>
                ))}
              </fieldset>
            ))}
            <button
              type="button"
              className="rounded-lg bg-[#2BAADF] px-3 py-2 text-xs font-semibold text-white"
              onClick={() => void executarImportacao(true, decisoesLocal)}
            >
              Confirmar decisões e importar
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex justify-end gap-2 border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-5 py-4">
        {fase === 'concluida' || fase === 'incompleta' ? (
          <button
            type="button"
            onClick={novaImportacao}
            className="inline-flex items-center gap-2 rounded-xl border border-[#ffffff18] px-4 py-2.5 text-sm font-semibold text-gray-200"
          >
            Nova importação
          </button>
        ) : null}
        <button
          type="submit"
          disabled={
            loading ||
            fase === 'concluida' ||
            fase === 'pendencias' ||
            fase === 'locais' ||
            fase === 'importando' ||
            (fase === 'pronto' && !arquivo)
          }
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          {fase === 'importando'
            ? continuacao
              ? 'Continuando a importação...'
              : 'Importando pedidos...'
            : fase === 'concluida'
              ? 'Importação concluída'
              : fase === 'incompleta'
                ? 'Tentar novamente'
                : fase === 'pendencias'
                  ? 'Aguardando pendências'
                  : fase === 'locais'
                    ? 'Aguardando locais'
                  : 'Importar pedidos'}
        </button>
      </div>
    </form>
  )
}

function BlocoContagem({
  titulo,
  tom,
  linhas,
}: {
  titulo: string
  tom: 'verde' | 'ambar' | 'vermelho'
  linhas: LinhaRelatorio[]
}) {
  const caixa =
    tom === 'verde'
      ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-50'
      : tom === 'ambar'
        ? 'border-amber-400/30 bg-amber-400/10 text-amber-50'
        : 'border-red-400/30 bg-red-400/10 text-red-50'
  const tituloCor = tom === 'verde' ? 'text-emerald-200' : tom === 'ambar' ? 'text-amber-200' : 'text-red-200'
  return (
    <section className={`mt-3 rounded-xl border px-3 py-2.5 ${caixa}`}>
      <h3 className={`text-sm font-medium ${tituloCor}`}>{titulo}</h3>
      <ul className="mt-2 space-y-1 text-sm">
        {linhas.map((linha) => (
          <li key={linha.descricao} className="flex items-baseline justify-between gap-3">
            <span>{linha.descricao}</span>
            <span className="shrink-0 tabular-nums">{linha.quantidade}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function RelatorioImportacao({
  relatorio,
  tempoProcessamento,
  tempoEspera,
  tempoBackend,
  integral,
}: {
  relatorio: Relatorio
  tempoProcessamento: number | null
  tempoEspera: number | null
  tempoBackend: number | null
  integral: boolean
}) {
  const avisos: LinhaRelatorio[] = [
    {
      descricao: 'Linhas com distribuição de quantidade por caixa desconhecida',
      quantidade: relatorio.avisos.linhasQtdDesconhecida,
    },
    { descricao: 'Vínculos com quantidade indefinida', quantidade: relatorio.avisos.vinculosQtdIndefinida },
    { descricao: 'Pedidos importados sem caixa física identificada', quantidade: relatorio.avisos.pedidosSemCaixa.length },
    { descricao: 'Outras inconsistências não impeditivas', quantidade: relatorio.avisos.outros.length },
  ].filter((linha) => linha.quantidade > 0)
  return (
    <div className="mt-3">
      <p className={`text-sm font-medium ${integral ? 'text-emerald-200' : 'text-amber-200'}`}>
        {integral ? 'Importação concluída' : 'Gravação parcial'}
        {tempoProcessamento != null ? ` · ${formatarDuracaoImportacao(tempoProcessamento)}` : ''}
      </p>
      <p className="mt-1 text-xs text-gray-500">
        Tempo percebido na tela
        {tempoProcessamento != null ? `: ${formatarDuracaoImportacao(tempoProcessamento)}` : ''}
        {tempoBackend != null ? ` · processamento no servidor: ${formatarDuracaoImportacao(tempoBackend)}` : ''}
        {tempoEspera && tempoEspera > 0 ? ` · espera por decisão: ${formatarDuracaoImportacao(tempoEspera)}` : ''}
      </p>
      <BlocoContagem
        titulo="Pedidos"
        tom={relatorio.pedidos.parciais || relatorio.pedidos.rejeitados ? 'ambar' : 'verde'}
        linhas={[
          { descricao: 'Pedidos importados', quantidade: relatorio.pedidos.importados },
          { descricao: 'Pedidos já existentes', quantidade: relatorio.pedidos.existentes },
          { descricao: 'Pedidos parcialmente importados', quantidade: relatorio.pedidos.parciais },
          { descricao: 'Pedidos rejeitados', quantidade: relatorio.pedidos.rejeitados },
        ]}
      />
      <BlocoContagem
        titulo="Caixas físicas"
        tom="verde"
        linhas={[
          { descricao: 'Caixas cadastradas e vinculadas', quantidade: relatorio.caixas.cadastradas },
          { descricao: 'Caixas já existentes', quantidade: relatorio.caixas.existentes },
          { descricao: 'Caixas rejeitadas ou em conflito', quantidade: relatorio.caixas.rejeitadas },
        ]}
      />
      <BlocoContagem
        titulo="Composição das caixas"
        tom="verde"
        linhas={[
          { descricao: 'Vínculos cadastrados', quantidade: relatorio.composicao.cadastrados },
          { descricao: 'Vínculos já existentes', quantidade: relatorio.composicao.existentes },
          { descricao: 'Vínculos rejeitados ou em conflito', quantidade: relatorio.composicao.rejeitados },
        ]}
      />
      {avisos.length > 0 && <BlocoContagem titulo="Avisos" tom="ambar" linhas={avisos} />}
      {relatorio.avisos.pedidosSemCaixa.length > 0 && (
        <p className="mt-2 text-xs text-amber-100/80">
          Sem caixa física: {relatorio.avisos.pedidosSemCaixa.join(', ')}
        </p>
      )}
      {relatorio.avisos.outros.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-100/90">
          {relatorio.avisos.outros.map((msg) => (
            <li key={msg}>{msg}</li>
          ))}
        </ul>
      )}
      {relatorio.erros.length > 0 && (
        <section className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-red-50">
          <h3 className="text-sm font-medium text-red-200">Erros</h3>
          <ul className="mt-2 space-y-2 text-xs">
            {relatorio.erros.map((erro, i) => (
              <li key={`${erro.etapa}-${erro.numero}-${i}`}>
                {[erro.numero && `Pedido ${erro.numero}`, erro.linha != null && `linha ${erro.linha}`, erro.sku && `SKU ${erro.sku}`, erro.caixa && `caixa ${erro.caixa}`]
                  .filter(Boolean)
                  .join(' · ')}
                <span className="mt-0.5 block">{erro.motivo}</span>
                <span className="block text-red-100/80">
                  Etapa: {erro.etapa}. {erro.gravado}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {relatorio.detalhes.length > 0 && (
        <div className="mt-3 space-y-2">
          {relatorio.detalhes.map((detalhe) => {
            const tom =
              detalhe.erros.length || detalhe.situacao === 'rejeitado' || detalhe.situacao === 'parcial'
                ? 'border-red-400/30'
                : detalhe.avisos.length
                  ? 'border-amber-400/30'
                  : 'border-emerald-400/30'
            return (
              <details key={detalhe.numero} className={`rounded-xl border bg-[#0A0A0A] px-3 py-2 ${tom}`}>
                <summary className="cursor-pointer text-sm text-white">
                  {detalhe.numero} · {detalhe.situacao}
                </summary>
                <ul className="mt-2 space-y-1 text-xs text-gray-300">
                  <li>Caixas cadastradas: {detalhe.caixasCadastradas}</li>
                  <li>Caixas já existentes: {detalhe.caixasExistentes}</li>
                  <li>Vínculos cadastrados: {detalhe.vinculosCadastrados}</li>
                  <li>Vínculos já existentes: {detalhe.vinculosExistentes}</li>
                  {detalhe.avisos.map((aviso) => (
                    <li key={aviso} className="text-amber-200">
                      {aviso}
                    </li>
                  ))}
                  {detalhe.erros.map((aviso) => (
                    <li key={aviso} className="text-red-200">
                      {aviso}
                    </li>
                  ))}
                </ul>
              </details>
            )
          })}
        </div>
      )}
    </div>
  )
}
