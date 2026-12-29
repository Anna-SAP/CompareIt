import { diffInts } from '../core/lcs'
import type { PageSource } from '../pdf/source'
import type { RecResult } from './engine'
import { glyphInk, inkOf, sameInk, type Ink } from './ink'
import type { TextLine } from './layout'
import { polish } from './polish'
import type { OcrPool } from './pool'

/** A recognized line, with what is needed to check it against the other version. */
export interface OcrLine extends TextLine {
  conf: number[]
  ink: Ink
  /** Crop pixels per page unit, and the crop's left edge in page units. */
  scale: number
  /** Rise of the line per unit of width, and its height across. */
  slope: number
  depth: number
}

/** What stays in memory of a read document so the other version can lean on it. */
export interface OcrRecord {
  /** One hash per pixel row of every page read, in order. */
  rows: Int32Array
  even: Uint8Array
  /** First row of each page read. */
  starts: { page: number; row: number; scale: number }[]
  lines: OcrLine[]
}

const TILE = 1280
const EVEN = 12

/** Text already read for a given look, shared by both versions. */
export class LineCache {
  private byHeight = new Map<number, { ink: Ink; rec: Promise<RecResult> }[]>()
  private count = 0

  async read(ink: Ink, run: () => Promise<RecResult>): Promise<RecResult> {
    for (let h = ink.h - 1; h <= ink.h + 1; h++)
      for (const e of this.byHeight.get(h) ?? []) if (sameInk(ink, e.ink)) return e.rec
    if (this.count > 6000) this.byHeight.clear(), (this.count = 0)
    const rec = run()
    const e = { ink, rec }
    const list = this.byHeight.get(ink.h)
    if (list) list.push(e)
    else this.byHeight.set(ink.h, [e])
    this.count++
    rec.catch(() => list?.splice(list.indexOf(e), 1))
    return rec
  }
}

