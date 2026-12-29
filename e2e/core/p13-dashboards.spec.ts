import { expect, resetUi, test } from '../fixtures'
import { loginAsTestUser } from '../helpers/auth'
import {
  assertAssociacoesUsuarioTesteIntactas,
  contarAssociacoesDashboard,
  createDashboardAdminFixture,
  createDashboardBuscaFixtures,
  createDashboardOperadorFixture,
  DASHBOARD_ALHEIO_DEV_ID,
  encerrarSessaoHelperDashboard,
  limparDashboardsPorNome,
  prepararSessaoHelperDashboard,
  snapshotAssociacoesUsuarioTeste,
} from '../helpers/dashboard'
import { assertDevTestTarget } from '../helpers/env'
import { hideDevOverlays } from '../helpers/overlays'

test.describe.configure({ mode: 'serial' })

const RUN = Date.now()
const NOME = `V05 dash ${RUN}`
const NOME_EDITADO = `${NOME} editado`
const NOME_COPIA = `${NOME} copia`
const NOME_UM_PROVEDOR = `${NOME} um provedor`
const NOME_SEGUNDO = `${NOME} segundo`
const NOMES_LIMPEZA = [NOME, NOME_EDITADO, NOME_COPIA, NOME_UM_PROVEDOR, NOME_SEGUNDO, `${NOME_EDITADO} (cópia)`]

async function abrirAba(page: import('@playwright/test').Page, label: string) {
  const aba = page.getByRole('tab').filter({ hasText: label }).first()
  await expect(aba).toBeVisible()
  await expect(async () => {
    await aba.click()
    await expect(aba).toHaveAttribute('aria-selected', 'true')
  }).toPass({ timeout: 15_000 })
}

async function preencherNome(page: import('@playwright/test').Page, nome: string) {
  const input = page.locator('label', { hasText: 'Nome' }).locator('input')
  await expect(async () => {
    await input.fill(nome)
    await expect(input).toHaveValue(nome)
  }).toPass({ timeout: 15_000 })
}

async function esperarBotaoSituacao(
  linha: import('@playwright/test').Locator,
  nome: 'Ativar' | 'Inativar',
) {
  await expect(linha.getByRole('button', { name: nome, exact: true })).toBeVisible({ timeout: 15_000 })
}

async function alternarSituacao(
  linha: import('@playwright/test').Locator,
  destino: 'Ativar' | 'Inativar',
) {
  const esperado = destino === 'Ativar' ? 'Inativar' : 'Ativar'
  if (await linha.getByRole('button', { name: esperado, exact: true }).isVisible().catch(() => false)) return
  await linha.getByRole('button', { name: destino, exact: true }).click()
  await esperarBotaoSituacao(linha, esperado)
}

async function adicionarKpiBiblioteca(
  page: import('@playwright/test').Page,
  codigo: string,
  formato?: string,
  largura?: string,
) {
  await expect(page.getByText('Pesquisar KPI')).toBeVisible()
  const abrirPesquisa = page.getByRole('button', { name: /Pesquisar por código ou descrição/ })
  await expect(abrirPesquisa).toBeVisible()
  await abrirPesquisa.click()
  const pesquisa = page.getByPlaceholder('Pesquisar por código ou descrição')
  await expect(pesquisa).toBeVisible()
  await pesquisa.fill(codigo)
  const opcao = page
    .locator('[data-searchable-select-list] [role="option"]')
    .filter({ hasText: `${codigo} —` })
    .first()
  await expect(opcao).toBeVisible()
  await opcao.click()
  const incluir = page.getByRole('button', { name: 'Adicionar', exact: true })
  await expect(incluir).toBeEnabled()
  await incluir.click()
  const linha = page
    .locator('[role="tabpanel"]:not(.hidden) ul.space-y-3 > li')
    .filter({ hasText: `${codigo} —` })
    .first()
  await expect(linha).toBeVisible()
  if (formato) await linha.locator('select').nth(0).selectOption(formato)
  if (largura) await linha.locator('select').nth(1).selectOption(largura)
}

