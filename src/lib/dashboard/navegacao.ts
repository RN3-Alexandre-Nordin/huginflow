import { hasPermission } from '../../utils/permissions.ts'
import {
  obterComponenteCatalogoDashboard,
  obterNavegacaoDashboard,
  resolverDestinoDashboard,
} from './catalog.ts'
import { componenteRecebeRecorteFamilias } from './configuracao.ts'
import type {
  DashboardContextoAcesso,
  DashboardEscopoFamilias,
  DashboardNavegacao,
  DashboardPeriodo,
} from './types.ts'

export type DashboardRecorteNavegacao = {
  familias?: DashboardEscopoFamilias | null
  periodo?: DashboardPeriodo | null
  componenteUsaPeriodo?: boolean
}

function destinoAutorizado(
  navegacao: DashboardNavegacao,
  contexto: DashboardContextoAcesso | null | undefined,
): boolean {
  if (!contexto) return false

  const addons = contexto.addons ?? {}
  for (const addon of navegacao.addons) {
    if (addons[addon] !== true) return false
  }

  if (navegacao.permissoesAlguma.length > 0) {
    const alguma = navegacao.permissoesAlguma.some((permissao) =>
      hasPermission(contexto, permissao.modulo, permissao.acao),
    )
    if (!alguma) return false
  }

  return navegacao.permissoes.every((permissao) =>
    hasPermission(contexto, permissao.modulo, permissao.acao),
  )
}

export function recorteNavegacaoComponente(
  codigo: unknown,
  recorte?: DashboardRecorteNavegacao | null,
): DashboardRecorteNavegacao | null | undefined {
  if (!recorte) return recorte
  if (componenteRecebeRecorteFamilias(codigo)) return recorte
  return {
    ...recorte,
    familias: { modo: 'todas', ids: [] },
  }
}

function recorteCompativel(
  navegacao: DashboardNavegacao,
  recorte: DashboardRecorteNavegacao | null | undefined,
): boolean {
  if (navegacao.tipo === 'registro') return true

  const familiasSelecionadas = recorte?.familias?.modo === 'selecionadas'
  if (familiasSelecionadas && !navegacao.suporteFamilias) return false

  if (recorte?.componenteUsaPeriodo && recorte.periodo && !navegacao.suportePeriodo) {
    return false
  }

  return true
}

function anexarFiltrosSuportados(
  href: string,
  navegacao: DashboardNavegacao,
  recorte: DashboardRecorteNavegacao | null | undefined,
): string {
  const url = new URL(href, 'https://huginflow.local')
  if (navegacao.suportePeriodo && recorte?.periodo) {
    url.searchParams.set('periodo', recorte.periodo)
  }
  if (navegacao.suporteFamilias && recorte?.familias?.modo === 'selecionadas') {
    url.searchParams.set('familias', recorte.familias.ids.join(','))
  }
  return `${url.pathname}${url.search}`
}

export function resolverNavegacaoContextual(params: {
  navegacaoId: unknown
  contexto: DashboardContextoAcesso | null | undefined
  registro?: Record<string, unknown> | null
  recorte?: DashboardRecorteNavegacao | null
}): { href: string } | { error: string } {
  const navegacao = obterNavegacaoDashboard(params.navegacaoId)
  if (!navegacao) return { error: 'Destino de navegação não registrado.' }
  if (!destinoAutorizado(navegacao, params.contexto)) {
    return { error: 'Destino de navegação não autorizado.' }
  }
  if (!recorteCompativel(navegacao, params.recorte)) {
    return { error: 'Destino incompatível com o recorte do dashboard.' }
  }

  const destino = resolverDestinoDashboard(params.navegacaoId, params.registro)
  if ('error' in destino) return destino
  return { href: anexarFiltrosSuportados(destino.href, navegacao, params.recorte) }
}

