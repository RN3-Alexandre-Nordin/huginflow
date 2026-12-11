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
  incluirOcorrenciaFora,
  quantidadeDaFoto,
  quantidadeDoCodigoBarras,
  quantidadeLeituraValida,
  resumirConferenciaCaixa,
  rotuloUnidadesPrevistas,
  saldoPendenteCaixa,
  sugerirQuantidadeLeitura,
} from '@/lib/compras/conferencia-caixa-importada.mjs'
import { confirmarLeituraCaixa, criarTrabalhoImpressaoLeitura, identificarFotoCaixa, identificarItemCaixa, pesquisarSkuAtivoCaixa, prosseguirSemImprimirEtiqueta, registrarProdutoForaCaixa, reimprimirEtiquetaLeitura, retirarProdutoForaCaixa, selecionarItemCaixa } from './conferencia-caixa-actions'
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

type ProdutoFora = {
  id: string
  skuId: string
  codigo: string
  descricao: string
  unidade: string
  quantidade: number
}

type ForaPendente = {
  skuId: string
  codigo: string
  descricao: string
  unidade: string
  codigoLido: string
  outraCaixa: boolean
  origem: Origem
  termo?: string
}

type SkuEmpresa = {
  skuId: string
  codigo: string
  descricao: string
  unidade: string
}

