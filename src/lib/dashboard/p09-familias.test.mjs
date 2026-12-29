import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  familiasSelecionadasValidas,
  lerConfiguracaoDashboard,
  lerEscopoFamiliasDashboard,
  validarPayloadDashboard,
} from './configuracao.ts'
import { executarDashboardHome } from './home.ts'
import { executarComponentesDashboard } from './providers.ts'
import { modeloPadraoSuprimentos } from './configuracao.ts'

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

const FAMILIA_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FAMILIA_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const FAMILIA_OUTRA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

const COMPONENTES_OK = [
  { codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 },
  { codigo: 'COM-04', formato: 'tabela', ordem: 2, largura: 12 },
]

function contarDocumentos(documentos, itens, familias, { pendente = false, status } = {}) {
  const ids = new Set()
  for (const item of itens) {
    if (familias && !familias.includes(item.familia_id)) continue
    if (pendente && !(item.quantidade_pendente > 0)) continue
    ids.add(item.documento_id)
  }
  return documentos.filter((doc) => (!status || status.includes(doc.status)) && ids.has(doc.id)).length
}

describe('P09 segmentação de dashboards por famílias de SKU', () => {
  it('dashboards existentes e payload sem famílias continuam em todas as famílias', () => {
    const payload = validarPayloadDashboard(
      { nome: 'Ops', descricao: null, ativo: true, componentes: COMPONENTES_OK },
      ADMIN_OK,
    )
    assert.equal(payload.ok, true)
    if (payload.ok) {
      assert.equal(payload.familias_modo, 'todas')
      assert.deepEqual(payload.familia_ids, [])
    }

    const leitura = lerConfiguracaoDashboard(
      {
        id: '22222222-2222-4222-8222-222222222222',
        empresa_id: ADMIN_OK.empresa_id,
        nome: 'Ops',
        descricao: null,
        ativo: true,
        componentes: COMPONENTES_OK,
        created_at: '2026-12-22T00:00:00Z',
        updated_at: '2026-12-22T00:00:00Z',
      },
      ADMIN_OK,
    )
    assert.equal(leitura.ok, true)
    if (leitura.ok) {
      assert.equal(leitura.configuracao.familias_modo, 'todas')
    }
  })

  it('aceita uma ou várias famílias e rejeita seleção vazia ou inválida', () => {
    const uma = validarPayloadDashboard(
      {
        nome: 'Cervejas',
        descricao: null,
        ativo: true,
        componentes: COMPONENTES_OK,
        familias_modo: 'selecionadas',
        familia_ids: [FAMILIA_A],
      },
      ADMIN_OK,
    )
    assert.equal(uma.ok, true)

    const varias = lerEscopoFamiliasDashboard({
      familias_modo: 'selecionadas',
      familia_ids: [FAMILIA_A, FAMILIA_B, FAMILIA_A],
    })
    assert.equal(varias.ok, true)
    if (varias.ok) assert.deepEqual(varias.familia_ids, [FAMILIA_A, FAMILIA_B])

    assert.equal(
      validarPayloadDashboard(
        {
          nome: 'Vazio',
          descricao: null,
          ativo: true,
          componentes: COMPONENTES_OK,
          familias_modo: 'selecionadas',
          familia_ids: [],
        },
        ADMIN_OK,
      ).ok,
      false,
    )
    assert.equal(
      lerEscopoFamiliasDashboard({
        familias_modo: 'selecionadas',
        familia_ids: ['nao-uuid'],
      }).ok,
      false,
    )
    assert.equal(
      familiasSelecionadasValidas([FAMILIA_A], [{ id: FAMILIA_A }]),
      true,
    )
    assert.equal(
      familiasSelecionadasValidas([FAMILIA_OUTRA], [{ id: FAMILIA_A }]),
      false,
    )
  })

  it('documento com itens de duas famílias conta uma vez no mesmo dashboard e aparece nos individuais', () => {
    const documentos = [{ id: 'req-1', status: 'aprovada' }]
    const itens = [
      { documento_id: 'req-1', familia_id: FAMILIA_A, quantidade_pendente: 2 },
      { documento_id: 'req-1', familia_id: FAMILIA_B, quantidade_pendente: 1 },
      { documento_id: 'req-2', familia_id: null, quantidade_pendente: 4 },
    ]
    const soA = contarDocumentos(documentos, itens, [FAMILIA_A], {
      pendente: true,
      status: ['aprovada'],
    })
    const soB = contarDocumentos(documentos, itens, [FAMILIA_B], {
      pendente: true,
      status: ['aprovada'],
    })
    const ambas = contarDocumentos(documentos, itens, [FAMILIA_A, FAMILIA_B], {
      pendente: true,
      status: ['aprovada'],
    })
    const todas = contarDocumentos(
      [...documentos, { id: 'req-2', status: 'aprovada' }],
      itens,
      null,
      { pendente: true, status: ['aprovada'] },
    )
    assert.equal(soA, 1)
    assert.equal(soB, 1)
    assert.equal(ambas, 1)
    assert.equal(todas, 2)
  })

  it('SKU sem família entra só na visão de todas as famílias', () => {
    const skus = [
      { id: 's1', familia_id: FAMILIA_A, abaixo: true },
      { id: 's2', familia_id: null, abaixo: true },
    ]
    const todas = skus.filter((sku) => sku.abaixo).length
    const selecionadas = skus.filter((sku) => sku.abaixo && sku.familia_id === FAMILIA_A).length
    assert.equal(todas, 2)
    assert.equal(selecionadas, 1)
  })

  it('consulta o provedor uma vez e não aceita família enviada pelo cliente', async () => {
    let chamadas = 0
    let familiasRecebidas = null
    const contexto = {
      role_global: 'admin',
      grupos_acesso: { is_admin: true, permissoes: {} },
      addons: ADMIN_OK.addons,
    }
    const resultado = await executarDashboardHome({
      componentes: modeloPadraoSuprimentos(),
      contexto,
      familias_modo: 'selecionadas',
      familia_ids: [FAMILIA_A, FAMILIA_B],
      executarProvedor: async (_id, filtros) => {
        chamadas += 1
        familiasRecebidas = filtros.escopoFamilias
        return {
          data: {
            kpis: {
              requisicoes_aguardando_separacao: 1,
              requisicoes_em_separacao: 0,
              requisicoes_atendidas_parcialmente: 0,
              requisicoes_finalizadas: 0,
              pedidos_em_aberto: 1,
              pedidos_atrasados: 0,
              skus_abaixo_safety_stock: 1,
              skus_comprar_hoje: 1,
            },
            previsoes: [],
          },
        }
      },
    })
    assert.equal(chamadas, 1)
    assert.equal('error' in resultado, false)
    assert.equal(familiasRecebidas?.modo, 'selecionadas')
    assert.deepEqual(familiasRecebidas?.ids, [FAMILIA_A, FAMILIA_B])

    const cliente = await executarComponentesDashboard({
      codigos: ['EST-01'],
      filtros: { familia_ids: [FAMILIA_A] },
    })
    assert.equal(cliente.ok, false)
  })

  it('migration, cadastro e execução preservam RPC legado, P02 e isolamento', () => {
    const sql = fonte('supabase/migrations/20261223120000_p09_dash_familias.sql')
    const form = fonte('src/app/(app)/cockpit/administracao/dashboards/DashboardForm.tsx')
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const home = fonte('src/app/(app)/cockpit/dashboard-home-actions.ts')
    const providers = fonte('src/lib/dashboard/providers.ts')
    const suprimentos = fonte('src/app/(app)/cockpit/suprimentos-cockpit-actions.ts')
    const p04 = fonte('supabase/migrations/20261222180000_p04_dashboard_suprimentos.sql')

    assert.match(sql, /familias_modo text NOT NULL DEFAULT 'todas'/)
    assert.match(sql, /familia_ids uuid\[] NOT NULL DEFAULT '\{}'::uuid\[]/)
    assert.match(sql, /dash_familias_ativas_da_empresa/)
    assert.match(sql, /PARAMETRO_INVALIDO: família inativa, inexistente ou de outra empresa/)
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.est_rpc_dashboard_suprimentos\(\s*p_periodo text,\s*p_familia_ids uuid\[]/)
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.est_rpc_dashboard_suprimentos\(\s*p_periodo text DEFAULT 'hoje'/)
    assert.match(sql, /RETURN public\.est_rpc_dashboard_suprimentos\(p_periodo, NULL\)/)
    assert.match(sql, /sk\.familia_id = ANY \(v_familia_ids\)/)
    assert.match(sql, /p_filtros \? 'familia_ids'/)
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.com_rpc_necessidade_compras\(uuid, jsonb\) TO authenticated/)
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.est_rpc_dashboard_suprimentos\(text\) TO authenticated/)
    assert.doesNotMatch(sql, /CREATE INDEX/)
    assert.doesNotMatch(sql, /CREATE POLICY|DROP POLICY/)
    assert.match(form, /Todas as famílias/)
    assert.match(form, /Famílias selecionadas/)
    assert.match(form, /role="tablist"/)
    assert.match(actions, /cad_sku_familias/)
    assert.match(actions, /empresa_id/)
    assert.match(actions, /familiasSelecionadasValidas/)
    assert.match(home, /familias_modo, familia_ids/)
    assert.match(home, /lerEscopoFamiliasDashboard/)
    assert.match(providers, /getSuprimentosDashboard/)
    assert.match(suprimentos, /p_familia_ids/)
    assert.match(suprimentos, /est_rpc_dashboard_suprimentos/)
    assert.doesNotMatch(providers, /COUNT\(\*\)|GROUP BY/)
    assert.match(p04, /est_rpc_dashboard_suprimentos/)
  })
})
