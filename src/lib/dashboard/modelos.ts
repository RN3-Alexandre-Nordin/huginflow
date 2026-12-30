import {
  formatoPermitidoNoComponente,
  obterComponenteCatalogoDashboard,
} from './catalog.ts'
import {
  avaliarDisponibilidadeBibliotecaKpi,
  contextoAcessoDashboard,
  modeloPadraoSuprimentos,
  podeConfigurarDashboards,
  validarComponentesDashboard,
  type DashComponenteConfig,
  type DashPerfilSessao,
} from './configuracao.ts'
import type {
  DashboardDisponibilidadeBiblioteca,
  DashboardFormato,
} from './types.ts'

export const DASH_MODELOS_VERSAO = 1

export const DASH_MODELO_CODIGOS = [
  'EST-OPE',
  'EST-GER',
  'COM-OPE',
  'COM-GER',
  'CRM-OPE',
  'CRM-GER',
  'OMN-OPE',
  'OMN-GER',
  'SUP-INT',
] as const

export type DashModeloCodigo = (typeof DASH_MODELO_CODIGOS)[number]

export type DashModeloComponente = {
  codigo: string
  formato: DashboardFormato
  ordem: number
  largura: number
}

export type DashModeloDashboard = {
  codigo: DashModeloCodigo
  versao: number
  nome: string
  modulo: string
  finalidade: string
  descricao: string
  componentes: readonly DashModeloComponente[]
}

export type DashBibliotecaModeloComponente = DashModeloComponente & {
  nome: string
  disponibilidade: DashboardDisponibilidadeBiblioteca
  motivo: string | null
  podeAdicionar: boolean
}

export type DashBibliotecaModelo = {
  codigo: DashModeloCodigo
  versao: number
  nome: string
  modulo: string
  finalidade: string
  descricao: string
  componentes: readonly DashBibliotecaModeloComponente[]
  quantidadeDisponivel: number
  quantidadeExcluida: number
  podeCopiar: boolean
  requerConfirmacaoParcial: boolean
}

export type DashPedidoCopiaModeloOk = {
  ok: true
  codigo: DashModeloCodigo
  confirmarParcial: boolean
}

export type DashCopiaModeloOk = {
  ok: true
  payload: {
    nome: string
    descricao: string | null
    ativo: false
    componentes: DashComponenteConfig[]
    familias_modo: 'todas'
    familia_ids: []
  }
  excluidos: readonly { codigo: string; nome: string; motivo: string | null }[]
}

export type DashModeloErro = {
  ok: false
  error: string
}

const FORMATO_POR_LETRA: Record<string, DashboardFormato> = {
  C: 'card',
  T: 'tabela',
  B: 'barras',
  L: 'linhas',
  R: 'rosca',
}

const CAMPOS_PEDIDO_COPIA = ['codigo', 'confirmarParcial'] as const

const MODULO_ROTULO: Record<string, string> = {
  estoque: 'Estoque',
  compras: 'Compras',
  crm: 'CRM',
  omni: 'Omnichannel',
  suprimentos: 'Suprimentos',
}

const FORMATO_ROTULO: Record<DashboardFormato, string> = {
  card: 'Card',
  tabela: 'Tabela',
  barras: 'Barras',
  linhas: 'Linhas',
  rosca: 'Rosca',
}

function congelarModelo(modelo: DashModeloDashboard): DashModeloDashboard {
  return Object.freeze({
    ...modelo,
    componentes: Object.freeze(modelo.componentes.map((item) => Object.freeze({ ...item }))),
  })
}

function componenteModelo(
  codigo: string,
  letra: keyof typeof FORMATO_POR_LETRA,
  ordem: number,
): DashModeloComponente {
  const formato = FORMATO_POR_LETRA[letra]
  const catalogo = obterComponenteCatalogoDashboard(codigo)
  if (!catalogo) {
    throw new Error(`Modelo de dashboard com componente desconhecido: ${codigo}`)
  }
  if (!formatoPermitidoNoComponente(catalogo, formato)) {
    throw new Error(`Formato ${formato} incompatível com ${codigo}`)
  }
  return {
    codigo: catalogo.codigo,
    formato,
    ordem,
    largura: catalogo.larguraPadrao,
  }
}

