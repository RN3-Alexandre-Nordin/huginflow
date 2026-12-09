import { test, expect, resetUi } from '../fixtures'
import { ensureAuthenticated } from '../helpers/auth'
import { openFirstCardHub } from '../helpers/kanban'
import { hideDevOverlays } from '../helpers/overlays'

test.describe.configure({ mode: 'serial' })

test.describe('Card hub', () => {
  test.beforeEach(async ({ page }) => {
    await resetUi(page)
    await ensureAuthenticated(page)
  })

  test('[UI-CARD-01] Abrir modal (Gestão do Card)', async ({ page }) => {
    await openFirstCardHub(page)
    await expect(page.getByTestId('card-modal')).toBeVisible()
  })

  test('[UI-CARD-02] Hub: Responsável, Prazo, Cliente', async ({ page }) => {
    await openFirstCardHub(page)
    const meta = page.getByTestId('hub-meta')
    await expect(meta).toBeVisible()
    await expect(meta.getByText('Responsável', { exact: true })).toBeVisible()
    await expect(meta.getByText('Prazo', { exact: true })).toBeVisible()
    await expect(meta.getByText('Cliente', { exact: true })).toBeVisible()
  })

  test('[UI-CARD-03] Hub: Observações + Salvar', async ({ page }) => {
    await openFirstCardHub(page)
    await hideDevOverlays(page)
    await expect(page.getByTestId('hub-observacoes')).toBeVisible()
    await expect(page.getByTestId('hub-observacoes').getByText('Observações')).toBeVisible()
    await expect(page.getByTestId('hub-observacoes-salvar')).toBeVisible()
  })

  test('[UI-CARD-04] Hub: painel Anexos (clipe + Ver)', async ({ page }) => {
    await openFirstCardHub(page)
    await hideDevOverlays(page)
    const strip = page.getByTestId('hub-attachments-strip')
    if (!(await strip.count())) {
      test.skip(true, 'Usuário sem permissão de anexos')
    }
    await expect(strip).toBeVisible()
    await expect(page.getByTestId('hub-attachments-clip')).toBeVisible()
    await expect(page.getByTestId('hub-attachments-ver')).toBeVisible()
  })

  test('[UI-CARD-05] Hub: 4 ações na mesma linha', async ({ page }) => {
    await openFirstCardHub(page)
    await hideDevOverlays(page)
    const actions = page.getByTestId('hub-actions')
    await expect(actions).toBeVisible()
    await expect(page.getByTestId('hub-action-encaminhar')).toBeVisible()
    await expect(page.getByTestId('hub-action-whatsapp')).toBeVisible()
    await expect(page.getByTestId('hub-action-editar')).toBeVisible()
    await expect(page.getByTestId('hub-action-chat')).toBeVisible()

    const box = await actions.boundingBox()
    expect(box?.height ?? 999).toBeLessThan(90)
  })

  test('[UI-CARD-06] Tela Anexos exibe área de upload', async ({ page }) => {
    await openFirstCardHub(page)
    await hideDevOverlays(page)
    await page.getByTestId('hub-attachments-ver').click()

    await expect(page.getByTestId('card-attachments-panel')).toBeVisible()
    await expect(page.getByTestId('card-attachments-upload')).toBeVisible()
    await expect(page.getByTestId('card-attachments-file-input')).toBeEnabled()
  })

  test('[UI-CARD-07] Encaminhar exibe Departamento destino', async ({ page }) => {
    await openFirstCardHub(page)
    await hideDevOverlays(page)
    await page.getByTestId('hub-action-encaminhar').click()

    await expect(page.getByTestId('card-redirect-panel')).toBeVisible()
    await expect(page.getByTestId('card-redirect-mode-department')).toBeVisible()
    await expect(page.getByTestId('card-redirect-department-select')).toBeVisible()
    await expect(page.getByTestId('card-redirect-department-select')).toBeEnabled()
  })
})
