import { expect, resetUi, test } from '../fixtures'
import { ensureAuthenticated } from '../helpers/auth'
import { assertDevTestTarget } from '../helpers/env'
import { hideDevOverlays } from '../helpers/overlays'

test.describe.configure({ mode: 'serial' })

test.describe('Dashboard do gestor', () => {
  test.beforeEach(async ({ page }) => {
    assertDevTestTarget()
    await resetUi(page)
    await ensureAuthenticated(page)
    await page.goto('/cockpit', { waitUntil: 'domcontentloaded' })
    await hideDevOverlays(page)
  })

  test('[UI-DASH-01] home gerencial carrega dashboard associado ou estado vazio homologado', async ({
    page,
  }) => {
    await expect(page.getByTestId('cockpit-main')).toBeVisible()
    await expect(page.getByTestId('manager-dashboard')).toHaveCount(0)
    await expect(page.getByTestId('manager-kpi-vendas')).toHaveCount(0)
    await expect(page.getByTestId('manager-kpi-cards')).toHaveCount(0)
    await expect(page.getByTestId('manager-kpi-chats')).toHaveCount(0)
    await expect(page.getByTestId('manager-kpi-gargalos')).toHaveCount(0)
    await expect(page.getByTestId('dashboard-home-padrao')).toHaveCount(0)

    const personalizado = page.getByTestId('dashboard-home-personalizado')
    const vazio = page.getByTestId('dashboard-home-vazio')
    await expect(personalizado.or(vazio)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('dashboard-home-recusado')).toHaveCount(0)
    await expect(page.getByTestId('dashboard-home-erro')).toHaveCount(0)

    if (await personalizado.isVisible()) {
      await expect(page.getByTestId('dashboard-home-grade')).toBeVisible()
      const widgets = page.locator(
        [
          '[data-testid^="dashboard-card-"]',
          '[data-testid^="dashboard-lista-"]',
          '[data-testid^="dashboard-barras-"]',
          '[data-testid^="dashboard-linhas-"]',
          '[data-testid^="dashboard-rosca-"]',
        ].join(', '),
      )
      await expect(widgets.first()).toBeVisible({ timeout: 30_000 })
      await expect(widgets.first()).not.toHaveText('')
    } else {
      await expect(vazio).toContainText('Nenhum dashboard ativo e autorizado está associado a este usuário.')
      await expect(page.getByTestId('dashboard-home-configurar')).toBeVisible()
    }
  })
})
