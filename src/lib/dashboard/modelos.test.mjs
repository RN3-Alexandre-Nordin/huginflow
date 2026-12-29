import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { obterComponenteCatalogoDashboard } from './catalog.ts'
import { modeloPadraoSuprimentos, validarPayloadDashboard } from './configuracao.ts'
import {
  DASH_MODELO_CODIGOS,
  DASH_MODELOS_VERSAO,
  listarBibliotecaModelosDashboard,
  listarModelosDashboard,
  obterModeloDashboard,
  prepararCopiaModeloDashboard,
  validarCatalogoModelosDashboard,
  validarPedidoCopiaModelo,
} from './modelos.ts'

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

const OPERADOR = {
  ...ADMIN_TODOS,
  role_global: 'operador',
  grupos_acesso: {
    is_admin: false,
    permissoes: { estoque: ['view'], estoque_requisicoes: ['view'], skus: ['view'] },
  },
}

const ESPERADO = {
  'EST-OPE': [
    ['EST-01', 'card'],
    ['EST-02', 'card'],
    ['EST-03', 'card'],
    ['EST-04', 'card'],
    ['EST-05', 'card'],
    ['EST-14', 'tabela'],
    ['EST-10', 'tabela'],
  ],
  'EST-GER': [
    ['EST-06', 'card'],
    ['EST-05', 'card'],
    ['EST-10', 'card'],
    ['EST-13', 'card'],
    ['EST-11', 'card'],
    ['EST-12', 'card'],
    ['EST-07', 'tabela'],
    ['EST-08', 'tabela'],
    ['EST-09', 'tabela'],
    ['EST-15', 'tabela'],
  ],
  'COM-OPE': [
    ['COM-01', 'card'],
    ['COM-02', 'card'],
    ['COM-03', 'card'],
    ['COM-04', 'tabela'],
    ['COM-14', 'tabela'],
    ['COM-16', 'tabela'],
    ['COM-07', 'tabela'],
    ['COM-10', 'tabela'],
  ],
  'COM-GER': [
    ['COM-01', 'card'],
    ['COM-02', 'card'],
    ['COM-03', 'card'],
    ['COM-12', 'card'],
    ['COM-05', 'tabela'],
    ['COM-06', 'tabela'],
    ['COM-09', 'tabela'],
    ['COM-11', 'tabela'],
  ],
  'CRM-OPE': [
    ['WF-01', 'card'],
    ['WF-02', 'tabela'],
    ['WF-04', 'card'],
    ['WF-10', 'tabela'],
    ['WF-08', 'barras'],
    ['WF-11', 'tabela'],
  ],
  'CRM-GER': [
    ['WF-03', 'card'],
    ['WF-05', 'card'],
    ['WF-06', 'card'],
    ['WF-09', 'card'],
    ['WF-01', 'rosca'],
    ['WF-04', 'barras'],
    ['WF-07', 'tabela'],
    ['WF-10', 'barras'],
    ['WF-11', 'tabela'],
  ],
  'OMN-OPE': [
    ['OMN-02', 'card'],
    ['OMN-03', 'card'],
    ['OMN-04', 'card'],
    ['OMN-07', 'card'],
    ['OMN-01', 'tabela'],
    ['OMN-10', 'barras'],
  ],
  'OMN-GER': [
    ['OMN-01', 'card'],
    ['OMN-02', 'card'],
    ['OMN-04', 'card'],
    ['OMN-08', 'card'],
    ['OMN-05', 'linhas'],
    ['OMN-06', 'linhas'],
    ['OMN-07', 'linhas'],
    ['OMN-10', 'barras'],
    ['OMN-11', 'rosca'],
  ],
}

