'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import CodigoBarras128 from '@/components/compras/CodigoBarras128'
import { extrairCodigosEtiqueta } from '@/lib/compras/codigo-etiqueta.mjs'
import {
  descricaoDaFoto,
  descricoesDivergentes,
  dimensoesParaOcr,
  eventoFechaEtiqueta,
  filtrarCandidatosManuais,
  autorizacaoExcedenteConfere,
  AVISO_EXCEDENTE_CAIXA,
  AVISO_EXCEDENTE_COMERCIAL,
  itemIntegralmenteConferido,
  labelQuantidadePrevista,
  motivoExcedenteCaixa,
  motivoExcedenteDaRecusa,
  quantidadeNormalizada,
  labelStatusCaixa,
  motivoConferenciaBloqueada,
  quantidadeDaFoto,
  quantidadeDoCodigoBarras,
  quantidadeLeituraValida,
  resumirConferenciaCaixa,
  saldoPendenteCaixa,
  sugerirQuantidadeLeitura,
} from '@/lib/compras/conferencia-caixa-importada.mjs'
import { confirmarLeituraCaixa, identificarFotoCaixa, identificarItemCaixa, selecionarItemCaixa } from './conferencia-caixa-actions'
import FechamentoCaixaPainel from './FechamentoCaixaPainel'
import type { FechamentoCaixa } from './fechamento-caixa-actions'

type Origem = 'sku' | 'alternativo' | 'ocr' | 'manual'

let workerOcr: Promise<{ recognize: (image: Blob) => Promise<{ data: { text?: string } }>; terminate: () => Promise<unknown> }> | null = null

function obterWorkerOcr() {
  if (!workerOcr) {
    workerOcr = import('tesseract.js')
      .then(({ createWorker }) => createWorker('eng'))
      .catch((erro) => {
        workerOcr = null
        throw erro
      })
  }
  return workerOcr
}

async function prepararImagem(file: File) {
  if (!file.type.startsWith('image/')) throw new Error('formato')
  const bitmap = await createImageBitmap(file)
  const dim = dimensoesParaOcr(bitmap.width, bitmap.height)
  if (!dim.redimensionar) {
    bitmap.close?.()
    return file
  }
  const canvas = document.createElement('canvas')
  canvas.width = dim.largura
  canvas.height = dim.altura
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close?.()
    return file
  }
  ctx.drawImage(bitmap, 0, 0, dim.largura, dim.altura)
  bitmap.close?.()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) return file
  return new File([blob], 'etiqueta.jpg', { type: 'image/jpeg' })
}

export type ComposicaoCaixa = {
  pedidoItemId: string
  skuId: string
  sku: string
  descricao: string
  descricaoOficial: string
  unidade: string
  quantidade: number | null
  conferido: number
  localPadrao?: string
}

type Identificado = {
  pedidoItemId: string
  codigoSku: string
  descricaoOficial: string
  descricaoFornecedor: string
  unidade: string
  quantidadePrevista: number | null
  quantidadeConferida: number
  localPadrao: string
  aprender: boolean
  codigosOcr: string[]
  quantidadeOcr: string | null
  origem: Origem
}

function falhaConferencia(res: unknown): res is { error: string } {
  if (!res || typeof res !== 'object' || !('error' in res)) return false
  return typeof res.error === 'string' && res.error.length > 0
}

type Etiqueta = {
  codigoSku: string
  descricao: string
  quantidade: number
  local: string
  createdAt: string
}

