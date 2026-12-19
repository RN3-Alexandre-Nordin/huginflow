import { expect, resetUi, test } from '../fixtures'
import { ensureAuthenticated } from '../helpers/auth'
import { hideDevOverlays } from '../helpers/overlays'

test.describe.configure({ mode: 'serial' })

const OMNI_SLUGS = ['omni-fila', 'omni-sla', 'omni-volume', 'omni-heatmap']

test.describe('Relatórios e Analytics', () => {
  test('[UI-BI-01] Relatórios do Omni e do Workflow abrem do catálogo sem erro', async ({ page }) => {
    await resetUi(page)
    await ensureAuthenticated(page)
    await page.goto('/cockpit/relatorios', { waitUntil: 'domcontentloaded' })
    await hideDevOverlays(page)

    await expect(page.getByTestId('reports-hub')).toBeVisible()
    await expect(page.getByTestId('report-card-omni-fila')).toBeVisible()
    await expect(page.getByTestId('report-card-wf-receita')).toBeVisible()

    for (const slug of OMNI_SLUGS) {
      await page.goto(`/cockpit/relatorios/${slug}`, { waitUntil: 'domcontentloaded' })
      await hideDevOverlays(page)
      await expect(page.getByTestId(`report-page-${slug}`)).toBeVisible()
      await expect(page.locator('table').first()).toBeVisible()
      await expect(page.getByTestId('report-error')).toHaveCount(0)
    }
  })
})