type Etiqueta = {
  codigoSku: string
  descricao: string
  quantidade: number
  local: string
  createdAt: string
  trabalhoId: string | null
  impressao: 'imprimindo' | 'falha' | 'indeterminado' | 'confirmar'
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
  produtosFora,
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
  produtosFora: ProdutoFora[]
}) {
  const bloqueio = motivoConferenciaBloqueada({ statusCaixa, statusPedido })
  const [fechando, setFechando] = useState(false)
  const [caixaEncerrada, setCaixaEncerrada] = useState(false)
  const ativo = !bloqueio && podeConferir && !fechando && !caixaEncerrada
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
  const [skusEmpresa, setSkusEmpresa] = useState<SkuEmpresa[]>([])
  const [pistaOcr, setPistaOcr] = useState('')
  const [tecladoLeitura, setTecladoLeitura] = useState<'none' | 'text'>('none')
  const capturaRef = useRef<HTMLInputElement>(null)
  const arquivoRef = useRef<HTMLInputElement>(null)
  const [divergencia, setDivergencia] = useState(false)
  const [quantidade, setQuantidade] = useState('')
  const [enterQuantidade, setEnterQuantidade] = useState(false)
  const [etiqueta, setEtiqueta] = useState<Etiqueta | null>(null)
  const [integral, setIntegral] = useState<Identificado | null>(null)
  const [fora, setFora] = useState<ForaPendente | null>(null)
  const [quantidadeFora, setQuantidadeFora] = useState('')
  const [ocorrenciasFora, setOcorrenciasFora] = useState(produtosFora)
  const campoQuantidadeFora = useRef<HTMLInputElement>(null)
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
    if (ativo && !etiqueta && !popupQuantidade && !integral && !etapa && !fora) {
      setTecladoLeitura('none')
      campo.current?.focus()
    }
  }, [ativo, etiqueta, popupQuantidade, integral, etapa, fora])

  useEffect(() => {
    if (fora) campoQuantidadeFora.current?.focus()
  }, [fora])

  const fechandoAntes = useRef(false)
  useEffect(() => {
    const estavaAberto = fechandoAntes.current
    fechandoAntes.current = fechando
    if (!estavaAberto || fechando || caixaEncerrada || bloqueio || !podeConferir) return
    ignorarEnterCodigo.current = true
    const liberar = () => {
      ignorarEnterCodigo.current = false
      window.removeEventListener('keyup', soltar)
      window.clearTimeout(prazo)
    }
    const soltar = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return
      liberar()
    }
    window.addEventListener('keyup', soltar)
    const prazo = window.setTimeout(liberar, 400)
    return () => liberar()
  }, [fechando, caixaEncerrada, bloqueio, podeConferir])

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
      if (etiqueta?.impressao === 'imprimindo' || etiqueta?.impressao === 'falha' || etiqueta?.impressao === 'indeterminado' || etiqueta?.impressao === 'confirmar') return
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
    setSkusEmpresa([])
    setPistaOcr('')
    setTecladoLeitura('none')
    setDivergencia(false)
    setQuantidade('')
    setIntegral(null)
    setFora(null)
    setQuantidadeFora('')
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
    if (ignorarEnterCodigo.current || !ativo || ocupado.current || etiqueta || popupQuantidade || integral || etapa || fora) return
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
      setErro(res.mensagem)
      setEtapa('menu')
      return
    }
    if (res.status === 'inativo' || res.status === 'sem_unidade' || res.status === 'ambiguo') {
      setErro(res.mensagem)
      campo.current?.focus()
      return
    }
    if (res.status === 'fora' || res.status === 'outra_caixa') {
      if (!res.unidade) {
        setErro('O SKU não possui unidade de estoque. Regularize o cadastro antes de registrar a ocorrência.')
        campo.current?.focus()
        return
      }
      setFora({
        skuId: res.skuId,
        codigo: res.codigo,
        descricao: res.descricao,
        unidade: res.unidade,
        codigoLido: lido,
        outraCaixa: res.status === 'outra_caixa',
        origem: res.origem === 'alternativo' ? 'alternativo' : 'sku',
      })
      setQuantidadeFora('')
      requisicao.current = crypto.randomUUID()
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
    if (res.status !== 'unico') return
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
      if (res.status === 'nenhum' || res.status === 'desconhecido') {
        setEtapa('manual')
        setErro(res.status === 'desconhecido' ? res.mensagem : 'O item não foi identificado na foto. Pesquise um SKU ativo da empresa.')
        return
      }
      if (res.status === 'inativo' || res.status === 'sem_unidade' || res.status === 'ambiguo') {
        setErro(res.mensagem)
        setEtapa('manual')
        return
      }
      if (res.status === 'fora' || res.status === 'outra_caixa') {
        if (!res.unidade) {
          setErro('O SKU não possui unidade de estoque. Regularize o cadastro antes de registrar a ocorrência.')
          setEtapa('manual')
          return
        }
        setFora({
          skuId: res.skuId,
          codigo: res.codigo,
          descricao: res.descricao,
          unidade: res.unidade,
          codigoLido: res.codigoLido || codigoLido,
          outraCaixa: res.status === 'outra_caixa',
          origem: 'ocr',
        })
        setQuantidadeFora('')
        setEtapa(null)
        requisicao.current = crypto.randomUUID()
        return
      }
      if (res.status !== 'unico' && res.status !== 'integral') return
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
    if (res.status === 'inativo') {
      setErro(res.mensagem)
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
    const impressao = await criarTrabalhoImpressaoLeitura(res.leituraId)
    setEtiqueta({
      codigoSku: res.codigoSku,
      descricao: res.descricao || identificado.descricaoOficial,
      quantidade: res.quantidade,
      local: identificado.localPadrao || 'BRANCO',
      createdAt: res.createdAt,
      trabalhoId: impressao.ok ? impressao.trabalhoId : null,
      impressao: impressao.ok && impressao.status === 'disponivel' ? 'imprimindo' : impressao.ok && impressao.status === 'enviado' ? 'imprimindo' : 'falha',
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

  useEffect(() => {
    if (!etiqueta?.trabalhoId || etiqueta.impressao !== 'imprimindo') return
    const trabalhoId = etiqueta.trabalhoId
    const controle = new AbortController()
    const inicio = Date.now()
    let timer = 0
    const consultar = async () => {
      if (controle.signal.aborted) return
      try {
        const resposta = await fetch(`/api/compras/conferencia-caixa/impressao/${trabalhoId}`, { signal: controle.signal })
        if (resposta.ok) {
          const corpo = await resposta.json() as { status?: string }
          if (corpo.status === 'enviado') {
            fecharEtiqueta('botao')
            return
          }
          if (corpo.status === 'falha_segura') {
            setEtiqueta((atual) => atual ? { ...atual, impressao: 'falha' } : atual)
            return
          }
          if (corpo.status === 'indeterminado') {
            setEtiqueta((atual) => atual ? { ...atual, impressao: 'indeterminado' } : atual)
            return
          }
        }
      } catch {
        if (controle.signal.aborted) return
      }
      if (Date.now() - inicio > 12000) {
        setEtiqueta((atual) => atual && atual.impressao === 'imprimindo' ? { ...atual, impressao: 'falha' } : atual)
        return
      }
      timer = window.setTimeout(() => void consultar(), 1000)
    }
    void consultar()
    return () => {
      controle.abort()
      window.clearTimeout(timer)
    }
  }, [etiqueta?.trabalhoId, etiqueta?.impressao])

  async function reimprimir() {
    if (!etiqueta?.trabalhoId || ocupado.current) return
    if (etiqueta.impressao !== 'confirmar') {
      setEtiqueta({ ...etiqueta, impressao: 'confirmar' })
      return
    }
    ocupado.current = true
    const res = await reimprimirEtiquetaLeitura(etiqueta.trabalhoId)
    ocupado.current = false
    if (!res.ok) {
      setEtiqueta({ ...etiqueta, impressao: 'falha' })
      return
    }
    setEtiqueta({ ...etiqueta, impressao: 'imprimindo' })
  }

  async function prosseguirSemImprimir() {
    if (!etiqueta || ocupado.current) return
    if (etiqueta.trabalhoId) {
      ocupado.current = true
      await prosseguirSemImprimirEtiqueta(etiqueta.trabalhoId)
      ocupado.current = false
    }
    fecharEtiqueta('botao')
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

  function cancelarFora() {
    setFora(null)
    setQuantidadeFora('')
    campo.current?.focus()
  }

  async function confirmarFora(event: React.FormEvent) {
    event.preventDefault()
    if (!fora || ocupado.current) return
    if (!quantidadeLeituraValida(quantidadeFora)) {
      setErro('Informe a quantidade encontrada.')
      return
    }
    const qtd = Number(quantidadeNormalizada(quantidadeFora))
    ocupado.current = true
    setErro(null)
    const res = await registrarProdutoForaCaixa({
      pedidoId,
      caixaId,
      skuId: fora.skuId,
      codigoLido: fora.codigoLido,
      quantidade: qtd,
      requisicaoId: requisicao.current,
      origem: fora.origem,
      termo: fora.termo,
    })
    ocupado.current = false
    if (falhaConferencia(res)) {
      setErro(res.error)
      return
    }
    setOcorrenciasFora((atual) => incluirOcorrenciaFora(atual, {
      id: res.id,
      skuId: res.skuId,
      codigo: res.codigo || fora.codigo,
      descricao: res.descricao || fora.descricao,
      unidade: res.unidade || fora.unidade,
      quantidade: res.quantidade,
      retirada: res.retirada,
    }))
    setFora(null)
    setQuantidadeFora('')
    setCodigoLido('')
    campo.current?.focus()
  }

  async function buscarSkuEmpresa() {
    setErro(null)
    const res = await pesquisarSkuAtivoCaixa({ pedidoId, caixaId, termo: termoManual })
    if (falhaConferencia(res)) {
      setErro(res.error)
      setSkusEmpresa([])
      return
    }
    setSkusEmpresa(res.skus)
    if (!res.skus.length) setErro('Nenhum SKU ativo desta empresa corresponde ao código ou à descrição.')
  }

  function escolherSkuEmpresa(sku: SkuEmpresa) {
    if (!codigoLido.trim()) {
      setErro('O código originalmente lido precisa permanecer na identificação.')
      return
    }
    if (!sku.unidade) {
      setErro('O SKU não possui unidade de estoque. Regularize o cadastro antes de registrar a ocorrência.')
      return
    }
    const daCaixa = composicao.find((item) => item.skuId === sku.skuId)
    if (daCaixa) {
      void escolherManual(daCaixa.pedidoItemId)
      return
    }
    setFora({
      skuId: sku.skuId,
      codigo: sku.codigo,
      descricao: sku.descricao,
      unidade: sku.unidade,
      codigoLido: codigoLido.trim(),
      outraCaixa: false,
      origem: 'manual',
      termo: termoManual.trim(),
    })
    setQuantidadeFora('')
    setEtapa(null)
    requisicao.current = crypto.randomUUID()
  }

  async function retirarFora(id: string) {
    if (ocupado.current) return
    ocupado.current = true
    setErro(null)
    const res = await retirarProdutoForaCaixa({ pedidoId, caixaId, ocorrenciaId: id })
    ocupado.current = false
    if (falhaConferencia(res)) {
      setErro(res.error)
      return
    }
    setOcorrenciasFora((atual) => atual.filter((item) => item.id !== id))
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
            disabled={!ativo || !!etiqueta || popupQuantidade || !!integral || !!etapa || !!fora}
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
          valor={rotuloUnidadesPrevistas(resumo)}
        />
        <Indicador titulo="Itens conferidos" valor={String(resumo.itensConferidos)} />
        <Indicador titulo="Unidades conferidas" valor={resumo.unidadesIncompativeis ? 'Unidades incompatíveis' : String(resumo.unidadesConferidas ?? 0)} />
      </section>

      <section className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5">
        <h2 className="text-base font-semibold text-white">Fora da composição</h2>
        {ocorrenciasFora.length === 0 ? (
          <p className="mt-3 text-sm text-gray-400">Nenhum produto de fora da composição registrado nesta caixa.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[#ffffff08]">
            {ocorrenciasFora.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 py-3">
                <div>
                  <p className="font-mono text-sm text-[#2BAADF]">{item.codigo}</p>
                  <p className="text-sm text-white">{item.descricao}</p>
                  <p className="text-xs text-gray-400">{item.quantidade} {item.unidade}</p>
                </div>
                {ativo ? (
                  <button type="button" onClick={() => void retirarFora(item.id)} className="shrink-0 rounded-xl border border-[#ffffff14] px-3 py-2 text-sm text-gray-200">Retirar</button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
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

      <FechamentoCaixaPainel
        pedidoId={pedidoId}
        caixaId={caixaId}
        pedidoNumero={pedidoNumero}
        codigoCaixa={codigo}
        ativo={!bloqueio && podeConferir && !caixaEncerrada}
        caixaAberta={!bloqueio && !caixaEncerrada}
        outrasJanelas={Boolean(identificado || etapa || integral || etiqueta || fora)}
        composicao={composicao}
        inicial={fechamentoInicial}
        onOcupacao={setFechando}
        onEncerrada={() => setCaixaEncerrada(true)}
      />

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
                <p className="text-sm text-gray-300">Este código não está cadastrado. Cadastre o produto antes de registrar a ocorrência. A foto e a identificação manual continuam disponíveis para um SKU já cadastrado.</p>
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
                <p className="text-sm text-gray-300">Pesquise um SKU previsto nesta caixa ou informe o código de um SKU ativo da empresa.</p>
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
                  <p className="text-sm text-amber-200">O item não foi identificado nesta caixa. A pesquisa abaixo usa os SKUs ativos da empresa.</p>
                ) : null}
                {skusEmpresa.length > 0 ? (
                  <ul className="max-h-48 space-y-2 overflow-y-auto">
                    {skusEmpresa.map((sku) => (
                      <li key={sku.skuId}>
                        <button type="button" onClick={() => escolherSkuEmpresa(sku)} className="min-h-11 w-full rounded-xl border border-[#ffffff14] px-3 py-2 text-left">
                          <p className="font-mono text-sm text-[#2BAADF]">{sku.codigo}</p>
                          <p className="text-sm text-white">{sku.descricao}</p>
                          <p className="text-xs text-gray-400">Unidade {sku.unidade || 'cadastro sem unidade'} · Código lido {codigoLido || '—'}</p>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => void buscarSkuEmpresa()} className="min-h-11 rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-100">
                    Buscar SKU ativo da empresa
                  </button>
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

      {fora ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Produto fora da composição">
          <form onSubmit={confirmarFora} className="w-full max-w-lg space-y-3 rounded-2xl border border-[#ffffff14] bg-[#111111] p-6">
            <p className="text-sm font-semibold text-white">
              {fora.outraCaixa
                ? 'Este código pertence a outra caixa deste pedido. Confirma que ele foi encontrado nesta caixa?'
                : 'Este produto não pertence à composição desta caixa. Confirma que ele foi encontrado?'}
            </p>
            <p className="font-mono text-sm text-[#2BAADF]">{fora.codigo}</p>
            <p className="text-sm text-gray-400">Código lido: {fora.codigoLido} · Origem: {fora.origem}</p>
            <p className="text-sm text-white">{fora.descricao}</p>
            <p className="text-sm text-gray-400">Unidade: {fora.unidade || '—'}</p>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-600" htmlFor="quantidade-fora">Quantidade encontrada</label>
            <input
              id="quantidade-fora"
              ref={campoQuantidadeFora}
              value={quantidadeFora}
              onChange={(event) => setQuantidadeFora(event.target.value)}
              inputMode="decimal"
              className="h-12 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-4 font-mono text-sm text-white"
            />
            {erro ? <p className="text-sm text-amber-200">{erro}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={cancelarFora} className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm text-gray-200">Cancelar</button>
              <button type="submit" className="rounded-xl bg-[#2BAADF] px-4 py-2 text-sm font-semibold text-white">Confirmar divergência</button>
            </div>
          </form>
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
            <p className="mt-4 text-sm font-semibold">
              {etiqueta.impressao === 'imprimindo' ? 'Imprimindo etiqueta…' : null}
              {etiqueta.impressao === 'falha' || etiqueta.impressao === 'confirmar' ? 'Não foi possível imprimir a etiqueta desta caixa.' : null}
              {etiqueta.impressao === 'indeterminado' ? 'A etiqueta pode ter sido impressa, mas não foi possível confirmar.' : null}
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              {etiqueta.impressao === 'falha' || etiqueta.impressao === 'confirmar' ? (
                <button type="button" onClick={() => void reimprimir()} className="rounded-xl bg-black px-4 py-2 text-sm font-semibold text-[#F5E642]">
                  {etiqueta.impressao === 'confirmar' ? 'Confirmar reimpressão' : 'Reimprimir etiqueta'}
                </button>
              ) : null}
              {etiqueta.impressao !== 'imprimindo' ? (
                <button type="button" onClick={() => void prosseguirSemImprimir()} className="rounded-xl border border-black px-4 py-2 text-sm font-semibold">
                  Prosseguir sem imprimir
                </button>
              ) : null}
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
