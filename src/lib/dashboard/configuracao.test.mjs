import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DASH_MAX_COMPONENTES,
  componentesDisponiveisParaConfiguracao,
  lerConfiguracaoDashboard,
  modeloPadraoSuprimentos,
  podeConfigurarDashboards,
  validarComponentesDashboard,
  validarPayloadDashboard,
} from './configuracao.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_OK = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  role_global: 'admin',
  ativo: true,
  addons: { estoque: true, compras: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const COMPONENTES_OK = [
  { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
  { codigo: 'COM-04', formato: 'tabela', ordem: 2, largura: 12 },
]

describe('P06 cadastro e configuração de dashboards', () => {
  it('restringe a configuração ao administrador ativo da própria empresa', () => {
    assert.equal(podeConfigurarDashboards(ADMIN_OK), true)
    assert.equal(podeConfigurarDashboards({ ...ADMIN_OK, role_global: 'operador' }), false)
    assert.equal(podeConfigurarDashboards({ ...ADMIN_OK, role_global: 'superadmin' }), false)
    assert.equal(podeConfigurarDashboards({ ...ADMIN_OK, ativo: false }), false)
    assert.equal(podeConfigurarDashboards({ ...ADMIN_OK, empresa_id: null }), false)
    assert.equal(podeConfigurarDashboards(null), false)
  })

  it('copia o modelo padrão de Suprimentos a partir do catálogo P05', () => {
    const modelo = modeloPadraoSuprimentos()
    assert.equal(modelo.length, 9)
    assert.deepEqual(
      modelo.map((item) => item.codigo),
      ['EST-01', 'EST-02', 'EST-03', 'EST-04', 'EST-05', 'COM-01', 'COM-02', 'COM-03', 'COM-04'],
    )
    assert.equal(modelo[0].formato, 'card')
    assert.equal(modelo[0].largura, 3)
    assert.equal(modelo[8].formato, 'tabela')
    assert.equal(modelo[8].largura, 12)
    const validado = validarComponentesDashboard(modelo, ADMIN_OK)
    assert.equal(validado.ok, true)
  })

  it('lista somente componentes disponíveis no catálogo, addons e permissões', () => {
    assert.equal(componentesDisponiveisParaConfiguracao(ADMIN_OK).length, 31)
    assert.equal(
      componentesDisponiveisParaConfiguracao({ ...ADMIN_OK, role_global: 'operador' }).length,
      0,
    )
    assert.equal(
      componentesDisponiveisParaConfiguracao({
        ...ADMIN_OK,
        addons: { estoque: true, compras: false },
      }).length,
      15,
    )
    assert.equal(
      componentesDisponiveisParaConfiguracao({
        ...ADMIN_OK,
        addons: { estoque: false, compras: true },
      }).length,
      13,
    )
  })

  it('rejeita payload inválido, códigos repetidos, formato incompatível e largura fora da grade', () => {
    assert.equal(validarPayloadDashboard(null, ADMIN_OK).ok, false)
    assert.equal(
      validarPayloadDashboard(
        { nome: 'Ops', descricao: null, ativo: true, componentes: COMPONENTES_OK, sql: 'select 1' },
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarPayloadDashboard(
        {
          nome: 'Ops',
          descricao: null,
          ativo: true,
          componentes: COMPONENTES_OK,
          empresa_id: ADMIN_OK.empresa_id,
        },
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [
          { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
          { codigo: 'EST-01', formato: 'card', ordem: 2, largura: 3 },
        ],
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'EST-01', formato: 'tabela', ordem: 1, largura: 3 }],
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'COM-04', formato: 'card', ordem: 1, largura: 12 }],
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'EST-01', formato: 'card', ordem: 1, largura: 13 }],
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'XYZ-99', formato: 'card', ordem: 1, largura: 3 }],
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      validarComponentesDashboard(
        [{ codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3, rpc: 'est_rpc_dashboard_suprimentos' }],
        ADMIN_OK,
      ).ok,
      false,
    )

    const demais = Array.from({ length: DASH_MAX_COMPONENTES + 1 }, (_, index) => ({
      codigo: 'EST-01',
      formato: 'card',
      ordem: index + 1,
      largura: 3,
    }))
    assert.equal(validarComponentesDashboard(demais, ADMIN_OK).ok, false)
  })

  it('bloqueia operador, ausência de addon e leitura de outra empresa', () => {
    const payload = {
      nome: 'Suprimentos',
      descricao: 'Modelo',
      ativo: true,
      componentes: COMPONENTES_OK,
    }
    assert.equal(validarPayloadDashboard(payload, { ...ADMIN_OK, role_global: 'operador' }).ok, false)
    assert.equal(
      validarPayloadDashboard(payload, { ...ADMIN_OK, addons: { estoque: false, compras: true } }).ok,
      false,
    )

    const linha = {
      id: '22222222-2222-4222-8222-222222222222',
      empresa_id: ADMIN_OK.empresa_id,
      nome: 'Suprimentos',
      descricao: 'Modelo',
      ativo: true,
      componentes: COMPONENTES_OK,
      created_at: '2026-12-22T00:00:00Z',
      updated_at: '2026-12-22T00:00:00Z',
    }
    const leitura = lerConfiguracaoDashboard(linha, ADMIN_OK)
    assert.equal(leitura.ok, true)

    const outraEmpresa = lerConfiguracaoDashboard(linha, {
      ...ADMIN_OK,
      empresa_id: '33333333-3333-4333-8333-333333333333',
    })
    assert.equal(outraEmpresa.ok, false)
    if (!outraEmpresa.ok) {
      assert.match(outraEmpresa.error, /empresa/)
    }

    const persistidaInvalida = lerConfiguracaoDashboard(
      {
        ...linha,
        componentes: [{ codigo: 'EST-01', formato: 'rosca', ordem: 1, largura: 3 }],
      },
      ADMIN_OK,
    )
    assert.equal(persistidaInvalida.ok, false)
  })

  it('não consulta provedores, não usa service role e mantém o catálogo fora do banco', () => {
    const lib = fonte('src/lib/dashboard/configuracao.ts')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const contexto = fonte('src/app/(app)/cockpit/administracao/dashboards/contexto.ts')
    const migration = fonte('supabase/migrations/20261222240000_p06_dash_configuracoes.sql')
    const nav = fonte('src/app/(app)/cockpit/cockpit-nav.ts')

    assert.doesNotMatch(lib, /executarComponentesDashboard|getSuprimentosDashboard|createAdminClient/)
    assert.doesNotMatch(actions, /createAdminClient|service_role|executarComponentesDashboard|getSuprimentosDashboard/)
    assert.doesNotMatch(contexto, /createAdminClient|service_role|executarComponentesDashboard|getSuprimentosDashboard/)
    assert.match(contexto, /createClient/)
    assert.match(actions, /empresa_id/)
    assert.match(contexto, /empresa_id/)
    assert.match(migration, /ENABLE ROW LEVEL SECURITY/)
    assert.match(migration, /role_global = 'admin'/)
    assert.match(migration, /dash_configuracoes_empresa_id_idx/)
    assert.doesNotMatch(migration, /EST-01|COM-04|est_rpc_dashboard_suprimentos/)
    assert.match(nav, /\/cockpit\/administracao\/dashboards/)
    assert.match(nav, /name: 'Dashboards'/)
  })
})
