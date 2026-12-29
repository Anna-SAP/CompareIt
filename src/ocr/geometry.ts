export interface Quad {
  /** Corners: top-left, top-right, bottom-right, bottom-left. */
  p: [number, number][]
  score: number
}

/** Rotating calipers over the convex hull of a pixel component. */
export function minAreaRect(pts: [number, number][]): { cx: number; cy: number; w: number; h: number; angle: number } {
  const hull = convexHull(pts)
  let best = { area: Infinity, cx: 0, cy: 0, w: 0, h: 0, angle: 0 }
  for (let i = 0; i < hull.length; i++) {
    const [x1, y1] = hull[i]
    const [x2, y2] = hull[(i + 1) % hull.length]
    const len = Math.hypot(x2 - x1, y2 - y1)
    if (!len) continue
    const ux = (x2 - x1) / len
    const uy = (y2 - y1) / len
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
    for (const [x, y] of hull) {
      const u = x * ux + y * uy
      const v = -x * uy + y * ux
      if (u < minU) minU = u
      if (u > maxU) maxU = u
      if (v < minV) minV = v
      if (v > maxV) maxV = v
    }
    const area = (maxU - minU) * (maxV - minV)
    if (area < best.area) {
      const u = (minU + maxU) / 2
      const v = (minV + maxV) / 2
      best = { area, cx: u * ux - v * uy, cy: u * uy + v * ux, w: maxU - minU, h: maxV - minV, angle: Math.atan2(uy, ux) }
    }
  }
  // Bring the angle into (-45°, 45°] so that w runs along the text line.
  let { angle, w, h } = best
  while (angle > Math.PI / 4) (angle -= Math.PI / 2), ([w, h] = [h, w])
  while (angle <= -Math.PI / 4) (angle += Math.PI / 2), ([w, h] = [h, w])
  return { cx: best.cx, cy: best.cy, w, h, angle }
}

function convexHull(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (src: [number, number][]) => {
    const out: [number, number][] = []
    for (const q of src) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop()
      out.push(q)
    }
    out.pop()
    return out
  }
  return [...half(p), ...half(p.reverse())]
}

/**
 * Turns the text probability map into boxes, one per line of text
 * (the DB post-processing step of PaddleOCR).
 */
export function boxesFromMap(map: Float32Array, w: number, h: number, thresh = 0.3, boxThresh = 0.5, unclip = 1.6): Quad[] {
  // Threshold, then a 2×2 dilation as in the reference implementation.
  const on = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (map[y * w + x] > thresh) {
        on[y * w + x] = 1
        if (x) on[y * w + x - 1] = 1
        if (y) on[(y - 1) * w + x] = 1
        if (x && y) on[(y - 1) * w + x - 1] = 1
      }
  const out: Quad[] = []
  const stack: number[] = []
  for (let s = 0; s < on.length; s++) {
    if (on[s] !== 1) continue
    on[s] = 2
    stack.push(s)
    const left = new Map<number, number>()
    const right = new Map<number, number>()
    let sum = 0
    let count = 0
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      const y = (i / w) | 0
      if (map[i] > thresh) (sum += map[i]), count++
      if (!(left.get(y)! <= x)) left.set(y, x)
      if (!(right.get(y)! >= x)) right.set(y, x)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          const j = ny * w + nx
          if (on[j] === 1) (on[j] = 2), stack.push(j)
        }
    }
    if (count < 6) continue
    const score = sum / count
    if (score < boxThresh) continue
    const pts: [number, number][] = []
    for (const [y, x] of left) pts.push([x, y])
    for (const [y, x] of right) pts.push([x, y])
    let { cx, cy, w: bw, h: bh, angle } = minAreaRect(pts)
    if (Math.min(bw, bh) < 3) continue
    if (Math.abs(angle) < 0.012) {
      // Practically level: an upright box keeps the pixels untouched.
      const xs = pts.map((q) => q[0])
      const ys = pts.map((q) => q[1])
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
      ;(angle = 0), (cx = (x0 + x1) / 2), (cy = (y0 + y1) / 2), (bw = x1 - x0), (bh = y1 - y0)
    }
    const d = ((bw * bh) / (2 * (bw + bh))) * unclip
    bw += 2 * d
    bh += 2 * d
    const c = Math.cos(angle)
    const n = Math.sin(angle)
    const at = (u: number, v: number): [number, number] => [cx + u * c - v * n + 0.5, cy + u * n + v * c + 0.5]
    out.push({ p: [at(-bw / 2, -bh / 2), at(bw / 2, -bh / 2), at(bw / 2, bh / 2), at(-bw / 2, bh / 2)], score })
  }
  return out
}

export interface Pixels {
  /** RGB, three bytes per pixel. */
  data: Uint8Array
  w: number
  h: number
}

