export type DestinoRecebimento = {
  nome?: string | null
  temporario?: boolean | null
  codigo_temporario?: string | null
  /** true: houve entrada; false: sem entrada; null ou ausente: a view não informou. */
  movimentou?: boolean | null
  quantidade_movimentada?: number | string | null
  unidade_estoque?: string | null
}

export function textoQuantidadeMovimentada(destino: DestinoRecebimento) {
  if (destino.movimentou !== true) return null
  if (destino.quantidade_movimentada == null || destino.quantidade_movimentada === '') {
    return 'quantidade movimentada indisponível'
  }
  const unidade = destino.unidade_estoque?.trim()
  return unidade ? `${destino.quantidade_movimentada} ${unidade}` : String(destino.quantidade_movimentada)
}

export function rotuloDestinoHistorico(destino: DestinoRecebimento) {
  const temporario = Boolean(destino.temporario || destino.codigo_temporario)
  const quantidade = textoQuantidadeMovimentada(destino)
  if (!temporario) {
    const nome = destino.nome?.trim() || 'Local não identificado'
    return quantidade ? `${nome} · ${quantidade}` : nome
  }
  const codigo = destino.codigo_temporario?.trim() || ''
  const nome = destino.nome?.trim() || ''
  const base = codigo && nome && nome !== codigo ? `${codigo} · ${nome}` : codigo || nome || 'Destino temporário'
  if (destino.movimentou === true) {
    return quantidade ? `${base} (temporário, ${quantidade})` : `${base} (temporário)`
  }
  if (destino.movimentou === false) {
    if (codigo) return `${codigo} (temporário, sem entrada de estoque)`
    return 'Destino temporário, sem entrada de estoque'
  }
  return `${base} (temporário, informação de movimento indisponível)`
}

export function rotuloDestinoLeitura(leitura: {
  codigoTemporario?: string | null
  localNome?: string | null
  localIndisponivel?: boolean
  movimentoSituacao?: 'ausente' | 'indisponivel' | 'disponivel' | string
}) {
  const codigo = leitura.codigoTemporario?.trim() || ''
  if (codigo) {
    const nome = leitura.localNome?.trim() || ''
    const base = nome ? `${codigo} · ${nome}` : codigo
    if (leitura.movimentoSituacao === 'ausente') {
      return `${codigo} (temporário, sem entrada de estoque)`
    }
    return `${base} (temporário)`
  }
  if (leitura.localIndisponivel) return 'Local vinculado — detalhes indisponíveis'
  return leitura.localNome?.trim() || 'Sem local de destino'
}
