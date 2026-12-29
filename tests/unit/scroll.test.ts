import { describe, expect, it } from 'vitest'
import { follow, makeKnots, type Knot } from '../../src/ui/scrollSync'

describe('scrolling together', () => {
  // B has 300 px more after the paragraph at 400.
  const places: Knot[] = [[100, 100], [400, 400], [500, 800], [900, 1200]]
  const knots = makeKnots(places, 1000, 1300)

  it('shows the same passage on both sides, whichever side leads', () => {
    for (const [a, b] of places) {
      expect(follow(knots, 'a', a)).toBeCloseTo(b)
      expect(follow(knots, 'b', b)).toBeCloseTo(a)
    }
    for (let a = 0; a <= 1000; a += 37) expect(follow(knots, 'b', follow(knots, 'a', a))).toBeCloseTo(a)
  })

  it('reaches the top and the end on both sides', () => {
    expect(follow(knots, 'a', 0)).toBe(0)
    expect(follow(knots, 'a', 1000)).toBe(1300)
    expect(follow(knots, 'b', 1300)).toBe(1000)
    // Overscroll does not push the other side out of range.
    expect(follow(knots, 'a', -40)).toBe(0)
    expect(follow(knots, 'a', 1040)).toBe(1300)
  })

  it('never runs backwards when columns or moved text do', () => {
    const k = makeKnots([[100, 900], [200, 150], [300, 260], [300, 240], [400, 20], [500, 480]], 1000, 1000)
    for (let i = 1; i < k.length; i++) {
      expect(k[i][0]).toBeGreaterThan(k[i - 1][0])
      expect(k[i][1]).toBeGreaterThan(k[i - 1][1])
    }
    expect(k).toContainEqual([200, 150])
    expect(k).toContainEqual([500, 480])
  })

  it('copes with a side that does not scroll and with no shared text', () => {
    expect(follow(makeKnots(places, 0, 1300), 'a', 0)).toBe(0)
    expect(follow(makeKnots(places, 0, 1300), 'b', 700)).toBe(0)
    expect(follow(makeKnots([], 1000, 2000), 'a', 500)).toBe(1000)
  })
})
