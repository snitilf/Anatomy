import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { everyState, seedFolder } from './states.ts'

async function openShortener(page: Page) {
  const { text, layer } = await everyState()
  await seedFolder(page, text, { ...layer, notes: [], answers: [] })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

test('Cmd+X deletes the selected circle, and Cmd+Z brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShortener(page)
  const map = await page.locator('.react-flow').boundingBox()
  if (!map) throw new Error('no map')
  await page.getByRole('toolbar', { name: 'Whiteboard tools' }).getByRole('button', { name: 'Circle' }).click()
  await page.mouse.move(map.x + 60, map.y + map.height - 200)
  await page.mouse.down()
  await page.mouse.move(map.x + 220, map.y + map.height - 100, { steps: 8 })
  await page.mouse.up()
  const mark = page.locator('[data-mark]')
  await expect(mark).toHaveCount(1)
  await expect(mark).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('ControlOrMeta+x')
  await expect(mark).toHaveCount(0)
  await expect(page.getByText('Circle deleted')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(mark).toHaveCount(1)
})

test('Delete on a part of the agent says why it stays, and a second press shows one message', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShortener(page)
  await page.locator('.react-flow__node-card').first().click()
  await page.keyboard.press('Delete')
  const toast = page.getByText('Your agent made this part. Add a note to ask for a change.')
  await expect(toast).toBeVisible()
  await page.keyboard.press('Delete')
  await expect(toast).toHaveCount(1)
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
})
