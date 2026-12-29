import { describe, expect, it } from 'vitest'
import { boxesFromMap, minAreaRect, type Pixels } from '../../src/ocr/geometry'
import { inkOf, sameInk } from '../../src/ocr/ink'
import { dropFurniture, linesToBlocks, readingOrder, type TextLine } from '../../src/ocr/layout'
import { polish } from '../../src/ocr/polish'

const blank = (w: number, h: number, v = 240): Pixels => ({ w, h, data: new Uint8Array(w * h * 3).fill(v) })
const fill = (p: Pixels, x: number, y: number, w: number, h: number, v = 30) => {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) p.data.fill(v, (j * p.w + i) * 3, (j * p.w + i) * 3 + 3)
  return p
}
const line = (text: string, x: number, y: number, w: number, h = 20, page = 0): TextLine => ({
  page, x, y, w, h, text, xs: Array.from({ length: text.length + 1 }, (_, i) => x + (w * i) / text.length),
})

describe('comparing pictures of text', () => {
  const word = (dx = 0) => fill(fill(fill(blank(120, 40), 10 + dx, 10, 4, 20), 10 + dx, 18, 30, 4), 60 + dx, 8, 5, 24)
  it('ignores position and compression noise', () => {
    const noisy = word(3)
    for (let i = 0; i < noisy.data.length; i++) noisy.data[i] += ((i * 7919) % 25) - 12
    expect(sameInk(inkOf(word()), inkOf(noisy))).toBe(true)
  })
  it('sees a mark the size of a comma', () => {
    expect(sameInk(inkOf(word()), inkOf(fill(word(), 48, 26, 3, 4)))).toBe(false)
  })
})

describe('text detection helpers', () => {
  it('measures slanted boxes', () => {
    const r = minAreaRect([[0, 0], [100, 10], [98, 30], [-2, 20]])
    expect(r.w).toBeGreaterThan(98)
    expect(r.angle).toBeCloseTo(Math.atan2(10, 100), 2)
  })
  it('turns a probability map into one box per blob', () => {
    const m = new Float32Array(100 * 60)
    for (let y = 10; y < 16; y++) for (let x = 10; x < 80; x++) m[y * 100 + x] = 0.9
    for (let y = 40; y < 46; y++) for (let x = 20; x < 50; x++) m[y * 100 + x] = 0.9
    const b = boxesFromMap(m, 100, 60)
    expect(b).toHaveLength(2)
    expect(b[0].p[0][1]).toBeLessThan(10)
  })
  it('restores a long dash the recognizer dropped and unifies punctuation', () => {
    const crop = fill(fill(blank(200, 40), 5, 8, 20, 24), 100, 20, 56, 2)
    const r = polish({ text: '写下!', conf: [1, 1, 1], pos: [0.05, 0.1, 0.3] }, inkOf(crop), 200, 40)
    expect(r.text).toBe('写下！——')
    expect(r.pos).toHaveLength(5)
  })
})

describe('page layout', () => {
  it('reads columns one after the other but tables row by row', () => {
    const col = (x: number, t: string) => [0, 1, 2, 3].map((i) => line(`${t}${i} some words of text`, x, 100 + i * 24, 300))
    const order = readingOrder([...col(400, 'R'), ...col(40, 'L')]).map((l) => l.text.slice(0, 2))
    expect(order).toEqual(['L0', 'L1', 'L2', 'L3', 'R0', 'R1', 'R2', 'R3'])
    const table = [0, 1, 2].flatMap((i) => [line(`${i}月`, 40, 100 + i * 24, 40), line(`${i * 7}`, 400, 100 + i * 24, 30)])
    expect(linesToBlocks(readingOrder(table)).map((b) => b.text)).toEqual(['0月\t0', '1月\t7', '2月\t14'])
  })
  it('joins wrapped lines into paragraphs', () => {
    const b = linesToBlocks([
      line('这一行写满了整个版面的宽度然后', 40, 100, 300), line('接着写完。', 40, 128, 100),
      line('A line of English that wraps to the', 40, 190, 300), line('next one with a hyphen-', 40, 218, 296), line('ated word.', 40, 246, 90),
    ])
    expect(b.map((x) => x.text)).toEqual(['这一行写满了整个版面的宽度然后接着写完。', 'A line of English that wraps to the next one with a hyphen\u00adated word.'])
    expect(b[0].segs).toHaveLength(2)
  })
  it('drops running headers and page numbers only when they repeat', () => {
    const pages = [0, 1, 2, 3].map(() => ({ height: 800 }))
    const lines = pages.flatMap((_, p) => [line('Annual report', 40, 20, 100, 12, p), line(`body ${p}`, 40, 300, 100, 12, p), line(`- ${p + 1} -`, 300, 770, 30, 12, p)])
    expect(dropFurniture(lines, pages).lines.map((l) => l.text)).toEqual(['body 0', 'body 1', 'body 2', 'body 3'])
    expect(dropFurniture(lines.slice(0, 3), pages.slice(0, 1)).dropped).toBe(0)
  })
})
