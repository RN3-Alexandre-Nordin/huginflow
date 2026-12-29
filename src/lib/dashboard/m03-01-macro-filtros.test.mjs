import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  componenteRecebeRecorteFamilias,
  dashboardExibeFiltroFamilias,
  provedorRecebeFamiliasDashboard,
  validarPayloadDashboard,
} from './configuracao.ts'
import { executarDashboardHome, montarLayoutDashboardHome } from './home.ts'
import { prepararCopiaModeloDashboard } from './modelos.ts'
import { resolverDestinoGeralComponente } from './navegacao.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function fonte(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const ADMIN_OK = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  role_global: 'admin',
  ativo: true,
  addons: { estoque: true, compras: true, workflow: true, omni: true },
  grupos_acesso: { is_admin: true, permissoes: {} },
}

const CONTEXTO = {
  role_global: 'admin',
  grupos_acesso: { is_admin: true, permissoes: {} },
  addons: ADMIN_OK.addons,
}

const FAMILIA_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

describe('M03-01 macro-filtros e status inicial', () => {
  it('criação, cópia e duplicação nascem inativas; edição preserva a situação', () => {
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    const novo = fonte('src/app/(app)/cockpit/administracao/dashboards/novo/page.tsx')
    const edicao = fonte('src/app/(app)/cockpit/administracao/dashboards/[id]/page.tsx')

    assert.match(actions, /ativo: id \? validado\.ativo : false/)
    assert.match(actions, /ativo: false/)
    assert.match(form, /initialAtivo = false/)
    assert.match(form, /ativo: edicao \? ativo : false/)
    assert.match(form, /Todo dashboard novo nasce inativo/)
    assert.doesNotMatch(novo, /initialAtivo=\{true\}/)
    assert.match(edicao, /initialAtivo=\{lida\.ok \? lida\.configuracao\.ativo/)

    const copia = prepararCopiaModeloDashboard('EST-OPE', ADMIN_OK)
    assert.equal(copia.ok, true)
    if (copia.ok) assert.equal(copia.payload.ativo, false)

    const payloadAtivo = validarPayloadDashboard(
      {
        nome: 'Novo',
        descricao: null,
        ativo: true,
        componentes: [{ codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 }],
      },
      ADMIN_OK,
    )
    assert.equal(payloadAtivo.ok, true)
  })

  it('renomeia a aba e só exibe famílias quando há Estoque ou Compras', () => {
    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    assert.match(form, /Macro-filtros/)
    assert.match(form, /Estoque e Compras/)
    assert.match(form, /Famílias de SKU/)
    assert.match(form, /não possui filtros adicionais nesta versão/)
    assert.doesNotMatch(form, /label: 'Famílias'/)
    assert.equal(dashboardExibeFiltroFamilias([{ codigo: 'WF-01' }]), false)
    assert.equal(dashboardExibeFiltroFamilias([{ codigo: 'OMN-01' }]), false)
    assert.equal(dashboardExibeFiltroFamilias([{ codigo: 'EST-01' }, { codigo: 'WF-01' }]), true)
    assert.equal(dashboardExibeFiltroFamilias([{ codigo: 'COM-12' }]), true)
    assert.equal(componenteRecebeRecorteFamilias('WF-01'), false)
    assert.equal(componenteRecebeRecorteFamilias('COM-12'), true)
    assert.equal(provedorRecebeFamiliasDashboard('workflow'), false)
    assert.equal(provedorRecebeFamiliasDashboard('omnichannel'), false)
    assert.equal(provedorRecebeFamiliasDashboard('compras'), true)
  })

  it('dashboard exclusivamente CRM não recebe recorte de famílias', async () => {
    const recebidos = []
    const resultado = await executarDashboardHome({
      componentes: [{ codigo: 'WF-01', formato: 'card', ordem: 1, largura: 6 }],
      contexto: CONTEXTO,
      familias_modo: 'selecionadas',
      familia_ids: [FAMILIA_A],
      executarProvedor: async (provedorId, filtros) => {
        recebidos.push({ provedorId, familias: filtros.escopoFamilias })
        return {
          data: {
            componentes: {
              'WF-01': { tipo: 'indicador', valor: 2 },
            },
          },
        }
      },
    })
    assert.equal('error' in resultado, false)
    assert.equal(recebidos.length, 1)
    assert.equal(recebidos[0].provedorId, 'workflow')
    assert.equal(recebidos[0].familias?.modo, 'todas')
    if (!('error' in resultado)) {
      assert.equal(resultado.consultasProvedor, 1)
      assert.equal(resultado.itens[0]?.destinoGeralHref, '/cockpit/relatorios/wf-carteira')
    }
  })

  it('dashboard misto aplica famílias só a Estoque e Compras e preserva uma consulta por provedor', async () => {
    const recebidos = []
    const resultado = await executarDashboardHome({
      componentes: [
        { codigo: 'EST-06', formato: 'card', ordem: 1, largura: 3 },
        { codigo: 'WF-01', formato: 'card', ordem: 2, largura: 6 },
      ],
      contexto: CONTEXTO,
      familias_modo: 'selecionadas',
      familia_ids: [FAMILIA_A],
      executarProvedor: async (provedorId, filtros) => {
        recebidos.push({ provedorId, modo: filtros.escopoFamilias?.modo, ids: filtros.escopoFamilias?.ids })
        if (provedorId === 'estoque') {
          return { data: { componentes: { 'EST-06': { tipo: 'indicador', valor: 10 } } } }
        }
        return { data: { componentes: { 'WF-01': { tipo: 'indicador', valor: 4 } } } }
      },
    })
    assert.equal('error' in resultado, false)
    assert.equal(recebidos.length, 2)
    const estoque = recebidos.find((item) => item.provedorId === 'estoque')
    const workflow = recebidos.find((item) => item.provedorId === 'workflow')
    assert.equal(estoque?.modo, 'selecionadas')
    assert.deepEqual(estoque?.ids, [FAMILIA_A])
    assert.equal(workflow?.modo, 'todas')
    if (!('error' in resultado)) {
      assert.equal(resultado.consultasProvedor, 2)
      const wf = resultado.itens.find((item) => item.codigo === 'WF-01')
      assert.equal(wf?.destinoGeralHref, '/cockpit/relatorios/wf-carteira')
    }

    const layout = montarLayoutDashboardHome(
      [
        { codigo: 'EST-07', formato: 'tabela', ordem: 1, largura: 12 },
        { codigo: 'WF-01', formato: 'card', ordem: 2, largura: 6 },
      ],
      CONTEXTO,
      { familias: { modo: 'selecionadas', ids: [FAMILIA_A] } },
    )
    assert.equal(layout.find((item) => item.codigo === 'EST-07')?.destinoGeralHref, null)
    assert.equal(layout.find((item) => item.codigo === 'WF-01')?.destinoGeralHref, '/cockpit/relatorios/wf-carteira')
  })

  it('preserva COM-12 incompatível, M01 por provedor e isolamento sem alterar o helper', () => {
    const sql = fonte('supabase/migrations/20261223280000_m01_dash_consulta_autorizacao.sql')
    const home = fonte('src/lib/dashboard/home.ts')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')

    assert.match(sql, /COM-12: ' \|\| v_incompativel/)
    assert.match(sql, /dash_validar_consulta_dashboard\(p_dashboard_id, p_codigos, p_familia_ids, true\)/)
    assert.match(sql, /dash_validar_consulta_dashboard\(p_dashboard_id, p_codigos, p_familia_ids, false\)/)
    assert.match(sql, /ELSIF p_familia_ids IS NOT NULL THEN/)
    assert.doesNotMatch(home, /CREATE OR REPLACE FUNCTION public\.dash_validar_consulta_dashboard/)
    assert.match(home, /provedorRecebeFamiliasDashboard/)
    assert.match(providers, /familiaIds: null/)
    assert.match(actions, /eq\('empresa_id', ctx.empresaId\)/)
    assert.doesNotMatch(actions, /createAdminClient|service_role/)
    assert.equal(
      resolverDestinoGeralComponente({
        codigo: 'COM-14',
        contexto: CONTEXTO,
        recorte: { familias: { modo: 'selecionadas', ids: [FAMILIA_A] } },
      }),
      null,
    )
  })
})