describe('M03 biblioteca de modelos de dashboards', () => {
  it('disponibiliza nove modelos estáticos, versionados e com formatos válidos', () => {
    assert.deepEqual(validarCatalogoModelosDashboard(), [])
    const modelos = listarModelosDashboard()
    assert.equal(modelos.length, 9)
    assert.deepEqual(
      modelos.map((item) => item.codigo),
      [...DASH_MODELO_CODIGOS],
    )
    assert.equal(modelos.every((item) => item.versao === DASH_MODELOS_VERSAO), true)
    assert.equal(Object.isFrozen(modelos), true)

    for (const [codigo, esperado] of Object.entries(ESPERADO)) {
      const modelo = obterModeloDashboard(codigo)
      assert.ok(modelo)
      assert.deepEqual(
        modelo.componentes.map((item) => [item.codigo, item.formato]),
        esperado,
      )
      assert.equal(new Set(modelo.componentes.map((item) => item.codigo)).size, esperado.length)
      for (const item of modelo.componentes) {
        const catalogo = obterComponenteCatalogoDashboard(item.codigo)
        assert.ok(catalogo)
        assert.equal(catalogo.formatosPermitidos.includes(item.formato), true)
        assert.equal(item.largura >= 1 && item.largura <= 12, true)
      }
    }

    const suprimentos = obterModeloDashboard('SUP-INT')
    assert.ok(suprimentos)
    assert.equal(suprimentos.nome, 'Suprimentos Integrado')
    assert.deepEqual(
      suprimentos.componentes.map((item) => item.codigo),
      modeloPadraoSuprimentos().map((item) => item.codigo),
    )
    assert.equal(suprimentos.componentes.length, 9)
  })

  it('copia o modelo integral como dashboard inativo, sem metas e com todas as famílias', () => {
    const preparado = prepararCopiaModeloDashboard('CRM-GER', ADMIN_TODOS)
    assert.equal(preparado.ok, true)
    if (!preparado.ok) return

    assert.equal(preparado.payload.ativo, false)
    assert.equal(preparado.payload.familias_modo, 'todas')
    assert.deepEqual(preparado.payload.familia_ids, [])
    assert.equal(preparado.payload.nome, 'CRM Gerencial')
    assert.equal(preparado.excluidos.length, 0)
    assert.deepEqual(
      preparado.payload.componentes.map((item) => [item.codigo, item.formato, item.ordem]),
      ESPERADO['CRM-GER'].map((item, index) => [item[0], item[1], index + 1]),
    )
    assert.equal(
      preparado.payload.componentes.every((item) => item.metas == null),
      true,
    )

    const validado = validarPayloadDashboard(preparado.payload, ADMIN_TODOS)
    assert.equal(validado.ok, true)
  })

  it('permite cópia parcial autorizada só com confirmação explícita', () => {
    const biblioteca = listarBibliotecaModelosDashboard(ADMIN_SO_ESTOQUE)
    const suprimentos = biblioteca.find((item) => item.codigo === 'SUP-INT')
    assert.ok(suprimentos)
    assert.equal(suprimentos.podeCopiar, true)
    assert.equal(suprimentos.requerConfirmacaoParcial, true)
    assert.deepEqual(
      suprimentos.componentes.filter((item) => !item.podeAdicionar).map((item) => item.codigo),
      ['COM-01', 'COM-02', 'COM-03', 'COM-04'],
    )

    const semConfirmacao = prepararCopiaModeloDashboard('SUP-INT', ADMIN_SO_ESTOQUE)
    assert.equal(semConfirmacao.ok, false)
    if (!semConfirmacao.ok) {
      assert.match(semConfirmacao.error, /COM-01/)
      assert.match(semConfirmacao.error, /Confirme/)
    }

    const parcial = prepararCopiaModeloDashboard('SUP-INT', ADMIN_SO_ESTOQUE, {
      confirmarParcial: true,
    })
    assert.equal(parcial.ok, true)
    if (!parcial.ok) return
    assert.deepEqual(
      parcial.payload.componentes.map((item) => item.codigo),
      ['EST-01', 'EST-02', 'EST-03', 'EST-04', 'EST-05'],
    )
    assert.equal(parcial.payload.ativo, false)
    assert.equal(validarPayloadDashboard(parcial.payload, ADMIN_SO_ESTOQUE).ok, true)
  })

  it('bloqueia cópia quando nenhum KPI do modelo está autorizado', () => {
    const biblioteca = listarBibliotecaModelosDashboard(ADMIN_SO_ESTOQUE)
    const omni = biblioteca.find((item) => item.codigo === 'OMN-OPE')
    assert.ok(omni)
    assert.equal(omni.podeCopiar, false)
    assert.equal(omni.quantidadeDisponivel, 0)

    const bloqueado = prepararCopiaModeloDashboard('OMN-OPE', ADMIN_SO_ESTOQUE, {
      confirmarParcial: true,
    })
    assert.equal(bloqueado.ok, false)
    if (!bloqueado.ok) {
      assert.match(bloqueado.error, /Nenhum KPI/)
    }
  })

  it('recusa operador e payload manipulado, sem confiar no conteúdo enviado pelo cliente', () => {
    assert.equal(listarBibliotecaModelosDashboard(OPERADOR).length, 0)
    assert.equal(prepararCopiaModeloDashboard('EST-OPE', OPERADOR).ok, false)
    assert.equal(validarPedidoCopiaModelo({ codigo: 'EST-OPE' }, OPERADOR).ok, false)

    assert.equal(
      validarPedidoCopiaModelo(
        {
          codigo: 'EST-OPE',
          componentes: [{ codigo: 'FIN-01', formato: 'card', ordem: 1, largura: 3 }],
        },
        ADMIN_TODOS,
      ).ok,
      false,
    )
    assert.equal(
      validarPedidoCopiaModelo({ codigo: 'EST-OPE', empresa_id: ADMIN_TODOS.empresa_id }, ADMIN_TODOS)
        .ok,
      false,
    )
    assert.equal(validarPedidoCopiaModelo({ codigo: 'XYZ-99' }, ADMIN_TODOS).ok, false)
    assert.equal(
      validarPedidoCopiaModelo({ codigo: 'EST-OPE', confirmarParcial: 'sim' }, ADMIN_TODOS).ok,
      false,
    )

    const pedido = validarPedidoCopiaModelo({ codigo: 'EST-OPE' }, ADMIN_TODOS)
    assert.equal(pedido.ok, true)
    if (pedido.ok) assert.equal(pedido.codigo, 'EST-OPE')
  })

  it('gera cópia independente: alterar o resultado não modifica o modelo original', () => {
    const original = obterModeloDashboard('EST-OPE')
    assert.ok(original)
    const antes = original.componentes.map((item) => ({ ...item }))

    const preparado = prepararCopiaModeloDashboard('EST-OPE', ADMIN_TODOS)
    assert.equal(preparado.ok, true)
    if (!preparado.ok) return

    preparado.payload.componentes[0].formato = 'tabela'
    preparado.payload.componentes[0].largura = 12
    preparado.payload.nome = 'Alterado'
    preparado.payload.componentes.pop()

    const depois = obterModeloDashboard('EST-OPE')
    assert.ok(depois)
    assert.deepEqual(
      depois.componentes.map((item) => ({ ...item })),
      antes,
    )
    assert.equal(depois.nome, 'Estoque Operacional')
    assert.equal(depois.componentes.length, 7)
  })

  it('não consulta indicadores, reutiliza salvarDashboard e preserva duplicação e M01/M02', () => {
    const lib = fonte('src/lib/dashboard/modelos.ts')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const page = fonte('src/app/(app)/cockpit/administracao/dashboards/page.tsx')
    const botao = fonte('src/app/(app)/cockpit/administracao/dashboards/CriarModeloButton.tsx')
    const m01 = fonte('src/lib/dashboard/m01-autorizacao.test.mjs')
    const m02 = fonte('src/lib/dashboard/m02-visibilidade.test.mjs')

    assert.doesNotMatch(lib, /createClient|supabase|\.rpc\(|from\(|executarComponentesDashboard/)
    assert.match(lib, /avaliarDisponibilidadeBibliotecaKpi/)
    assert.match(lib, /validarComponentesDashboard/)
    assert.match(actions, /export async function copiarModeloDashboard/)
    assert.match(actions, /validarPedidoCopiaModelo/)
    assert.match(actions, /prepararCopiaModeloDashboard/)
    assert.match(actions, /return salvarDashboard\(preparado\.payload\)/)
    assert.match(actions, /export async function duplicarDashboard/)
    assert.doesNotMatch(actions, /criarDashboardModeloSuprimentos/)
    assert.match(page, /Modelos HuginFlow|CriarModeloButton/)
    assert.match(page, /listarBibliotecaModelosDashboard/)
    assert.doesNotMatch(page, /executarComponentesDashboard|getSuprimentosDashboard/)
    assert.match(botao, /Modelos HuginFlow/)
    assert.match(botao, /Modelo imutável · Inativo/)
    assert.match(botao, /confirmarParcial/)
    assert.match(botao, /disabled=\{loading/)
    assert.match(m01, /M01 autorização de consulta e administração/)
    assert.match(m02, /M02 visibilidade comercial dos KPIs no cadastro/)
  })
})