/** Bilinear crop of a (possibly slanted) box, straightened. */
export function cropQuad(src: Pixels, p: [number, number][], outH?: number): Pixels {
  const wide = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1])
  const high = Math.hypot(p[3][0] - p[0][0], p[3][1] - p[0][1])
  const h = Math.max(1, Math.round(outH ?? high))
  const w = Math.max(1, Math.round(outH ? (wide * outH) / high : wide))
  const data = new Uint8Array(w * h * 3)
  const ux = (p[1][0] - p[0][0]) / w
  const uy = (p[1][1] - p[0][1]) / w
  const vx = (p[3][0] - p[0][0]) / h
  const vy = (p[3][1] - p[0][1]) / h
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.w - 1, Math.max(0, p[0][0] + ux * (x + 0.5) + vx * (y + 0.5) - 0.5))
      const sy = Math.min(src.h - 1, Math.max(0, p[0][1] + uy * (x + 0.5) + vy * (y + 0.5) - 0.5))
      const x0 = sx | 0
      const y0 = sy | 0
      const x1 = Math.min(src.w - 1, x0 + 1)
      const y1 = Math.min(src.h - 1, y0 + 1)
      const fx = sx - x0
      const fy = sy - y0
      for (let c = 0; c < 3; c++) {
        const a = src.data[(y0 * src.w + x0) * 3 + c]
        const b = src.data[(y0 * src.w + x1) * 3 + c]
        const d = src.data[(y1 * src.w + x0) * 3 + c]
        const e = src.data[(y1 * src.w + x1) * 3 + c]
        data[(y * w + x) * 3 + c] = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + d * (1 - fx) * fy + e * fx * fy + 0.5
      }
    }
  return { data, w, h }
}

export function resize(src: Pixels, w: number, h: number): Pixels {
  if (w === src.w && h === src.h) return src
  // Average over the source area when shrinking, which keeps thin strokes.
  if (w < src.w && h < src.h) {
    const data = new Uint8Array(w * h * 3)
    const sx = src.w / w
    const sy = src.h / h
    for (let y = 0; y < h; y++) {
      const y0 = y * sy, y1 = (y + 1) * sy
      for (let x = 0; x < w; x++) {
        const x0 = x * sx, x1 = (x + 1) * sx
        let r = 0, g = 0, b = 0, t = 0
        for (let j = y0 | 0; j < y1 && j < src.h; j++) {
          const wy = Math.min(j + 1, y1) - Math.max(j, y0)
          for (let i = x0 | 0; i < x1 && i < src.w; i++) {
            const k = wy * (Math.min(i + 1, x1) - Math.max(i, x0))
            const o = (j * src.w + i) * 3
            ;(r += k * src.data[o]), (g += k * src.data[o + 1]), (b += k * src.data[o + 2]), (t += k)
          }
        }
        const o = (y * w + x) * 3
        ;(data[o] = r / t + 0.5), (data[o + 1] = g / t + 0.5), (data[o + 2] = b / t + 0.5)
      }
    }
    return { data, w, h }
  }
  const r = cropQuad(src, [[0, 0], [src.w, 0], [src.w, src.h], [0, src.h]], h)
  return r.w === w ? r : { ...cropTo(src, w, h) }
}

function cropTo(src: Pixels, w: number, h: number): Pixels {
  const data = new Uint8Array(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = Math.min(src.w - 1, Math.floor(((x + 0.5) * src.w) / w))
      const j = Math.min(src.h - 1, Math.floor(((y + 0.5) * src.h) / h))
      for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = src.data[(j * src.w + i) * 3 + c]
    }
  return { data, w, h }
}

/**
 * Text detection often stops short of a long dash at the start or end of a
 * line. Follows such a stroke outwards and returns the widened x range.
 */
export function reachDashes(img: Pixels, x0: number, y0: number, x1: number, y1: number): [number, number] {
  const h = y1 - y0
  const grey = (x: number, y: number) => {
    const o = (y * img.w + x) * 3
    return (img.data[o] * 77 + img.data[o + 1] * 151 + img.data[o + 2] * 28) >> 8
  }
  const hist = new Uint32Array(256)
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) hist[grey(x, y)]++
  const bg = hist.indexOf(Math.max(...hist))
  /** Row of a thin mark at mid-height that is alone in its column; -1 for blank, -2 for anything else. */
  const probe = (x: number) => {
    let first = -1
    let last = -1
    for (let y = y0; y < y1; y++)
      if (Math.abs(grey(x, y) - bg) > 60) {
        if (first < 0) first = y
        last = y
      }
    if (first < 0) return -1
    const mid = (first + last) / 2
    return last - first <= Math.max(2, h * 0.14) && Math.abs(mid - (y0 + y1) / 2) < h * 0.2 ? mid : -2
  }
  const follow = (edge: number, dir: 1 | -1) => {
    let x = edge
    let blank = 0
    // The box may end inside the last character.
    for (let i = 0; i < h * 0.4 && x >= 0 && x < img.w && probe(x) === -2; i++) x += dir
    while (x >= 0 && x < img.w && blank <= h * 0.6 && probe(x) === -1) (x += dir), blank++
    if (x < 0 || x >= img.w || probe(x) < 0) return edge
    const row = probe(x)
    let out = x
    while (out + dir >= 0 && out + dir < img.w && Math.abs(probe(out + dir) - row) <= 1.5 && Math.abs(out - x) < 3 * h) out += dir
    let back = x
    while (back - dir >= 0 && back - dir < img.w && Math.abs(probe(back - dir) - row) <= 1.5 && Math.abs(back - x) < 3 * h) back -= dir
    const len = Math.abs(out - back) + 1
    return len >= h * 0.95 && len <= h * 2.8 ? out + dir * 3 : edge
  }
  return [Math.max(0, Math.min(x0, follow(x0, -1))), Math.min(img.w, Math.max(x1, follow(x1 - 1, 1) + 1))]
}
