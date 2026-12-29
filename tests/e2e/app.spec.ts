import { expect, test, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const fx = (n: string) => fileURLToPath(new URL(`../fixtures/${n}`, import.meta.url))
const upload = async (page: Page, a: string, b: string) => {
  await page.getByTestId('file-a').setInputFiles(fx(a))
  await page.getByTestId('file-b').setInputFiles(fx(b))
}
const list = (page: Page) =>
  page.locator('.list li > button:not(.evidence)').evaluateAll((els) =>
    els.map((e) => [e.querySelector('del')?.textContent ?? '', e.querySelector('ins')?.textContent ?? '']),
  )

const DOC = [
  ['five', 'ten'],
  ['九点', '八点半'],
  ['', 'A new café corner is open on the ground floor.'],
  ['闭馆', '开放半天'],
]

test.beforeEach(async ({ page }) => {
  // Everything must come from the page's own origin.
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (/^https?:$/.test(u.protocol)) expect(u.origin, r.url()).toBe(new URL(page.url() === 'about:blank' ? r.url() : page.url()).origin)
  })
  page.on('pageerror', (e) => { throw e })
  await page.goto('./')
})

test('compares pasted text and walks through the changes', async ({ page }) => {
  await page.getByLabel('旧版').fill('周末我们去了海边。\n天气很好。')
  await page.getByLabel('新版').fill('周末我们去了山里。\n天气很好。')
  await page.getByRole('button', { name: '比较', exact: true }).click()
  await expect(page.locator('.sum strong')).toHaveText('1 处改动')
  await expect(page.locator('.split del')).toHaveText('海边')
  await expect(page.locator('.split ins')).toHaveText('山里')
  await page.keyboard.press('n')
  await expect(page.locator('.nav output')).toHaveText('1 / 1')
  await page.getByRole('button', { name: '合并显示' }).click()
  await expect(page.locator('.inline .row p').first()).toHaveText('周末我们去了海边山里。')
})

test('says so when both versions are identical, and offers spacing differences', async ({ page }) => {
  await page.getByLabel('旧版').fill('one two three')
  await page.getByLabel('新版').fill('one  two three')
  await page.getByRole('button', { name: '比较', exact: true }).click()
  await expect(page.locator('.sum strong')).toHaveText('两个版本的文字完全相同')
  await page.getByRole('button', { name: '计入并显示' }).click()
  await expect(page.locator('.sum strong')).toHaveText('1 处改动')
})

for (const [a, b] of [['doc-a.docx', 'doc-b.docx'], ['doc-a.doc', 'doc-b.doc'], ['doc-a.rtf', 'doc-b.odt']])
  test(`compares ${a} with ${b}`, async ({ page }) => {
    await upload(page, a, b)
    await expect(page.locator('.result')).toBeVisible()
    expect(await list(page)).toEqual(DOC)
  })

test('compares a Word file with a PDF', async ({ page }) => {
  await upload(page, 'doc-a.docx', 'doc-b.pdf')
  await expect(page.locator('.result')).toBeVisible()
  // The PDF prints the header first and still shows the deleted words.
  expect(await list(page)).toEqual([['', 'Header 页眉'], ...DOC, ['', 'removed words'], ['Header 页眉', '']])
})

test('compares PDFs with a text layer and marks the original pages', async ({ page }) => {
  await upload(page, 'doc-a.pdf', 'doc-b.pdf')
  await expect(page.locator('.result')).toBeVisible()
  expect(await list(page)).toEqual(DOC)
  await page.getByRole('button', { name: '原件对照' }).click()
  await expect(page.locator('.mark.ins')).toHaveCount(4)
  await expect(page.locator('.mark.del')).toHaveCount(3)
})

