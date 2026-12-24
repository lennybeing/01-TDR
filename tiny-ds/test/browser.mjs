import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1' } })
try {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    await page.goto(server.resolvedUrls.local[0])
    const button = page.getByRole('button')
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 720 })
      const colors = new Set()
      for (const brand of ['detmir', 'zoozavr', 'eshe']) {
        await page.selectOption('select', brand)
        colors.add(await button.evaluate(el => getComputedStyle(el).backgroundColor))
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      }
      assert.equal(colors.size, 3)
    }
    await button.focus()
    await page.keyboard.press('Enter')
    await page.getByText('Нажатий — 1').waitFor()
    await page.getByRole('checkbox').check()
    assert(await button.isDisabled())
    console.log('Chrome OK')
  } finally {
    await browser.close()
  }
} finally {
  server.httpServer.close()
}
