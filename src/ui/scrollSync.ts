import { boxesOf } from './marks'
import type { Compared } from '../load'

/** Scroll positions of A and B that show the same place, in rising order on both sides. */
export type Knot = [a: number, b: number]

/** How far down the panel a place is put when it is shown, as a share of the panel's height. */
export const FOCUS = 0.4

/**
 * Pairs scroll positions through the text both versions share, so the panels stay on the same
 * passage even where one version is longer. The tops always meet, and so do the ends.
 */
export function makeKnots(places: Knot[], maxA: number, maxB: number): Knot[] {
  const pts = places
    .filter(([a, b]) => a > 0 && b > 0 && a < maxA && b < maxB)
    .sort((x, y) => x[0] - y[0] || y[1] - x[1])
  // Columns or moved text can run backwards, so keep the longest run that rises on both sides.
  const tails: number[] = []
  const prev = new Int32Array(pts.length)
  pts.forEach(([, b], i) => {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (pts[tails[m]][1] < b) lo = m + 1
      else hi = m
    }
    prev[i] = lo ? tails[lo - 1] : -1
    tails[lo] = i
  })
  const run: Knot[] = []
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) run.push(pts[i])
  return [[0, 0], ...run.reverse(), [maxA, maxB]]
}

/** The scroll position on the other side for `top` on side `from`. */
export function follow(knots: Knot[], from: 'a' | 'b', top: number): number {
  const [x, y] = from === 'a' ? [0, 1] : [1, 0]
  let lo = 0
  let hi = knots.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (knots[m][x] <= top) lo = m
    else hi = m
  }
  const [p, q] = [knots[lo], knots[hi]]
  const span = q[x] - p[x]
  const f = span > 0 ? Math.min(1, Math.max(0, (top - p[x]) / span)) : 0
  return p[y] + (q[y] - p[y]) * f
}

export interface Place {
  page: number
  y: number
}

/** Where paragraphs and changes that belong together sit on the pages of A and B. */
export function sharedPlaces(data: Compared): { a: Place; b: Place }[] {
  const out: { a: Place; b: Place }[] = []
  const top = (side: 'a' | 'b', i: number) => data[side].blocks[i]?.segs?.[0]
  for (const row of data.result.rows) {
    const a = row.a.length ? top('a', row.a[0]) : undefined
    const b = row.b.length ? top('b', row.b[0]) : undefined
    if (a && b) out.push({ a, b })
  }
  for (const c of data.result.changes) {
    const a = boxesOf(data.a.blocks, c.a)[0]
    const b = boxesOf(data.b.blocks, c.b)[0]
    if (a && b) out.push({ a, b })
  }
  return out
}
