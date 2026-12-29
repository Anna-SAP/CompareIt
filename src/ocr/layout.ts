import type { Block, Seg } from '../core/types'
import { isNoSpace } from '../core/tokenize'

/** One line of text on a page. */
export interface TextLine {
  page: number
  x: number
  y: number
  w: number
  h: number
  text: string
  /** Character edges, text.length + 1 values. */
  xs: number[]
  /** Font size if known; box heights from recognition vary with the glyphs. */
  size?: number
  /** Starts with a list bullet that was taken off the text. */
  bullet?: boolean
  /** Position and height with the slant of a crooked scan taken out. */
  level?: { y: number; h: number }
}

const top = (l: TextLine) => l.level?.y ?? l.y
const tall = (l: TextLine) => l.level?.h ?? l.h
const mid = (l: TextLine) => top(l) + tall(l) / 2

const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0)

/** Reading order for recognized lines: columns of running text first, otherwise row by row. */
export function readingOrder(lines: TextLine[]): TextLine[] {
  if (lines.length < 2) return lines
  const h = median(lines.map((l) => tall(l)))
  const byX = [...lines].sort((a, b) => a.x - b.x)
  let right = byX[0].x + byX[0].w
  for (let i = 1; i < byX.length; i++) {
    if (byX[i].x - right > h * 0.8) {
      const l = byX.slice(0, i)
      const r = byX.slice(i)
      const prose = (s: TextLine[]) => s.length >= 3 && median(s.map((q) => q.w)) > 6 * h
      if (prose(l) && prose(r)) {
        const span = (s: TextLine[]) => [Math.min(...s.map((q) => top(q))), Math.max(...s.map((q) => top(q) + tall(q)))]
        const [a0, a1] = span(l)
        const [b0, b1] = span(r)
        if (Math.min(a1, b1) - Math.max(a0, b0) > 0.4 * Math.min(a1 - a0, b1 - b0)) return [...readingOrder(l), ...readingOrder(r)]
      }
    }
    right = Math.max(right, byX[i].x + byX[i].w)
  }
  const byY = [...lines].sort((a, b) => top(a) - top(b))
  let bottom = top(byY[0]) + tall(byY[0])
  let cut = 0
  let widest = h * 0.7
  for (let i = 1; i < byY.length; i++) {
    if (top(byY[i]) - bottom > widest) (widest = top(byY[i]) - bottom), (cut = i)
    bottom = Math.max(bottom, top(byY[i]) + tall(byY[i]))
  }
  if (cut) return [...readingOrder(byY.slice(0, cut)), ...readingOrder(byY.slice(cut))]
  return rowsOf(byY).flat()
}

function rowsOf(byY: TextLine[]): TextLine[][] {
  const rows: TextLine[][] = []
  for (const l of byY) {
    const row = rows.find((r) => r.every((q) => Math.abs(mid(q) - mid(l)) < 0.5 * Math.min(tall(q), tall(l)) + 1))
    if (row) row.push(l)
    else rows.push([l])
  }
  for (const r of rows) r.sort((a, b) => a.x - b.x)
  return rows
}

/** Puts pieces of the same visual line together. */
export function joinRows(lines: TextLine[]): TextLine[] {
  const out: TextLine[] = []
  for (const l of lines) {
    const p = out[out.length - 1]
    if (p && p.page === l.page && Math.abs(mid(p) - mid(l)) < 0.5 * Math.min(tall(p), tall(l)) && l.x > p.x + p.w * 0.5) {
      const gap = l.x - p.x - p.w
      if (gap > -0.8 * tall(l)) {
        const sep = gap > 1.5 * tall(l) ? '\t' : glue(p.text, l.text)
        const xs = p.xs.slice(0, -1)
        for (let i = 0; i <= sep.length; i++) xs.push(p.xs[p.xs.length - 1])
        out[out.length - 1] = {
          ...p,
          text: p.text + sep + l.text,
          xs: [...xs.slice(0, p.text.length + sep.length), ...l.xs],
          y: Math.min(p.y, l.y),
          h: Math.max(p.y + p.h, l.y + l.h) - Math.min(p.y, l.y),
          w: l.x + l.w - p.x,
        }
        continue
      }
    }
    out.push(l)
  }
  return out
}

/** What belongs between the end of one line and the start of the next. */
export function glue(a: string, b: string): string {
  const x = a.slice(-1)
  const y = b.slice(0, 1)
  if (!x || !y || /\s/.test(x) || /\s/.test(y)) return ''
  const wide = (c: string) => isNoSpace(c) || /[\u3000-\u303f\uff00-\uffef\u2014\u2026「」『』“”]/.test(c)
  return wide(x) || wide(y) ? '' : ' '
}