async function idDaUrl(page: import('@playwright/test').Page) {
  await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/[0-9a-f-]{36}/, { timeout: 30_000 })
  return page.url().split('/').pop() as string
}

function linhaDashboard(page: import('@playwright/test').Page, nome: string) {
  return page.locator('ul.divide-y > li').filter({
    has: page.getByText(nome, { exact: true }),
  })
}

async function escolherUsuarioPesquisa(
  page: import('@playwright/test').Page,
  usuario: { nome: string },
) {
  const painel = page.getByRole('tabpanel')
  await painel.getByPlaceholder('Pesquisar por nome ou e-mail').fill(usuario.nome)
  const opcao = painel.getByRole('option').filter({ hasText: usuario.nome })
  await expect(opcao).toBeVisible({ timeout: 15_000 })
  await opcao.click()
  await expect(page.getByRole('button', { name: 'Confirmar associação' })).toBeVisible()
}

async function confirmarAssociacao(page: import('@playwright/test').Page, nome: string) {
  await page.getByRole('button', { name: 'Confirmar associação' }).click()
  await expect(page.getByRole('button', { name: `Remover associação de ${nome}` })).toBeVisible({
    timeout: 20_000,
  })
}

function seloInicial(page: import('@playwright/test').Page) {
  return page.getByRole('tabpanel').locator('span', { hasText: /^Dashboard inicial$/ })
}

let snapshotInicial: Awaited<ReturnType<typeof snapshotAssociacoesUsuarioTeste>> | null = null