function componentesDe(
  itens: readonly (readonly [string, keyof typeof FORMATO_POR_LETRA])[],
): DashModeloComponente[] {
  return itens.map(([codigo, letra], index) => componenteModelo(codigo, letra, index + 1))
}

function componentesSuprimentosIntegrado(): DashModeloComponente[] {
  return modeloPadraoSuprimentos().map((item) => ({
    codigo: item.codigo,
    formato: item.formato,
    ordem: item.ordem,
    largura: item.largura,
  }))
}

/**
 * Modelos globais, estáticos, versionados e imutáveis.
 * Não são persistidos no banco; a cópia gera um dashboard independente da empresa.
 */
export const DASH_MODELOS_DASHBOARD: readonly DashModeloDashboard[] = Object.freeze([
  congelarModelo({
    codigo: 'EST-OPE',
    versao: DASH_MODELOS_VERSAO,
    nome: 'Estoque Operacional',
    modulo: 'estoque',
    finalidade: 'Operacional',
    descricao: 'Acompanhamento operacional de requisições, estoque mínimo, lotes e terceiros.',
    componentes: componentesDe([
      ['EST-01', 'C'],
      ['EST-02', 'C'],
      ['EST-03', 'C'],
      ['EST-04', 'C'],
      ['EST-05', 'C'],
      ['EST-14', 'T'],
      ['EST-10', 'T'],
    ]),
  }),
  congelarModelo({
    codigo: 'EST-GER',
    versao: DASH_MODELOS_VERSAO,
    nome: 'Estoque Gerencial',
    modulo: 'estoque',
    finalidade: 'Gerencial',
    descricao: 'Visão gerencial de valor, cobertura, consumo, ajustes e fill rate.',
    componentes: componentesDe([
      ['EST-06', 'C'],
      ['EST-05', 'C'],
      ['EST-10', 'C'],
      ['EST-13', 'C'],
      ['EST-11', 'C'],
      ['EST-12', 'C'],
      ['EST-07', 'T'],
      ['EST-08', 'T'],
      ['EST-09', 'T'],
      ['EST-15', 'T'],
    ]),
  }),
  congelarModelo({
    codigo: 'COM-OPE',
    versao: DASH_MODELOS_VERSAO,
    nome: 'Compras Operacional',
    modulo: 'compras',
    finalidade: 'Operacional',
    descricao: 'Acompanhamento operacional de pedidos, entregas, recebimento e divergências.',
    componentes: componentesDe([
      ['COM-01', 'C'],
      ['COM-02', 'C'],
      ['COM-03', 'C'],
      ['COM-04', 'T'],
      ['COM-14', 'T'],
      ['COM-16', 'T'],
      ['COM-07', 'T'],
      ['COM-10', 'T'],
    ]),
  }),
  congelarModelo({
    codigo: 'COM-GER',
    versao: DASH_MODELOS_VERSAO,
    nome: 'Compras Gerencial',
    modulo: 'compras',
    finalidade: 'Gerencial',
    descricao: 'Visão gerencial de pedidos, pré-títulos, aprovações, preços e custo.',
    componentes: componentesDe([
      ['COM-01', 'C'],
      ['COM-02', 'C'],
      ['COM-03', 'C'],
      ['COM-12', 'C'],
      ['COM-05', 'T'],
      ['COM-06', 'T'],
      ['COM-09', 'T'],
      ['COM-11', 'T'],
    ]),
  }),
  congelarModelo({
    codigo: 'CRM-OPE',
    versao: DASH_MODELOS_VERSAO,
    nome: 'CRM Operacional',
    modulo: 'crm',
    finalidade: 'Operacional',
    descricao: 'Acompanhamento operacional de cards, atrasos, gargalos e produtividade.',
    componentes: componentesDe([
      ['WF-01', 'C'],
      ['WF-02', 'T'],
      ['WF-04', 'C'],
      ['WF-10', 'T'],
      ['WF-08', 'B'],
      ['WF-11', 'T'],
    ]),
  }),
  congelarModelo({
    codigo: 'CRM-GER',
    versao: DASH_MODELOS_VERSAO,
    nome: 'CRM Gerencial',
    modulo: 'crm',
    finalidade: 'Gerencial',
    descricao: 'Visão gerencial de carteira, conversão, ciclo, forecast e produtividade.',
    componentes: componentesDe([
      ['WF-03', 'C'],
      ['WF-05', 'C'],
      ['WF-06', 'C'],
      ['WF-09', 'C'],
      ['WF-01', 'R'],
      ['WF-04', 'B'],
      ['WF-07', 'T'],
      ['WF-10', 'B'],
      ['WF-11', 'T'],
    ]),
  }),
  congelarModelo({
    codigo: 'OMN-OPE',
    versao: DASH_MODELOS_VERSAO,
    nome: 'Omnichannel Operacional',
    modulo: 'omni',
    finalidade: 'Operacional',
    descricao: 'Acompanhamento operacional da fila, atendimento e tráfego por hora.',
    componentes: componentesDe([
      ['OMN-02', 'C'],
      ['OMN-03', 'C'],
      ['OMN-04', 'C'],
      ['OMN-07', 'C'],
      ['OMN-01', 'T'],
      ['OMN-10', 'B'],
    ]),
  }),
  congelarModelo({
    codigo: 'OMN-GER',
    versao: DASH_MODELOS_VERSAO,
    nome: 'Omnichannel Gerencial',
    modulo: 'omni',
    finalidade: 'Gerencial',
    descricao: 'Visão gerencial de volume, SLA, tráfego e conversas por canal.',
    componentes: componentesDe([
      ['OMN-01', 'C'],
      ['OMN-02', 'C'],
      ['OMN-04', 'C'],
      ['OMN-08', 'C'],
      ['OMN-05', 'L'],
      ['OMN-06', 'L'],
      ['OMN-07', 'L'],
      ['OMN-10', 'B'],
      ['OMN-11', 'R'],
    ]),
  }),
  congelarModelo({
    codigo: 'SUP-INT',
    versao: DASH_MODELOS_VERSAO,
    nome: 'Suprimentos Integrado',
    modulo: 'suprimentos',
    finalidade: 'Integrado',
    descricao: 'Cópia do modelo padrão de Suprimentos, com estoque e compras.',
    componentes: componentesSuprimentosIntegrado(),
  }),
])

