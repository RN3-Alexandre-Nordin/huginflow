import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { consolidarSeriesRosca } from '../../components/dashboard/grafico-dashboard.ts'
import { obterComponenteCatalogoDashboard } from './catalog.ts'
import {
  resolverDestinoCategoriaGrafico,
  resolverDestinoGeralComponente,
  serieGraficoEhOutros,
} from './navegacao.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const CONTEXTO_ADMIN = {
  role_global: 'admin',
  grupos_acesso: { is_admin: true, permissoes: {} },
  addons: { estoque: true, compras: true, workflow: true, omni: true },
}

const CONTEXTO_SEM_DESTINO = {
  role_global: 'operador',
  grupos_acesso: { is_admin: false, permissoes: {} },
  addons: { workflow: true, omni: true },
}

const PIPELINE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const STAGE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

describe('P13 ajustes: duplicação e navegação em gráficos', () => {
  it('monta o nome da cópia com sufixo e respeita o limite de 120 caracteres', () => {
    const duplicacao = fonte('src/app/(app)/cockpit/administracao/dashboards/duplicacao.ts')
    assert.match(duplicacao, / \(cópia\)/)
    assert.match(duplicacao, /DASH_NOME_MAX/)
    assert.match(duplicacao, /slice\(0, DASH_NOME_MAX - DASH_SUFIXO_COPIA.length\)/)
  })

  it('duplica no admin com isolamento de empresa, inativo e sem associações', () => {
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const page = fonte('src/app/(app)/cockpit/administracao/dashboards/page.tsx')
    const botao = fonte('src/app/(app)/cockpit/administracao/dashboards/DuplicarDashboard.tsx')
    assert.match(page, /DuplicarDashboard/)
    assert.match(botao, /Duplicar/)
    assert.match(actions, /export async function duplicarDashboard/)
    assert.match(actions, /eq\('empresa_id', ctx.empresaId\)/)
    assert.match(actions, /ativo: false/)
    assert.match(actions, /familias_modo: lida.configuracao.familias_modo/)
    assert.match(actions, /familia_ids: lida.configuracao.familia_ids/)
    assert.match(actions, /componentes: lida.configuracao.componentes/)
    assert.match(actions, /salvarDashboard/)
    const duplicar = actions.slice(actions.indexOf('export async function duplicarDashboard'))
    const duplicarFn = duplicar.slice(0, duplicar.indexOf('export async function copiarModeloDashboard'))
    assert.doesNotMatch(duplicarFn, /dash_usuario_configuracoes/)
    assert.doesNotMatch(actions, /createAdminClient|service_role/)
  })

  it('navega gráfico por destino geral autorizado e recusa recorte incompatível', () => {
    const href = resolverDestinoGeralComponente({
      codigo: 'WF-01',
      contexto: CONTEXTO_ADMIN,
    })
    assert.equal(href, '/cockpit/relatorios/wf-carteira')

    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'WF-01',
        contexto: CONTEXTO_SEM_DESTINO,
      }),
      null,
    )

    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'OMN-05',
        contexto: CONTEXTO_ADMIN,
        recorte: { periodo: 'mes', componenteUsaPeriodo: true },
      }),
      null,
    )
  })

  it('abre registro da categoria quando o identificador é compatível e não trata Outros como registro', () => {
    assert.equal(obterComponenteCatalogoDashboard('WF-10')?.destinoRegistro, 'workflow.funis.detalhe')
    assert.equal(
      resolverDestinoCategoriaGrafico({
        codigo: 'WF-10',
        contexto: CONTEXTO_ADMIN,
        serie: { id: `${PIPELINE}:${STAGE}`, categoria: 'Comercial / Proposta' },
        hrefGeral: '/cockpit/relatorios/wf-gargalos',
      }),
      `/cockpit/crm/funis/${PIPELINE}`,
    )

    const outros = { id: 'outros', categoria: 'Outros' }
    assert.equal(serieGraficoEhOutros(outros), true)
    assert.equal(
      resolverDestinoCategoriaGrafico({
        codigo: 'WF-01',
        contexto: CONTEXTO_ADMIN,
        serie: outros,
        hrefGeral: '/cockpit/relatorios/wf-carteira',
      }),
      '/cockpit/relatorios/wf-carteira',
    )
    assert.equal(
      resolverDestinoCategoriaGrafico({
        codigo: 'WF-10',
        contexto: CONTEXTO_ADMIN,
        serie: outros,
        hrefGeral: '/cockpit/relatorios/wf-gargalos',
      }),
      '/cockpit/relatorios/wf-gargalos',
    )

    const consolidada = consolidarSeriesRosca(
      Array.from({ length: 10 }, (_, index) => ({
        id: `id-${index + 1}`,
        categoria: `Cat ${index + 1}`,
        valor: 10 - index,
      })),
    )
    assert.equal(consolidada.at(-1)?.categoria, 'Outros')
    assert.equal(
      resolverDestinoCategoriaGrafico({
        codigo: 'WF-01',
        contexto: CONTEXTO_ADMIN,
        serie: consolidada.at(-1),
        hrefGeral: '/cockpit/relatorios/wf-carteira',
      }),
      '/cockpit/relatorios/wf-carteira',
    )
  })

  it('categoria sem destino de registro usa o indicador geral e os gráficos recebem o href', () => {
    assert.equal(
      resolverDestinoCategoriaGrafico({
        codigo: 'OMN-11',
        contexto: CONTEXTO_ADMIN,
        serie: { id: PIPELINE, categoria: 'WhatsApp' },
        hrefGeral: '/cockpit/relatorios/omni-por-canal',
      }),
      '/cockpit/relatorios/omni-por-canal',
    )
    assert.equal(
      resolverDestinoCategoriaGrafico({
        codigo: 'OMN-05',
        contexto: CONTEXTO_ADMIN,
        serie: { id: '2026-12-01', categoria: '2026-12-01' },
        hrefGeral: null,
        recorte: { periodo: 'mes' },
      }),
      null,
    )

    const renderer = fonte('src/components/dashboard/DashboardHomeRenderer.tsx')
    const barras = fonte('src/components/dashboard/DashboardGraficoBarras.tsx')
    const linhas = fonte('src/components/dashboard/DashboardGraficoLinhas.tsx')
    const rosca = fonte('src/components/dashboard/DashboardGraficoRosca.tsx')
    assert.match(renderer, /hrefGeral=\{item.destinoGeralHref\}/)
    assert.match(barras, /hrefCategoriaGrafico/)
    assert.match(linhas, /hrefCategoriaGrafico/)
    assert.match(rosca, /serieGraficoEhOutros/)
    assert.match(rosca, /hrefGeralGrafico/)
  })
})
