'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  FileCode,
  Upload,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  Building2,
  Package,
  Sparkles,
  UserPlus,
  Link2,
  Plus,
  X,
} from 'lucide-react'
import { parseNfeXmlAction, criarEntradaNfeXmlAction } from '../actions'
import {
  criarFornecedorFromNfeAction,
  complementarFornecedorFromNfeAction,
  previewNfeLinhasAction,
  vincularDeparaNfeAction,
  criarSkuFromNfeAction,
  buscarSkusEntradaAction,
} from '../nfe-assist-actions'
import type { NfeXmlParsed, NfeXmlItem } from '@/lib/estoque/parser-nfe-xml'
import type { ItemEntradaValidado } from '@/lib/estoque/tipos'
import SearchableSelect from '@/components/SearchableSelect'
import ConversaoUmForm from '@/components/skus/ConversaoUmForm'
import { createConversaoUmInline } from '@/app/(app)/cockpit/cadastros/conversoes-um/actions'
import { SKU_UNIDADES } from '@/lib/skus/constants'

interface Pessoa {
  id: string
  nome: string
  documento: string | null
}

interface Local {
  id: string
  codigo: string
  nome: string
  eh_principal: boolean
}

interface SkuOpt {
  id: string
  codigo: string
  nome: string
  unidade_estoque: string
  controla_lote?: boolean | null
  exige_validade?: boolean | null
}

interface Props {
  fornecedores: Pessoa[]
  locais: Local[]
  defaultLocalId?: string
  skusIniciais: SkuOpt[]
}

type LoteOverride = {
  numero_lote?: string
  data_validade?: string
  data_fabricacao?: string
}

type LinhaStatus = ItemEntradaValidado & { xml?: NfeXmlItem }

type EfetivacaoModal =
  | { status: 'processando'; itens: number }
  | { status: 'sucesso'; numeroLote: string; numeroNfe: string; itens: number }
  | { status: 'erro'; texto: string }

function mensagemErroEfetivacao(raw: string | null | undefined): string {
  const texto = (raw || '').trim()
  if (!texto) return 'Não foi possível efetivar a entrada. Tente novamente.'
  if (/DELETE requires a WHERE clause/i.test(texto)) {
    return 'A gravação foi interrompida pela proteção do banco. Nenhum item foi efetivado. Tente novamente.'
  }
  if (/failed to fetch|networkerror|load failed/i.test(texto)) {
    return 'A comunicação com o servidor falhou. Nenhum item foi efetivado. Verifique a conexão e tente novamente.'
  }
  return texto.replace(/^.*?(?:ERROR|error):\s*/i, '').replace(/\s+/g, ' ').trim() || texto
}

