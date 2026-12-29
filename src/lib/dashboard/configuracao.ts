import {
  DASHBOARD_CODIGOS_SUPRIMENTOS,
  addonsNaoContratadosDashboard,
  componenteAcessivelDashboard,
  formatoPermitidoNoComponente,
  listarMetadadosCatalogoDashboard,
  obterComponenteCatalogoDashboard,
  situacaoPermiteExecucao,
} from './catalog.ts'
import { hasPermission } from '../../utils/permissions.ts'
import { lerMetasComponente, type DashMetaLimites } from './metas.ts'
import type {
  DashboardBibliotecaKpi,
  DashboardComponente,
  DashboardContextoAcesso,
  DashboardDisponibilidadeBiblioteca,
  DashboardFormato,
} from './types.ts'

export const DASH_MAX_COMPONENTES = 30
export const DASH_NOME_MAX = 120
export const DASH_DESCRICAO_MAX = 500
export const DASH_LARGURA_MIN = 1
export const DASH_LARGURA_MAX = 12
export const DASH_MAX_FAMILIAS = 50

export const DASH_FAMILIAS_MODOS = ['todas', 'selecionadas'] as const
export type DashFamiliasModo = (typeof DASH_FAMILIAS_MODOS)[number]

export const DASH_MACRO_FILTRO_FAMILIAS_MODULOS = ['estoque', 'compras'] as const
export const DASH_PROVEDORES_COM_FAMILIAS = ['suprimentos', 'estoque', 'compras'] as const

export function moduloUsaMacroFiltroFamilias(modulo: unknown): boolean {
  return modulo === 'estoque' || modulo === 'compras'
}

export function provedorRecebeFamiliasDashboard(provedorId: unknown): boolean {
  return (
    provedorId === 'suprimentos' || provedorId === 'estoque' || provedorId === 'compras'
  )
}

export function componenteRecebeRecorteFamilias(codigo: unknown): boolean {
  const catalogo = obterComponenteCatalogoDashboard(codigo)
  return Boolean(catalogo && moduloUsaMacroFiltroFamilias(catalogo.modulo))
}

export function dashboardExibeFiltroFamilias(
  componentes: readonly { codigo?: unknown }[] | null | undefined,
): boolean {
  if (!Array.isArray(componentes)) return false
  return componentes.some((item) => componenteRecebeRecorteFamilias(item?.codigo))
}

export function modulosPresentesDashboard(
  componentes: readonly { codigo?: unknown }[] | null | undefined,
): string[] {
  if (!Array.isArray(componentes)) return []
  const vistos = new Set<string>()
  const modulos: string[] = []
  for (const item of componentes) {
    const catalogo = obterComponenteCatalogoDashboard(item?.codigo)
    if (!catalogo || vistos.has(catalogo.modulo)) continue
    vistos.add(catalogo.modulo)
    modulos.push(catalogo.modulo)
  }
  return modulos
}

const FAMILIA_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const DASH_CAMPOS_COMPONENTE = ['codigo', 'formato', 'ordem', 'largura'] as const
export const DASH_CAMPOS_COMPONENTE_OPCIONAIS = ['metas'] as const

const CAMPOS_PROIBIDOS = [
  'sql',
  'rpc',
  'url',
  'href',
  'query',
  'formula',
  'provedor',
  'provedorId',
  'provider',
  'rpcName',
] as const

export type DashComponenteConfig = {
  codigo: string
  formato: DashboardFormato
  ordem: number
  largura: number
  metas?: DashMetaLimites
}

export type DashConfiguracaoPersistida = {
  id: string
  empresa_id: string
  nome: string
  descricao: string | null
  ativo: boolean
  componentes: DashComponenteConfig[]
  familias_modo: DashFamiliasModo
  familia_ids: string[]
  created_at: string
  updated_at: string
}

export type DashPerfilSessao = {
  empresa_id?: string | null
  role_global?: string | null
  ativo?: boolean | null
  grupos_acesso?: DashboardContextoAcesso['grupos_acesso']
  addons?: Record<string, boolean> | null
}