export function resolverDestinoGeralComponente(params: {
  codigo: unknown
  contexto: DashboardContextoAcesso | null | undefined
  recorte?: DashboardRecorteNavegacao | null
}): string | null {
  const catalogo = obterComponenteCatalogoDashboard(params.codigo)
  if (!catalogo?.destinoGeral) return null
  const destino = resolverNavegacaoContextual({
    navegacaoId: catalogo.destinoGeral,
    contexto: params.contexto,
    recorte: {
      ...recorteNavegacaoComponente(catalogo.codigo, params.recorte),
      componenteUsaPeriodo: catalogo.filtros.includes('periodo'),
    },
  })
  return 'href' in destino ? destino.href : null
}

export function resolverDestinoRegistroComponente(params: {
  codigo: unknown
  contexto: DashboardContextoAcesso | null | undefined
  registro: Record<string, unknown>
  recorte?: DashboardRecorteNavegacao | null
}): string | null {
  const catalogo = obterComponenteCatalogoDashboard(params.codigo)
  if (!catalogo?.destinoRegistro) return null
  const destino = resolverNavegacaoContextual({
    navegacaoId: catalogo.destinoRegistro,
    contexto: params.contexto,
    registro: params.registro,
    recorte: recorteNavegacaoComponente(catalogo.codigo, params.recorte),
  })
  return 'href' in destino ? destino.href : null
}

const SERIE_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function serieGraficoEhOutros(serie: {
  id?: unknown
  categoria?: unknown
} | null | undefined): boolean {
  const id = typeof serie?.id === 'string' ? serie.id.trim().toLowerCase() : ''
  const categoria = typeof serie?.categoria === 'string' ? serie.categoria.trim() : ''
  return id === 'outros' || categoria === 'Outros'
}

function registroDaSerieGrafico(
  serie: { id: string; categoria: string },
  navegacaoId: string,
): Record<string, unknown> | null {
  if (serieGraficoEhOutros(serie)) return null

  const navegacao = obterNavegacaoDashboard(navegacaoId)
  if (!navegacao || navegacao.tipo !== 'registro') return null

  const id = serie.id.trim()
  if (!id) return null

  const parametros = navegacao.parametros ?? []
  if (parametros.length === 0) {
    return { id, categoria: serie.categoria }
  }

  if (parametros.length !== 1) return null

  const nome = parametros[0].nome
  if (SERIE_UUID_RE.test(id)) {
    return { [nome]: id, id, categoria: serie.categoria }
  }

  if (nome === 'pipeline_id') {
    const composto = id.match(
      /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):/i,
    )
    if (composto) {
      return { pipeline_id: composto[1], id, categoria: serie.categoria }
    }
  }

  return null
}

export function resolverDestinoCategoriaGrafico(params: {
  codigo: unknown
  contexto: DashboardContextoAcesso | null | undefined
  serie: { id: string; categoria: string }
  recorte?: DashboardRecorteNavegacao | null
  hrefGeral?: string | null
}): string | null {
  const catalogo = obterComponenteCatalogoDashboard(params.codigo)
  if (!catalogo) return null
  const hrefGeralInformado = Object.prototype.hasOwnProperty.call(params, 'hrefGeral')

  if (!serieGraficoEhOutros(params.serie) && catalogo.destinoRegistro) {
    const registro = registroDaSerieGrafico(params.serie, catalogo.destinoRegistro)
    if (registro) {
      if (params.contexto) {
        const destinoRegistro = resolverDestinoRegistroComponente({
          codigo: params.codigo,
          contexto: params.contexto,
          registro,
          recorte: params.recorte,
        })
        if (destinoRegistro) return destinoRegistro
      } else {
        const destino = resolverDestinoDashboard(catalogo.destinoRegistro, registro)
        if ('href' in destino) return destino.href
      }
    }
  }

  if (hrefGeralInformado) return params.hrefGeral || null

  return resolverDestinoGeralComponente({
    codigo: params.codigo,
    contexto: params.contexto,
    recorte: params.recorte,
  })
}