export function ImportXmlForm({
  fornecedores: fornecedoresIniciais,
  locais,
  defaultLocalId,
  skusIniciais,
}: Props) {
  const router = useRouter()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isPending, startTransition] = useTransition()

  const [xmlContent, setXmlContent] = useState('')
  const [nomeArquivo, setNomeArquivo] = useState('')
  const [parsedData, setParsedData] = useState<NfeXmlParsed | null>(null)
  const [nfeDuplicada, setNfeDuplicada] = useState(false)
  const [loteDuplicadoId, setLoteDuplicadoId] = useState<string | null>(null)

  const [fornecedores, setFornecedores] = useState(fornecedoresIniciais)
  const [pessoaId, setPessoaId] = useState('')
  const [fornecedorPendente, setFornecedorPendente] = useState(false)
  const [nomeFornecedorEdit, setNomeFornecedorEdit] = useState('')
  const [pessoaComplementarId, setPessoaComplementarId] = useState('')

  const [localId, setLocalId] = useState(
    defaultLocalId || locais.find((l) => l.eh_principal)?.id || locais[0]?.id || '',
  )
  const [justificativaGeral, setJustificativaGeral] = useState('Importação de NF-e via XML')

  const [skuOverrides, setSkuOverrides] = useState<Record<number, string>>({})
  const [loteOverrides, setLoteOverrides] = useState<Record<number, LoteOverride>>({})
  const [linhas, setLinhas] = useState<LinhaStatus[]>([])
  const [resolvendoLinha, setResolvendoLinha] = useState<number | null>(null)
  const [conversaoLinha, setConversaoLinha] = useState<number | null>(null)
  const [modoNovoSku, setModoNovoSku] = useState(false)
  const [skuPick, setSkuPick] = useState('')
  const [skuOptions, setSkuOptions] = useState(skusIniciais)
  const skuBuscaTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Novo SKU form
  const [novoCodigo, setNovoCodigo] = useState('')
  const [novoNome, setNovoNome] = useState('')
  const [novoUmEstoque, setNovoUmEstoque] = useState('UN')
  const [novoFator, setNovoFator] = useState('1')
  const [modalErro, setModalErro] = useState<string | null>(null)

  const [feedback, setFeedback] = useState<{
    tipo: 'sucesso' | 'erro' | 'aviso'
    texto: string
  } | null>(null)
  const [efetivacaoModal, setEfetivacaoModal] = useState<EfetivacaoModal | null>(null)
  const efetivando = efetivacaoModal?.status === 'processando'

  const refreshPreview = useCallback(
    (
      pid: string,
      overrides: Record<number, string>,
      xml: string,
      local: string,
      lotes: Record<number, LoteOverride> = {},
      avisoCadastro?: string,
    ) => {
      if (!pid || !xml || !local) return
      startTransition(async () => {
        try {
          const res = await previewNfeLinhasAction({
            pessoa_id: pid,
            local_id: local,
            xml_content: xml,
            skuOverrides: overrides,
            loteOverrides: lotes,
          })
          if ('error' in res && res.error) {
            setFeedback({
              tipo: avisoCadastro ? 'aviso' : 'erro',
              texto: avisoCadastro
                ? `${avisoCadastro} A revalidação da linha falhou: ${res.error}. O cadastro já foi gravado; não crie o SKU de novo.`
                : res.error,
            })
            return
          }
          const parsed = res.parsed!
          const itensXml = parsed.itens
          const val = res.validacao!
          setLinhas(
            val.itens.map((it) => ({
              ...it,
              xml: itensXml.find((x) => x.linha === it.linha),
            })),
          )
          if (avisoCadastro) setFeedback({ tipo: 'sucesso', texto: avisoCadastro })
        } catch (err) {
          const texto = err instanceof Error ? err.message : 'Falha inesperada ao revalidar.'
          setFeedback({
            tipo: avisoCadastro ? 'aviso' : 'erro',
            texto: avisoCadastro
              ? `${avisoCadastro} A revalidação da linha falhou: ${texto}. O cadastro já foi gravado; não crie o SKU de novo.`
              : texto,
          })
        }
      })
    },
    [],
  )

  function processarXml(text: string) {
    if (!text.trim()) return
    setFeedback(null)
    setParsedData(null)
    setNfeDuplicada(false)
    setLoteDuplicadoId(null)
    setPessoaId('')
    setFornecedorPendente(false)
    setPessoaComplementarId('')
    setSkuOverrides({})
    setLoteOverrides({})
    setLinhas([])
    setResolvendoLinha(null)
    setConversaoLinha(null)

    startTransition(async () => {
      const res = await parseNfeXmlAction(text)
      if ('error' in res && res.error) {
        setFeedback({ tipo: 'erro', texto: res.error })
        return
      }

      if (res.parsed?.sucesso) {
        setParsedData(res.parsed)
        setNfeDuplicada(Boolean(res.nfeDuplicada))
        setLoteDuplicadoId(res.loteDuplicado?.id ?? null)

        const seededLotes: Record<number, LoteOverride> = {}
        for (const it of res.parsed.itens) {
          if (it.numero_lote || it.data_validade || it.data_fabricacao) {
            seededLotes[it.linha] = {
              numero_lote: it.numero_lote || undefined,
              data_validade: it.data_validade || undefined,
              data_fabricacao: it.data_fabricacao || undefined,
            }
          }
        }
        setLoteOverrides(seededLotes)

        const emitNome =
          res.parsed.emitente?.nome ||
          res.parsed.emitente?.nome_fantasia ||
          res.parsed.fornecedorNome ||
          ''
        setNomeFornecedorEdit(emitNome)

        if (res.fornecedorEncontrado) {
          setPessoaId(res.fornecedorEncontrado.id)
          setFornecedorPendente(false)
          setFeedback({
            tipo: 'sucesso',
            texto: `Emitente identificado: ${res.fornecedorEncontrado.nome}`,
          })
          refreshPreview(
            res.fornecedorEncontrado.id,
            {},
            text,
            localId,
            seededLotes,
          )
        } else {
          setFornecedorPendente(true)
          setFeedback({
            tipo: 'aviso',
            texto:
              'Emitente não encontrado pelo CNPJ. Crie o fornecedor ou complemente um cadastro existente sem documento.',
          })
        }
      } else {
        setFeedback({
          tipo: 'erro',
          texto: 'Não foi possível ler os dados da NF-e a partir do XML.',
        })
      }
    })
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setNomeArquivo(file.name)
    const reader = new FileReader()
    reader.onload = (event) => {
      const text = event.target?.result as string
      setXmlContent(text)
      processarXml(text)
    }
    reader.readAsText(file)
  }

  function handleConfirmarFornecedor() {
    if (!parsedData?.emitente) return
    startTransition(async () => {
      const res = await criarFornecedorFromNfeAction({
        emitente: parsedData.emitente!,
        nomeOverride: nomeFornecedorEdit,
      })
      if ('error' in res && res.error) {
        setFeedback({ tipo: 'erro', texto: res.error })
        return
      }
      const pessoa = res.pessoa!
      setFornecedores((prev) =>
        prev.some((p) => p.id === pessoa.id)
          ? prev
          : [{ id: pessoa.id, nome: pessoa.nome, documento: pessoa.documento }, ...prev],
      )
      setPessoaId(pessoa.id)
      setFornecedorPendente(false)
      setPessoaComplementarId('')
      setFeedback({
        tipo: 'sucesso',
        texto: res.criado
          ? `Fornecedor criado: ${pessoa.nome}`
          : `Fornecedor já existia: ${pessoa.nome}`,
      })
      refreshPreview(pessoa.id, skuOverrides, xmlContent, localId, loteOverrides)
    })
  }

  function handleComplementarFornecedor() {
    if (!parsedData?.emitente || !pessoaComplementarId) return
    startTransition(async () => {
      const res = await complementarFornecedorFromNfeAction({
        pessoa_id: pessoaComplementarId,
        emitente: parsedData.emitente!,
      })
      if ('error' in res && res.error) {
        setFeedback({ tipo: 'erro', texto: res.error })
        return
      }
      const pessoa = res.pessoa!
      setFornecedores((prev) =>
        prev.map((p) =>
          p.id === pessoa.id
            ? { id: pessoa.id, nome: pessoa.nome, documento: pessoa.documento }
            : p,
        ),
      )
      setPessoaId(pessoa.id)
      setFornecedorPendente(false)
      setPessoaComplementarId('')
      setFeedback({
        tipo: 'sucesso',
        texto: `Cadastro complementado com CNPJ/dados da NF-e: ${pessoa.nome}`,
      })
      refreshPreview(pessoa.id, skuOverrides, xmlContent, localId, loteOverrides)
    })
  }

  useEffect(() => {
    if (pessoaId && xmlContent && localId && !fornecedorPendente) {
      refreshPreview(pessoaId, skuOverrides, xmlContent, localId, loteOverrides)
    }
  }, [localId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (resolvendoLinha == null && conversaoLinha == null) return
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (conversaoLinha != null) setConversaoLinha(null)
      else setResolvendoLinha(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [resolvendoLinha, conversaoLinha])

  function abrirResolver(linha: number, xmlItem?: NfeXmlItem) {
    setModalErro(null)
    setResolvendoLinha(linha)
    setModoNovoSku(false)
    setSkuPick(skuOverrides[linha] || '')
    setNovoCodigo(xmlItem?.codigo_parceiro || '')
    setNovoNome(xmlItem?.descricao_parceiro || '')
    setNovoUmEstoque(xmlItem?.unidade_origem || 'UN')
    setNovoFator('1')
  }

  function agendarBuscaSku(term: string) {
    if (skuBuscaTimer.current) clearTimeout(skuBuscaTimer.current)
    skuBuscaTimer.current = setTimeout(() => {
      void onBuscarSku(term)
    }, 250)
  }

  async function onBuscarSku(term: string) {
    const res = await buscarSkusEntradaAction(term)
    if (res.skus) {
      setSkuOptions(
        res.skus.map((s) => ({
          id: s.id,
          codigo: s.codigo,
          nome: s.nome,
          unidade_estoque: s.unidade_estoque,
        })),
      )
    }
  }

  function handleVincularSku() {
    setModalErro(null)
    if (resolvendoLinha == null || !parsedData) {
      setModalErro('Não foi possível identificar a linha do XML.')
      return
    }
    if (!pessoaId) {
      setModalErro('Confirme o fornecedor antes de gravar o de-para.')
      return
    }
    if (!skuPick) {
      setModalErro('Selecione o SKU interno.')
      return
    }
    const xmlItem = parsedData.itens.find((i) => i.linha === resolvendoLinha)
    if (!xmlItem?.codigo_parceiro) {
      setModalErro('Código do fornecedor ausente neste item.')
      return
    }
    const linha = resolvendoLinha
    startTransition(async () => {
      try {
        const res = await vincularDeparaNfeAction({
          pessoa_id: pessoaId,
          codigo_parceiro: xmlItem.codigo_parceiro,
          sku_id: skuPick,
          descricao_parceiro: xmlItem.descricao_parceiro,
        })
        if ('error' in res && res.error) {
          setModalErro(res.error)
          return
        }
        const next = { ...skuOverrides, [linha]: skuPick }
        setSkuOverrides(next)
        setModalErro(null)
        setResolvendoLinha(null)
        refreshPreview(pessoaId, next, xmlContent, localId, loteOverrides, 'De-para gravado. Linha revalidada.')
      } catch (err) {
        setModalErro(err instanceof Error ? err.message : 'Falha inesperada ao gravar o de-para.')
      }
    })
  }

  function handleCriarSku() {
    setModalErro(null)
    if (resolvendoLinha == null || !parsedData) {
      setModalErro('Não foi possível identificar a linha do XML.')
      return
    }
    if (!pessoaId) {
      setModalErro('Confirme o fornecedor antes de criar o SKU.')
      return
    }
    const xmlItem = parsedData.itens.find((i) => i.linha === resolvendoLinha)
    if (!xmlItem) {
      setModalErro('Item do XML não encontrado.')
      return
    }
    if (!novoCodigo.trim()) {
      setModalErro('Informe o código do SKU.')
      return
    }
    if (!novoNome.trim()) {
      setModalErro('Informe o nome do SKU.')
      return
    }
    const uOrigem = xmlItem.unidade_origem
    const uEstoque = novoUmEstoque.trim().toUpperCase()
    if (!uEstoque) {
      setModalErro('Confirme a unidade de estoque.')
      return
    }
    if (uOrigem.toUpperCase() !== uEstoque && !(Number(novoFator) > 0)) {
      setModalErro('Informe o fator de conversão (UM da NF-e → UM de estoque).')
      return
    }
    const linha = resolvendoLinha
    startTransition(async () => {
      try {
        const res = await criarSkuFromNfeAction({
          pessoa_id: pessoaId,
          codigo_parceiro: xmlItem.codigo_parceiro,
          descricao_parceiro: novoNome || xmlItem.descricao_parceiro,
          unidade_origem: uOrigem,
          unidade_estoque: uEstoque,
          fator_conversao: uOrigem.toUpperCase() !== uEstoque ? Number(novoFator) : 1,
          ncm: xmlItem.ncm,
          cest: xmlItem.cest,
          codigo_barras: xmlItem.codigo_barras,
          valor_unitario: xmlItem.valor_unitario,
          codigo_sku: novoCodigo,
        })
        if ('error' in res && res.error) {
          setModalErro(res.error)
          return
        }
        if (!res.sku?.id) {
          setModalErro('A gravação não confirmou o SKU criado.')
          return
        }
        const skuId = res.sku.id
        const next = { ...skuOverrides, [linha]: skuId }
        setSkuOverrides(next)
        setSkuOptions((prev) => [
          {
            id: skuId,
            codigo: String(res.sku.codigo),
            nome: String(res.sku.nome),
            unidade_estoque: String(res.sku.unidade_estoque),
          },
          ...prev,
        ])
        setModalErro(null)
        setResolvendoLinha(null)
        setModoNovoSku(false)
        refreshPreview(
          pessoaId,
          next,
          xmlContent,
          localId,
          loteOverrides,
          `SKU ${res.sku.codigo} criado e vinculado.`,
        )
      } catch (err) {
        setModalErro(err instanceof Error ? err.message : 'Falha inesperada ao gravar o SKU.')
      }
    })
  }

  function handleEfetivar() {
    if (efetivando || efetivacaoModal?.status === 'sucesso') return
    if (!parsedData || !xmlContent || !pessoaId || !localId) return
    const pendentes = linhas.filter((l) => l.status === 'erro')
    if (pendentes.length > 0) {
      setEfetivacaoModal({
        status: 'erro',
        texto: `Ainda há ${pendentes.length} linha(s) sem resolução. Vincule ou cadastre o SKU.`,
      })
      return
    }
    if (nfeDuplicada) {
      setEfetivacaoModal({
        status: 'erro',
        texto: 'Chave de NF-e já utilizada em outro lote. Não é possível efetivar duplicata.',
      })
      return
    }

    const itens = linhas.length
    const numeroNfe = parsedData.numeroNfe || '—'
    setEfetivacaoModal({ status: 'processando', itens })

    startTransition(async () => {
      try {
        const res = await criarEntradaNfeXmlAction({
          pessoa_id: pessoaId,
          local_id: localId,
          xml_content: xmlContent,
          documento: parsedData.numeroNfe ? `NF-e ${parsedData.numeroNfe}` : undefined,
          observacao: parsedData.fornecedorNome
            ? `Emitente: ${parsedData.fornecedorNome}`
            : undefined,
          justificativaGeral,
          nfe_xml_nome: nomeArquivo || undefined,
          skuOverrides,
          loteOverrides,
        })
        if ('error' in res) {
          setEfetivacaoModal({
            status: 'erro',
            texto: mensagemErroEfetivacao(res.error),
          })
          return
        }
        if (res.sucesso && res.loteId) {
          setEfetivacaoModal({
            status: 'sucesso',
            numeroLote: res.numero || res.loteId,
            numeroNfe,
            itens: res.itensValidos || itens,
          })
          return
        }
        setEfetivacaoModal({
          status: 'erro',
          texto: mensagemErroEfetivacao(res.mensagem || res.erroResumo),
        })
      } catch (err) {
        setEfetivacaoModal({
          status: 'erro',
          texto: mensagemErroEfetivacao(
            err instanceof Error ? err.message : 'Falha inesperada ao efetivar a entrada.',
          ),
        })
      }
    })
  }

  function fecharModalEfetivacao() {
    if (efetivacaoModal?.status === 'processando') return
    if (efetivacaoModal?.status === 'sucesso') {
      router.push('/cockpit/estoque/entradas')
      return
    }
    setEfetivacaoModal(null)
  }

  const podeEfetivar =
    Boolean(pessoaId && localId && parsedData && !fornecedorPendente && !nfeDuplicada) &&
    linhas.length > 0 &&
    linhas.every((l) => l.status === 'ok')

  const linhaAtiva = resolvendoLinha != null ? parsedData?.itens.find((i) => i.linha === resolvendoLinha) : null
  const linhaConversao =
    conversaoLinha != null ? linhas.find((l) => l.linha === conversaoLinha) : null

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs flex items-start gap-3 border ${
            feedback.tipo === 'sucesso'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
              : feedback.tipo === 'aviso'
                ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                : 'bg-red-500/10 border-red-500/20 text-red-400'
          }`}
        >
          {feedback.tipo === 'sucesso' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : feedback.tipo === 'aviso' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.texto}</span>
        </div>
      )}

      {nfeDuplicada && (
        <div className="p-4 rounded-xl text-xs flex items-center gap-3 bg-red-500/10 border border-red-500/20 text-red-300">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-400" />
          <div>
            <strong className="block font-semibold">Chave de NF-e já registrada</strong>
            Esta nota já gerou entrada no estoque.
            {loteDuplicadoId && (
              <Link
                href={`/cockpit/estoque/entradas/${loteDuplicadoId}`}
                className="text-[#2BAADF] hover:underline ml-1"
              >
                Ver lote existente
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Upload */}
      <div className="bg-[#111111] border border-[#ffffff0a] rounded-2xl p-6 space-y-4">
        <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wider flex items-center gap-2">
          <FileCode className="h-4 w-4 text-[#2BAADF]" />
          1. Arquivo XML da NF-e
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-[#ffffff15] hover:border-[#2BAADF]/40 rounded-xl p-8 text-center cursor-pointer bg-[#0A0A0A] transition-all flex flex-col items-center justify-center space-y-3"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xml"
              onChange={handleFileChange}
              className="hidden"
            />
            <div className="p-3 rounded-full bg-[#2BAADF]/10 text-[#2BAADF]">
              <Upload className="h-6 w-6" />
            </div>
            <p className="text-xs font-semibold text-white">
              {nomeArquivo || 'Clique para selecionar o arquivo .XML'}
            </p>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-gray-400">Ou cole o XML:</label>
              {xmlContent && (
                <button
                  type="button"
                  onClick={() => processarXml(xmlContent)}
                  disabled={isPending}
                  className="text-[11px] text-[#2BAADF] hover:text-[#5bc0eb] font-medium flex items-center gap-1"
                >
                  <Sparkles className="h-3 w-3" />
                  Reprocessar
                </button>
              )}
            </div>
            <textarea
              rows={5}
              value={xmlContent}
              onChange={(e) => setXmlContent(e.target.value)}
              onBlur={() => processarXml(xmlContent)}
              placeholder="<nfeProc>...</nfeProc>"
              className="w-full bg-[#0A0A0A] border border-[#ffffff15] rounded-xl p-3 text-xs font-mono text-gray-300 focus:outline-none focus:border-[#2BAADF]/50 resize-none"
            />
          </div>
        </div>
      </div>

      {/* Fornecedor */}
      {parsedData && (
        <div className="bg-[#111111] border border-[#ffffff0a] rounded-2xl p-6 space-y-4">
          <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wider flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#2BAADF]" />
            2. Fornecedor e destino
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#0A0A0A] p-4 rounded-xl border border-[#ffffff08] text-xs">
            <div>
              <span className="text-[10px] text-gray-500 uppercase block">NF-e</span>
              <span className="font-mono text-white font-bold">
                {parsedData.numeroNfe || '—'}
                {parsedData.serie ? ` / S${parsedData.serie}` : ''}
              </span>
            </div>
            <div className="md:col-span-2">
              <span className="text-[10px] text-gray-500 uppercase block">Emitente no XML</span>
              <span className="text-white font-medium">
                {parsedData.emitente?.nome || parsedData.fornecedorNome || '—'}
              </span>
              <span className="block font-mono text-[10px] text-gray-400">
                {parsedData.fornecedorCnpj || '—'}
                {parsedData.emitente?.cidade
                  ? ` · ${parsedData.emitente.cidade}/${parsedData.emitente.uf || ''}`
                  : ''}
              </span>
            </div>
          </div>

          {fornecedorPendente ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-4 space-y-3">
                <p className="text-xs text-amber-200 font-medium flex items-center gap-2">
                  <UserPlus className="h-4 w-4" />
                  Confirmar cadastro do fornecedor com dados da NF-e
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] text-gray-400 uppercase">Nome</label>
                    <input
                      value={nomeFornecedorEdit}
                      onChange={(e) => setNomeFornecedorEdit(e.target.value)}
                      className="w-full mt-1 bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="text-[11px] text-gray-400 space-y-0.5 pt-5">
                    <p>Documento: {parsedData.fornecedorCnpj}</p>
                    {parsedData.emitente?.ie && <p>IE: {parsedData.emitente.ie}</p>}
                    {parsedData.emitente?.logradouro && (
                      <p>
                        {[
                          parsedData.emitente.logradouro,
                          parsedData.emitente.numero,
                          parsedData.emitente.bairro,
                          parsedData.emitente.cidade,
                          parsedData.emitente.uf,
                          parsedData.emitente.cep,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleConfirmarFornecedor}
                  disabled={isPending || !nomeFornecedorEdit.trim()}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#2BAADF] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                  Confirmar e criar fornecedor
                </button>
              </div>

              <div className="rounded-xl border border-[#ffffff12] bg-[#0A0A0A] p-4 space-y-3">
                <p className="text-xs text-gray-300 font-medium flex items-center gap-2">
                  <Link2 className="h-4 w-4 text-[#2BAADF]" />
                  Já existe sem CNPJ? Complementar cadastro
                </p>
                <p className="text-[11px] text-gray-500">
                  Selecione o fornecedor já cadastrado. O sistema preenche o documento e os campos
                  vazios com os dados do emitente da NF-e (não sobrescreve documento diferente).
                </p>
                <SearchableSelect
                  value={pessoaComplementarId}
                  onChange={setPessoaComplementarId}
                  disabled={isPending}
                  placeholder="Buscar fornecedor existente…"
                  options={fornecedores.map((f) => ({
                    value: f.id,
                    label: f.documento
                      ? `${f.nome} (${f.documento})`
                      : `${f.nome} — sem documento`,
                    searchText: `${f.nome} ${f.documento || ''}`,
                  }))}
                />
                <button
                  type="button"
                  onClick={handleComplementarFornecedor}
                  disabled={isPending || !pessoaComplementarId}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#2BAADF]/40 bg-[#2BAADF]/10 px-4 py-2 text-xs font-semibold text-[#2BAADF] disabled:opacity-40 hover:bg-[#2BAADF]/15 transition"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                  Complementar e vincular
                </button>
              </div>

              <div>
                <label className="text-xs text-gray-300 font-medium block mb-1.5">
                  Local destino <span className="text-red-400">*</span>
                </label>
                <select
                  value={localId}
                  onChange={(e) => setLocalId(e.target.value)}
                  className="w-full bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white max-w-md"
                >
                  {locais.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.codigo} — {l.nome}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="text-xs text-gray-300 font-medium block mb-1.5">
                  Fornecedor <span className="text-red-400">*</span>
                </label>
                <SearchableSelect
                  value={pessoaId}
                  onChange={(id) => {
                    setPessoaId(id)
                    refreshPreview(id, skuOverrides, xmlContent, localId, loteOverrides)
                  }}
                  disabled={isPending}
                  placeholder="Fornecedor…"
                  options={fornecedores.map((f) => ({
                    value: f.id,
                    label: f.documento ? `${f.nome} (${f.documento})` : f.nome,
                    searchText: `${f.nome} ${f.documento || ''}`,
                  }))}
                />
              </div>
              <div>
                <label className="text-xs text-gray-300 font-medium block mb-1.5">
                  Local destino <span className="text-red-400">*</span>
                </label>
                <select
                  value={localId}
                  onChange={(e) => setLocalId(e.target.value)}
                  className="w-full bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white"
                >
                  {locais.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.codigo} — {l.nome}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Linhas */}
      {parsedData && pessoaId && !fornecedorPendente && (
        <div className="bg-[#111111] border border-[#ffffff0a] rounded-2xl p-6 space-y-4">
          <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wider flex items-center gap-2">
            <Package className="h-4 w-4 text-[#2BAADF]" />
            3. Itens — resolver pendências
          </h3>

          <div className="overflow-x-auto border border-[#ffffff08] rounded-xl">
            <table className="w-full text-left text-xs text-gray-300">
              <thead className="bg-[#0A0A0A] border-b border-[#ffffff10] text-[10px] uppercase text-gray-500">
                <tr>
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">Parceiro</th>
                  <th className="py-2 px-3">Descrição / NCM</th>
                  <th className="py-2 px-3 text-right">Qtd</th>
                  <th className="py-2 px-3">Lote / Validade</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ffffff05]">
                {(linhas.length ? linhas : parsedData.itens.map((it) => ({
                  linha: it.linha,
                  codigo_parceiro: it.codigo_parceiro,
                  sku_id: null,
                  unidade_origem: it.unidade_origem,
                  quantidade_origem: it.quantidade_origem,
                  unidade_estoque: null,
                  quantidade_estoque: null,
                  fator_conversao: null,
                  justificativa: null,
                  status: 'erro' as const,
                  erro_codigo: 'DEPARA_NAO_ENCONTRADO' as const,
                  erro_mensagem: 'Aguardando validação…',
                  numero_lote: it.numero_lote,
                  data_validade: it.data_validade,
                  data_fabricacao: it.data_fabricacao,
                  xml: it,
                }))).map((row) => {
                  const ov = loteOverrides[row.linha] || {}
                  const numeroLote =
                    ov.numero_lote ?? row.numero_lote ?? row.xml?.numero_lote ?? ''
                  const dataVal =
                    ov.data_validade ?? row.data_validade ?? row.xml?.data_validade ?? ''
                  const dataFab =
                    ov.data_fabricacao ??
                    row.data_fabricacao ??
                    row.xml?.data_fabricacao ??
                    ''
                  const showLoteEdit =
                    row.erro_codigo === 'LOTE_OBRIGATORIO' ||
                    row.erro_codigo === 'VALIDADE_OBRIGATORIA'

                  return (
                  <tr key={row.linha} className="hover:bg-[#ffffff03]">
                    <td className="py-2.5 px-3 font-mono text-gray-500">{row.linha}</td>
                    <td className="py-2.5 px-3 font-mono text-white">{row.codigo_parceiro}</td>
                    <td className="py-2.5 px-3">
                      <span className="block truncate max-w-xs">
                        {row.xml?.descricao_parceiro || ('sku_nome' in row ? row.sku_nome : null) || '—'}
                      </span>
                      {row.xml?.ncm && (
                        <span className="text-[10px] text-gray-500">NCM {row.xml.ncm}</span>
                      )}
                      {'sku_codigo' in row && row.sku_codigo && (
                        <span className="text-[10px] text-emerald-400/80 block">
                          → {row.sku_codigo} {'sku_nome' in row ? row.sku_nome : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {row.quantidade_origem} {row.unidade_origem}
                    </td>
                    <td className="py-2.5 px-3 min-w-[11rem]">
                      {showLoteEdit ? (
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            value={numeroLote}
                            placeholder="Nº lote *"
                            onChange={(e) =>
                              setLoteOverrides((prev) => ({
                                ...prev,
                                [row.linha]: { ...prev[row.linha], numero_lote: e.target.value },
                              }))
                            }
                            onBlur={() =>
                              pessoaId &&
                              refreshPreview(
                                pessoaId,
                                skuOverrides,
                                xmlContent,
                                localId,
                                {
                                  ...loteOverrides,
                                  [row.linha]: {
                                    ...loteOverrides[row.linha],
                                    numero_lote: numeroLote,
                                    data_validade: dataVal || undefined,
                                    data_fabricacao: dataFab || undefined,
                                  },
                                },
                              )
                            }
                            className="w-full bg-[#0A0A0A] border border-[#2BAADF]/35 rounded-lg px-2 py-1 text-[11px] text-white font-mono"
                          />
                          <input
                            type="date"
                            value={dataVal}
                            onChange={(e) =>
                              setLoteOverrides((prev) => ({
                                ...prev,
                                [row.linha]: {
                                  ...prev[row.linha],
                                  data_validade: e.target.value,
                                },
                              }))
                            }
                            onBlur={() =>
                              pessoaId &&
                              refreshPreview(
                                pessoaId,
                                skuOverrides,
                                xmlContent,
                                localId,
                                {
                                  ...loteOverrides,
                                  [row.linha]: {
                                    ...loteOverrides[row.linha],
                                    numero_lote: numeroLote,
                                    data_validade: dataVal || undefined,
                                    data_fabricacao: dataFab || undefined,
                                  },
                                },
                              )
                            }
                            className="w-full bg-[#0A0A0A] border border-[#ffffff15] rounded-lg px-2 py-1 text-[11px] text-white"
                          />
                          <p className="text-[9px] text-amber-400/90">
                            SKU controla lote — complete rastro ausente no XML
                          </p>
                        </div>
                      ) : numeroLote ? (
                        <div>
                          <span className="font-mono text-white">{numeroLote}</span>
                          {dataVal && (
                            <span className="block text-[10px] text-gray-500">Val. {dataVal}</span>
                          )}
                          {dataFab && (
                            <span className="block text-[10px] text-gray-600">Fab. {dataFab}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[10px] text-gray-600">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {row.status === 'ok' ? (
                        <span className="text-emerald-400 text-[10px] font-bold uppercase">OK</span>
                      ) : (
                        <span className="text-amber-400 text-[10px] font-medium" title={row.erro_mensagem || ''}>
                          {row.erro_codigo || 'PENDENTE'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {row.erro_codigo === 'CONVERSAO_NAO_ENCONTRADA' && row.sku_id ? (
                        <button
                          type="button"
                          onClick={() => setConversaoLinha(row.linha)}
                          className="text-[11px] text-[#2BAADF] hover:underline font-medium"
                        >
                          Resolver
                        </button>
                      ) : row.status !== 'ok' &&
                        row.erro_codigo !== 'LOTE_OBRIGATORIO' &&
                        row.erro_codigo !== 'VALIDADE_OBRIGATORIA' ? (
                        <button
                          type="button"
                          onClick={() => abrirResolver(row.linha, row.xml)}
                          className="text-[11px] text-[#2BAADF] hover:underline font-medium"
                        >
                          Resolver
                        </button>
                      ) : null}
                      {(row.erro_codigo === 'LOTE_OBRIGATORIO' ||
                        row.erro_codigo === 'VALIDADE_OBRIGATORIA') && (
                        <button
                          type="button"
                          onClick={() =>
                            pessoaId &&
                            refreshPreview(
                              pessoaId,
                              skuOverrides,
                              xmlContent,
                              localId,
                              loteOverrides,
                            )
                          }
                          className="text-[11px] text-[#2BAADF] hover:underline font-medium"
                        >
                          Revalidar
                        </button>
                      )}
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div>
            <label className="text-xs text-gray-400">Justificativa do lote</label>
            <input
              value={justificativaGeral}
              onChange={(e) => setJustificativaGeral(e.target.value)}
              className="w-full mt-1 bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
        </div>
      )}

      {parsedData && (
        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={() => router.push('/cockpit/estoque/entradas')}
            disabled={efetivando}
            className="px-4 py-2.5 rounded-xl text-xs text-gray-400 hover:text-white border border-[#ffffff10] disabled:opacity-40"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleEfetivar}
            disabled={isPending || efetivando || !podeEfetivar}
            className="px-6 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] text-white disabled:opacity-40 flex items-center gap-2"
          >
            {isPending || efetivando ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            Efetivar entrada
          </button>
        </div>
      )}

      {resolvendoLinha != null && linhaAtiva && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setResolvendoLinha(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="resolver-sku-titulo"
            className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-xl border border-[#2BAADF]/25 bg-[#111111] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p id="resolver-sku-titulo" className="text-xs font-semibold text-white">
                  Resolver item #{resolvendoLinha} — {linhaAtiva.codigo_parceiro}
                </p>
                <p className="mt-1 text-[11px] text-gray-400">{linhaAtiva.descricao_parceiro}</p>
              </div>
              <button
                type="button"
                onClick={() => setResolvendoLinha(null)}
                className="rounded-lg p-2 text-gray-500 hover:bg-[#ffffff08] hover:text-white"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModoNovoSku(false)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-medium border ${
                  !modoNovoSku
                    ? 'border-[#2BAADF]/40 bg-[#2BAADF]/15 text-[#2BAADF]'
                    : 'border-[#ffffff12] text-gray-400'
                }`}
              >
                <Link2 className="inline h-3 w-3 mr-1" />
                Apontar SKU existente
              </button>
              <button
                type="button"
                onClick={() => setModoNovoSku(true)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-medium border ${
                  modoNovoSku
                    ? 'border-[#2BAADF]/40 bg-[#2BAADF]/15 text-[#2BAADF]'
                    : 'border-[#ffffff12] text-gray-400'
                }`}
              >
                <Plus className="inline h-3 w-3 mr-1" />
                Cadastrar SKU novo
              </button>
            </div>

            {modalErro ? (
              <div className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{modalErro}</span>
              </div>
            ) : null}

            {!modoNovoSku ? (
              <div className="space-y-3">
                <SearchableSelect
                  value={skuPick}
                  onChange={setSkuPick}
                  onQueryChange={agendarBuscaSku}
                  placeholder="Buscar SKU interno…"
                  options={skuOptions.map((s) => ({
                    value: s.id,
                    label: `${s.codigo} — ${s.nome}`,
                    searchText: `${s.codigo} ${s.nome}`,
                  }))}
                />
                <button
                  type="button"
                  onClick={handleVincularSku}
                  disabled={!skuPick || isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#2BAADF] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {isPending ? 'Gravando…' : 'Gravar de-para e resolver'}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-gray-500 uppercase">Código SKU</label>
                  <input
                    value={novoCodigo}
                    onChange={(e) => setNovoCodigo(e.target.value)}
                    className="w-full mt-1 bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-gray-500 uppercase">Nome</label>
                  <input
                    value={novoNome}
                    onChange={(e) => setNovoNome(e.target.value)}
                    className="w-full mt-1 bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-gray-500 uppercase">
                    UM na NF-e (origem)
                  </label>
                  <input
                    value={linhaAtiva.unidade_origem}
                    disabled
                    className="w-full mt-1 bg-[#0A0A0A] border border-[#ffffff10] rounded-xl px-3 py-2 text-xs text-gray-400"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-gray-500 uppercase">
                    UM estoque (confirmar) *
                  </label>
                  <select
                    value={novoUmEstoque}
                    onChange={(e) => setNovoUmEstoque(e.target.value)}
                    className="w-full mt-1 bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white"
                  >
                    {[linhaAtiva.unidade_origem, ...SKU_UNIDADES]
                      .filter((v, i, a) => a.indexOf(v) === i)
                      .map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                  </select>
                </div>
                {novoUmEstoque.toUpperCase() !== linhaAtiva.unidade_origem.toUpperCase() && (
                  <div className="md:col-span-2">
                    <label className="text-[10px] text-gray-500 uppercase">
                      Fator: 1 {linhaAtiva.unidade_origem} = ? {novoUmEstoque}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={novoFator}
                      onChange={(e) => setNovoFator(e.target.value)}
                      className="w-full mt-1 bg-[#0A0A0A] border border-[#ffffff15] rounded-xl px-3 py-2 text-xs text-white"
                    />
                  </div>
                )}
                <div className="md:col-span-2 text-[10px] text-gray-500">
                  Do XML: NCM {linhaAtiva.ncm || '—'}
                  {linhaAtiva.codigo_barras ? ` · EAN ${linhaAtiva.codigo_barras}` : ''}
                  {linhaAtiva.cest ? ` · CEST ${linhaAtiva.cest}` : ''}
                  {linhaAtiva.valor_unitario
                    ? ` · Custo sugerido ${linhaAtiva.valor_unitario.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
                    : ''}
                </div>
                <button
                  type="button"
                  onClick={handleCriarSku}
                  disabled={isPending || !novoNome.trim()}
                  className="md:col-span-2 inline-flex items-center justify-center gap-2 rounded-xl bg-[#2BAADF] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {isPending ? 'Gravando…' : 'Criar SKU + de-para e resolver'}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setResolvendoLinha(null)}
              className="text-[11px] text-gray-500 hover:text-white"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {conversaoLinha != null && linhaConversao?.sku_id && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setConversaoLinha(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="resolver-conversao-titulo"
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#2BAADF]/25 bg-[#111111] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <p id="resolver-conversao-titulo" className="text-xs font-semibold text-white">
                  Conversão de UM — item #{conversaoLinha}
                </p>
                <p className="mt-1 text-[11px] text-gray-400">
                  {linhaConversao.sku_codigo || linhaConversao.codigo_parceiro}
                  {linhaConversao.sku_nome ? ` — ${linhaConversao.sku_nome}` : ''}
                  {' · '}
                  {linhaConversao.unidade_origem} → {linhaConversao.unidade_estoque || 'estoque'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConversaoLinha(null)}
                className="rounded-lg p-2 text-gray-500 hover:bg-[#ffffff08] hover:text-white"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ConversaoUmForm
              key={`${conversaoLinha}-${linhaConversao.sku_id}`}
              mode="create"
              skus={[
                {
                  id: linhaConversao.sku_id,
                  codigo: linhaConversao.sku_codigo || linhaConversao.codigo_parceiro || 'SKU',
                  nome: linhaConversao.sku_nome || linhaConversao.xml?.descricao_parceiro || 'Item da NF-e',
                },
              ]}
              knownUnits={[
                ...SKU_UNIDADES,
                linhaConversao.unidade_origem,
                linhaConversao.unidade_estoque || '',
              ]}
              initial={{
                sku_id: linhaConversao.sku_id,
                unidade_origem: linhaConversao.unidade_origem,
                unidade_destino: linhaConversao.unidade_estoque || '',
                fator_conversao: '',
              }}
              action={createConversaoUmInline}
              cancelHref="/cockpit/estoque/entradas/xml"
              submitLabel="Cadastrar conversão"
              onCancel={() => setConversaoLinha(null)}
              onSuccess={() => {
                setConversaoLinha(null)
                setFeedback({
                  tipo: 'sucesso',
                  texto: 'Conversão cadastrada. A linha foi revalidada.',
                })
                if (pessoaId) {
                  refreshPreview(pessoaId, skuOverrides, xmlContent, localId, loteOverrides)
                }
              }}
            />
          </div>
        </div>
      )}

      {efetivacaoModal && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="efetivar-entrada-titulo"
            className="w-full max-w-md space-y-4 rounded-xl border border-[#2BAADF]/25 bg-[#111111] p-5 shadow-2xl"
          >
            {efetivacaoModal.status === 'processando' ? (
              <>
                <div className="flex items-start gap-3">
                  <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[#2BAADF]" />
                  <div>
                    <p id="efetivar-entrada-titulo" className="text-sm font-semibold text-white">
                      Efetivando entrada
                    </p>
                    <p className="mt-1 text-xs text-gray-400">
                      Gravando {efetivacaoModal.itens} item(ns) da NF-e. Aguarde a conclusão.
                    </p>
                  </div>
                </div>
              </>
            ) : efetivacaoModal.status === 'sucesso' ? (
              <>
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                  <div>
                    <p id="efetivar-entrada-titulo" className="text-sm font-semibold text-white">
                      Entrada efetivada
                    </p>
                    <p className="mt-1 text-xs text-gray-400">
                      A NF-e foi gravada no estoque.
                    </p>
                  </div>
                </div>
                <dl className="space-y-2 rounded-xl border border-[#ffffff10] bg-[#0A0A0A] p-3 text-xs">
                  <div className="flex justify-between gap-3">
                    <dt className="text-gray-500">Lote</dt>
                    <dd className="font-semibold text-white">{efetivacaoModal.numeroLote}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-gray-500">NF-e</dt>
                    <dd className="font-semibold text-white">{efetivacaoModal.numeroNfe}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-gray-500">Itens efetivados</dt>
                    <dd className="font-semibold text-white">{efetivacaoModal.itens}</dd>
                  </div>
                </dl>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={fecharModalEfetivacao}
                    className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2 text-xs font-semibold text-white"
                  >
                    OK
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-start gap-3">
                  <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
                  <div>
                    <p id="efetivar-entrada-titulo" className="text-sm font-semibold text-white">
                      Não foi possível efetivar
                    </p>
                    <p className="mt-1 text-xs text-red-300">{efetivacaoModal.texto}</p>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={fecharModalEfetivacao}
                    className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2 text-xs font-semibold text-white"
                  >
                    OK
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
