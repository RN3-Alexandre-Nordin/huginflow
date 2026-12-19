export type CaixaVinculo = {
  id: string | null
  codigo: string | null
  status: string | null
}

export type ParteCaixa = {
  caixaId: string | null
  caixaCodigo: string | null
  caixaStatus: string | null
  quantidade: number
  leituraIds: string[]
}

export type AlocacaoItem =
  | { tipo: 'sem_caixa' }
  | { tipo: 'indisponivel'; motivo: string }
  | { tipo: 'sem_distribuicao'; caixas: CaixaVinculo[]; motivo: string }
  | { tipo: 'por_leitura'; partes: ParteCaixa[]; limitacao: string | null }

export type LeituraAlocacao = {
  id: string
  caixaId: string | null
  caixaCodigo: string | null
  caixaStatus: string | null
  quantidade: number
}

const MOTIVO_SEM_LEITURA =
  'Não há leitura física suficiente para distribuir a quantidade deste item entre as caixas. A quantidade comercial não foi replicada em cada caixa.'

const MOTIVO_LEITURA_INDISPONIVEL =
  'As leituras físicas deste recebimento não puderam ser lidas. A quantidade comercial não foi distribuída entre as caixas.'

export function montarAlocacao(input: {
  caixas: Array<{ id?: string | null; codigo?: string | null }> | null
  quantidadeEvento: number
  leituras: LeituraAlocacao[] | null
  leiturasIndisponiveis: boolean
}): AlocacaoItem {
  const informadas = normalizarCaixas(input.caixas)
  const leituras = input.leituras

  if (input.leiturasIndisponiveis || leituras == null) {
    if (informadas == null) {
      return {
        tipo: 'indisponivel',
        motivo: 'A informação de caixa deste item não está disponível e as leituras físicas não puderam ser lidas.',
      }
    }
    if (informadas.length === 0) return { tipo: 'sem_caixa' }
    return { tipo: 'sem_distribuicao', caixas: informadas, motivo: MOTIVO_LEITURA_INDISPONIVEL }
  }

  if (leituras.length > 0) {
    const partes = agruparLeituras(leituras)
    const soma = partes.reduce((total, parte) => total + parte.quantidade, 0)
    const comercial = Number(input.quantidadeEvento)
    const limitacao =
      Number.isFinite(comercial) && Math.abs(soma - comercial) > 0.0001
        ? `A soma das leituras físicas (${formatarQtd(soma)}) difere da quantidade comercial do item (${formatarQtd(comercial)}). As quantidades por caixa são só as das leituras.`
        : null
    return { tipo: 'por_leitura', partes, limitacao }
  }

  if (informadas == null) {
    return {
      tipo: 'indisponivel',
      motivo: 'Não há vínculo de caixa nem leitura física para este item. Isso é diferente de um recebimento sem caixa.',
    }
  }
  if (informadas.length === 0) return { tipo: 'sem_caixa' }
  return { tipo: 'sem_distribuicao', caixas: informadas, motivo: MOTIVO_SEM_LEITURA }
}

export type ItemConsulta = {
  recebimentoItemId: string
  pedidoItemId: string
  skuCodigo: string | null
  descricao: string | null
  unidade: string | null
  quantidadeEvento: number | string
  destinos: unknown[]
  alocacao: AlocacaoItem
}

export type EventoConsulta = {
  recebimentoId: string
  efetivadoEm: string
  usuarioNome: string | null
  itens: ItemConsulta[]
}

export type LinhaConsulta = {
  chave: string
  recebimentoId: string
  recebimentoItemId: string
  pedidoItemId: string
  caixaId: string | null
  leituraIds: string[]
  skuCodigo: string | null
  descricao: string | null
  unidade: string | null
  quantidade: number | string | null
  quantidadeNaoAtribuida: boolean
  destinos: unknown[]
  efetivadoEm: string
  usuarioNome: string | null
  aviso: string | null
}

export type GrupoConsulta = {
  chave: string
  titulo: string
  situacao: string | null
  aviso: string | null
  linhas: LinhaConsulta[]
}