/** A PDF with a text layer: one line for each entry, 40 lines to a page. */
const makePdf = (lines: string[]) => {
  const pages = Array.from({ length: Math.ceil(lines.length / 40) }, (_, i) => lines.slice(i * 40, i * 40 + 40))
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  for (const [i, p] of pages.entries()) {
    const body = p.map((x, k) => `BT /F1 11 Tf 60 ${780 - k * 18} Td (${x}) Tj ET`).join('\n')
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${body.length}>>stream\n${body}\nendstream`)
  }
  let out = '%PDF-1.4\n'
  const at = objs.map((o, i) => {
    const pos = out.length
    out += `${i + 1} 0 obj${o}endobj\n`
    return pos
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(out, 'latin1')
}

test('scrolls the original pages together unless switched off', async ({ page }) => {
  const words = 'river stone lantern paper window garden market winter summer bridge'.split(' ')
  const line = (i: number) => `${i}. ${Array.from({ length: 7 }, (_, k) => words[(i * 3 + k * k + (i >> 2)) % 10]).join(' ')}.`
  const a = Array.from({ length: 200 }, (_, i) => line(i))
  // Version B is one page longer from line 60 on, and has a changed word near the end.
  const b = [...a.slice(0, 60), ...Array.from({ length: 40 }, (_, i) => `New ${i}: a boat passes the old harbour at ${i} o'clock.`), ...a.slice(60)]
  b[210] = b[210].replace(/\w+\.$/, 'lighthouse.')
  for (const [id, lines] of [['a', a], ['b', b]] as const) await page.getByTestId(`file-${id}`).setInputFiles({ name: `${id}.pdf`, mimeType: 'application/pdf', buffer: makePdf(lines) })
  await expect(page.locator('.result')).toBeVisible()
  const toggle = page.getByRole('checkbox', { name: '同步滚动' })
  await expect(toggle).toHaveCount(0)
  await page.getByRole('button', { name: '原件对照' }).click()
  await expect(toggle).toBeChecked()

  const cols = page.locator('.col')
  const tops = () => cols.evaluateAll((els) => els.map((e) => e.scrollTop))
  const wheel = async (i: number, dy: number) => {
    await cols.nth(i).hover()
    const before = (await tops())[i]
    await page.mouse.wheel(0, dy)
    await expect.poll(async () => (await tops())[i]).not.toBe(before)
    // Wait until both panels have come to rest.
    let last = ''
    await expect.poll(async () => { const now = String(await tops()); const same = now === last; last = now; return same }, { intervals: [200] }).toBe(true)
    return tops()
  }
  /** Where the changed word near the end stands in each panel. */
  const lastWord = () => cols.evaluateAll((els) => els.map((e) => [...e.querySelectorAll('.mark')].at(-1)!.getBoundingClientRect().top))

  // Off: each side on its own.
  await toggle.uncheck()
  const [a1, b1] = await wheel(0, 500)
  expect(a1).toBeGreaterThan(300)
  expect(b1).toBe(0)

  // On: the other side comes along, in both directions, and stays on the same passage.
  await toggle.check()
  expect((await tops())[0]).toBe(a1)
  expect((await tops())[1]).toBeGreaterThan(300)
  // Let the scroll event of switching it on pass before counting.
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const w = window as unknown as { moves: number[] }
    w.moves = [0, 0]
    document.querySelectorAll('.col').forEach((c, i) => c.addEventListener('scroll', () => w.moves[i]++))
  })
  await cols.nth(0).evaluate((e) => { e.scrollTop = 1500 })
  await page.waitForTimeout(400)
  expect((await tops())[0]).toBe(1500)
  // One move on each side: nothing bounces back.
  expect(await page.evaluate(() => (window as unknown as { moves: number[] }).moves)).toEqual([1, 1])

  const [a2, b2] = await wheel(1, 700)
  expect(a2).toBeGreaterThan(1500)
  expect(b2).toBeGreaterThan(a2)
  // The keys work although the checkbox has the focus.
  await page.keyboard.press('p')
  await expect(page.locator('.mark.on')).toHaveCount(2)
  await expect.poll(async () => { const [x, y] = await lastWord(); return Math.abs(x - y) }).toBeLessThan(2)
  await expect(page.locator('.mark.on').first()).toBeInViewport()
  await wheel(0, -60)
  const [x, y] = await lastWord()
  expect(Math.abs(x - y)).toBeLessThan(12)

  // Still so after the window changes size.
  await page.setViewportSize({ width: 1120, height: 700 })
  await expect.poll(async () => { const [p, q] = await lastWord(); return Math.abs(p - q) }).toBeLessThan(12)

  // Both ends meet.
  await wheel(1, -20_000)
  expect(await tops()).toEqual([0, 0])
  await wheel(0, 20_000)
  expect(await cols.evaluateAll((els) => els.map((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop)))).toEqual([0, 0])

  // Off again.
  await toggle.uncheck()
  const [a3, b3] = await tops()
  const [a4, b4] = await wheel(1, -400)
  expect(a4).toBe(a3)
  expect(b4).toBeLessThan(b3)

  // The page remembers the choice.
  await page.reload()
  await page.getByRole('button', { name: '图片版 PDF 示例' }).waitFor()
  for (const [id, lines] of [['a', a], ['b', b]] as const) await page.getByTestId(`file-${id}`).setInputFiles({ name: `${id}.pdf`, mimeType: 'application/pdf', buffer: makePdf(lines) })
  await page.getByRole('button', { name: '原件对照' }).click()
  await expect(toggle).not.toBeChecked()
})