export default function ConferenciaCaixaImportada({
  pedidoId,
  caixaId,
  codigo,
  pedidoNumero,
  fornecedor,
  statusCaixa,
  statusPedido,
  itens,
  leituras,
  itensOmitidos,
  podeConferir,
  fechamentoInicial,
}: {
  pedidoId: string
  caixaId: string
  codigo: string
  pedidoNumero: string
  fornecedor: string
  statusCaixa: string
  statusPedido: string
  itens: ComposicaoCaixa[]
  leituras: { quantidade: number }[]
  itensOmitidos: number
  podeConferir: boolean
  fechamentoInicial: FechamentoCaixa | null
}) {
  const bloqueio = motivoConferenciaBloqueada({ statusCaixa, statusPedido })
  const [fechando, setFechando] = useState(false)
  const ativo = !bloqueio && podeConferir && !fechando
  const campo = useRef<HTMLInputElement>(null)
  const campoQuantidade = useRef<HTMLInputElement>(null)
  const ocupado = useRef(false)
  const requisicao = useRef('')
  const ignorarEnterCodigo = useRef(false)
  const [codigoLido, setCodigoLido] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [avisoExcedente, setAvisoExcedente] = useState<null | 'caixa' | 'comercial'>(null)
  const [autorizacaoExcedente, setAutorizacaoExcedente] = useState<{
    pedidoId: string
    caixaId: string
    pedidoItemId: string
    codigoLido: string
    quantidade: string
    requisicaoId: string
  } | null>(null)
  const [identificado, setIdentificado] = useState<Identificado | null>(null)
  const [etapa, setEtapa] = useState<null | 'menu' | 'preview' | 'manual' | 'associacao'>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [termoManual, setTermoManual] = useState('')
  const [pistaOcr, setPistaOcr] = useState('')
  const [tecladoLeitura, setTecladoLeitura] = useState<'none' | 'text'>('none')
  const capturaRef = useRef<HTMLInputElement>(null)
  const arquivoRef = useRef<HTMLInputElement>(null)
  const [divergencia, setDivergencia] = useState(false)
  const [quantidade, setQuantidade] = useState('')
  const [enterQuantidade, setEnterQuantidade] = useState(false)
  const [etiqueta, setEtiqueta] = useState<Etiqueta | null>(null)
  const [integral, setIntegral] = useState<Identificado | null>(null)
  const [lendoFoto, setLendoFoto] = useState(false)
  const [composicao, setComposicao] = useState(itens)
  const [leiturasLocais, setLeiturasLocais] = useState(leituras)
  const [indicadores, setIndicadores] = useState<{ itensConferidos: number; unidadesConferidas: number } | null>(null)
  const resumoBase = resumirConferenciaCaixa({
    itens: composicao.map((item) => ({ ...item, quantidade: item.quantidade })),
    leituras: leiturasLocais,
  })
  const resumo = indicadores
    ? {
        ...resumoBase,
        itensConferidos: indicadores.itensConferidos,
        unidadesConferidas: resumoBase.unidadesIncompativeis ? null : indicadores.unidadesConferidas,
      }
    : resumoBase

  const popupQuantidade = Boolean(identificado && !divergencia && !etiqueta && !integral && !etapa)

  useEffect(() => {
    if (ativo && !etiqueta && !popupQuantidade && !integral && !etapa) {
      setTecladoLeitura('none')
      campo.current?.focus()
    }
  }, [ativo, etiqueta, popupQuantidade, integral, etapa])

  useEffect(() => {
    if (!popupQuantidade || !identificado) return
    const sugerida = sugerirQuantidadeLeitura({
      quantidadeOcr: identificado.quantidadeOcr,
      quantidadeCodigo: quantidadeDoCodigoBarras(codigoLido),
      quantidadePrevista: identificado.quantidadePrevista,
      quantidadeConferida: identificado.quantidadeConferida,
    })
    setQuantidade(sugerida)
    setEnterQuantidade(false)
    let enterPressionado = false
    const foco = window.setTimeout(() => {
      campoQuantidade.current?.focus()
      campoQuantidade.current?.select()
    }, 0)
    const aoPressionar = (event: KeyboardEvent) => {
      if (event.key === 'Enter') enterPressionado = true
    }
    const aoSoltar = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return
      enterPressionado = false
      setEnterQuantidade(true)
    }
    window.addEventListener('keydown', aoPressionar)
    window.addEventListener('keyup', aoSoltar)
    const reserva = window.setTimeout(() => {
      if (!enterPressionado) setEnterQuantidade(true)
    }, 50)
    return () => {
      window.clearTimeout(foco)
      window.clearTimeout(reserva)
      window.removeEventListener('keydown', aoPressionar)
      window.removeEventListener('keyup', aoSoltar)
    }
  }, [popupQuantidade, identificado?.pedidoItemId, identificado?.quantidadeOcr])

  useEffect(() => {
    if (!etapa) return
    const tecla = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return
      event.preventDefault()
      if (etapa === 'preview') setEtapa('menu')
      else limparLeitura()
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [etapa])

  useEffect(() => {
    if (!etiqueta && !integral) return
    const abertoEm = performance.now()
    const tecla = (event: KeyboardEvent) => {
      if (!eventoFechaEtiqueta(event, abertoEm)) return
      event.preventDefault()
      event.stopPropagation()
      if (etiqueta) fecharEtiqueta('tecla')
      else fecharIntegral()
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [etiqueta, integral])

  function limparLeitura() {
    setCodigoLido('')
    setIdentificado(null)
    setEtapa(null)
    setArquivo(null)
    setPreviewUrl((atual) => {
      if (atual) URL.revokeObjectURL(atual)
      return null
    })
    setTermoManual('')
    setPistaOcr('')
    setTecladoLeitura('none')
    setDivergencia(false)
    setQuantidade('')
    setIntegral(null)
    setAvisoExcedente(null)
    setAutorizacaoExcedente(null)
    setErro(null)
    requisicao.current = ''
    ocupado.current = false
  }

  function aplicarConferencia(res: {
    pedidoItemId: string
    quantidadeConferida: number
    quantidadePrevista: number | null
    itensConferidos: number
    unidadesConferidas: number
  }) {
    setComposicao((atual) => atual.map((item) => (
      item.pedidoItemId === res.pedidoItemId
        ? { ...item, quantidade: res.quantidadePrevista, conferido: res.quantidadeConferida }
        : item
    )))
    setIndicadores({
      itensConferidos: res.itensConferidos,
      unidadesConferidas: res.unidadesConferidas,
    })
  }

  async function buscar(event: React.FormEvent) {
    event.preventDefault()
    if (ignorarEnterCodigo.current || !ativo || ocupado.current || etiqueta || popupQuantidade || integral || etapa) return
    const lido = codigoLido.trim()
    if (!lido) return
    ocupado.current = true
    setErro(null)
    setAvisoExcedente(null)
    setAutorizacaoExcedente(null)
    setIdentificado(null)
    setDivergencia(false)
    setEtapa(null)
    const res = await identificarItemCaixa({ pedidoId, caixaId, codigo: lido })
    ocupado.current = false
    if (falhaConferencia(res)) {
      setErro(res.error)
      campo.current?.focus()
      return
    }
    if (res.status === 'desconhecido') {
      setEtapa('menu')
      return
    }
    if (res.status === 'integral') {
      const aviso: Identificado = {
        pedidoItemId: res.pedidoItemId,
        codigoSku: res.codigo,
        descricaoOficial: res.descricaoOficial,
        descricaoFornecedor: res.descricaoFornecedor,
        unidade: res.unidade,
        quantidadePrevista: res.quantidadePrevista,
        quantidadeConferida: res.quantidadeConferida,
        localPadrao: res.localPadrao || '',
        aprender: false,
        codigosOcr: [],
        quantidadeOcr: null,
        origem: res.origem,
      }
      setIntegral(aviso)
      return
    }
    const proximo: Identificado = {
      pedidoItemId: res.pedidoItemId,
      codigoSku: res.codigo,
      descricaoOficial: res.descricaoOficial,
      descricaoFornecedor: res.descricaoFornecedor,
      unidade: res.unidade,
      quantidadePrevista: res.quantidadePrevista,
      quantidadeConferida: res.quantidadeConferida,
      localPadrao: res.localPadrao || '',
      aprender: false,
      codigosOcr: [],
      quantidadeOcr: null,
      origem: res.origem,
    }
    setIdentificado(proximo)
    setDivergencia(descricoesDivergentes(proximo.descricaoOficial, proximo.descricaoFornecedor))
    requisicao.current = crypto.randomUUID()
  }

  function receberArquivo(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setErro('Envie um arquivo de imagem.')
      return
    }
    setErro(null)
    setArquivo(file)
    setPreviewUrl((atual) => {
      if (atual) URL.revokeObjectURL(atual)
      return URL.createObjectURL(file)
    })
    setEtapa('preview')
  }

  function abrirCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setErro('A câmera não está disponível neste navegador. Envie uma imagem.')
      return
    }
    setErro(null)
    capturaRef.current?.click()
  }

  async function lerFoto(file: File) {
    if (!ativo || ocupado.current) return
    ocupado.current = true
    setLendoFoto(true)
    setErro(null)
    setAutorizacaoExcedente(null)
    setAvisoExcedente(null)
    try {
      const imagem = await prepararImagem(file)
      const worker = await obterWorkerOcr()
      const { data } = await worker.recognize(imagem)
      const texto = data.text || ''
      const extraidos = extrairCodigosEtiqueta(texto)
      const quantidadeOcr = quantidadeDaFoto(texto)
      const pista = descricaoDaFoto(texto)
      setPistaOcr(pista)
      setTermoManual(pista)
      if (!extraidos.length) {
        setEtapa('manual')
        setErro('A foto não mostrou um código. Identifique o item manualmente ou cancele.')
        return
      }
      const res = await identificarFotoCaixa({ pedidoId, caixaId, codigos: extraidos })
      if (falhaConferencia(res)) {
        setErro(res.error)
        setEtapa('manual')
        return
      }
      if (res.status === 'nenhum') {
        setEtapa('manual')
        setErro('O item não foi identificado na foto. Pesquise entre os SKUs desta caixa.')
        return
      }
      if (res.status === 'integral' || itemIntegralmenteConferido(res.quantidadePrevista, res.quantidadeConferida)) {
        setIntegral({
          pedidoItemId: res.pedidoItemId,
          codigoSku: res.codigo,
          descricaoOficial: res.descricaoOficial,
          descricaoFornecedor: res.descricaoFornecedor,
          unidade: res.unidade,
          quantidadePrevista: res.quantidadePrevista,
          quantidadeConferida: res.quantidadeConferida,
          localPadrao: res.localPadrao || '',
          aprender: false,
          codigosOcr: res.codigosOcr,
          quantidadeOcr,
          origem: 'ocr',
        })
        setEtapa(null)
        return
      }
      const proximo: Identificado = {
        pedidoItemId: res.pedidoItemId,
        codigoSku: res.codigo,
        descricaoOficial: res.descricaoOficial,
        descricaoFornecedor: res.descricaoFornecedor,
        unidade: res.unidade,
        quantidadePrevista: res.quantidadePrevista,
        quantidadeConferida: res.quantidadeConferida,
        localPadrao: res.localPadrao || '',
        aprender: false,
        codigosOcr: res.codigosOcr,
        quantidadeOcr,
        origem: 'ocr',
      }
      setIdentificado(proximo)
      setEtapa('associacao')
      requisicao.current = crypto.randomUUID()
    } catch (erro) {
      setEtapa('menu')
      setErro(erro instanceof Error && erro.message === 'formato'
        ? 'Envie um arquivo de imagem.'
        : 'A leitura da foto falhou. Envie outra imagem da etiqueta.')
    } finally {
      setLendoFoto(false)
      ocupado.current = false
    }
  }

  async function escolherManual(pedidoItemId: string) {
    if (!ativo || ocupado.current) return
    ocupado.current = true
    setErro(null)
    setAutorizacaoExcedente(null)
    setAvisoExcedente(null)
    const res = await selecionarItemCaixa({ pedidoId, caixaId, pedidoItemId })
    ocupado.current = false
    if (falhaConferencia(res)) {
      setErro(res.error)
      return
    }
    if (res.status === 'integral') {
      setIntegral({
        pedidoItemId: res.pedidoItemId,
        codigoSku: res.codigo,
        descricaoOficial: res.descricaoOficial,
        descricaoFornecedor: res.descricaoFornecedor,
        unidade: res.unidade,
        quantidadePrevista: res.quantidadePrevista,
        quantidadeConferida: res.quantidadeConferida,
        localPadrao: res.localPadrao || '',
        aprender: false,
        codigosOcr: [],
        quantidadeOcr: null,
        origem: 'manual',
      })
      setEtapa(null)
      return
    }
    setIdentificado({
      pedidoItemId: res.pedidoItemId,
      codigoSku: res.codigo,
      descricaoOficial: res.descricaoOficial,
      descricaoFornecedor: res.descricaoFornecedor,
      unidade: res.unidade,
      quantidadePrevista: res.quantidadePrevista,
      quantidadeConferida: res.quantidadeConferida,
      localPadrao: res.localPadrao || '',
      aprender: false,
      codigosOcr: [],
      quantidadeOcr: null,
      origem: 'manual',
    })
    setEtapa('associacao')
    requisicao.current = crypto.randomUUID()
  }

  function confirmarAssociacao() {
    if (!identificado) return
    setAutorizacaoExcedente(null)
    setAvisoExcedente(null)
    setIdentificado({ ...identificado, aprender: true })
    setEtapa(null)
    setDivergencia(descricoesDivergentes(identificado.descricaoOficial, identificado.descricaoFornecedor))
  }

  function contextoExcedente() {
    return {
      pedidoId,
      caixaId,
      pedidoItemId: identificado?.pedidoItemId || '',
      codigoLido: codigoLido.trim(),
      quantidade: quantidadeNormalizada(quantidade),
      requisicaoId: requisicao.current,
    }
  }

  async function gravarLeitura(autorizacao: {
    pedidoId: string
    caixaId: string
    pedidoItemId: string
    codigoLido: string
    quantidade: string
    requisicaoId: string
  } | null) {
    if (!identificado || ocupado.current || etiqueta) return
    if (!quantidadeLeituraValida(quantidade)) {
      setErro('Informe a quantidade.')
      return
    }
    const contexto = contextoExcedente()
    const autorizado = autorizacaoExcedenteConfere(autorizacao, contexto)
    ocupado.current = true
    setErro(null)
    const res = await confirmarLeituraCaixa({
      pedidoId,
      caixaId,
      pedidoItemId: identificado.pedidoItemId,
      codigoLido,
      quantidade: Number(quantidadeNormalizada(quantidade)),
      requisicaoId: requisicao.current,
      aprender: identificado.aprender,
      codigosOcr: identificado.codigosOcr,
      origem: identificado.origem,
      excedenteFisico: autorizado,
    })
    ocupado.current = false
    if (falhaConferencia(res)) {
      const motivo = motivoExcedenteDaRecusa(res.error)
      if (motivo) {
        setAutorizacaoExcedente(null)
        setAvisoExcedente(motivo)
        setErro(null)
        return
      }
      setErro(res.error)
      return
    }
    setAutorizacaoExcedente(null)
    setAvisoExcedente(null)
    setIdentificado(null)
    aplicarConferencia({
      pedidoItemId: identificado.pedidoItemId,
      quantidadeConferida: res.quantidadeConferida,
      quantidadePrevista: res.quantidadePrevista,
      itensConferidos: res.itensConferidos,
      unidadesConferidas: res.unidadesConferidas,
    })
    setEtiqueta({
      codigoSku: res.codigoSku,
      descricao: res.descricao || identificado.descricaoOficial,
      quantidade: res.quantidade,
      local: identificado.localPadrao || 'BRANCO',
      createdAt: res.createdAt,
    })
  }

  async function confirmar(event: React.FormEvent) {
    event.preventDefault()
    if (avisoExcedente) return
    if (!enterQuantidade || !identificado || divergencia || ocupado.current || etiqueta) return
    if (!quantidadeLeituraValida(quantidade)) {
      setErro('Informe a quantidade.')
      return
    }
    const contexto = contextoExcedente()
    const autorizado = autorizacaoExcedenteConfere(autorizacaoExcedente, contexto)
    if (motivoExcedenteCaixa({
      quantidade,
      quantidadePrevista: identificado.quantidadePrevista,
      quantidadeConferida: identificado.quantidadeConferida,
    }) && !autorizado) {
      setAvisoExcedente('caixa')
      setErro(null)
      return
    }
    await gravarLeitura(autorizado ? autorizacaoExcedente : null)
  }

  function aceitarExcedente() {
    if (!identificado || !avisoExcedente || !requisicao.current) return
    const contexto = contextoExcedente()
    setAutorizacaoExcedente(contexto)
    setAvisoExcedente(null)
    void gravarLeitura(contexto)
  }

  function corrigirQuantidade() {
    setAvisoExcedente(null)
    setAutorizacaoExcedente(null)
    campoQuantidade.current?.focus()
    campoQuantidade.current?.select()
  }

  function registrarQuantidadeAdicional() {
    if (!integral) return
    const item = integral
    setIntegral(null)
    setAutorizacaoExcedente(null)
    setAvisoExcedente(null)
    setErro(null)
    if (!requisicao.current) requisicao.current = crypto.randomUUID()
    if (item.origem === 'ocr' || item.origem === 'manual') {
      setIdentificado({ ...item, aprender: false })
      setEtapa('associacao')
      return
    }
    setIdentificado(item)
    setDivergencia(descricoesDivergentes(item.descricaoOficial, item.descricaoFornecedor))
  }

  function fecharEtiqueta(origem?: 'tecla' | 'botao') {
    if (origem === 'tecla') {
      ignorarEnterCodigo.current = true
      const soltar = (event: KeyboardEvent) => {
        if (event.key !== 'Enter') return
        ignorarEnterCodigo.current = false
        window.removeEventListener('keyup', soltar)
      }
      window.addEventListener('keyup', soltar)
    }
    setEtiqueta(null)
    limparLeitura()
    campo.current?.focus()
  }

  function fecharIntegral() {
    setIntegral(null)
    limparLeitura()
    campo.current?.focus()
  }

  function cancelarQuantidade() {
    limparLeitura()
    campo.current?.focus()
  }

  const candidatosManuais: ComposicaoCaixa[] = filtrarCandidatosManuais(composicao, termoManual)
  const saldoPendente = identificado && identificado.quantidadePrevista != null
    ? identificado.quantidadePrevista - identificado.quantidadeConferida
    : null

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-gray-500">Conferência da caixa</p>
          <h1 className="font-mono text-3xl font-semibold tracking-wide text-white">{codigo}</h1>
        </div>
        <Link href="/cockpit/compras/pedidos/pesquisar-caixa" className="shrink-0 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-200">
          Pesquisar outra caixa
        </Link>
      </div>

      <dl className="grid gap-3 rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5 sm:grid-cols-3">
        <div>
          <dt className="text-[10px] font-black uppercase tracking-widest text-gray-600">Pedido</dt>
          <dd className="mt-1 text-sm text-white">{pedidoNumero || '—'}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-black uppercase tracking-widest text-gray-600">Fornecedor</dt>
          <dd className="mt-1 text-sm text-white">{fornecedor || '—'}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-black uppercase tracking-widest text-gray-600">Status da caixa</dt>
          <dd className="mt-1 text-sm text-white">{labelStatusCaixa(statusCaixa)}</dd>
        </div>
      </dl>

      {bloqueio ? <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">{bloqueio}</p> : null}
      {!podeConferir ? <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">Sem permissão para conferir recebimento.</p> : null}

      <section className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5">
        <h2 className="text-base font-semibold text-white">Leitura do item</h2>
        <form onSubmit={buscar} className="mt-4">
          <label className="text-[10px] font-black uppercase tracking-widest text-gray-600" htmlFor="codigo-item">Código do item</label>
          <input
            id="codigo-item"
            ref={campo}
            value={codigoLido}
            autoFocus
            disabled={!ativo || !!etiqueta || popupQuantidade || !!integral || !!etapa}
            inputMode={tecladoLeitura}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onPointerDown={(event) => {
              if (event.pointerType === 'touch') setTecladoLeitura('text')
            }}
            onChange={(event) => {
              setCodigoLido(event.target.value)
              setAutorizacaoExcedente(null)
              setAvisoExcedente(null)
            }}
            className="mt-2 h-12 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-4 font-mono text-sm text-white disabled:cursor-not-allowed disabled:text-gray-500"
          />
        </form>
        {erro ? <p className="mt-3 text-sm text-amber-200">{erro}</p> : null}
        <input
          ref={capturaRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(event) => {
            receberArquivo(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <input
          ref={arquivoRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            receberArquivo(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        {identificado && divergencia ? (
          <div className="mt-4 space-y-3 rounded-xl border border-amber-500/30 p-4">
            <p className="text-sm text-white">A descrição do fornecedor difere da descrição oficial.</p>
            <p className="text-sm text-gray-300">Oficial: {identificado.descricaoOficial}</p>
            <p className="text-sm text-gray-300">Fornecedor: {identificado.descricaoFornecedor}</p>
            <div className="flex gap-2">
              <button type="button" className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white" onClick={() => setDivergencia(false)}>Confirmar item</button>
              <button type="button" className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200" onClick={limparLeitura}>Recusar</button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="grid gap-3 sm:grid-cols-4">
        <Indicador titulo="SKUs previstos" valor={String(resumo.skusPrevistos)} />
        <Indicador
          titulo="Unidades previstas"
          valor={resumo.unidadesIncompativeis ? 'Unidades incompatíveis' : `${resumo.unidadesPrevistas ?? 0}${resumo.previstoParcial ? ' (parcial)' : ''}`}
        />
        <Indicador titulo="Itens conferidos" valor={String(resumo.itensConferidos)} />
        <Indicador titulo="Unidades conferidas" valor={resumo.unidadesIncompativeis ? 'Unidades incompatíveis' : String(resumo.unidadesConferidas ?? 0)} />
      </section>

      <details className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5">
        <summary className="cursor-pointer text-base font-semibold text-white">Composição prevista</summary>
        {itensOmitidos > 0 ? <p className="mt-3 text-sm text-amber-200">{itensOmitidos} item(ns) não pertencem a este pedido e não foram exibidos.</p> : null}
            {composicao.length === 0 ? <p className="mt-4 text-sm text-gray-400">Nenhum SKU vinculado a esta caixa.</p> : (
          <ul className="mt-4 divide-y divide-[#ffffff08]">
            {composicao.map((item) => (
              <li key={item.pedidoItemId} className="grid gap-1 py-3 sm:grid-cols-12 sm:items-center">
                <p className="font-mono text-sm text-[#2BAADF] sm:col-span-3">{item.sku}</p>
                <p className="text-sm text-white sm:col-span-5">{item.descricao}</p>
                <p className="text-sm text-gray-300 sm:col-span-2 sm:text-right">{labelQuantidadePrevista(item.quantidade)}</p>
                <p className="text-sm text-gray-400 sm:col-span-2 sm:text-right">Conferido {item.conferido}</p>
              </li>
            ))}
          </ul>
        )}
      </details>

      <FechamentoCaixaPainel pedidoId={pedidoId} caixaId={caixaId} ativo={!bloqueio && podeConferir} inicial={fechamentoInicial} onOcupacao={setFechando} />

      {popupQuantidade && identificado ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar quantidade"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              cancelarQuantidade()
            }
          }}
        >
          <form onSubmit={confirmar} className="w-full max-w-lg space-y-3 rounded-2xl border border-[#ffffff14] bg-[#111111] p-6">
            <p className="font-mono text-sm text-[#2BAADF]">{identificado.codigoSku}</p>
            <p className="text-sm text-white">{identificado.descricaoOficial}</p>
            <p className="text-sm text-gray-400">Unidade: {identificado.unidade || '—'}</p>
            <p className="text-sm text-gray-400">Prevista: {labelQuantidadePrevista(identificado.quantidadePrevista)}</p>
            <p className="text-sm text-gray-400">Já conferida: {identificado.quantidadeConferida}</p>
            <p className="text-sm text-gray-400">Saldo pendente: {saldoPendente == null ? 'Não informado' : String(saldoPendente)}</p>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-600" htmlFor="quantidade-item">Quantidade desta leitura</label>
            <input
              id="quantidade-item"
              ref={campoQuantidade}
              value={quantidade}
              onChange={(event) => {
                setQuantidade(event.target.value)
                setAvisoExcedente(null)
                setAutorizacaoExcedente(null)
              }}
              inputMode="decimal"
              className="h-12 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-4 font-mono text-sm text-white"
            />
            {avisoExcedente ? (
              <p className="text-sm text-amber-100">{avisoExcedente === 'comercial' ? AVISO_EXCEDENTE_COMERCIAL : AVISO_EXCEDENTE_CAIXA}</p>
            ) : null}
            {erro ? <p className="text-sm text-amber-200">{erro}</p> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={cancelarQuantidade} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Cancelar</button>
              {avisoExcedente ? (
                <>
                  <button type="button" onClick={corrigirQuantidade} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Corrigir quantidade</button>
                  <button type="button" onClick={aceitarExcedente} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">Registrar excedente</button>
                </>
              ) : (
                <button type="submit" disabled={!enterQuantidade} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">Confirmar</button>
              )}
            </div>
          </form>
        </div>
      ) : null}

      {etapa ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Identificação do código"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            if (etapa === 'preview') setEtapa('menu')
            else limparLeitura()
          }}
        >
          <div className="max-h-[min(100dvh-1.5rem,40rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#ffffff14] bg-[#111111] p-5">
            <p className="font-mono text-sm text-[#2BAADF]">{codigoLido}</p>
            {etapa === 'menu' ? (
              <div className="mt-3 space-y-3">
                <p className="text-sm text-gray-300">Código não identificado.</p>
                {erro ? <p className="text-sm text-amber-200">{erro}</p> : null}
                <div className="grid gap-2">
                  <button type="button" onClick={abrirCamera} className="min-h-11 rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">Tirar foto</button>
                  <button type="button" onClick={() => arquivoRef.current?.click()} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-100">Enviar imagem</button>
                  <button type="button" onClick={() => { setErro(null); setEtapa('manual') }} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-100">Identificar manualmente</button>
                  <button type="button" onClick={limparLeitura} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Cancelar</button>
                </div>
              </div>
            ) : null}
            {etapa === 'preview' && previewUrl ? (
              <div className="mt-3 space-y-3">
                <img src={previewUrl} alt="Pré-visualização da etiqueta" className="max-h-64 w-full rounded-xl object-contain bg-black" />
                {erro ? <p className="text-sm text-amber-200">{erro}</p> : null}
                <div className="grid gap-2 sm:grid-cols-3">
                  <button type="button" onClick={abrirCamera} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-100">Tirar outra foto</button>
                  <button type="button" disabled={lendoFoto || !arquivo} onClick={() => arquivo && void lerFoto(arquivo)} className="min-h-11 rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{lendoFoto ? 'Lendo…' : 'Confirmar imagem'}</button>
                  <button type="button" onClick={() => setEtapa('menu')} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Cancelar</button>
                </div>
              </div>
            ) : null}
            {etapa === 'manual' ? (
              <div className="mt-3 space-y-3">
                <p className="text-sm text-gray-300">Pesquise um SKU previsto nesta caixa. A descrição da foto, quando houver, só auxilia a pesquisa.</p>
                <input
                  value={termoManual}
                  onChange={(event) => setTermoManual(event.target.value)}
                  aria-label="Pesquisar SKU da caixa"
                  className="h-12 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-4 text-sm text-white"
                />
                {erro ? <p className="text-sm text-amber-200">{erro}</p> : null}
                <ul className="max-h-72 space-y-2 overflow-y-auto">
                  {candidatosManuais.map((item) => {
                    const saldo = saldoPendenteCaixa(item.quantidade, item.conferido)
                    return (
                      <li key={item.pedidoItemId}>
                        <button type="button" onClick={() => void escolherManual(item.pedidoItemId)} className="min-h-11 w-full rounded-xl border border-[#ffffff14] px-3 py-2 text-left">
                          <p className="font-mono text-sm text-[#2BAADF]">{item.sku}</p>
                          <p className="text-sm text-white">{item.descricaoOficial || item.descricao}</p>
                          <p className="text-xs text-gray-400">Unidade {item.unidade || '—'} · Prevista {labelQuantidadePrevista(item.quantidade)} · Conferida {item.conferido} · Saldo {saldo == null ? 'Não informado' : String(saldo)} · Local {item.localPadrao || '—'}</p>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {candidatosManuais.length === 0 ? (
                  <p className="text-sm text-amber-200">O item não foi identificado nesta caixa.</p>
                ) : null}
                <div className="flex justify-end">
                  <button type="button" onClick={limparLeitura} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Cancelar</button>
                </div>
              </div>
            ) : null}
            {etapa === 'associacao' && identificado ? (
              <div className="mt-3 space-y-3">
                <p className="text-sm text-white">Confirme a associação antes de gravar a quantidade.</p>
                <p className="text-sm text-gray-300">Código lido: <span className="font-mono text-white">{codigoLido}</span></p>
                <p className="text-sm text-gray-300">SKU oficial: <span className="font-mono text-white">{identificado.codigoSku}</span> — {identificado.descricaoOficial}</p>
                <p className="text-sm text-gray-300">Fornecedor: {fornecedor || '—'}</p>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={limparLeitura} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Cancelar</button>
                  <button type="button" onClick={confirmarAssociacao} className="min-h-11 rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">Confirmar associação</button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {integral ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Item já conferido"
        >
          <div className="w-full max-w-lg space-y-2 rounded-2xl border border-[#ffffff14] bg-[#111111] p-6">
            <p className="text-sm font-semibold text-white">A previsão desta caixa já foi atingida</p>
            <p className="font-mono text-sm text-[#2BAADF]">{integral.codigoSku}</p>
            <p className="text-sm text-white">{integral.descricaoOficial}</p>
            <p className="text-sm text-gray-400">Prevista: {labelQuantidadePrevista(integral.quantidadePrevista)}</p>
            <p className="text-sm text-gray-400">Já conferida: {integral.quantidadeConferida}</p>
            <p className="text-sm text-gray-400">Unidade: {integral.unidade || '—'}</p>
            <p className="text-sm text-gray-300">A quantidade prevista desta caixa já foi conferida. Uma quantidade adicional é excedente físico e só entra no recebimento se o fechamento permitir.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={fecharIntegral} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Cancelar</button>
              <button type="button" onClick={registrarQuantidadeAdicional} className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">Registrar quantidade adicional</button>
            </div>
          </div>
        </div>
      ) : null}

      {etiqueta ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Etiqueta do item">
          <div className="w-full max-w-3xl rounded-2xl bg-[#F5E642] p-6 text-black shadow-2xl">
            <div className="grid items-center gap-4 sm:grid-cols-2">
              <p className="font-mono text-4xl font-black tracking-wide">{etiqueta.codigoSku}</p>
              <div>
                <CodigoBarras128 valor={etiqueta.codigoSku} />
                <p className="mt-1 text-center font-mono text-sm">{etiqueta.codigoSku}</p>
              </div>
            </div>
            <p className="mt-4 text-lg">{etiqueta.descricao}</p>
            <p className="mt-2 text-sm">Localização padrão: {etiqueta.local}</p>
            <p className="text-sm">Quantidade: {etiqueta.quantidade}</p>
            <p className="text-sm">Número de série: 1</p>
            <p className="text-sm">Data: {new Date(etiqueta.createdAt).toLocaleString('pt-BR')}</p>
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={() => fecharEtiqueta('botao')} className="rounded-xl bg-black px-4 py-2 text-sm font-semibold text-[#F5E642]">Fechar</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Indicador({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] px-4 py-3">
      <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">{titulo}</p>
      <p className="mt-1 text-lg font-semibold text-white">{valor}</p>
    </div>
  )
}
