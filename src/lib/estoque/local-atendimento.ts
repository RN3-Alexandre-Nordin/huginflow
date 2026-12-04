/** Local que pode originar baixa de requisição. Saldo físico em local temporário continua existindo. */
export const MENSAGEM_LOCAL_TEMPORARIO_REQUISICAO =
  'Locais temporários não podem ser utilizados para atendimento de requisições.'

export const MENSAGEM_FALHA_CONSULTA_LOCAL =
  'Não foi possível classificar o local de atendimento. A baixa não foi planejada.'

export type ClassificacaoLocalAtendimento = {
  encontrado: boolean
  ativo: boolean
  temporario: boolean
}

export function localTemporarioParaRequisicao(
  local: { temporario?: boolean | null } | null | undefined,
): boolean {
  return local?.temporario === true
}

/** Existente, ativo, não temporário. Classificação ausente ou incompleta não é elegível. */
export function localElegivelParaAtendimento(
  local: Partial<ClassificacaoLocalAtendimento> | null | undefined,
): boolean {
  return (
    local?.encontrado === true &&
    local.ativo === true &&
    local.temporario === false
  )
}

/** Local da linha. O vínculo do item prevalece sobre o local geral de baixa. */
export function localEfetivoAtendimento(
  localItemId: string | null | undefined,
  localBaixaId: string | null | undefined,
): string {
  return localItemId || localBaixaId || ''
}

/** Saldo considerado no atendimento. Local não elegível não entra e não completa outro local. */
export function saldoElegivelAtendimento(
  saldoNoLocalResolvido: number,
  local: Partial<ClassificacaoLocalAtendimento> | null | undefined,
): number {
  if (!localElegivelParaAtendimento(local)) return 0
  const saldo = Number(saldoNoLocalResolvido)
  if (!Number.isFinite(saldo) || saldo <= 0) return 0
  return saldo
}
