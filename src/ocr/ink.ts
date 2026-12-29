import type { Pixels } from './geometry'

/** The marks on a crop, as distance from the background, cut to their extent. */
export interface Ink {
  w: number
  h: number
  d: Uint8Array
  /** Where the cut-out starts inside the crop. */
  x: number
  y: number
}

export function inkOf(img: Pixels): Ink {
  const { w, h, data } = img
  const g = new Uint8Array(w * h)
  const hist = new Uint32Array(256)
  for (let i = 0, o = 0; i < g.length; i++, o += 3) hist[(g[i] = (data[o] * 77 + data[o + 1] * 151 + data[o + 2] * 28) >> 8)]++
  let bg = 0
  let best = -1
  for (let v = 0; v < 256; v++) {
    const n = hist[v] + (hist[v - 1] ?? 0) + (hist[v + 1] ?? 0)
    if (n > best) (best = n), (bg = v)
  }
  let x0 = w, x1 = -1, y0 = h, y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = (g[y * w + x] = Math.abs(g[y * w + x] - bg))
      if (v > 60) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  if (x1 < 0) return { w: 0, h: 0, d: new Uint8Array(0), x: 0, y: 0 }
  return { ...cutInk({ w, h, d: g, x: 0, y: 0 }, x0, y0, x1 + 1, y1 + 1), x: x0, y: y0 }
}

function cutInk(k: Ink, x0: number, y0: number, x1: number, y1: number): Ink {
  const w = x1 - x0
  const h = y1 - y0
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) d.set(k.d.subarray((y0 + y) * k.w + x0, (y0 + y) * k.w + x1), y * w)
  return { w, h, d, x: x0, y: y0 }
}

/** Marks between two x positions of the crop, again cut to their extent. */
export function glyphInk(k: Ink, fromX: number, toX: number): Ink | null {
  const a = Math.max(0, Math.round(fromX - k.x))
  const b = Math.min(k.w, Math.round(toX - k.x))
  let x0 = b, x1 = -1, y0 = k.h, y1 = -1
  for (let y = 0; y < k.h; y++)
    for (let x = a; x < b; x++)
      if (k.d[y * k.w + x] > 60) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  return x1 < 0 ? null : cutInk(k, x0, y0, x1 + 1, y1 + 1)
}

/**
 * True if two pieces of ink look the same apart from compression noise and a
 * shift of a pixel. Any 3×3 patch that clearly differs, the size of a comma or
 * a short stroke, makes them different.
 */
export function sameInk(a: Ink, b: Ink, limit = 70): boolean {
  if (Math.abs(a.w - b.w) > 1 || Math.abs(a.h - b.h) > 1 || !a.w || !b.w) return false
  for (const [dx, dy] of SHIFTS) if (matches(a, b, dx, dy, limit)) return true
  return false
}
const SHIFTS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]

function matches(a: Ink, b: Ink, dx: number, dy: number, limit: number): boolean {
  const w = Math.max(a.w, b.w) + 1
  const h = Math.max(a.h, b.h) + 1
  const max = limit * 9
  // Running 3×3 sums, one row of columns at a time.
  const rows = [new Int32Array(w), new Int32Array(w), new Int32Array(w)]
  for (let y = 0; y <= h; y++) {
    const row = rows[y % 3]
    for (let x = 0; x < w; x++) {
      const p = x < a.w && y < a.h ? a.d[y * a.w + x] : 0
      const bx = x + dx
      const by = y + dy
      const q = bx >= 0 && by >= 0 && bx < b.w && by < b.h ? b.d[by * b.w + bx] : 0
      row[x] = p > q ? p - q : q - p
    }
    for (let x = 1; x < w; x++) {
      let s = 0
      for (let r = 0; r < 3; r++) s += rows[r][x - 1] + rows[r][x] + (x + 1 < w ? rows[r][x + 1] : 0)
      if (s > max) return false
    }
  }
  return true
}
