import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { TextLine } from '../ocr/layout'
import { glue } from '../ocr/layout'

interface Item {
  str: string
  transform: number[]
  width: number
  height: number
  hasEOL: boolean
}

/** Lines of the text layer in the order the file gives them, in page units with the origin at the top. */
export async function textLines(page: PDFPageProxy, index: number): Promise<{ lines: TextLine[]; chars: number; odd: number }> {
  const v = page.getViewport({ scale: 1 })
  const { items } = await page.getTextContent({ disableNormalization: false })
  const lines: TextLine[] = []
  let chars = 0
  let odd = 0
  let cur: TextLine | null = null
  let blank = false
  const flush = () => {
    if (cur) {
      // A list bullet is drawn like text but is not part of it.
      const m = /^\s*[\u2022\u25cf\u25cb\u25aa\u25a0\u25e6\uf0b7\uf0a7\uf0d8\uf0fc](?:\s+|$)/.exec(cur.text)
      if (m) cur = { ...cur, text: cur.text.slice(m[0].length), xs: cur.xs.slice(m[0].length), bullet: true }
      if (cur.text.trim()) lines.push(cur)
    }
    cur = null
    blank = false
  }
  for (const it of items as Item[]) {
    if (typeof it.str !== 'string') continue
    const s = it.str.replace(/\u0000/g, '')
    if (s.trim()) {
      const [a, b, , , e, f] = mul(v.transform, it.transform)
      const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10
      const upright = Math.abs(b) < 0.2 * Math.abs(a)
      const x = upright ? e : e - size / 2
      const y = f - size * 0.86
      const h = size * 1.12
      const w = upright ? it.width : size
      for (const c of s) {
        if (/\s/.test(c)) continue
        chars++
        if (/[\ufffd\ue000-\uefff\u0001-\u001f]/.test(c)) odd++
      }
      const c: TextLine | null = cur
      const same = c && Math.abs(c.y + c.h / 2 - (y + h / 2)) < 0.5 * Math.min(c.h, h) && x >= c.x + c.w - 0.6 * size
      if (c && same) {
        const gap = x - c.x - c.w
        let sep = ''
        if (gap > 2.5 * size) sep = '\t'
        else if ((blank || gap > 0.25 * size) && !/\s$/.test(c.text) && !/^\s/.test(s)) sep = blank ? ' ' : gap > 0.25 * size ? glue(c.text, s) : ''
        const xs = edges(s, x, w)
        c.xs = [...c.xs, ...Array(sep.length).fill(c.x + c.w).slice(1), ...(sep ? [x] : []), ...xs.slice(1)]
        c.text += sep + s
        c.w = Math.max(c.x + c.w, x + w) - c.x
        const top = Math.min(c.y, y)
        c.h = Math.max(c.y + c.h, y + h) - top
        c.y = top
        c.size = Math.max(c.size ?? 0, size)
      } else {
        flush()
        cur = { page: index, x, y, w, h, text: s, xs: edges(s, x, w), size }
      }
      blank = false
    } else if (s) blank = true
    if (it.hasEOL) flush()
  }
  flush()
  return { lines, chars, odd }
}

function edges(s: string, x: number, w: number): number[] {
  const unit = [...Array(s.length).keys()].map((i) => (s.charCodeAt(i) > 0x2e7f ? 2 : /[ilI.,;:'|!\s]/.test(s[i]) ? 0.6 : /[A-Zmw]/.test(s[i]) ? 1.3 : 1))
  const total = unit.reduce((a, b) => a + b, 0) || 1
  const out = [x]
  let at = 0
  for (const u of unit) out.push(x + ((at += u) / total) * w)
  return out
}

function mul(a: number[], b: number[]) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}