export function agruparConsulta(eventos: EventoConsulta[]): GrupoConsulta[] {
  const grupos = new Map<string, GrupoConsulta>()

  function grupo(chave: string, titulo: string, situacao: string | null, aviso: string | null) {
    const atual = grupos.get(chave)
    if (atual) {
      if (!atual.situacao && situacao) atual.situacao = situacao
      if (aviso && atual.aviso !== aviso) atual.aviso = atual.aviso ? `${atual.aviso} ${aviso}` : aviso
      return atual
    }
    const criado: GrupoConsulta = { chave, titulo, situacao, aviso, linhas: [] }
    grupos.set(chave, criado)
    return criado
  }

  for (const evento of eventos) {
    for (const item of evento.itens) {
      const base = {
        recebimentoId: evento.recebimentoId,
        recebimentoItemId: item.recebimentoItemId,
        pedidoItemId: item.pedidoItemId,
        skuCodigo: item.skuCodigo,
        descricao: item.descricao,
        unidade: item.unidade,
        destinos: item.destinos,
        efetivadoEm: evento.efetivadoEm,
        usuarioNome: evento.usuarioNome,
      }
      const alocacao = item.alocacao
      if (alocacao.tipo === 'por_leitura') {
        for (const parte of alocacao.partes) {
          const semCaixa = !parte.caixaId && !parte.caixaCodigo
          const chave = semCaixa ? 'sem-caixa' : `caixa:${parte.caixaId || parte.caixaCodigo}`
          const titulo = semCaixa ? 'Sem caixa' : parte.caixaCodigo || 'Caixa sem código'
          const destino = grupo(chave, titulo, semCaixa ? null : rotuloSituacaoCaixa(parte.caixaStatus), alocacao.limitacao)
          destino.linhas.push({
            ...base,
            chave: `${item.recebimentoItemId}:${chave}`,
            caixaId: parte.caixaId,
            leituraIds: parte.leituraIds,
            quantidade: parte.quantidade,
            quantidadeNaoAtribuida: false,
            aviso: null,
          })
        }
        continue
      }
      if (alocacao.tipo === 'sem_caixa') {
        const destino = grupo('sem-caixa', 'Sem caixa', null, null)
        destino.linhas.push({
          ...base,
          chave: `${item.recebimentoItemId}:sem-caixa`,
          caixaId: null,
          leituraIds: [],
          quantidade: item.quantidadeEvento,
          quantidadeNaoAtribuida: false,
          aviso: null,
        })
        continue
      }
      if (alocacao.tipo === 'indisponivel') {
        const destino = grupo('indisponivel', 'Informação de caixa indisponível', null, alocacao.motivo)
        destino.linhas.push({
          ...base,
          chave: `${item.recebimentoItemId}:indisponivel`,
          caixaId: null,
          leituraIds: [],
          quantidade: item.quantidadeEvento,
          quantidadeNaoAtribuida: true,
          aviso: alocacao.motivo,
        })
        continue
      }
      const destino = grupo('sem-distribuicao', 'Caixas sem quantidade por leitura', null, alocacao.motivo)
      destino.linhas.push({
        ...base,
        chave: `${item.recebimentoItemId}:sem-distribuicao`,
        caixaId: alocacao.caixas.length === 1 ? alocacao.caixas[0]?.id || null : null,
        leituraIds: [],
        quantidade: item.quantidadeEvento,
        quantidadeNaoAtribuida: true,
        aviso: `${alocacao.motivo} Caixas: ${alocacao.caixas.map((caixa) => caixa.codigo || caixa.id || 'sem código').join(', ')}.`,
      })
    }
  }

  const ordem = (chave: string) => (chave.startsWith('caixa:') ? 0 : chave === 'sem-caixa' ? 1 : chave === 'sem-distribuicao' ? 2 : 3)
  return [...grupos.values()].sort((a, b) => ordem(a.chave) - ordem(b.chave) || a.titulo.localeCompare(b.titulo, 'pt-BR'))
}

export function rotuloSituacaoCaixa(status: string | null) {
  if (!status) return null
  if (status === 'aberta') return 'Aberta'
  if (status === 'lida') return 'Lida'
  if (status === 'cancelada') return 'Cancelada'
  return status
}

function normalizarCaixas(
  caixas: Array<{ id?: string | null; codigo?: string | null }> | null,
): CaixaVinculo[] | null {
  if (caixas == null) return null
  return caixas
    .map((caixa) => ({
      id: caixa.id?.trim() || null,
      codigo: caixa.codigo?.trim() || null,
      status: null,
    }))
    .filter((caixa) => caixa.id || caixa.codigo)
}

function agruparLeituras(leituras: LeituraAlocacao[]): ParteCaixa[] {
  const partes = new Map<string, ParteCaixa>()
  for (const leitura of leituras) {
    const chave = leitura.caixaId || leitura.caixaCodigo || 'sem-caixa'
    const atual = partes.get(chave) || {
      caixaId: leitura.caixaId,
      caixaCodigo: leitura.caixaCodigo,
      caixaStatus: leitura.caixaStatus,
      quantidade: 0,
      leituraIds: [],
    }
    atual.quantidade += leitura.quantidade
    atual.leituraIds.push(leitura.id)
    if (!atual.caixaCodigo && leitura.caixaCodigo) atual.caixaCodigo = leitura.caixaCodigo
    if (!atual.caixaStatus && leitura.caixaStatus) atual.caixaStatus = leitura.caixaStatus
    partes.set(chave, atual)
  }
  return [...partes.values()]
}

function formatarQtd(valor: number) {
  return valor.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
}