export async function readPages(
  src: PageSource,
  pages: number[],
  pool: OcrPool,
  cache: LineCache,
  ref: OcrRecord | null,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<OcrRecord> {
  const scales = await Promise.all(pages.map((p) => src.readScale(p)))
  const heights = pages.map((p, i) => Math.max(1, Math.round(src.pages[p].height * scales[i])))
  const total = heights.reduce((a, b) => a + b, 0)
  const rec: OcrRecord = { rows: new Int32Array(total), even: new Uint8Array(total), starts: [], lines: [] }
  let row = 0
  pages.forEach((page, i) => {
    rec.starts.push({ page, row, scale: scales[i] })
    row += heights[i]
  })

  const strip = async (i: number, y0: number, y1: number) => {
    signal.throwIfAborted()
    const c = await src.draw(pages[i], scales[i], y0, y1)
    const img = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height)
    c.width = c.height = 0
    note(img, rec, rec.starts[i].row + y0)
    return img
  }

  let done = 0
  const jobs: Promise<void>[] = []
  let live = 0
  let wake: (() => void) | null = null
  const read = async (i: number, y0: number, img: ImageData) => {
    live++
    const { page, scale } = rec.starts[i]
    const rowsHere = img.height
    const job = (async () => {
      const found = await pool.detect(img, Math.min(1, 864 / img.width))
      await Promise.all(
        found.map(async ({ quad, crop }) => {
          const ink = inkOf(crop)
          if (!ink.w) return
          const r = await cache.read(ink, async () => polish(await pool.recognize(crop), ink, crop.w, crop.h))
          if (!plausible(r)) return
          const x = Math.min(quad[0][0], quad[3][0]) / scale
          const y = (y0 + Math.min(quad[0][1], quad[1][1])) / scale
          const x1 = Math.max(quad[1][0], quad[2][0]) / scale
          const y1 = (y0 + Math.max(quad[2][1], quad[3][1])) / scale
          rec.lines.push({ page, x, y, w: x1 - x, h: y1 - y, ...withEdges(r, x, x1 - x, y1 - y), conf: r.conf, ink, scale, slope: slopeOf(quad), depth: Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]) / scale })
        }),
      )
      done += rowsHere
      onProgress(Math.min(1, done / total))
    })().finally(() => {
      live--
      wake?.()
    })
    jobs.push(job)
    job.catch(() => {})
    while (live > pool.width) await new Promise<void>((r) => (wake = r))
  }

  /** Reads rows from…to of a page, cutting between lines of text where possible. */
  const readZone = async (i: number, from: number, to: number) => {
    const tile = Math.max(TILE, Math.round((TILE * src.pages[pages[i]].width * scales[i]) / 1080))
    for (let y = from; y < to; ) {
      let end = Math.min(to, y + tile)
      const img = await strip(i, y, end)
      const base = rec.starts[i].row
      if (end < to) {
        let cut = 0
        for (let k = end - 1, run = 0; k > y + tile * 0.4; k--) {
          run = rec.even[base + k] ? run + 1 : 0
          if (run === 6) {
            cut = k + 3
            break
          }
        }
        // Inside a photo there may be no gap; then overlap and drop doubles later.
        if (cut) end = cut
      }
      await read(i, y, end - y === img.height ? img : crop(img, end - y))
      y = end < to && !rec.even[base + end] ? Math.max(y + 1, end - 96) : end
    }
  }

  if (!ref) {
    for (let i = 0; i < pages.length; i++) await readZone(i, 0, heights[i])
  } else {
    // First look at every row, then read only what the other version does not have.
    for (let i = 0; i < pages.length; i++)
      for (let y = 0; y < heights[i]; y += TILE * 2) await strip(i, y, Math.min(heights[i], y + TILE * 2))
    const runs = commonRuns(ref, rec)
    for (let i = 0; i < pages.length; i++) {
      const base = rec.starts[i].row
      const known = new Uint8Array(heights[i])
      for (const r of runs) {
        const a = Math.max(0, r.b - base)
        const b = Math.min(heights[i], r.b + r.n - base)
        if (b > a) known.fill(1, a, b)
      }
      // Do not start or stop in the middle of a line of text.
      const grow = (from: number, step: number) => {
        let k = from
        for (let even = 0; k >= 0 && k < heights[i] && even < 5; k += step) even = rec.even[base + k] ? even + 1 : 0
        return k
      }
      const zones: [number, number][] = []
      for (let y = 0; y < heights[i]; y++) {
        if (known[y]) continue
        let e = y
        while (e < heights[i] && !known[e]) e++
        const z: [number, number] = [Math.max(0, grow(y - 1, -1)), Math.min(heights[i], grow(e, 1))]
        const p = zones[zones.length - 1]
        if (p && z[0] <= p[1]) p[1] = Math.max(p[1], z[1])
        else zones.push(z)
        y = e
      }
      for (const [a, b] of zones) known.fill(0, a, b)
      copyKnown(ref, runs, rec, i, known)
      done += known.reduce((s, v) => s + v, 0)
      onProgress(done / total)
      for (const [a, b] of zones) await readZone(i, a, b)
    }
  }
  await Promise.all(jobs)
  signal.throwIfAborted()
  rec.lines = dropDoubles(rec.lines)
  straighten(rec.lines)
  return rec
}

const slopeOf = (q: [number, number][]) => (q[1][1] - q[0][1]) / Math.max(1, q[1][0] - q[0][0])

/** On a crooked scan the end of one line can sit level with the start of the next. */
function straighten(lines: OcrLine[]) {
  for (const page of new Set(lines.map((l) => l.page))) {
    const own = lines.filter((l) => l.page === page)
    const long = own.filter((l) => l.w > 6 * l.depth).map((l) => l.slope).sort((a, b) => a - b)
    const slope = long[long.length >> 1] ?? 0
    if (Math.abs(slope) < 0.002) continue
    for (const l of own) l.level = { y: l.y + l.h / 2 - slope * (l.x + l.w / 2) - l.depth / 2, h: l.depth }
  }
}

function crop(img: ImageData, h: number): ImageData {
  return new ImageData(img.data.slice(0, img.width * h * 4), img.width, h)
}

/** Notes a hash for every pixel row, and whether the row is blank. */
function note(img: ImageData, rec: OcrRecord, at: number) {
  const px = new Uint32Array(img.data.buffer, img.data.byteOffset, img.width * img.height)
  for (let y = 0; y < img.height; y++) {
    let h = 0x811c9dc5 ^ img.width
    let min = 255
    let max = 0
    const o = y * img.width
    for (let x = 0; x < img.width; x++) {
      const v = px[o + x]
      h = Math.imul(h ^ v, 0x01000193)
      h ^= h >>> 15
      const g = ((v & 255) * 77 + ((v >>> 8) & 255) * 151 + ((v >>> 16) & 255) * 28) >> 8
      if (g < min) min = g
      if (g > max) max = g
    }
    rec.rows[at + y] = h
    rec.even[at + y] = max - min <= EVEN ? 1 : 0
  }
}

