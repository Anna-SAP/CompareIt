import type { RecResult } from './engine'
import type { Ink } from './ink'
import { isNoSpace } from '../core/tokenize'

/**
 * The recognizer is unreliable with a few marks that carry little shape: it
 * drops or shortens the long Chinese dash and mixes full-width and half-width
 * punctuation. Both would show up as changes nobody made, so dashes are found
 * in the picture itself and punctuation next to Chinese or Japanese is written
 * one way.
 */
export function polish(r: RecResult, ink: Ink, cropW: number, cropH: number): RecResult {
  // Roman numeral signs are practically always the plain letters.
  if (/[\u2160-\u217f]/.test(r.text)) r = { ...r, text: r.text.replace(/[\u2160\u2164\u2169\u216c-\u216f\u2170\u2174\u2179\u217c-\u217f]/g, (c) => c.normalize('NFKC')) }
  let ch = Array.from({ length: r.text.length }, (_, i) => ({ c: r.text[i], p: r.pos[i], v: r.conf[i] }))
  const cjk = ch.some((x) => isNoSpace(x.c))
  if (!cjk) return r
  const dashes = longDashes(ink, cropH).map((d) => ({ from: (ink.x + d[0]) / cropW, to: (ink.x + d[1]) / cropW }))
  const slack = (0.25 * cropH) / cropW
  for (const d of dashes) {
    const inside = (p: number) => p > d.from - slack && p < d.to + slack
    ch = ch.filter((x) => !(inside(x.p) && /[-—–―−‐_一ー~]/.test(x.c)))
    // Something else was read there after all: leave it alone.
    if (ch.some((x) => x.p > d.from + slack && x.p < d.to - slack && x.c.trim())) continue
    const at = ch.findIndex((x) => x.p > (d.from + d.to) / 2)
    const w = d.to - d.from
    ch.splice(at < 0 ? ch.length : at, 0, { c: '—', p: d.from + w * 0.25, v: 1 }, { c: '—', p: d.from + w * 0.75, v: 1 })
  }
  const text = ch.map((x) => x.c)
  text.forEach((c, i) => {
    const full = FULL[c]
    if (!full) return
    const near = (k: number) => k >= 0 && k < text.length && (isNoSpace(text[k]) || /[「」『』《》“”，。！？：；（）、…—]/.test(text[k]))
    if (near(i - 1) || (near(i + 1) && !/[\w]/.test(text[i - 1] ?? ''))) text[i] = full
  })
  // An ellipsis is six dots, however many the recognizer counted.
  const out = { text: '', conf: [] as number[], pos: [] as number[] }
  for (let i = 0; i < text.length; ) {
    let j = i
    while (j < text.length && /[…⋯]/.test(text[j])) j++
    if (j > i) {
      const mid = [ch[i].p, ch[j - 1].p]
      if (mid[0] === mid[1]) mid[1] = Math.min(1, mid[0] + (0.7 * cropH) / cropW)
      out.text += '……'
      out.pos.push(...mid)
      out.conf.push(ch[i].v, ch[j - 1].v)
      i = j
    } else {
      out.text += text[i]
      out.pos.push(ch[i].p)
      out.conf.push(ch[i].v)
      i++
    }
  }
  return out
}

const FULL: Record<string, string> = { ',': '，', ':': '：', ';': '；', '!': '！', '?': '？', '(': '（', ')': '）' }

/** Long thin strokes at mid-height with nothing above or below them. */
function longDashes(k: Ink, h: number): [number, number][] {
  const out: [number, number][] = []
  const min = h * 0.95
  const thick = Math.max(2, h * 0.14)
  const centre = h * 0.5 - k.y
  for (let y = Math.max(0, Math.floor(centre - h * 0.18)); y < Math.min(k.h, centre + h * 0.18); y++) {
    for (let x = 0; x < k.w; ) {
      let e = x
      while (e < k.w && k.d[y * k.w + e] > 60) e++
      if (e - x >= min) {
        let clear = true
        for (let j = 0; j < k.h && clear; j++) {
          if (Math.abs(j - y) <= thick) continue
          let n = 0
          for (let i = x + 2; i < e - 2; i++) if (k.d[j * k.w + i] > 60) n++
          clear = n <= 1
        }
        const p = out.find((d) => d[0] < e && d[1] > x)
        if (clear && !p) out.push([x, e])
      }
      x = Math.max(e, x + 1)
    }
  }
  return out.sort((a, b) => a[0] - b[0])
}
