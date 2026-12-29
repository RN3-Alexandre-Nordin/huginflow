/** Regras da lista de separação. Não altera requisição nem estoque. */

export type ItemPickingEntrada = {
  ordem: number
  skuCodigo: string
  descricao: string
  unidade: string
  quantidadePendente: number
  statusItem: string
  localCodigo: string | null
  localNome: string | null
  localTemporario: boolean
}

export type LinhaPicking = {
  ordem: number
  skuCodigo: string
  descricao: string
  unidade: string
  quantidade: number
  localizacao: string | null
}

const BLOQUEADOS = new Set(['cancelada', 'rejeitada', 'atendida_total', 'atendida'])
const AVISO = new Set(['rascunho', 'pendente_aprovacao', 'enviada'])

const STATUS_LABEL: Record<string, string> = {
  rascunho: 'Rascunho',
  pendente_aprovacao: 'Aguardando aprovação',
  enviada: 'Aguardando aprovação',
  aprovada: 'Aprovada para atendimento',
  em_separacao: 'Em separação',
  atendida_parcial: 'Parcialmente atendida',
  parcialmente_atendida: 'Parcialmente atendida',
  atendida_total: 'Totalmente atendida',
  atendida: 'Totalmente atendida',
  rejeitada: 'Rejeitada',
  cancelada: 'Cancelada',
}

export function rotuloStatusRequisicao(status: string): string {
  return STATUS_LABEL[status] ?? status
}

export function avaliarImpressaoRequisicao(status: string):
  | { ok: true; avisoNaoAprovada: boolean }
  | { ok: false; mensagem: string } {
  if (status === 'cancelada') {
    return { ok: false, mensagem: 'Requisição cancelada. A lista de separação não está disponível.' }
  }
  if (status === 'rejeitada') {
    return { ok: false, mensagem: 'Requisição rejeitada. A lista de separação não está disponível.' }
  }
  if (status === 'atendida_total' || status === 'atendida') {
    return { ok: false, mensagem: 'Requisição integralmente atendida. Não há materiais pendentes para separação.' }
  }
  if (BLOQUEADOS.has(status)) {
    return { ok: false, mensagem: 'A lista de separação não está disponível para este status.' }
  }
  return { ok: true, avisoNaoAprovada: AVISO.has(status) }
}

export function podeConfirmarInicioSeparacao(status: string): boolean {
  return status === 'aprovada' || status === 'atendida_parcial' || status === 'parcialmente_atendida'
}

export function localizacaoSeparacao(item: Pick<ItemPickingEntrada, 'localCodigo' | 'localNome' | 'localTemporario'>): string | null {
  if (item.localTemporario) return null
  const codigo = item.localCodigo?.trim()
  const nome = item.localNome?.trim()
  if (!codigo && !nome) return null
  if (codigo && nome) return `${codigo} — ${nome}`
  return codigo || nome || null
}

export function montarLinhasPicking(itens: ItemPickingEntrada[]): LinhaPicking[] {
  const pendentes = itens
    .filter((item) => item.statusItem !== 'cancelado' && Number(item.quantidadePendente) > 0)
    .map((item) => ({
      ordem: item.ordem,
      skuCodigo: item.skuCodigo || '—',
      descricao: item.descricao || '—',
      unidade: item.unidade || 'UN',
      quantidade: Number(item.quantidadePendente),
      localizacao: localizacaoSeparacao(item),
    }))

  const todasComLocal = pendentes.length > 0 && pendentes.every((linha) => linha.localizacao)
  if (!todasComLocal) return pendentes

  return [...pendentes].sort((a, b) => {
    const local = (a.localizacao ?? '').localeCompare(b.localizacao ?? '', 'pt-BR')
    if (local !== 0) return local
    return a.ordem - b.ordem
  })
}

export function almoxarifadoDaLista(linhas: LinhaPicking[]): string | null {
  if (linhas.length === 0 || linhas.some((linha) => !linha.localizacao)) return null
  const locais = new Set(linhas.map((linha) => linha.localizacao))
  if (locais.size !== 1) return null
  return [...locais][0] ?? null
}

export function nomeArquivoPicking(numero: string): string {
  const limpo = numero
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
  return `requisicao-${limpo || 'sem-numero'}.pdf`
}

export function formatarQuantidade(valor: number): string {
  if (!Number.isFinite(valor)) return '—'
  return valor.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
}

export function fitBox(srcW: number, srcH: number, maxW: number, maxH: number) {
  if (srcW <= 0 || srcH <= 0) return { width: 0, height: 0 }
  const scale = Math.min(maxW / srcW, maxH / srcH)
  return { width: srcW * scale, height: srcH * scale }
}