const BULLET = /^\s*(?:[—–]{1,2}|[•·●○▪■□◆◇※*–-]\s|\(?\d{1,3}[.)、]\s?\D|[（(][一二三四五六七八九十\d]{1,3}[)）]|[一二三四五六七八九十]{1,3}、|第[一二三四五六七八九十百\d]+[章节条])/

/** Lines in reading order → paragraphs, each remembering where its text sits on the page. */
export function linesToBlocks(all: TextLine[]): Block[] {
  const lines = joinRows(all).filter((l) => l.text.trim())
  const blocks: Block[] = []
  if (!lines.length) return blocks
  const size = (l: TextLine) => l.size ?? tall(l)
  const body = median(lines.map(size))
  let cur: { text: string; segs: Seg[]; last: TextLine; pitch: number; sizes: number[]; bullet?: boolean } | null = null
  const flush = () => {
    if (!cur) return
    const text = cur.text
    const big = Math.min(...cur.sizes) > body * 1.18 && text.length < 60 && cur.sizes.length < 3
    blocks.push({ text, kind: text.includes('\t') ? 'row' : big ? 'h' : cur.bullet || BULLET.test(text) ? 'li' : 'p', segs: cur.segs })
    cur = null
  }
  const rightEdge = (l: TextLine, i: number) => {
    // Furthest right that nearby lines of the same column and size reach.
    let r = l.x + l.w
    for (let k = Math.max(0, i - 12); k < Math.min(lines.length, i + 12); k++) {
      const q = lines[k]
      if (q.page === l.page && q.x < l.x + l.w && q.x + q.w > l.x && q.w < 3 * l.w && size(q) < 1.25 * size(l) && size(q) > 0.8 * size(l))
        r = Math.max(r, q.x + q.w)
    }
    return r
  }
  lines.forEach((l, i) => {
    const seg = (start: number): Seg => ({ start, end: start + l.text.length, page: l.page, x: l.x, y: l.y, w: l.w, h: l.h, xs: l.xs })
    if (cur) {
      const p: TextLine = cur.last
      const s = Math.max(size(p), size(l))
      const alike = Math.abs(size(p) - size(l)) < 0.22 * s
      const full = rightEdge(p, i - 1) - (p.x + p.w) < firstWord(l) + 1.5 * s
      const flows = full && alike && !p.text.includes('\t') && !l.text.includes('\t') && !l.bullet && !BULLET.test(l.text)
      let joinIt = false
      if (p.page === l.page) {
        const pitch = mid(l) - mid(p)
        const steady = pitch > 0.6 * s && pitch < 2.2 * s && (!cur.pitch || Math.abs(pitch - cur.pitch) < 0.22 * cur.pitch + 1)
        joinIt = flows && steady && Math.abs(l.x - p.x) < 4.5 * s
        if (joinIt) cur.pitch = pitch
      } else joinIt = flows && !/[.!?。！？:：」』”"]\s*$/.test(p.text)
      if (joinIt) {
        const soft = /[a-z]-$/i.test(p.text) && /^[a-z]/.test(l.text)
        // A hyphen at the line end may belong to the word or not; keep it as a soft one.
        if (soft) cur.text = cur.text.slice(0, -1) + '\u00ad'
        else cur.text += glue(p.text, l.text)
        cur.segs.push(seg(cur.text.length))
        cur.text += l.text
        cur.last = l
        cur.sizes.push(size(l))
        return
      }
      flush()
    }
    cur = { text: l.text, segs: [seg(0)], last: l, pitch: 0, sizes: [size(l)], bullet: l.bullet }
  })
  flush()
  return blocks

  function firstWord(l: TextLine) {
    const n = Math.max(1, /^[^\s\u2014\u2026\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]*/.exec(l.text)![0].length)
    return (l.xs[Math.min(n, l.xs.length - 1)] ?? l.x) - l.x
  }
}

/** Removes running headers, footers and page numbers that repeat on most pages. */
export function dropFurniture(lines: TextLine[], pages: { height: number }[]): { lines: TextLine[]; dropped: number } {
  if (pages.length < 3) return { lines, dropped: 0 }
  const seen = new Map<string, Set<number>>()
  const keyOf = (l: TextLine) => {
    const h = pages[l.page].height
    const zone = l.y + l.h < h * 0.1 ? 't' : l.y > h * 0.9 ? 'b' : ''
    return zone && zone + Math.round((l.y / h) * 100) + l.text.replace(/\d+/g, '#').replace(/\s+/g, '')
  }
  for (const l of lines) {
    const k = keyOf(l)
    if (k) (seen.get(k) ?? seen.set(k, new Set()).get(k)!).add(l.page)
  }
  const need = Math.max(3, Math.ceil(pages.length * 0.4))
  const kept = lines.filter((l) => {
    const k = keyOf(l)
    return !k || seen.get(k)!.size < need
  })
  return { lines: kept, dropped: lines.length - kept.length }
}
