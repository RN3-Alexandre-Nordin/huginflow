import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASHBOARD_CATALOGO,
  obterComponenteCatalogoDashboard,
} from './catalog.ts'
import {
  avaliarDisponibilidadeBibliotecaKpi,
  componentesDisponiveisParaConfiguracao,
  contextoAcessoDashboard,
  filtrarBibliotecaKpisConfiguracao,
  lerConfiguracaoDashboard,
  lerConfiguracaoDashboardParaEdicao,
  listarBibliotecaKpisConfiguracao,
  validarComponentesDashboard,
  validarPayloadDashboard,
} from './configuracao.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_TODOS = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  role_global: 'admin',
  ativo: true,
  addons: { estoque: true, compras: true, workflow: true, omni: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const ADMIN_SO_ESTOQUE = {
  ...ADMIN_TODOS,
  addons: { estoque: true, compras: false, workflow: false, omni: false },
}

const OPERADOR_SEM_SKUS = {
  role_global: 'operador',
  grupos_acesso: {
    is_admin: false,
    permissoes: { estoque: ['view'], estoque_requisicoes: ['view'] },
  },
  addons: { estoque: true, compras: true, workflow: true, omni: true },
}

describe('M02 visibilidade comercial dos KPIs no cadastro', () => {
  it('apresenta os 52 KPIs públicos ativos, inclusive addons não contratados', () => {
    const todos = listarBibliotecaKpisConfiguracao(ADMIN_TODOS)
    assert.equal(todos.length, 52)
    assert.equal(DASHBOARD_CATALOGO.length, 52)
    assert.deepEqual(
      todos.map((item) => item.codigo),
      DASHBOARD_CATALOGO.map((item) => item.codigo),
    )
    assert.equal(todos.every((item) => item.disponibilidade === 'disponivel' && item.podeAdicionar), true)

    const soEstoque = listarBibliotecaKpisConfiguracao(ADMIN_SO_ESTOQUE)
    assert.equal(soEstoque.length, 52)
    assert.equal(soEstoque.filter((item) => item.podeAdicionar).length, 15)
    assert.equal(
      soEstoque.filter((item) => item.disponibilidade === 'addon_nao_contratado').length,
      37,
    )
    assert.equal(componentesDisponiveisParaConfiguracao(ADMIN_SO_ESTOQUE).length, 15)
    assert.equal(listarBibliotecaKpisConfiguracao({ ...ADMIN_TODOS, role_global: 'operador' }).length, 0)
  })

  it('pesquisa por código e descrição e filtra por módulo sem nova consulta', () => {
    const biblioteca = listarBibliotecaKpisConfiguracao(ADMIN_SO_ESTOQUE)
    const porCodigo = filtrarBibliotecaKpisConfiguracao(biblioteca, { pesquisa: 'COM-03' })
    assert.deepEqual(porCodigo.map((item) => item.codigo), ['COM-03'])

    const porDescricao = filtrarBibliotecaKpisConfiguracao(biblioteca, {
      pesquisa: 'estoque mínimo',
    })
    assert.equal(porDescricao.some((item) => item.codigo === 'EST-05'), true)

    const soCompras = filtrarBibliotecaKpisConfiguracao(biblioteca, { modulo: 'compras' })
    assert.equal(soCompras.length, 16)
    assert.equal(soCompras.every((item) => item.modulo === 'compras'), true)
    assert.equal(soCompras.every((item) => item.podeAdicionar), false)

    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    const novo = fonte('src/app/(app)/cockpit/administracao/dashboards/novo/page.tsx')
    const editar = fonte('src/app/(app)/cockpit/administracao/dashboards/[id]/page.tsx')
    const lib = fonte('src/lib/dashboard/configuracao.ts')
    assert.match(form, /filtrarBibliotecaKpisConfiguracao/)
    assert.match(form, /Pesquisar por código ou descrição/)
    assert.match(form, /Todos os módulos/)
    assert.match(novo, /listarBibliotecaKpisConfiguracao/)
    assert.match(editar, /listarBibliotecaKpisConfiguracao/)
    assert.doesNotMatch(lib, /createClient|supabase|\.rpc\(|from\(|executarComponentesDashboard/)
    assert.doesNotMatch(novo, /executarComponentesDashboard|getSuprimentosDashboard/)
    assert.doesNotMatch(editar, /executarComponentesDashboard|getSuprimentosDashboard/)
  })

  it('identifica KPI de dois addons e bloqueia inclusão sem o addon faltante', () => {
    const biblioteca = listarBibliotecaKpisConfiguracao(ADMIN_SO_ESTOQUE)
    const com03 = biblioteca.find((item) => item.codigo === 'COM-03')
    const com13 = biblioteca.find((item) => item.codigo === 'COM-13')
    const com14 = biblioteca.find((item) => item.codigo === 'COM-14')
    assert.ok(com03 && com13 && com14)
    for (const item of [com03, com13, com14]) {
      assert.equal(item.disponibilidade, 'addon_nao_contratado')
      assert.equal(item.podeAdicionar, false)
      assert.deepEqual([...item.addonsNecessarios], ['compras', 'estoque'])
      assert.match(item.motivo ?? '', /Compras/)
      assert.match(item.motivo ?? '', /Estoque/)
    }

    const wf01 = biblioteca.find((item) => item.codigo === 'WF-01')
    assert.equal(wf01?.disponibilidade, 'addon_nao_contratado')
    assert.match(wf01?.motivo ?? '', /Workflow/)

    const est01 = biblioteca.find((item) => item.codigo === 'EST-01')
    assert.equal(est01?.disponibilidade, 'disponivel')
    assert.equal(est01?.podeAdicionar, true)
  })

  it('marca sem permissão quando o addon existe e a regra do M01 recusa o KPI', () => {
    const est05 = obterComponenteCatalogoDashboard('EST-05')
    assert.ok(est05)
    const avaliacao = avaliarDisponibilidadeBibliotecaKpi(est05, OPERADOR_SEM_SKUS)
    assert.equal(avaliacao.disponibilidade, 'sem_permissao')
    assert.equal(avaliacao.podeAdicionar, false)
    assert.match(avaliacao.motivo ?? '', /Sem permissão/)
    assert.match(avaliacao.motivo ?? '', /skus:view/)

    const est01 = obterComponenteCatalogoDashboard('EST-01')
    assert.equal(
      avaliarDisponibilidadeBibliotecaKpi(est01, OPERADOR_SEM_SKUS).disponibilidade,
      'disponivel',
    )
  })

  it('impede inclusão de KPI bloqueado, inclusive por payload manipulado', () => {
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'COM-01', formato: 'card', ordem: 1, largura: 6 }],
        ADMIN_SO_ESTOQUE,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'COM-03', formato: 'card', ordem: 1, largura: 6 }],
        ADMIN_SO_ESTOQUE,
      ).ok,
      false,
    )
    assert.equal(
      validarPayloadDashboard(
        {
          nome: 'Manipulado',
          descricao: null,
          ativo: true,
          componentes: [{ codigo: 'WF-01', formato: 'card', ordem: 1, largura: 3 }],
        },
        ADMIN_SO_ESTOQUE,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 }],
        ADMIN_SO_ESTOQUE,
      ).ok,
      true,
    )

    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    assert.match(form, /!escolhido\.podeAdicionar/)
    assert.match(form, /Lock/)
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    assert.match(actions, /validarPayloadDashboard\(payload, ctx\.perfil\)/)
  })

  it('não remove KPI já configurado após perda de addon e mantém o financeiro RN3 fora', () => {
    const linha = {
      id: '22222222-2222-4222-8222-222222222222',
      empresa_id: ADMIN_SO_ESTOQUE.empresa_id,
      nome: 'Misto',
      descricao: null,
      ativo: true,
      componentes: [
        { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
        { codigo: 'COM-01', formato: 'card', ordem: 2, largura: 6 },
      ],
      familias_modo: 'todas',
      familia_ids: [],
      created_at: '2026-12-23T00:00:00Z',
      updated_at: '2026-12-23T00:00:00Z',
    }

    const edicao = lerConfiguracaoDashboardParaEdicao(linha, ADMIN_SO_ESTOQUE)
    assert.equal(edicao.ok, true)
    if (edicao.ok) {
      assert.deepEqual(
        edicao.configuracao.componentes.map((item) => item.codigo),
        ['EST-01', 'COM-01'],
      )
    }

    const leituraEstrita = lerConfiguracaoDashboard(linha, ADMIN_SO_ESTOQUE)
    assert.equal(leituraEstrita.ok, false)

    const biblioteca = listarBibliotecaKpisConfiguracao(ADMIN_TODOS)
    assert.equal(biblioteca.some((item) => item.codigo.startsWith('FIN-')), false)
    assert.equal(biblioteca.some((item) => item.codigo === 'OMN-09'), false)
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'FIN-01', formato: 'card', ordem: 1, largura: 3 }],
        ADMIN_TODOS,
      ).ok,
      false,
    )

    const editar = fonte('src/app/(app)/cockpit/administracao/dashboards/[id]/page.tsx')
    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    assert.match(editar, /lerConfiguracaoDashboardParaEdicao/)
    assert.match(form, /permanece neste dashboard até ser removido/)
    assert.doesNotMatch(form, /setComponentes\(\(atual\) => atual\.filter/)
  })

  it('preserva o M01: consulta continua filtrada e o administrador segue com bypass de permissão', () => {
    const contextoAdmin = contextoAcessoDashboard(ADMIN_SO_ESTOQUE)
    assert.ok(contextoAdmin)
    assert.equal(
      avaliarDisponibilidadeBibliotecaKpi(
        obterComponenteCatalogoDashboard('EST-05'),
        contextoAdmin,
      ).disponibilidade,
      'disponivel',
    )

    const m01 = fonte('src/lib/dashboard/m01-autorizacao.test.mjs')
    const catalogo = fonte('src/lib/dashboard/catalog.ts')
    assert.match(m01, /M01 autorização de consulta e administração/)
    assert.match(catalogo, /export function componenteAcessivelDashboard/)
    assert.match(catalogo, /addons\[addon\] !== true/)
    assert.equal(componentesDisponiveisParaConfiguracao(ADMIN_TODOS).length, 52)
  })
})