interface Run {
  a: number
  b: number
  n: number
}

/** Stretches of at least 40 rows that are the same picture in both versions. */
function commonRuns(ref: OcrRecord, rec: OcrRecord): Run[] {
  const { delA, insB } = diffInts(ref.rows, rec.rows)
  const runs: Run[] = []
  let i = 0
  let j = 0
  for (;;) {
    while (i < delA.length && delA[i]) i++
    while (j < insB.length && insB[j]) j++
    if (i >= delA.length || j >= insB.length) break
    const a = i
    const b = j
    while (i < delA.length && j < insB.length && !delA[i] && !insB[j]) i++, j++
    if (i - a >= 40) runs.push({ a, b, n: i - a })
  }
  return runs
}

function copyKnown(ref: OcrRecord, runs: Run[], rec: OcrRecord, i: number, known: Uint8Array) {
  const { page, row, scale } = rec.starts[i]
  for (const l of ref.lines) {
    const s = ref.starts.find((x) => x.page === l.page)!
    if (Math.abs(s.scale - scale) > 1e-6) continue
    const y0 = s.row + Math.floor(l.y * s.scale)
    const y1 = s.row + Math.ceil((l.y + l.h) * s.scale)
    for (const r of runs) {
      if (y0 < r.a || y1 > r.a + r.n) continue
      const to = y0 - r.a + r.b - row
      if (to < 0 || to + (y1 - y0) > known.length) continue
      if (!known[to] || !known[Math.min(known.length - 1, to + (y1 - y0) - 1)]) continue
      rec.lines.push({ ...l, level: undefined, page, y: l.y + (r.b - row - (r.a - s.row)) / scale })
    }
  }
}

/** Lines found twice where two tiles overlap. */
function dropDoubles(lines: OcrLine[]): OcrLine[] {
  const s = [...lines].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
  const out: OcrLine[] = []
  for (const l of s) {
    const twin = out.findLastIndex((p, k) => {
      if (k < out.length - 40 || p.page !== l.page) return false
      const w = Math.min(p.x + p.w, l.x + l.w) - Math.max(p.x, l.x)
      const h = Math.min(p.y + p.h, l.y + l.h) - Math.max(p.y, l.y)
      return w > 0 && h > 0 && w * h > 0.55 * Math.min(p.w * p.h, l.w * l.h)
    })
    if (twin < 0) out.push(l)
    else if (l.w * l.h > out[twin].w * out[twin].h * 1.05) out[twin] = l
  }
  return out
}

/** Texture in photos sometimes passes for a letter or two. */
function plausible(r: RecResult): boolean {
  const n = r.text.trim().length
  if (!n) return false
  const mean = r.conf.reduce((a, b) => a + b, 0) / r.conf.length
  return mean > (n < 3 ? 0.8 : 0.55)
}

/** Character edges from the centres the recognizer reports. */
function withEdges(r: RecResult, x: number, w: number, h: number): { text: string; xs: number[] } {
  const raw = r.text
  const lead = raw.length - raw.trimStart().length
  const text = raw.trim()
  const pos = r.pos.slice(lead, lead + text.length)
  r.conf = r.conf.slice(lead, lead + text.length)
  r.pos = pos
  r.text = text
  const xs: number[] = []
  const reach = (h * 0.55) / w
  pos.forEach((p, i) => {
    const left = i ? Math.max((pos[i - 1] + p) / 2, p - reach) : Math.max(0, p - reach)
    xs.push(x + left * w)
  })
  xs.push(x + Math.min(1, (pos[pos.length - 1] ?? 1) + reach) * w)
  return { text, xs }
}

/**
 * Do the same number of characters on two lines look alike, although they were
 * read differently? Then the difference is a reading error, not a change.
 */
export function looksSame(a: OcrLine, a0: number, a1: number, b: OcrLine, b0: number, b1: number): boolean {
  const px = (l: OcrLine, v: number) => (v - l.x) * l.scale
  const cut = (l: OcrLine, s: number, e: number) => glyphInk(l.ink, px(l, l.xs[s]), px(l, l.xs[e]))
  const x = cut(a, a0, a1)
  const y = cut(b, b0, b1)
  return !!x && !!y && sameInk(x, y, 85)
}