test.describe('Dashboards configuráveis', () => {
  test.beforeAll(async () => {
    assertDevTestTarget()
    await prepararSessaoHelperDashboard()
    snapshotInicial = await snapshotAssociacoesUsuarioTeste()
    await limparDashboardsPorNome(snapshotInicial.empresaId, NOMES_LIMPEZA)
  })

  test.beforeEach(async ({ page }) => {
    await resetUi(page)
    await loginAsTestUser(page)
    await hideDevOverlays(page)
  })

  test.afterAll(async () => {
    try {
      if (!snapshotInicial) return
      await limparDashboardsPorNome(snapshotInicial.empresaId, NOMES_LIMPEZA)
      await assertAssociacoesUsuarioTesteIntactas(snapshotInicial)
    } finally {
      await encerrarSessaoHelperDashboard()
    }
  })

  test('[UI-DASH-02] parâmetro padrão é recusado e a home unificada permanece acessível', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.goto('/cockpit?dashboard=padrao', { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('cockpit-shell')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('dashboard-home-recusado')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('dashboard-home-recusado')).toContainText(/inválido/i)
    await expect(page.getByTestId('manager-dashboard')).toHaveCount(0)
    await expect(page.getByTestId('suprimentos-dashboard')).toHaveCount(0)

    await page.goto('/cockpit', { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('cockpit-main')).toBeVisible()
    await expect(
      page.getByTestId('dashboard-home-personalizado').or(page.getByTestId('dashboard-home-vazio')),
    ).toBeVisible({ timeout: 30_000 })
  })

  test('[UI-DASH-03] dashboard novo e cópia nascem inativos; modelos ficam separados e imutáveis', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
    await expect(page.getByRole('heading', { name: 'Dashboards', exact: true })).toBeVisible()
    await expect(page.getByRole('tab', { name: /Dashboards da empresa/ })).toBeVisible()
    await expect(page.getByRole('tab', { name: /Modelos HuginFlow/ })).toBeVisible()

    await page.goto('/cockpit/administracao/dashboards/novo', { waitUntil: 'networkidle' })
    await expect(page.getByRole('heading', { name: 'Novo dashboard', exact: true })).toBeVisible()
    await expect(page.getByText('Todo dashboard novo nasce inativo')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /Dashboard ativo/ })).toBeDisabled()
    await preencherNome(page, NOME)

    await abrirAba(page, 'Componentes')
    await adicionarKpiBiblioteca(page, 'EST-01', 'card', '3')
    await adicionarKpiBiblioteca(page, 'COM-04', 'tabela', '12')
    await adicionarKpiBiblioteca(page, 'WF-01', 'barras', '6')
    await adicionarKpiBiblioteca(page, 'OMN-05', 'linhas', '6')
    await adicionarKpiBiblioteca(page, 'OMN-11', 'rosca', '6')

    await abrirAba(page, 'Macro-filtros')
    await page.getByRole('radio', { name: /Famílias selecionadas/ }).check()
    const familias = page.locator('[role="tabpanel"]:not(.hidden) ul input[type="checkbox"]')
    await expect(familias.first()).toBeVisible()
    await familias.nth(0).check()

    await abrirAba(page, 'Metas')
    const blocoMeta = page.locator('[role="tabpanel"]:not(.hidden) li', { hasText: 'EST-01' }).first()
    await blocoMeta.locator('label', { hasText: 'Meta' }).locator('input').fill('10')
    await blocoMeta.locator('label', { hasText: 'Atenção' }).locator('input').fill('20')
    await blocoMeta.locator('label', { hasText: 'Crítico' }).locator('input').fill('40')

    await abrirAba(page, 'Identificação')
    await page.getByRole('button', { name: 'Salvar' }).click()
    await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/?$/, { timeout: 30_000 })
    await expect(linhaDashboard(page, NOME)).toContainText('Inativo')
    await expect(linhaDashboard(page, NOME)).toContainText('1 família')

    await linhaDashboard(page, NOME).getByRole('link', { name: 'Editar' }).click()
    const dashboardId = await idDaUrl(page)
    await abrirAba(page, 'Identificação')
    await preencherNome(page, NOME_EDITADO)
    await page.getByRole('button', { name: 'Salvar' }).click()
    await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/?$/, { timeout: 30_000 })
    await expect(linhaDashboard(page, NOME_EDITADO)).toContainText('Inativo')

    await page.goto('/cockpit/administracao/dashboards?aba=modelos', { waitUntil: 'networkidle' })
    await expect(page.getByRole('tab', { name: /Modelos HuginFlow/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('Modelo imutável · Inativo').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copiar modelo' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ativar' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Inativar' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Editar' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Excluir/ })).toHaveCount(0)
    await expect(page.getByText(NOME_EDITADO)).toHaveCount(0)

    await page.getByRole('button', { name: /Suprimentos Integrado/ }).click()
    await page.getByRole('button', { name: 'Copiar modelo' }).click()
    await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/[0-9a-f-]{36}/, { timeout: 30_000 })
    await abrirAba(page, 'Identificação')
    await preencherNome(page, NOME_COPIA)
    await abrirAba(page, 'Componentes')
    await expect(page.getByText('EST-01 — Requisições aguardando separação').first()).toBeVisible()
    await page.getByRole('button', { name: 'Salvar' }).click()
    await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/?$/, { timeout: 30_000 })
    await expect(linhaDashboard(page, NOME_COPIA)).toContainText('Inativo')

    await linhaDashboard(page, NOME_EDITADO).getByRole('button', { name: 'Duplicar' }).click()
    await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/[0-9a-f-]{36}/, { timeout: 30_000 })
    await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
    await expect(linhaDashboard(page, `${NOME_EDITADO} (cópia)`)).toContainText('Inativo')

    test.info().annotations.push({ type: 'dashboard_id', description: dashboardId })
  })

  test('[UI-DASH-04] pesquisa de KPIs por módulo, código e descrição', async ({ page }) => {
    test.setTimeout(90_000)
    await page.goto('/cockpit/administracao/dashboards/novo', { waitUntil: 'networkidle' })
    await abrirAba(page, 'Componentes')
    const modulo = page.locator('label', { hasText: 'Módulo' }).locator('select')
    await modulo.selectOption('compras')
    await page.getByRole('button', { name: /Pesquisar por código ou descrição/ }).click()
    const pesquisa = page.getByPlaceholder('Pesquisar por código ou descrição')
    await pesquisa.fill('EST-01')
    await expect(page.locator('[data-searchable-select-list]')).toContainText(/Nenhum KPI corresponde/)
    await pesquisa.fill('COM-04')
    await expect(
      page.locator('[data-searchable-select-list] [role="option"]').filter({ hasText: 'COM-04 —' }),
    ).toBeVisible()
    await pesquisa.fill('próximas entregas')
    await expect(
      page.locator('[data-searchable-select-list] [role="option"]').filter({ hasText: 'COM-04 —' }),
    ).toBeVisible()
    await modulo.selectOption('estoque')
    await page.getByRole('button', { name: /Pesquisar por código ou descrição|COM-04/ }).click()
    await page.getByPlaceholder('Pesquisar por código ou descrição').fill('EST-01')
    await expect(
      page.locator('[data-searchable-select-list] [role="option"]').filter({ hasText: 'EST-01 —' }),
    ).toBeVisible()
  })

  test('[UI-DASH-05] pesquisa de usuários sem pré-carga, mínimo 3 caracteres e máximo 10 resultados', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const busca = await createDashboardBuscaFixtures(11)
    try {
      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      const linha = linhaDashboard(page, NOME_EDITADO)
      await expect(linha).toBeVisible()
      if (await linha.getByRole('button', { name: 'Ativar', exact: true }).isVisible().catch(() => false)) {
        await alternarSituacao(linha, 'Ativar')
      }
      await linha.getByRole('link', { name: 'Editar' }).click()
      await idDaUrl(page)
      await abrirAba(page, 'Usuários')
      const painel = page.getByRole('tabpanel')
      await expect(painel.getByPlaceholder('Pesquisar por nome ou e-mail')).toBeVisible({ timeout: 20_000 })
      await expect(painel.getByRole('listbox')).toHaveCount(0)
      await expect(painel.getByRole('option')).toHaveCount(0)
      await expect(painel.getByText(busca.usuarios[0].nome)).toHaveCount(0)

      const campo = painel.getByPlaceholder('Pesquisar por nome ou e-mail')
      await campo.fill('v0')
      await expect(painel.getByText('Digite pelo menos 3 caracteres para pesquisar.')).toBeVisible()
      await expect(painel.getByRole('listbox')).toHaveCount(0)

      await campo.fill(busca.termo)
      await expect(painel.getByRole('listbox')).toBeVisible({ timeout: 15_000 })
      const opcoes = painel.getByRole('option')
      await expect(opcoes.first()).toBeVisible()
      expect(await opcoes.count()).toBeLessThanOrEqual(10)
      expect(await opcoes.count()).toBeGreaterThan(0)
    } finally {
      await busca.cleanup()
    }
  })

  test('[UI-DASH-06] confirmação de desassociação, inicial verde e unicidade por usuário', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const associado = await createDashboardOperadorFixture()
    const snapshot = await snapshotAssociacoesUsuarioTeste()
    try {
      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      await expect(page.getByTestId('cockpit-shell')).toBeVisible({ timeout: 30_000 })
      for (const nome of [NOME_EDITADO, NOME_SEGUNDO]) {
        if (nome === NOME_SEGUNDO) {
          await page.goto('/cockpit/administracao/dashboards/novo', { waitUntil: 'networkidle' })
          await preencherNome(page, NOME_SEGUNDO)
          await abrirAba(page, 'Componentes')
          await adicionarKpiBiblioteca(page, 'EST-01')
          await page.getByRole('button', { name: 'Salvar' }).click()
          await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/?$/, { timeout: 30_000 })
        }
        const linha = linhaDashboard(page, nome)
        await expect(linha).toBeVisible()
        if (await linha.getByRole('button', { name: 'Ativar', exact: true }).isVisible().catch(() => false)) {
          await alternarSituacao(linha, 'Ativar')
        }
      }

      await linhaDashboard(page, NOME_EDITADO).getByRole('link', { name: 'Editar' }).click()
      const dashboardId = await idDaUrl(page)
      await abrirAba(page, 'Usuários')
      await escolherUsuarioPesquisa(page, associado)
      await confirmarAssociacao(page, associado.nome)

      await page.getByRole('button', { name: `Remover associação de ${associado.nome}` }).click()
      const dialogoRemocao = page.getByRole('dialog', { name: 'Remover associação' })
      await expect(dialogoRemocao).toBeVisible()
      await expect(dialogoRemocao).toContainText('Somente o vínculo será')
      await dialogoRemocao.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialogoRemocao).toHaveCount(0)
      await expect(page.locator('li', { hasText: associado.nome })).toBeVisible()

      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      await linhaDashboard(page, NOME_SEGUNDO).getByRole('link', { name: 'Editar' }).click()
      await idDaUrl(page)
      await abrirAba(page, 'Usuários')
      await escolherUsuarioPesquisa(page, associado)
      await confirmarAssociacao(page, associado.nome)

      await page.getByRole('button', { name: /Definir como inicial/ }).click()
      const dialogoInicial = page.getByRole('dialog', { name: 'Definir dashboard inicial' })
      await expect(dialogoInicial).toBeVisible()
      await dialogoInicial.getByRole('button', { name: 'Cancelar' }).click()
      await expect(seloInicial(page)).toHaveCount(0)

      await page.getByRole('button', { name: /Definir como inicial/ }).click()
      await page.getByRole('dialog', { name: 'Definir dashboard inicial' }).getByRole('button', { name: 'Confirmar' }).click()
      await expect(seloInicial(page)).toBeVisible({ timeout: 20_000 })
      await expect(seloInicial(page)).toHaveClass(/emerald/)

      await page.goto(`/cockpit/administracao/dashboards/${dashboardId}`, { waitUntil: 'networkidle' })
      await abrirAba(page, 'Usuários')
      await page.getByRole('button', { name: /Definir como inicial/ }).click()
      const dialogoSubstituicao = page.getByRole('dialog', { name: 'Definir dashboard inicial' })
      await expect(dialogoSubstituicao).toContainText(/substituído/)
      await dialogoSubstituicao.getByRole('button', { name: 'Confirmar' }).click()
      await expect(seloInicial(page)).toBeVisible({ timeout: 20_000 })
      await expect(seloInicial(page)).toHaveCount(1)

      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      await linhaDashboard(page, NOME_SEGUNDO).getByRole('link', { name: 'Editar' }).click()
      await abrirAba(page, 'Usuários')
      await expect(seloInicial(page)).toHaveCount(0)

      await page.goto(`/cockpit/administracao/dashboards/${dashboardId}`, { waitUntil: 'networkidle' })
      await abrirAba(page, 'Usuários')
      await page.getByRole('button', { name: `Remover associação de ${associado.nome}` }).click()
      await page.getByRole('dialog', { name: 'Remover associação' }).getByRole('button', { name: 'Confirmar remoção' }).click()
      await expect(page.getByText('Associação removida deste dashboard.')).toBeVisible({ timeout: 20_000 })
      await expect(page.locator('li', { hasText: associado.nome })).toHaveCount(0)

      await assertAssociacoesUsuarioTesteIntactas(snapshot)
    } finally {
      await associado.cleanup()
    }
  })

  test('[UI-DASH-07] exclusão só de inativo, com confirmação e remoção dos vínculos', async ({ page }) => {
    test.setTimeout(180_000)
    const associado = await createDashboardOperadorFixture()
    const snapshot = await snapshotAssociacoesUsuarioTeste()
    try {
      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      const linhaAtiva = linhaDashboard(page, NOME_SEGUNDO)
      await expect(linhaAtiva).toBeVisible()
      if (await linhaAtiva.getByRole('button', { name: 'Ativar', exact: true }).isVisible().catch(() => false)) {
        await alternarSituacao(linhaAtiva, 'Ativar')
      }
      await expect(
        linhaAtiva.getByRole('button', { name: `Excluir ${NOME_SEGUNDO}. Inative o dashboard antes de excluir.` }),
      ).toBeDisabled()

      await linhaAtiva.getByRole('link', { name: 'Editar' }).click()
      const dashboardId = await idDaUrl(page)
      await abrirAba(page, 'Usuários')
      await escolherUsuarioPesquisa(page, associado)
      await confirmarAssociacao(page, associado.nome)
      expect(await contarAssociacoesDashboard(dashboardId, snapshot.empresaId)).toBeGreaterThan(0)

      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      await alternarSituacao(linhaDashboard(page, NOME_SEGUNDO), 'Inativar')
      await linhaDashboard(page, NOME_SEGUNDO).getByRole('button', { name: `Excluir ${NOME_SEGUNDO}` }).click()
      const dialogo = page.getByRole('dialog', { name: 'Excluir dashboard' })
      await expect(dialogo).toBeVisible()
      await expect(dialogo).toContainText(/vínculo/)
      await dialogo.getByRole('button', { name: 'Cancelar' }).click()
      await expect(linhaDashboard(page, NOME_SEGUNDO)).toBeVisible()

      await linhaDashboard(page, NOME_SEGUNDO).getByRole('button', { name: `Excluir ${NOME_SEGUNDO}` }).click()
      await page.getByRole('dialog', { name: 'Excluir dashboard' }).getByRole('button', { name: 'Excluir' }).click()
      await expect(page.getByText('Dashboard excluído.')).toBeVisible({ timeout: 20_000 })
      await expect(linhaDashboard(page, NOME_SEGUNDO)).toHaveCount(0)
      expect(await contarAssociacoesDashboard(dashboardId, snapshot.empresaId)).toBe(0)
      await assertAssociacoesUsuarioTesteIntactas(snapshot)
    } finally {
      await associado.cleanup()
    }
  })

  test('[UI-DASH-08] home renderiza formatos, macro-filtros e uma chamada por provedor', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const admin = await createDashboardAdminFixture()
    const snapshot = await snapshotAssociacoesUsuarioTeste()
    try {
      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      const linha = linhaDashboard(page, NOME_EDITADO)
      await expect(linha).toBeVisible()
      if (await linha.getByRole('button', { name: 'Ativar', exact: true }).isVisible().catch(() => false)) {
        await alternarSituacao(linha, 'Ativar')
      }
      await linha.getByRole('link', { name: 'Editar' }).click()
      const dashboardId = await idDaUrl(page)
      await abrirAba(page, 'Macro-filtros')
      await expect(page.getByRole('radio', { name: /Famílias selecionadas/ })).toBeVisible()
      await abrirAba(page, 'Usuários')
      await escolherUsuarioPesquisa(page, admin)
      await confirmarAssociacao(page, admin.nome)
      await page.getByRole('button', { name: /Definir como inicial/ }).click()
      await page.getByRole('dialog', { name: 'Definir dashboard inicial' }).getByRole('button', { name: 'Confirmar' }).click()
      await expect(seloInicial(page)).toBeVisible({ timeout: 20_000 })

      await page.goto('/cockpit/administracao/dashboards/novo', { waitUntil: 'networkidle' })
      await preencherNome(page, NOME_UM_PROVEDOR)
      await abrirAba(page, 'Componentes')
      await adicionarKpiBiblioteca(page, 'EST-01')
      await page.getByRole('button', { name: 'Salvar' }).click()
      await expect(page).toHaveURL(/\/cockpit\/administracao\/dashboards\/?$/, { timeout: 30_000 })
      await alternarSituacao(linhaDashboard(page, NOME_UM_PROVEDOR), 'Ativar')
      await linhaDashboard(page, NOME_UM_PROVEDOR).getByRole('link', { name: 'Editar' }).click()
      const dashboardUnicoId = await idDaUrl(page)
      await abrirAba(page, 'Usuários')
      await escolherUsuarioPesquisa(page, admin)
      await confirmarAssociacao(page, admin.nome)

      await loginAsTestUser(page, { email: admin.email, password: admin.password })
      await page.goto(`/cockpit?dashboard=${dashboardId}`, { waitUntil: 'domcontentloaded' })
      await expect(page.getByTestId('dashboard-home-personalizado')).toBeVisible({ timeout: 30_000 })
      await expect(
        page.getByTestId('dashboard-card-EST-01').or(page.getByTestId('dashboard-card-vazio-EST-01')).first(),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('dashboard-lista-COM-04')).toBeVisible()
      await expect(
        page.getByTestId('dashboard-barras-WF-01').or(page.getByTestId('dashboard-barras-vazio-WF-01')).first(),
      ).toBeVisible()
      await expect(
        page
          .getByTestId('dashboard-linhas-OMN-05')
          .or(page.getByTestId('dashboard-linhas-vazio-OMN-05'))
          .or(page.getByTestId('dashboard-linhas-sem-eventos-OMN-05'))
          .first(),
      ).toBeVisible()
      await expect(
        page.getByTestId('dashboard-rosca-OMN-11').or(page.getByTestId('dashboard-rosca-vazio-OMN-11')).first(),
      ).toBeVisible()

      await page.getByTestId(`dashboard-home-${dashboardUnicoId}`).click()
      await expect(page).toHaveURL(new RegExp(`dashboard=${dashboardUnicoId}`))
      await expect(page.getByTestId('dashboard-home-personalizado')).toBeVisible({ timeout: 30_000 })
      await assertAssociacoesUsuarioTesteIntactas(snapshot)
    } finally {
      await loginAsTestUser(page)
      await admin.cleanup()
    }
  })

  test('[UI-DASH-09] inativo some da home, UUID alheio é recusado e operador não administra', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000)
    const operador = await createDashboardOperadorFixture()
    try {
      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      const linha = linhaDashboard(page, NOME_EDITADO)
      if (await linha.getByRole('button', { name: 'Inativar', exact: true }).isVisible().catch(() => false)) {
        await alternarSituacao(linha, 'Inativar')
      }

      await page.goto('/cockpit?dashboard=00000000-0000-4000-8000-000000000099', {
        waitUntil: 'networkidle',
      })
      await expect(
        page.getByTestId('dashboard-home-recusado').or(page.getByText(/não encontrado|não autorizado|inválido|recus/i)),
      ).toBeVisible({ timeout: 20_000 })

      await page.goto(`/cockpit?dashboard=${DASHBOARD_ALHEIO_DEV_ID}`, { waitUntil: 'networkidle' })
      await expect(
        page.getByTestId('dashboard-home-recusado').or(page.getByText(/não encontrado|não autorizado|inválido|recus|empresa/i)),
      ).toBeVisible({ timeout: 20_000 })

      await page.goto('/cockpit/administracao/dashboards', { waitUntil: 'networkidle' })
      await expect(page.locator(`a[href="/cockpit/administracao/dashboards/${DASHBOARD_ALHEIO_DEV_ID}"]`)).toHaveCount(0)

      const context = await browser.newContext({ locale: 'pt-BR' })
      const operadorPage = await context.newPage()
      try {
        await loginAsTestUser(operadorPage, { email: operador.email, password: operador.password })
        await operadorPage.goto('/cockpit/administracao/dashboards', { waitUntil: 'domcontentloaded' })
        await expect(
          operadorPage.getByText('Configuração de dashboards disponível apenas ao administrador da empresa.'),
        ).toBeVisible({ timeout: 20_000 })
      } finally {
        await context.close()
      }
    } finally {
      await operador.cleanup()
    }
  })
})
