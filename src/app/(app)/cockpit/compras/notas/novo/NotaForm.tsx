'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import SearchableSelect from '@/components/SearchableSelect'
import { PEDIDO_STATUS_LABEL } from '@/lib/compras/pedido-status'
import PedidoWizard from '../../pedidos/PedidoWizard'
import { casarXmlComPedido, type LinhaXmlNota, type PendenciaXml } from '@/lib/compras/casar-xml-pedido'
import {
  buscarSkusEntradaAction,
  criarSkuFromNfeAction,
  vincularDeparaNfeAction,
} from '@/app/(app)/cockpit/estoque/entradas/nfe-assist-actions'
import { lancarNota, lerXmlNota, resolverDeparaXmlNota } from '../actions'
import ResolverXmlNota from './ResolverXmlNota'

type ItemPedido = {
  id: string
  skuId: string | null
  descricao: string
  quantidade: string
  unidade: string
  preco: string
  precoPedido?: string
  cfop?: string
  centroCusto?: string
  nSerie?: string
  impostos?: Record<string, number> | null
}

export type PedidoNotaOption = {
  id: string
  numero: string
  status: string
  fornecedorId: string
  fornecedorNome: string
  fornecedorDocumento: string
  itens: ItemPedido[]
}

const STEPS = [
  { id: 'pedido', label: '1. Pedido', hint: 'Pedido aprovado ou em recebimento' },
  { id: 'nota', label: '2. Nota', hint: 'Número, série, chave ou XML' },
  { id: 'itens', label: '3. Itens', hint: 'Quantidade e preço da nota' },
  { id: 'revisao', label: '4. Revisão', hint: 'Confirme a nota de entrada' },
] as const

type StepId = (typeof STEPS)[number]['id']

const field =
  'mt-1 h-9 w-full rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-2 text-sm text-white outline-none focus:border-[#2BAADF]/50'

function numero(raw: string) {
  const s = String(raw ?? '').trim()
  if (!s) return NaN
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s)
  return Number.isFinite(n) ? n : NaN
}