test('compares spreadsheets and slides', async ({ page }) => {
  await upload(page, 'sheet-a.xls', 'sheet-b.xlsx')
  await expect(page.locator('.result')).toBeVisible()
  expect(await list(page)).toEqual([['12', '15']])
  await page.getByRole('button', { name: '换内容' }).click()
  await upload(page, 'slides-a.pptx', 'slides-b.pptx')
  await expect(page.locator('.fname.b')).toHaveText('slides-b.pptx')
  expect(await list(page)).toEqual([['清理', '加固'], ['300', '450']])
})

test('explains files it cannot read', async ({ page }) => {
  await upload(page, 'locked.docx', 'locked.pdf')
  await expect(page.locator('.pane.a .error')).toContainText('密码')
  await expect(page.locator('.pane.b .error')).toContainText('密码')
  await page.getByTestId('file-a').setInputFiles({ name: 'cut.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n%broken') })
  await expect(page.locator('.pane.a .error')).toContainText('损坏')
})

test('reads GB18030 text and lets the reader change the encoding', async ({ page }) => {
  const gb = Buffer.from([0xcd, 0xbc, 0xca, 0xe9, 0xb9, 0xdd, 0xc3, 0xbf, 0xcc, 0xec, 0xd4, 0xe7, 0xc9, 0xcf, 0xbf, 0xaa, 0xc3, 0xc5, 0xa1, 0xa3])
  await page.getByTestId('file-a').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: gb })
  await page.getByTestId('file-b').setInputFiles({ name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('图书馆每天晚上开门。') })
  await expect(page.locator('.split del')).toHaveText('早上')
  await page.locator('.notices select').selectOption('big5')
  await expect(page.locator('.split del')).not.toHaveText('早上')
})

test('fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 })
  await page.getByRole('button', { name: '文字示例' }).click()
  await expect(page.locator('.inline')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('button', { name: '下一处' }).click()
  await expect(page.locator('.inline ins').first()).toBeInViewport()
})

test('stays usable with a very long document', async ({ page }) => {
  const words = 'river stone light paper window garden market winter summer bridge'.split(' ')
  const para = (i: number, v: number) => Array.from({ length: 60 }, (_, k) => words[(i * 7 + k * (k + i)) % 10] + (v && i % 50 === 7 && k === 30 ? 'X' : '')).join(' ')
  const make = (v: number) => Buffer.from(Array.from({ length: 5000 }, (_, i) => `${i}. ${para(i, v)}`).join('\n'))
  await page.getByTestId('file-a').setInputFiles({ name: 'long-a.txt', mimeType: 'text/plain', buffer: make(0) })
  const t = Date.now()
  await page.getByTestId('file-b').setInputFiles({ name: 'long-b.txt', mimeType: 'text/plain', buffer: make(1) })
  await expect(page.locator('.sum strong')).toHaveText('100 处改动')
  expect(Date.now() - t).toBeLessThan(15_000)
})

test.describe('image-only PDF', () => {
  test.setTimeout(240_000)

  test('reads the text from the picture and reports only real changes', async ({ page }) => {
    await page.getByRole('button', { name: '图片版 PDF 示例' }).click()
    await expect(page.locator('.result')).toBeVisible({ timeout: 200_000 })
    expect(await list(page)).toEqual([
      ['六', '八'],
      ['', '番茄鸡蛋面、'],
      ['', '煎饺、'],
      ['', '，急不来，也停不得'],
      ['', '十一月，小满在街坊的投票里拿到了“最稳的手”，奖品是一双新筷子。'],
    ])
    await expect(page.locator('.notices')).toContainText('没有文字层')
    await expect(page.locator('.evidence canvas').first()).toBeVisible()
  })

  test('finds no change when the same text is set in another width and compressed harder', async ({ page }) => {
    await page.getByTestId('file-a').setInputFiles(fileURLToPath(new URL('../../public/examples/scan-b.pdf', import.meta.url)))
    await page.getByTestId('file-b').setInputFiles(fx('scan-b-reflowed.pdf'))
    await expect(page.locator('.sum strong')).toHaveText('两个版本的文字完全相同', { timeout: 200_000 })
  })

  test('compares a picture with an image-only PDF', async ({ page }) => {
    await page.getByTestId('file-a').setInputFiles(fx('scan-a.jpg'))
    await page.getByTestId('file-b').setInputFiles(fileURLToPath(new URL('../../public/examples/scan-a.pdf', import.meta.url)))
    await expect(page.locator('.sum strong')).toHaveText('两个版本的文字完全相同', { timeout: 200_000 })
  })
})
