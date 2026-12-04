import { ADAPTER_METAS, isAdapterCodigo } from './adapters/types'
import { ADDON_ADAPTER_ATC, type PlanilhaAdapterCodigo } from './types'

export const REQ_PLANILHA_ADAPTER_PADRAO: PlanilhaAdapterCodigo = 'hugin_padrao'

/** Campos gravados por saveEstoqueConfig. A preferência entra junto; os demais permanecem. */
export const EST_CONFIG_UPSERT_KEYS = [
  'empresa_id',
  'nfe_xml_diretorio',
  'nfe_xml_local_padrao_id',
  'req_saldo_insuficiente_modo',
  'req_planilha_auto_atender',
  'req_planilha_adapter',
  'req_aprovacao_ativa',
  'req_aprovador_usuario_id',
  'req_aprovacao_valor_minimo',
  'aprovacao_via_workflow',
  'aprovacao_funil_id',
  'aprovacao_estagio_id',
  'fefo_sugerido',
  'bloquear_lotes_vencidos',
  'updated_at',
  'updated_by',
] as const

export function adapterPermitidoParaEmpresa(
  codigo: string,
  addons: Record<string, boolean>
): codigo is PlanilhaAdapterCodigo {
  if (!isAdapterCodigo(codigo)) return false
  const meta = ADAPTER_METAS.find((a) => a.codigo === codigo)
  if (!meta?.addonCodigo) return true
  return addons[meta.addonCodigo] === true
}

/**
 * Preferência da empresa na abertura da importação.
 * Ausente, inválida ou sem addon cai em hugin_padrao — nunca no primeiro item da lista.
 */
export function resolverAdapterPadraoImportacao(
  configurado: string | null | undefined,
  addons: Record<string, boolean>
): PlanilhaAdapterCodigo {
  if (configurado && adapterPermitidoParaEmpresa(configurado, addons)) {
    return configurado
  }
  return REQ_PLANILHA_ADAPTER_PADRAO
}

export function validarReqPlanilhaAdapter(
  codigo: string,
  addons: Record<string, boolean>
): { ok: true; codigo: PlanilhaAdapterCodigo } | { ok: false; error: string } {
  const bruto = (codigo || '').trim() || REQ_PLANILHA_ADAPTER_PADRAO
  if (!isAdapterCodigo(bruto)) {
    return { ok: false, error: 'Formato de planilha inválido.' }
  }
  if (bruto === 'cliente_atc_legado' && addons[ADDON_ADAPTER_ATC] !== true) {
    return { ok: false, error: 'A empresa não possui o adaptador Atlas habilitado.' }
  }
  if (!adapterPermitidoParaEmpresa(bruto, addons)) {
    return { ok: false, error: 'Formato de planilha indisponível para esta empresa.' }
  }
  return { ok: true, codigo: bruto }
}

/** Pré-visualização e efetivação usam a mesma regra. */
export function rejeitarAdapterIndisponivel(
  codigo: string,
  addons: Record<string, boolean>
): string | null {
  const r = validarReqPlanilhaAdapter(codigo, addons)
  return r.ok ? null : r.error
}
