import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DASH_MODELO_CODIGOS, listarBibliotecaModelosDashboard, listarModelosDashboard } from './modelos.ts'
import { resolverSelecaoDashboardHome } from './home.ts'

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

const OPERADOR = {
  ...ADMIN_TODOS,
  role_global: 'operador',
  grupos_acesso: {
    is_admin: false,
    permissoes: { estoque: ['view'] },
  },
}

describe('V04 abas, modelos imutáveis e exclusão de dashboard inativo', () => {
  it('separa as abas, consulta só a aba selecionada e preserva a listagem da empresa', () => {
    const page = fonte('src/app/(app)/cockpit/administracao/dashboards/page.tsx')
    const modelosUi = fonte('src/app/(app)/cockpit/administracao/dashboards/CriarModeloButton.tsx')

    assert.match(page, /Dashboards da empresa/)
    assert.match(page, /Modelos HuginFlow/)
    assert.match(page, /aba === 'modelos'/)
    assert.match(page, /from\('dash_configuracoes'\)/)
    assert.match(page, /if \(aba === 'empresa'\)/)
    assert.match(page, /listarBibliotecaModelosDashboard\(ctx\.perfil\)/)
    assert.doesNotMatch(page, /Biblioteca de modelos/)
    assert.match(page, /PAGE_SIZE = 50/)
    assert.match(page, /quantidadeNaPagina=\{rows\.length\}/)
    assert.match(page, /Novo dashboard/)
    assert.match(page, /Associar usuários/)
    assert.match(page, /AtivacaoDashboard/)
    assert.match(page, /DuplicarDashboard/)
    assert.match(page, /Editar/)
    assert.match(page, /ExcluirDashboardButton/)
    assert.match(page, /rows\.length === 0/)
    assert.match(page, /redirect\(/)
    assert.doesNotMatch(page, /executarComponentesDashboard|contarAssociacoesDashboard/)
    assert.doesNotMatch(modelosUi, /Ativar|Inativar|Associar usuários|Editar|ExcluirDashboardButton|Trash2/)
    assert.match(modelosUi, /Copiar modelo/)
    assert.match(modelosUi, /Modelo imutável · Inativo/)
  })

  it('mantém os nove modelos imutáveis só para consulta e cópia', () => {
    assert.equal(DASH_MODELO_CODIGOS.length, 9)
    assert.equal(listarModelosDashboard().length, 9)
    const biblioteca = listarBibliotecaModelosDashboard(ADMIN_TODOS)
    assert.equal(biblioteca.length, 9)
    assert.equal(listarBibliotecaModelosDashboard(OPERADOR).length, 0)

    const modelosUi = fonte('src/app/(app)/cockpit/administracao/dashboards/CriarModeloButton.tsx')
    const page = fonte('src/app/(app)/cockpit/administracao/dashboards/page.tsx')
    assert.match(modelosUi, /confirmarParcial/)
    assert.match(modelosUi, /requerConfirmacaoParcial/)
    assert.match(modelosUi, /podeAdicionar/)
    const blocoEmpresa = page.slice(
      page.indexOf("if (aba === 'empresa')"),
      page.indexOf('modelos = listarBibliotecaModelosDashboard'),
    )
    const blocoModelos = page.slice(
      page.indexOf('modelos = listarBibliotecaModelosDashboard'),
      page.indexOf('<div className="space-y-6 pb-20 font-sans">'),
    )
    assert.match(blocoEmpresa, /from\('dash_configuracoes'\)/)
    assert.doesNotMatch(blocoModelos, /from\('dash_configuracoes'\)/)
    assert.match(blocoModelos, /listarBibliotecaModelosDashboard/)
  })

  it('preserva cópia integral e parcial pelo mecanismo existente', () => {
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const modelosUi = fonte('src/app/(app)/cockpit/administracao/dashboards/CriarModeloButton.tsx')
    const copiar = actions.slice(
      actions.indexOf('export async function copiarModeloDashboard'),
      actions.indexOf('export async function contarAssociacoesDashboard'),
    )

    assert.match(copiar, /validarPedidoCopiaModelo/)
    assert.match(copiar, /prepararCopiaModeloDashboard/)
    assert.match(copiar, /return salvarDashboard\(preparado\.payload\)/)
    assert.match(actions, /ativo: id \? validado\.ativo : false/)
    assert.match(actions, /empresa_id: ctx\.empresaId/)
    assert.match(modelosUi, /copiarModeloDashboard/)
    assert.match(modelosUi, /Confirmo copiar somente os KPIs disponíveis/)
  })

  it('abre confirmação, cancela sem excluir e bloqueia clique repetido', () => {
    const botao = fonte('src/app/(app)/cockpit/administracao/dashboards/ExcluirDashboardButton.tsx')

    assert.match(botao, /contarAssociacoesDashboard\(id\)/)
    assert.match(botao, /Cancelar/)
    assert.match(botao, /Excluir/)
    assert.match(botao, /bg-red-600/)
    assert.match(botao, /role="dialog"/)
    assert.match(botao, /usuários associados/)
    assert.match(botao, /Os vínculos serão removidos/)
    assert.match(botao, /function fechar\(\)/)
    assert.match(botao, /if \(excluindo\) return/)
    assert.match(botao, /disabled=\{excluindo \|\| carregandoContagem \|\| quantidade == null\}/)
    assert.match(botao, /Inative o dashboard antes de excluir/)
    assert.match(botao, /Trash2/)
    assert.doesNotMatch(botao, /excluirDashboard\(id\).*Cancelar/)
  })

  it('exclui só inativo da sessão, confirma um registro e não apaga associações à parte', () => {
    const actions = fonte('src/app/(app)/cockpit/administracao/dashboards/actions.ts')
    const migration = fonte('supabase/migrations/20261228210000_v04_dash_excluir_inativo.sql')
    const p07 = fonte('supabase/migrations/20261222250000_p07_dash_usuario_configuracoes.sql')
    const excluir = actions.slice(
      actions.indexOf('export async function excluirDashboard'),
      actions.indexOf('export async function salvarAssociacoesUsuario'),
    )
    const contar = actions.slice(
      actions.indexOf('export async function contarAssociacoesDashboard'),
      actions.indexOf('export async function excluirDashboard'),
    )

    assert.match(contar, /contextoAdminDashboard/)
    assert.match(contar, /\.eq\('empresa_id', ctx\.empresaId\)/)
    assert.match(contar, /count: 'exact', head: true/)
    assert.match(excluir, /contextoAdminDashboard/)
    assert.match(excluir, /idDashboardValido/)
    assert.match(excluir, /atual\.ativo !== false/)
    assert.match(excluir, /\.delete\(\)/)
    assert.match(excluir, /\.eq\('id', dashboardId\)/)
    assert.match(excluir, /\.eq\('empresa_id', ctx\.empresaId\)/)
    assert.match(excluir, /\.eq\('ativo', false\)/)
    assert.match(excluir, /data\.length !== 1/)
    assert.doesNotMatch(excluir, /dash_usuario_configuracoes/)
    assert.doesNotMatch(actions, /createAdminClient|service_role/)
    assert.match(migration, /dash_configuracoes_delete_admin/)
    assert.match(migration, /dash_eh_admin_empresa_ativa\(\)/)
    assert.match(migration, /empresa_id = public\.current_empresa_id\(\)/)
    assert.match(migration, /ativo = false/)
    assert.match(migration, /GRANT DELETE ON TABLE public\.dash_configuracoes TO authenticated/)
    assert.doesNotMatch(migration, /GRANT DELETE ON TABLE public\.dash_configuracoes TO (anon|service_role|PUBLIC)/)
    assert.doesNotMatch(migration, /DROP POLICY.*dash_configuracoes_(select|insert|update)_admin/)
    assert.match(p07, /ON DELETE CASCADE/)
    assert.match(p07, /dash_usuario_configuracoes_dashboard_fk/)
  })

  it('preserva seleção alternativa quando o dashboard inicial deixa de existir', () => {
    const selecao = resolverSelecaoDashboardHome({
      parametro: undefined,
      associacoes: [{ dashboard_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', inicial: false }],
      dashboards: [
        {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          empresa_id: ADMIN_TODOS.empresa_id,
          nome: 'Restante',
          ativo: true,
          componentes: [{ codigo: 'EST-01', formato: 'card', ordem: 1, largura: 3 }],
        },
      ],
      usuario: {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        empresa_id: ADMIN_TODOS.empresa_id,
        role_global: 'admin',
        ativo: true,
        grupos_acesso: ADMIN_TODOS.grupos_acesso,
      },
      addons: ADMIN_TODOS.addons,
      empresaId: ADMIN_TODOS.empresa_id,
    })

    assert.equal(selecao.modo, 'personalizado')
    if (selecao.modo === 'personalizado') {
      assert.equal(selecao.dashboardId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    }
  })
})