export type DashValidacaoOk = {
  ok: true
  nome: string
  descricao: string | null
  ativo: boolean
  componentes: DashComponenteConfig[]
  familias_modo: DashFamiliasModo
  familia_ids: string[]
}

export type DashValidacaoErro = {
  ok: false
  error: string
}

export type DashValidacaoResultado = DashValidacaoOk | DashValidacaoErro

export type DashLeituraOk = {
  ok: true
  configuracao: DashConfiguracaoPersistida
}

export type DashLeituraResultado = DashLeituraOk | DashValidacaoErro

function texto(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function objeto(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function contemCampoProibido(payload: Record<string, unknown>): boolean {
  for (const campo of CAMPOS_PROIBIDOS) {
    if (campo in payload) return true
  }
  return false
}

export function lerEscopoFamiliasDashboard(linha: {
  familias_modo?: unknown
  familia_ids?: unknown
}): { ok: true; familias_modo: DashFamiliasModo; familia_ids: string[] } | DashValidacaoErro {
  const modoBruto = linha.familias_modo
  const modo =
    modoBruto == null || modoBruto === ''
      ? 'todas'
      : typeof modoBruto === 'string'
        ? modoBruto.trim()
        : ''
  if (modo !== 'todas' && modo !== 'selecionadas') {
    return { ok: false, error: 'Modo de famílias do dashboard inválido.' }
  }

  const idsBrutos = linha.familia_ids
  if (idsBrutos == null) {
    if (modo === 'selecionadas') {
      return { ok: false, error: 'Selecione ao menos uma família ativa desta empresa.' }
    }
    return { ok: true, familias_modo: 'todas', familia_ids: [] }
  }
  if (!Array.isArray(idsBrutos)) {
    return { ok: false, error: 'Seleção de famílias inválida.' }
  }

  const vistos = new Set<string>()
  const familiaIds: string[] = []
  for (const item of idsBrutos) {
    const id = texto(item)
    if (!FAMILIA_UUID_RE.test(id)) {
      return { ok: false, error: 'Seleção de famílias inválida.' }
    }
    if (vistos.has(id)) continue
    vistos.add(id)
    familiaIds.push(id)
  }

  if (modo === 'todas') {
    return { ok: true, familias_modo: 'todas', familia_ids: [] }
  }
  if (familiaIds.length === 0) {
    return { ok: false, error: 'Selecione ao menos uma família ativa desta empresa.' }
  }
  if (familiaIds.length > DASH_MAX_FAMILIAS) {
    return { ok: false, error: 'Cada dashboard aceita no máximo 50 famílias.' }
  }
  return { ok: true, familias_modo: 'selecionadas', familia_ids: familiaIds }
}

export function familiasSelecionadasValidas(
  familiaIds: readonly string[],
  familiasAtivasEmpresa: readonly { id: string }[],
): boolean {
  if (familiaIds.length === 0) return false
  const ativas = new Set(familiasAtivasEmpresa.map((item) => item.id))
  return familiaIds.every((id) => ativas.has(id))
}

export function podeConfigurarDashboards(perfil: DashPerfilSessao | null | undefined): boolean {
  if (!perfil) return false
  if (perfil.ativo === false) return false
  if (perfil.role_global !== 'admin') return false
  return Boolean(perfil.empresa_id)
}

export function contextoAcessoDashboard(
  perfil: DashPerfilSessao | null | undefined,
): DashboardContextoAcesso | null {
  if (!podeConfigurarDashboards(perfil) || !perfil) return null
  return {
    role_global: perfil.role_global,
    grupos_acesso: perfil.grupos_acesso ?? null,
    addons: perfil.addons ?? {},
  }
}

/**
 * Nove componentes do modelo padrão de Suprimentos (P05).
 * A biblioteca M03 reutiliza esta composição no modelo estático SUP-INT.
 */
export function modeloPadraoSuprimentos(): DashComponenteConfig[] {
  return listarMetadadosCatalogoDashboard()
    .filter((componente) =>
      (DASHBOARD_CODIGOS_SUPRIMENTOS as readonly string[]).includes(componente.codigo),
    )
    .map((componente, index) => ({
      codigo: componente.codigo,
      formato: componente.formatoPadrao,
      ordem: index + 1,
      largura: componente.larguraPadrao,
    }))
}

export function componentesDisponiveisParaConfiguracao(
  perfil: DashPerfilSessao | null | undefined,
) {
  const contexto = contextoAcessoDashboard(perfil)
  if (!contexto) return []
  return listarMetadadosCatalogoDashboard().filter(
    (componente) =>
      situacaoPermiteExecucao(componente.situacao) &&
      componenteAcessivelDashboard(componente, contexto),
  )
}

const ADDON_ROTULO: Record<string, string> = {
  estoque: 'Estoque',
  compras: 'Compras',
  workflow: 'Workflow',
  omni: 'Omnichannel',
}

const MODULO_ROTULO: Record<string, string> = {
  estoque: 'Estoque',
  compras: 'Compras',
  workflow: 'Workflow',
  omni: 'Omnichannel',
}

export const DASH_BIBLIOTECA_MODULOS = ['estoque', 'compras', 'workflow', 'omni'] as const

function rotuloAddon(codigo: string): string {
  return ADDON_ROTULO[codigo] ?? codigo
}

function juntarRotulos(itens: readonly string[]): string {
  if (itens.length === 0) return ''
  if (itens.length === 1) return itens[0]
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`
}

function kpiPublicoConfiguravel(componente: DashboardComponente): boolean {
  return (
    situacaoPermiteExecucao(componente.situacao) &&
    componente.acesso.rn3Only !== true
  )
}

function motivoPermissaoDashboard(
  componente: DashboardComponente,
  contexto: DashboardContextoAcesso,
): string {
  const faltando = componente.acesso.permissoes
    .filter((permissao) => !hasPermission(contexto, permissao.modulo, permissao.acao))
    .map((permissao) => `${permissao.modulo}:${permissao.acao}`)
  if (faltando.length > 0) {
    return `Sem permissão: ${faltando.join(', ')}.`
  }
  if (componente.acesso.permissoesAlguma.length > 0) {
    const alguma = componente.acesso.permissoesAlguma.some((permissao) =>
      hasPermission(contexto, permissao.modulo, permissao.acao),
    )
    if (!alguma) {
      const opcoes = componente.acesso.permissoesAlguma
        .map((permissao) => `${permissao.modulo}:${permissao.acao}`)
        .join(' ou ')
      return `Sem permissão: requer ${opcoes}.`
    }
  }
  if (componente.acesso.somenteAdminEmpresa && contexto.role_global !== 'admin') {
    return 'Sem permissão: disponível apenas ao administrador da empresa.'
  }
  return 'Sem permissão para incluir este KPI.'
}

export function avaliarDisponibilidadeBibliotecaKpi(
  componente: DashboardComponente,
  contexto: DashboardContextoAcesso | null | undefined,
): {
  disponibilidade: DashboardDisponibilidadeBiblioteca
  motivo: string | null
  addonsNecessarios: readonly string[]
  podeAdicionar: boolean
} {
  const addonsNecessarios = [...componente.acesso.addons]
  if (!contexto || !kpiPublicoConfiguravel(componente)) {
    return {
      disponibilidade: 'sem_permissao',
      motivo: 'Sem permissão para incluir este KPI.',
      addonsNecessarios,
      podeAdicionar: false,
    }
  }

  const faltando = addonsNaoContratadosDashboard(componente, contexto)
  if (faltando.length > 0) {
    const necessarios = juntarRotulos(addonsNecessarios.map(rotuloAddon))
    const ausentes = juntarRotulos(faltando.map(rotuloAddon))
    return {
      disponibilidade: 'addon_nao_contratado',
      motivo:
        faltando.length === addonsNecessarios.length
          ? `Addon não contratado: ${ausentes}.`
          : `Addon não contratado: ${ausentes}. Requer ${necessarios}.`,
      addonsNecessarios,
      podeAdicionar: false,
    }
  }

  if (!componenteAcessivelDashboard(componente, contexto)) {
    return {
      disponibilidade: 'sem_permissao',
      motivo: motivoPermissaoDashboard(componente, contexto),
      addonsNecessarios,
      podeAdicionar: false,
    }
  }

  return {
    disponibilidade: 'disponivel',
    motivo: null,
    addonsNecessarios,
    podeAdicionar: true,
  }
}

function itemBiblioteca(
  componente: DashboardComponente,
  contexto: DashboardContextoAcesso,
): DashboardBibliotecaKpi {
  const avaliacao = avaliarDisponibilidadeBibliotecaKpi(componente, contexto)
  return {
    codigo: componente.codigo,
    nome: componente.nome,
    descricao: componente.descricao,
    modulo: componente.modulo,
    formatoPadrao: componente.formatoPadrao,
    formatosPermitidos: [...componente.formatosPermitidos],
    larguraPadrao: componente.larguraPadrao,
    suporteMetas: componente.suporteMetas,
    disponibilidade: avaliacao.disponibilidade,
    motivo: avaliacao.motivo,
    addonsNecessarios: avaliacao.addonsNecessarios,
    podeAdicionar: avaliacao.podeAdicionar,
  }
}

/**
 * Biblioteca comercial do cadastro: os 52 KPIs públicos ativos, inclusive
 * os de addons não contratados. Usa só metadados estáticos e o contexto já carregado.
 */
export function listarBibliotecaKpisConfiguracao(
  perfil: DashPerfilSessao | null | undefined,
): DashboardBibliotecaKpi[] {
  const contexto = contextoAcessoDashboard(perfil)
  if (!contexto) return []
  return listarMetadadosCatalogoDashboard()
    .filter(kpiPublicoConfiguravel)
    .map((componente) => itemBiblioteca(componente, contexto))
}

export function rotuloModuloBibliotecaDashboard(modulo: string): string {
  return MODULO_ROTULO[modulo] ?? modulo
}

export function filtrarBibliotecaKpisConfiguracao(
  itens: readonly DashboardBibliotecaKpi[],
  filtros: { pesquisa?: string | null; modulo?: string | null },
): DashboardBibliotecaKpi[] {
  const pesquisa = texto(filtros.pesquisa).toLowerCase()
  const modulo = texto(filtros.modulo).toLowerCase()
  return itens.filter((item) => {
    if (modulo && modulo !== 'todos' && item.modulo !== modulo) return false
    if (!pesquisa) return true
    return (
      item.codigo.toLowerCase().includes(pesquisa) ||
      item.nome.toLowerCase().includes(pesquisa) ||
      item.descricao.toLowerCase().includes(pesquisa)
    )
  })
}

function inteiroNoIntervalo(value: unknown, minimo: number, maximo: number): number | null {
  const numero = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(numero) || numero < minimo || numero > maximo) return null
  return numero
}

export function validarComponentesDashboard(
  bruto: unknown,
  perfil: DashPerfilSessao | null | undefined,
  opcoes?: { preservarSemAcessoAtual?: boolean },
): { ok: true; componentes: DashComponenteConfig[] } | DashValidacaoErro {
  if (!Array.isArray(bruto)) {
    return { ok: false, error: 'A lista de componentes é inválida.' }
  }
  if (bruto.length > DASH_MAX_COMPONENTES) {
    return { ok: false, error: 'Cada dashboard aceita no máximo 30 componentes.' }
  }

  const contexto = contextoAcessoDashboard(perfil)
  if (!contexto) {
    return { ok: false, error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  const vistos = new Set<string>()
  const componentes: DashComponenteConfig[] = []
  const preservarSemAcessoAtual = opcoes?.preservarSemAcessoAtual === true

  for (const item of bruto) {
    const registro = objeto(item)
    if (!registro) {
      return { ok: false, error: 'Componente de dashboard inválido.' }
    }
    if (contemCampoProibido(registro)) {
      return { ok: false, error: 'A configuração não pode armazenar SQL, URL, fórmula ou RPC.' }
    }

    const chaves = Object.keys(registro)
    const permitidas = new Set<string>([...DASH_CAMPOS_COMPONENTE, ...DASH_CAMPOS_COMPONENTE_OPCIONAIS])
    if (
      DASH_CAMPOS_COMPONENTE.some((campo) => !(campo in registro)) ||
      chaves.some((chave) => !permitidas.has(chave))
    ) {
      return { ok: false, error: 'Cada componente deve informar somente código, formato, ordem e largura.' }
    }

    const codigo = texto(registro.codigo)
    const catalogo = obterComponenteCatalogoDashboard(codigo)
    if (!catalogo) {
      return { ok: false, error: 'Componente de dashboard desconhecido.' }
    }
    if (!situacaoPermiteExecucao(catalogo.situacao)) {
      return { ok: false, error: 'Componente indisponível para configuração.' }
    }
    if (catalogo.acesso.rn3Only) {
      return { ok: false, error: 'Componente indisponível para esta empresa ou perfil.' }
    }
    if (!preservarSemAcessoAtual && !componenteAcessivelDashboard(catalogo, contexto)) {
      return { ok: false, error: 'Componente indisponível para esta empresa ou perfil.' }
    }
    if (vistos.has(catalogo.codigo)) {
      return { ok: false, error: 'Não é permitido repetir o mesmo componente no dashboard.' }
    }
    if (!formatoPermitidoNoComponente(catalogo, registro.formato)) {
      return { ok: false, error: `Formato incompatível para ${catalogo.codigo}.` }
    }

    const ordem = inteiroNoIntervalo(registro.ordem, 1, DASH_MAX_COMPONENTES)
    const largura = inteiroNoIntervalo(registro.largura, DASH_LARGURA_MIN, DASH_LARGURA_MAX)
    if (ordem == null) {
      return { ok: false, error: 'Ordem do componente inválida.' }
    }
    if (largura == null) {
      return { ok: false, error: 'Largura do componente deve estar entre 1 e 12.' }
    }

    const metas = lerMetasComponente(registro.metas, catalogo.codigo)
    if (!metas.ok) return metas

    vistos.add(catalogo.codigo)
    componentes.push({
      codigo: catalogo.codigo,
      formato: registro.formato as DashboardFormato,
      ordem,
      largura,
      ...(metas.metas ? { metas: metas.metas } : {}),
    })
  }

  componentes.sort((a, b) => a.ordem - b.ordem || a.codigo.localeCompare(b.codigo))
  return {
    ok: true,
    componentes: componentes.map((item, index) => ({ ...item, ordem: index + 1 })),
  }
}

export function validarPayloadDashboard(
  payload: unknown,
  perfil: DashPerfilSessao | null | undefined,
  opcoes?: { preservarSemAcessoAtual?: boolean },
): DashValidacaoResultado {
  if (!podeConfigurarDashboards(perfil)) {
    return { ok: false, error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  const registro = objeto(payload)
  if (!registro) {
    return { ok: false, error: 'Payload de dashboard inválido.' }
  }
  if (contemCampoProibido(registro)) {
    return { ok: false, error: 'A configuração não pode armazenar SQL, URL, fórmula ou RPC.' }
  }
  if ('empresa_id' in registro || 'id' in registro) {
    return { ok: false, error: 'A empresa e o identificador vêm exclusivamente da sessão.' }
  }

  const nome = texto(registro.nome)
  if (!nome) return { ok: false, error: 'Informe o nome do dashboard.' }
  if (nome.length > DASH_NOME_MAX) {
    return { ok: false, error: 'O nome do dashboard deve ter no máximo 120 caracteres.' }
  }

  const descricaoBruta = registro.descricao
  const descricao =
    descricaoBruta == null || descricaoBruta === ''
      ? null
      : typeof descricaoBruta === 'string'
        ? descricaoBruta.trim()
        : null
  if (descricaoBruta != null && descricaoBruta !== '' && typeof descricaoBruta !== 'string') {
    return { ok: false, error: 'Descrição do dashboard inválida.' }
  }
  if (descricao && descricao.length > DASH_DESCRICAO_MAX) {
    return { ok: false, error: 'A descrição deve ter no máximo 500 caracteres.' }
  }

  if (typeof registro.ativo !== 'boolean') {
    return { ok: false, error: 'Informe se o dashboard está ativo.' }
  }

  const componentes = validarComponentesDashboard(registro.componentes, perfil, opcoes)
  if (!componentes.ok) return componentes

  const familias = lerEscopoFamiliasDashboard({
    familias_modo: registro.familias_modo,
    familia_ids: registro.familia_ids,
  })
  if (!familias.ok) return familias

  return {
    ok: true,
    nome,
    descricao: descricao || null,
    ativo: registro.ativo,
    componentes: componentes.componentes,
    familias_modo: familias.familias_modo,
    familia_ids: familias.familia_ids,
  }
}

/**
 * Lê uma linha persistida. Configuração inválida é rejeitada e nunca segue para execução.
 */
export function lerConfiguracaoDashboard(
  linha: unknown,
  perfil: DashPerfilSessao | null | undefined,
): DashLeituraResultado {
  if (!podeConfigurarDashboards(perfil) || !perfil?.empresa_id) {
    return { ok: false, error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  const registro = objeto(linha)
  if (!registro) {
    return { ok: false, error: 'Configuração de dashboard inválida.' }
  }
  if (registro.empresa_id !== perfil.empresa_id) {
    return { ok: false, error: 'Dashboard não encontrado nesta empresa.' }
  }

  const validado = validarPayloadDashboard(
    {
      nome: registro.nome,
      descricao: registro.descricao ?? null,
      ativo: registro.ativo,
      componentes: registro.componentes,
      familias_modo: registro.familias_modo,
      familia_ids: registro.familia_ids,
    },
    perfil,
  )
  if (!validado.ok) return validado

  const id = texto(registro.id)
  if (!id) return { ok: false, error: 'Configuração de dashboard inválida.' }

  return {
    ok: true,
    configuracao: {
      id,
      empresa_id: perfil.empresa_id,
      nome: validado.nome,
      descricao: validado.descricao,
      ativo: validado.ativo,
      componentes: validado.componentes,
      familias_modo: validado.familias_modo,
      familia_ids: validado.familia_ids,
      created_at: typeof registro.created_at === 'string' ? registro.created_at : '',
      updated_at: typeof registro.updated_at === 'string' ? registro.updated_at : '',
    },
  }
}

/**
 * Lê a configuração persistida para edição. Mantém KPIs já gravados mesmo após
 * perda de addon ou permissão. A inclusão continua validada no salvamento.
 */
export function lerConfiguracaoDashboardParaEdicao(
  linha: unknown,
  perfil: DashPerfilSessao | null | undefined,
): DashLeituraResultado {
  if (!podeConfigurarDashboards(perfil) || !perfil?.empresa_id) {
    return { ok: false, error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  const registro = objeto(linha)
  if (!registro) {
    return { ok: false, error: 'Configuração de dashboard inválida.' }
  }
  if (registro.empresa_id !== perfil.empresa_id) {
    return { ok: false, error: 'Dashboard não encontrado nesta empresa.' }
  }

  const validado = validarPayloadDashboard(
    {
      nome: registro.nome,
      descricao: registro.descricao ?? null,
      ativo: registro.ativo,
      componentes: registro.componentes,
      familias_modo: registro.familias_modo,
      familia_ids: registro.familia_ids,
    },
    perfil,
    { preservarSemAcessoAtual: true },
  )
  if (!validado.ok) return validado

  const id = texto(registro.id)
  if (!id) return { ok: false, error: 'Configuração de dashboard inválida.' }

  return {
    ok: true,
    configuracao: {
      id,
      empresa_id: perfil.empresa_id,
      nome: validado.nome,
      descricao: validado.descricao,
      ativo: validado.ativo,
      componentes: validado.componentes,
      familias_modo: validado.familias_modo,
      familia_ids: validado.familia_ids,
      created_at: typeof registro.created_at === 'string' ? registro.created_at : '',
      updated_at: typeof registro.updated_at === 'string' ? registro.updated_at : '',
    },
  }
}