const MODELO_POR_CODIGO = new Map(DASH_MODELOS_DASHBOARD.map((item) => [item.codigo, item]))

function texto(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function objeto(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function clonarComponentes(
  componentes: readonly DashModeloComponente[],
): DashComponenteConfig[] {
  return componentes.map((item) => ({
    codigo: item.codigo,
    formato: item.formato,
    ordem: item.ordem,
    largura: item.largura,
  }))
}

export function rotuloModuloModeloDashboard(modulo: string): string {
  return MODULO_ROTULO[modulo] ?? modulo
}

export function rotuloFormatoModeloDashboard(formato: string): string {
  return FORMATO_ROTULO[formato as DashboardFormato] ?? formato
}

export function listarModelosDashboard(): readonly DashModeloDashboard[] {
  return DASH_MODELOS_DASHBOARD
}

export function obterModeloDashboard(codigo: unknown): DashModeloDashboard | null {
  const chave = texto(codigo)
  if (!chave) return null
  return MODELO_POR_CODIGO.get(chave as DashModeloCodigo) ?? null
}

export function validarCatalogoModelosDashboard(): string[] {
  const erros: string[] = []
  const vistos = new Set<string>()

  if (DASH_MODELOS_DASHBOARD.length !== DASH_MODELO_CODIGOS.length) {
    erros.push('A biblioteca deve conter os nove modelos autorizados.')
  }

  for (const modelo of DASH_MODELOS_DASHBOARD) {
    if (vistos.has(modelo.codigo)) {
      erros.push(`Código de modelo duplicado: ${modelo.codigo}`)
    }
    vistos.add(modelo.codigo)

    if (!DASH_MODELO_CODIGOS.includes(modelo.codigo)) {
      erros.push(`Código de modelo fora da biblioteca: ${modelo.codigo}`)
    }
    if (modelo.versao !== DASH_MODELOS_VERSAO) {
      erros.push(`${modelo.codigo}: versão divergente da biblioteca.`)
    }
    if (!modelo.nome || !modelo.modulo || !modelo.finalidade) {
      erros.push(`${modelo.codigo}: nome, módulo e finalidade são obrigatórios.`)
    }
    if (modelo.componentes.length === 0) {
      erros.push(`${modelo.codigo}: modelo sem componentes.`)
    }

    const codigos = new Set<string>()
    modelo.componentes.forEach((item, index) => {
      if (codigos.has(item.codigo)) {
        erros.push(`${modelo.codigo}: componente repetido ${item.codigo}.`)
      }
      codigos.add(item.codigo)
      if (item.ordem !== index + 1) {
        erros.push(`${modelo.codigo}: ordem inválida em ${item.codigo}.`)
      }
      if (item.largura < 1 || item.largura > 12) {
        erros.push(`${modelo.codigo}: largura fora da grade de 12 colunas em ${item.codigo}.`)
      }
      const catalogo = obterComponenteCatalogoDashboard(item.codigo)
      if (!catalogo) {
        erros.push(`${modelo.codigo}: componente inexistente ${item.codigo}.`)
        return
      }
      if (!formatoPermitidoNoComponente(catalogo, item.formato)) {
        erros.push(`${modelo.codigo}: formato incompatível em ${item.codigo}.`)
      }
    })
  }

  for (const codigo of DASH_MODELO_CODIGOS) {
    if (!vistos.has(codigo)) erros.push(`Modelo obrigatório ausente: ${codigo}`)
  }

  const suprimentos = obterModeloDashboard('SUP-INT')
  const padrao = modeloPadraoSuprimentos()
  if (
    !suprimentos ||
    suprimentos.componentes.length !== padrao.length ||
    suprimentos.componentes.some(
      (item, index) =>
        item.codigo !== padrao[index]?.codigo ||
        item.formato !== padrao[index]?.formato ||
        item.largura !== padrao[index]?.largura,
    )
  ) {
    erros.push('SUP-INT deve preservar os nove componentes do modelo de Suprimentos.')
  }

  return erros
}

function avaliarComponentesModelo(
  modelo: DashModeloDashboard,
  perfil: DashPerfilSessao,
): DashBibliotecaModeloComponente[] {
  const contexto = contextoAcessoDashboard(perfil)
  return modelo.componentes.map((item) => {
    const catalogo = obterComponenteCatalogoDashboard(item.codigo)
    if (!catalogo || !contexto) {
      return {
        ...item,
        nome: catalogo?.nome ?? item.codigo,
        disponibilidade: 'sem_permissao',
        motivo: 'Sem permissão para incluir este KPI.',
        podeAdicionar: false,
      }
    }
    const avaliacao = avaliarDisponibilidadeBibliotecaKpi(catalogo, contexto)
    return {
      ...item,
      nome: catalogo.nome,
      disponibilidade: avaliacao.disponibilidade,
      motivo: avaliacao.motivo,
      podeAdicionar: avaliacao.podeAdicionar,
    }
  })
}

/**
 * Biblioteca da Administração: metadados estáticos e disponibilidade M02.
 * Não consulta indicadores.
 */
export function listarBibliotecaModelosDashboard(
  perfil: DashPerfilSessao | null | undefined,
): DashBibliotecaModelo[] {
  if (!podeConfigurarDashboards(perfil) || !perfil) return []
  return DASH_MODELOS_DASHBOARD.map((modelo) => {
    const componentes = avaliarComponentesModelo(modelo, perfil)
    const quantidadeDisponivel = componentes.filter((item) => item.podeAdicionar).length
    const quantidadeExcluida = componentes.length - quantidadeDisponivel
    return {
      codigo: modelo.codigo,
      versao: modelo.versao,
      nome: modelo.nome,
      modulo: modelo.modulo,
      finalidade: modelo.finalidade,
      descricao: modelo.descricao,
      componentes,
      quantidadeDisponivel,
      quantidadeExcluida,
      podeCopiar: quantidadeDisponivel > 0,
      requerConfirmacaoParcial: quantidadeDisponivel > 0 && quantidadeExcluida > 0,
    }
  })
}

export function validarPedidoCopiaModelo(
  payload: unknown,
  perfil: DashPerfilSessao | null | undefined,
): DashPedidoCopiaModeloOk | DashModeloErro {
  if (!podeConfigurarDashboards(perfil)) {
    return { ok: false, error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  const registro = objeto(payload)
  if (!registro) {
    return { ok: false, error: 'Pedido de cópia de modelo inválido.' }
  }

  const permitidas = new Set<string>(CAMPOS_PEDIDO_COPIA)
  if (Object.keys(registro).some((chave) => !permitidas.has(chave))) {
    return {
      ok: false,
      error: 'A cópia do modelo aceita somente o código e a confirmação de cópia parcial.',
    }
  }

  const modelo = obterModeloDashboard(registro.codigo)
  if (!modelo) {
    return { ok: false, error: 'Modelo de dashboard desconhecido.' }
  }

  if ('confirmarParcial' in registro && typeof registro.confirmarParcial !== 'boolean') {
    return { ok: false, error: 'Confirmação de cópia parcial inválida.' }
  }

  return {
    ok: true,
    codigo: modelo.codigo,
    confirmarParcial: registro.confirmarParcial === true,
  }
}

export function prepararCopiaModeloDashboard(
  codigo: unknown,
  perfil: DashPerfilSessao | null | undefined,
  opcoes?: { confirmarParcial?: boolean },
): DashCopiaModeloOk | DashModeloErro {
  if (!podeConfigurarDashboards(perfil) || !perfil) {
    return { ok: false, error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  const modelo = obterModeloDashboard(codigo)
  if (!modelo) {
    return { ok: false, error: 'Modelo de dashboard desconhecido.' }
  }

  const avaliados = avaliarComponentesModelo(modelo, perfil)
  const disponiveis = avaliados.filter((item) => item.podeAdicionar)
  const excluidos = avaliados
    .filter((item) => !item.podeAdicionar)
    .map((item) => ({
      codigo: item.codigo,
      nome: item.nome,
      motivo: item.motivo,
    }))

  if (disponiveis.length === 0) {
    return { ok: false, error: 'Nenhum KPI deste modelo está autorizado para esta empresa.' }
  }

  if (excluidos.length > 0 && opcoes?.confirmarParcial !== true) {
    const lista = excluidos.map((item) => item.codigo).join(', ')
    return {
      ok: false,
      error: `Há KPIs indisponíveis neste modelo. Confirme a cópia apenas dos disponíveis: ${lista}.`,
    }
  }

  const componentes = clonarComponentes(disponiveis).map((item, index) => ({
    ...item,
    ordem: index + 1,
  }))
  const validado = validarComponentesDashboard(componentes, perfil)
  if (!validado.ok) return validado

  return {
    ok: true,
    payload: {
      nome: modelo.nome,
      descricao: modelo.descricao,
      ativo: false,
      componentes: validado.componentes,
      familias_modo: 'todas',
      familia_ids: [],
    },
    excluidos,
  }
}
