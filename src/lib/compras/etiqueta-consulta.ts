export const STATUS_ETIQUETA: Record<string, string> = {
  disponivel: 'Aguardando impressão.',
  reservado: 'Aguardando impressão.',
  em_execucao: 'Enviando etiqueta.',
  enviado: 'Etiqueta enviada à impressora.',
  falha_segura: 'Falha de impressão.',
  indeterminado: 'Resultado indeterminado.',
}

export const MOTIVO_ETIQUETA: Record<string, string> = {
  sessao_indisponivel: 'Não há sessão operacional ativa nesta estação.',
  identidade_nao_confirmada: 'A identidade física da impressora ainda não foi confirmada.',
  lease_invalido: 'O vínculo da sessão com o agente expirou.',
  troca_aberta: 'Há uma troca de impressora pendente nesta estação.',
  estacao_inativa: 'A estação operacional não está ativa.',
  impressora_bloqueada: 'A impressora está bloqueada para envio.',
  impressora_nao_autorizada: 'A impressora não está autorizada nesta estação.',
  leitura_inexistente: 'A leitura física não foi encontrada nesta empresa.',
  leitura_sem_vinculo: 'A leitura não tem vínculo válido com o recebimento, a caixa e o item.',
  recebimento_divergente: 'O recebimento não pertence a este pedido.',
  item_divergente: 'O item do recebimento não corresponde à leitura.',
  caixa_divergente: 'A caixa não pertence a este pedido.',
  caixa_cancelada: 'A caixa está cancelada. A etiqueta não pode ser emitida.',
  quantidade_nao_aceita: 'Não há quantidade aceita nesta leitura.',
  divergencia_quantidade: 'A quantidade física da etiqueta difere da quantidade aceita. A emissão foi bloqueada.',
  dados_insuficientes: 'Os dados desta leitura não são suficientes para o modelo de etiqueta homologado.',
  emissao_pendente: 'Já existe uma emissão pendente desta etiqueta.',
  emissao_em_andamento: 'Esta etiqueta está sendo enviada. Aguarde o resultado antes de solicitar outra.',
  operador_invalido: 'O operador não pertence a esta empresa.',
  empresa_inativa: 'A empresa não está ativa.',
  solicitacao_invalida: 'A solicitação de emissão é inválida.',
  recebimento_revertido:
    'Este recebimento foi revertido. A etiqueta não pode ser emitida. Inutilize a etiqueta física se ela já tiver sido impressa.',
}

export function mensagemEtiqueta(codigo: string | null | undefined) {
  if (!codigo) return 'Não foi possível emitir a etiqueta.'
  return MOTIVO_ETIQUETA[codigo] || STATUS_ETIQUETA[codigo] || 'Não foi possível emitir a etiqueta.'
}

export function codigoErroRpc(mensagem: string) {
  const conhecido = Object.keys(MOTIVO_ETIQUETA).find((codigo) => mensagem.includes(codigo))
  return conhecido || 'erro'
}