function maskPreco(raw: string) {
  const digits = raw.replace(/\D/g, '').slice(0, 12)
  if (!digits) return ''
  return (Number(digits) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function formatPreco(raw: string) {
  const n = numero(raw)
  if (!Number.isFinite(n)) return ''
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function money(n: number) {
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function digitos(value: string) {
  return value.replace(/\D/g, '')
}

export default function NotaForm({
  pedidos,
  pedidoInicial,
}: {
  pedidos: PedidoNotaOption[]
  pedidoInicial?: string
}) {
  const router = useRouter()
  const [passo, setPasso] = useState<StepId>(pedidoInicial ? 'nota' : 'pedido')
  const [pedidoId, setPedidoId] = useState(pedidoInicial || '')
  const [numeroNf, setNumeroNf] = useState('')
  const [serie, setSerie] = useState('1')
  const [chave, setChave] = useState('')
  const [emissao, setEmissao] = useState('')
  const [observacao, setObservacao] = useState('')
  const [origem, setOrigem] = useState<'manual' | 'xml'>('manual')
  const [emitenteDocumento, setEmitenteDocumento] = useState('')
  const [emitenteNome, setEmitenteNome] = useState('')
  const [frete, setFrete] = useState('')
  const [vencimento, setVencimento] = useState('')
  const [impostos, setImpostos] = useState<Record<string, number> | null>(null)
  const [itens, setItens] = useState<ItemPedido[]>(() => {
    const next = pedidos.find((p) => p.id === pedidoInicial)
    return (next?.itens || []).map((item) => ({
      ...item,
      preco: formatPreco(item.preco),
      precoPedido: item.preco,
      cfop: '',
      centroCusto: '',
      nSerie: '',
    }))
  })
  const [erro, setErro] = useState<string | null>(null)
  const [erroResolver, setErroResolver] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const [xmlItens, setXmlItens] = useState<LinhaXmlNota[]>([])
  const [pendencias, setPendencias] = useState<PendenciaXml[]>([])
  const [resolvendo, setResolvendo] = useState<number | null>(null)
  const [skuOptions, setSkuOptions] = useState<{ id: string; codigo: string; nome: string; unidade_estoque: string }[]>([])

  const pedido = pedidos.find((p) => p.id === pedidoId)
  const valor = itens.reduce((s, i) => {
    const qtd = numero(i.quantidade)
    const preco = numero(i.preco)
    if (!Number.isFinite(qtd) || !Number.isFinite(preco)) return s
    return s + qtd * preco
  }, 0)

  const opcoes = useMemo(
    () =>
      pedidos.map((p) => ({
        id: p.id,
        nome: `${p.numero} · ${p.fornecedorNome} · ${PEDIDO_STATUS_LABEL[p.status] || p.status}`,
      })),
    [pedidos],
  )

  function escolherPedido(id: string) {
    const next = pedidos.find((p) => p.id === id)
    setPedidoId(id)
    setXmlItens([])
    setPendencias([])
    setResolvendo(null)
    setItens(
      (next?.itens || []).map((item) => ({
        ...item,
        preco: formatPreco(item.preco),
        precoPedido: item.preco,
        cfop: '',
        centroCusto: '',
        nSerie: '',
      })),
    )
    setEmitenteDocumento('')
    setEmitenteNome('')
  }

  function irProximo() {
    setErro(null)
    if (passo === 'pedido') {
      if (!pedido) {
        setErro('Selecione o pedido.')
        return
      }
      setPasso('nota')
      return
    }
    if (passo === 'nota') {
      if (origem === 'xml' && pendencias.length) {
        setErro('Resolva o código do fornecedor de cada item do XML antes de seguir.')
        return
      }
      if (!numeroNf.trim() || !emissao) {
        setErro('Informe o número e a data de emissão.')
        return
      }
      if (chave && digitos(chave).length !== 44) {
        setErro('A chave de acesso precisa ter 44 dígitos.')
        return
      }
      if (origem === 'xml') {
        const docPedido = digitos(pedido?.fornecedorDocumento || '')
        if (!emitenteDocumento || emitenteDocumento !== docPedido) {
          setErro('O CNPJ do XML não é o mesmo do fornecedor do pedido.')
          return
        }
      }
      setPasso('itens')
      return
    }
    if (itens.some((i) => !(numero(i.quantidade) > 0) || !Number.isFinite(numero(i.preco)))) {
      setErro('Informe quantidade e preço válidos em todos os itens.')
      return
    }
    setPasso('revisao')
  }

  function itensBaseDoPedido() {
    return (pedido?.itens || []).map((item) => ({
      ...item,
      preco: formatPreco(item.preco),
      precoPedido: item.preco,
      cfop: '',
      centroCusto: '',
      nSerie: '',
    }))
  }

  async function casar(linhas: LinhaXmlNota[], pessoaId: string, aposCadastro = false) {
    const mapa = await resolverDeparaXmlNota({
      pessoa_id: pessoaId,
      codigos: linhas.map((linha) => linha.codigo_parceiro),
    })
    if ('error' in mapa && mapa.error) {
      const texto = aposCadastro
        ? `O SKU foi cadastrado e o de-para gravado, mas a releitura falhou: ${mapa.error}. Não cadastre de novo.`
        : mapa.error
      setErro(texto)
      if (aposCadastro) setErroResolver(texto)
      return
    }
    if (!('ok' in mapa) || !mapa.ok) return
    const casado = casarXmlComPedido(itensBaseDoPedido(), linhas, mapa.depara, formatPreco)
    setItens(casado.itens)
    setPendencias(casado.pendencias)
    setResolvendo(null)
    if (casado.pendencias.length) {
      setErro(
        aposCadastro
          ? 'O SKU e o de-para foram gravados, mas a nota ainda tem item sem resolução. Não crie o mesmo SKU de novo.'
          : 'Há item do XML sem de-para para este fornecedor, ou o SKU não está neste pedido.',
      )
    } else {
      setErro(null)
      setErroResolver(null)
    }
  }

  function irVoltar() {
    setErro(null)
    if (passo === 'nota') setPasso('pedido')
    else if (passo === 'itens') setPasso('nota')
    else if (passo === 'revisao') setPasso('itens')
  }

  function salvar(confirmar: boolean) {
    if (!pedido) return
    setErro(null)
    start(async () => {
      const res = await lancarNota({
        pedido_id: pedido.id,
        numero: numeroNf,
        serie,
        chave,
        data_emissao: emissao,
        vencimento,
        frete: numero(frete) || 0,
        impostos,
        observacao,
        origem,
        emitente_documento: emitenteDocumento,
        confirmar,
        itens: itens.map((i) => ({
          pedido_item_id: i.id,
          sku_id: i.skuId,
          descricao: i.descricao,
          quantidade: numero(i.quantidade),
          unidade: i.unidade,
          preco_unitario: numero(i.preco),
          preco_pedido: Number.isFinite(numero(i.precoPedido || ''))
            ? numero(i.precoPedido || '')
            : null,
          cfop: i.cfop || null,
          centro_custo: i.centroCusto || null,
          n_serie: i.nSerie || null,
          impostos: i.impostos || null,
        })),
      })
      if ('error' in res && res.error) {
        setErro(res.error)
        return
      }
      if ('id' in res && res.id) router.push(`/cockpit/compras/notas/${res.id}`)
    })
  }

  return (
    <PedidoWizard
      steps={STEPS}
      passo={passo}
      numero={pedido?.numero}
      erro={erro}
      onVoltar={passo === 'pedido' ? () => router.push('/cockpit/compras/notas') : irVoltar}
      onProximo={passo === 'revisao' ? undefined : irProximo}
      onConfirmar={passo === 'revisao' ? () => salvar(true) : undefined}
      confirmarLabel="Confirmar nota"
      pending={pending}
    >
      {passo === 'pedido' ? (
        <div role="tabpanel">
          <label className="block text-sm text-gray-300">
            Pedido
            <div className="mt-1">
              <SearchableSelect
                value={pedidoId}
                onChange={escolherPedido}
                options={opcoes}
                placeholder="Buscar pedido…"
                emptyLabel="Nenhum pedido aprovado"
              />
            </div>
          </label>
        </div>
      ) : null}

      {passo === 'nota' ? (
        <div className="grid gap-3 sm:grid-cols-2" role="tabpanel">
          <label className="block rounded-xl border border-dashed border-[#2BAADF]/40 bg-[#2BAADF]/5 px-4 py-3 text-sm text-gray-200 sm:col-span-2">
            Arquivo XML da NF-e
            <span className="mt-0.5 block text-xs text-gray-500">
              O código do fornecedor no XML encontra o SKU pelo de-para deste fornecedor, como na entrada de estoque.
            </span>
            <input
              type="file"
              accept=".xml,text/xml,application/xml"
              className="mt-2 block w-full text-sm text-gray-300 file:mr-3 file:rounded-lg file:border-0 file:bg-[#2BAADF] file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (!file) return
                const reader = new FileReader()
                reader.onload = () => {
                  const xml = String(reader.result || '')
                  start(async () => {
                    const res = await lerXmlNota(xml)
                    if ('error' in res && res.error) {
                      setErro(res.error)
                      return
                    }
                    if (!('ok' in res) || !res.ok) return
                    setErro(null)
                    setNumeroNf(res.numero ?? '')
                    setSerie(res.serie || '1')
                    setChave(res.chave ?? '')
                    setEmissao((res.data_emissao ?? '').slice(0, 10))
                    setFrete(formatPreco(String(res.frete || 0)))
                    setImpostos(res.impostos)
                    setOrigem('xml')
                    setEmitenteDocumento(res.emitente_documento ?? '')
                    setEmitenteNome(res.emitente_nome ?? '')
                    const linhas: LinhaXmlNota[] = (res.itens || []).map((item) => ({
                      linha: item.linha,
                      codigo_parceiro: item.codigo_parceiro,
                      descricao: item.descricao,
                      quantidade: item.quantidade,
                      unidade: item.unidade,
                      preco: item.preco,
                      cfop: item.cfop,
                      n_serie: item.n_serie,
                      impostos: item.impostos,
                      ncm: item.ncm,
                      cest: item.cest,
                      codigo_barras: item.codigo_barras,
                    }))
                    setXmlItens(linhas)
                    if (!pedido?.fornecedorId) {
                      setErro('O pedido não tem fornecedor para o de-para.')
                      return
                    }
                    await casar(linhas, pedido.fornecedorId)
                  })
                }
                reader.readAsText(file)
              }}
            />
          </label>
          {emitenteNome ? (
            <p className="text-xs text-gray-400 sm:col-span-2">
              Emitente do XML: {emitenteNome}
            </p>
          ) : null}
          {pendencias.length ? (
            <div className="space-y-2 sm:col-span-2">
              {pendencias.map((pendencia) => (
                <div
                  key={pendencia.linha.linha}
                  className="flex items-center justify-between gap-3 rounded-xl border border-amber-400/20 bg-amber-400/5 px-3 py-2"
                >
                  <p className="text-xs text-amber-200">
                    <span className="font-mono">{pendencia.linha.codigo_parceiro}</span>
                    {' · '}
                    {pendencia.linha.descricao || 'Item do XML'}
                    {' · '}
                    {pendencia.motivo === 'sem_depara'
                      ? 'sem de-para para este fornecedor'
                      : 'o SKU do de-para não está neste pedido'}
                  </p>
                  <button
                    type="button"
                    className="shrink-0 text-[11px] font-medium text-[#2BAADF]"
                    onClick={() => {
                      setResolvendo(pendencia.linha.linha)
                      start(async () => {
                        const res = await buscarSkusEntradaAction(pendencia.linha.codigo_parceiro, true)
                        if (res.skus) setSkuOptions(res.skus)
                      })
                    }}
                  >
                    Resolver
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {resolvendo != null && xmlItens.find((linha) => linha.linha === resolvendo) ? (
              <ResolverXmlNota
              linha={xmlItens.find((linha) => linha.linha === resolvendo)!}
              skuOptions={skuOptions}
              pending={pending}
              erro={erroResolver}
              onBuscar={(termo) => {
                start(async () => {
                  const res = await buscarSkusEntradaAction(termo, true)
                  if (res.skus) setSkuOptions(res.skus)
                })
              }}
              onVincular={(skuId) => {
                setErroResolver(null)
                const linha = xmlItens.find((item) => item.linha === resolvendo)
                if (!linha || !pedido?.fornecedorId) {
                  setErroResolver('Confirme o pedido, o fornecedor e o item antes de gravar o de-para.')
                  return
                }
                if (!skuId) {
                  setErroResolver('Selecione o SKU interno.')
                  return
                }
                start(async () => {
                  try {
                    const res = await vincularDeparaNfeAction({
                      pessoa_id: pedido.fornecedorId,
                      codigo_parceiro: linha.codigo_parceiro,
                      sku_id: skuId,
                      descricao_parceiro: linha.descricao,
                    })
                    if ('error' in res && res.error) {
                      setErroResolver(res.error)
                      return
                    }
                    setErroResolver(null)
                    setErro(null)
                    await casar(xmlItens, pedido.fornecedorId)
                  } catch (err) {
                    setErroResolver(err instanceof Error ? err.message : 'Falha inesperada ao gravar o de-para.')
                  }
                })
              }}
              onCriar={(input) => {
                setErroResolver(null)
                const linha = xmlItens.find((item) => item.linha === resolvendo)
                if (!linha || !pedido?.fornecedorId) {
                  setErroResolver('Confirme o pedido, o fornecedor e o item antes de criar o SKU.')
                  return
                }
                if (!input.codigo.trim()) {
                  setErroResolver('Informe o código do SKU.')
                  return
                }
                if (!input.nome.trim()) {
                  setErroResolver('Informe o nome do SKU.')
                  return
                }
                start(async () => {
                  try {
                    const res = await criarSkuFromNfeAction({
                      pessoa_id: pedido.fornecedorId,
                      codigo_parceiro: linha.codigo_parceiro,
                      descricao_parceiro: input.nome || linha.descricao,
                      unidade_origem: linha.unidade,
                      unidade_estoque: input.unidadeEstoque,
                      fator_conversao:
                        input.unidadeEstoque.toUpperCase() === linha.unidade.toUpperCase()
                          ? 1
                          : Number(input.fator),
                      ncm: linha.ncm,
                      cest: linha.cest,
                      codigo_barras: linha.codigo_barras,
                      valor_unitario: linha.preco,
                      codigo_sku: input.codigo,
                    })
                    if ('error' in res && res.error) {
                      setErroResolver(res.error)
                      return
                    }
                    setErroResolver(null)
                    setErro(null)
                    await casar(xmlItens, pedido.fornecedorId, true)
                  } catch (err) {
                    setErroResolver(err instanceof Error ? err.message : 'Falha inesperada ao gravar o SKU.')
                  }
                })
              }}
              onFechar={() => setResolvendo(null)}
            />
          ) : null}
          <label className="block text-sm text-gray-300">
            Número
            <input value={numeroNf} onChange={(e) => setNumeroNf(e.target.value)} className={field} />
          </label>
          <label className="block text-sm text-gray-300">
            Série
            <input value={serie} onChange={(e) => setSerie(e.target.value)} className={field} />
          </label>
          <label className="block text-sm text-gray-300">
            Chave de acesso
            <input value={chave} onChange={(e) => setChave(e.target.value)} className={field} />
          </label>
          <label className="block text-sm text-gray-300">
            Emissão
            <input
              type="date"
              value={emissao}
              onChange={(e) => setEmissao(e.target.value)}
              className={field}
            />
          </label>
          <label className="block text-sm text-gray-300">
            Frete
            <input
              inputMode="numeric"
              value={frete}
              onChange={(e) => setFrete(maskPreco(e.target.value))}
              className={field}
            />
          </label>
          <label className="block text-sm text-gray-300">
            Vencimento
            <input
              type="date"
              value={vencimento}
              onChange={(e) => setVencimento(e.target.value)}
              className={field}
            />
          </label>
          <label className="block text-sm text-gray-300 sm:col-span-2">
            Observação
            <textarea
              rows={2}
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              className={field}
            />
          </label>
        </div>
      ) : null}

      {passo === 'itens' ? (
        <div className="overflow-hidden rounded-xl border border-[#ffffff08]" role="tabpanel">
          {itens.map((item, index) => (
            <div
              key={item.id}
              className="grid items-center gap-x-2 border-t border-[#ffffff08] px-3 py-1 first:border-t-0 sm:grid-cols-12"
            >
              <p className="truncate text-sm text-white sm:col-span-5" title={item.descricao}>
                {item.descricao}
              </p>
              <input
                aria-label="Quantidade"
                value={item.quantidade}
                onChange={(e) => {
                  const next = [...itens]
                  next[index] = { ...item, quantidade: e.target.value }
                  setItens(next)
                }}
                className="h-8 rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-2 text-sm text-white sm:col-span-2"
              />
              <input
                readOnly
                value={item.unidade}
                className="h-8 rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-2 text-sm text-gray-300 sm:col-span-1"
              />
              <input
                aria-label="Preço unitário"
                inputMode="numeric"
                value={item.preco}
                onChange={(e) => {
                  const next = [...itens]
                  next[index] = { ...item, preco: maskPreco(e.target.value) }
                  setItens(next)
                }}
                className="h-8 rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-2 text-right text-sm text-white sm:col-span-2"
              />
              <p className="text-right text-sm font-semibold text-white sm:col-span-2">
                {money((numero(item.quantidade) || 0) * (numero(item.preco) || 0))}
              </p>
              {item.precoPedido &&
              Math.abs((numero(item.preco) || 0) - (numero(item.precoPedido) || 0)) > 0.005 ? (
                <p className="text-xs text-amber-300 sm:col-span-12">
                  Preço diferente do pedido ({formatPreco(item.precoPedido)}). Se passar do percentual da
                  configuração, a nota fica suspensa e o recebimento não entra.
                </p>
              ) : null}
              <input
                aria-label="CFOP"
                placeholder="CFOP"
                value={item.cfop || ''}
                onChange={(e) => {
                  const next = [...itens]
                  next[index] = { ...item, cfop: e.target.value }
                  setItens(next)
                }}
                className="h-8 rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-2 text-sm text-white sm:col-span-2"
              />
              <input
                aria-label="Centro de custo"
                placeholder="Centro de custo"
                value={item.centroCusto || ''}
                onChange={(e) => {
                  const next = [...itens]
                  next[index] = { ...item, centroCusto: e.target.value }
                  setItens(next)
                }}
                className="h-8 rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-2 text-sm text-white sm:col-span-4"
              />
              <input
                aria-label="Número de série"
                placeholder="Série do XML"
                value={item.nSerie || ''}
                onChange={(e) => {
                  const next = [...itens]
                  next[index] = { ...item, nSerie: e.target.value }
                  setItens(next)
                }}
                className="h-8 rounded-lg border border-[#ffffff14] bg-[#0A0A0A] px-2 text-sm text-white sm:col-span-6"
              />
            </div>
          ))}
        </div>
      ) : null}

      {passo === 'revisao' ? (
        <div className="space-y-3 text-sm" role="tabpanel">
          <p className="text-white">
            NF {numeroNf}/{serie} · {pedido?.fornecedorNome} · {money(valor)}
            {numero(frete) > 0 ? ` · frete ${money(numero(frete))}` : ''}
          </p>
          <p className="text-xs text-gray-500">
            Material produtivo entra no local padrão da configuração. Serviço e consumo só gravam a
            nota. Se o SKU controla série, cada número vira uma unidade no estoque. Se o valor passar
            do percentual de discrepância, a nota fica suspensa e o recebimento não entra.
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() => salvar(false)}
            className="text-sm text-[#2BAADF]"
          >
            Salvar rascunho
          </button>
        </div>
      ) : null}
    </PedidoWizard>
  )
}
