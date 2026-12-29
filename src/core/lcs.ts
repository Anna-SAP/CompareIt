/**
 * Marks the elements of a and b that are not part of a longest common
 * subsequence. Linear-space Myers, with the cut-off GNU diff uses so that two
 * long, unrelated texts still finish quickly (the result is then valid but
 * possibly not minimal).
 */
export function diffInts(a: Int32Array, b: Int32Array, cap = 1200) {
  const delA = new Uint8Array(a.length)
  const insB = new Uint8Array(b.length)
  const size = a.length + b.length + 3
  const off = b.length + 1
  const fd = new Int32Array(size)
  const bd = new Int32Array(size)
  const stack: number[] = [0, a.length, 0, b.length]
  while (stack.length) {
    let yl = stack.pop()!
    let y0 = stack.pop()!
    let xl = stack.pop()!
    let x0 = stack.pop()!
    while (x0 < xl && y0 < yl && a[x0] === b[y0]) x0++, y0++
    while (x0 < xl && y0 < yl && a[xl - 1] === b[yl - 1]) xl--, yl--
    if (x0 === xl) {
      insB.fill(1, y0, yl)
      continue
    }
    if (y0 === yl) {
      delA.fill(1, x0, xl)
      continue
    }
    const [mx, my] = middle(x0, xl, y0, yl)
    stack.push(x0, mx, y0, my, mx, xl, my, yl)
  }
  return { delA, insB }

  function middle(x0: number, xl: number, y0: number, yl: number): [number, number] {
    const dmin = x0 - yl
    const dmax = xl - y0
    const fmid = x0 - y0
    const bmid = xl - yl
    let fmin = fmid
    let fmax = fmid
    let bmin = bmid
    let bmax = bmid
    const odd = ((fmid - bmid) & 1) !== 0
    fd[off + fmid] = x0
    bd[off + bmid] = xl
    for (let c = 1; ; c++) {
      if (fmin > dmin) fd[off + --fmin - 1] = -1
      else ++fmin
      if (fmax < dmax) fd[off + ++fmax + 1] = -1
      else --fmax
      for (let d = fmax; d >= fmin; d -= 2) {
        const lo = fd[off + d - 1]
        const hi = fd[off + d + 1]
        let x = lo >= hi ? lo + 1 : hi
        let y = x - d
        while (x < xl && y < yl && a[x] === b[y]) x++, y++
        fd[off + d] = x
        if (odd && bmin <= d && d <= bmax && bd[off + d] <= x) return [x, y]
      }
      if (bmin > dmin) bd[off + --bmin - 1] = 0x7fffffff
      else ++bmin
      if (bmax < dmax) bd[off + ++bmax + 1] = 0x7fffffff
      else --bmax
      for (let d = bmax; d >= bmin; d -= 2) {
        const lo = bd[off + d - 1]
        const hi = bd[off + d + 1]
        let x = lo < hi ? lo : hi - 1
        let y = x - d
        while (x > x0 && y > y0 && a[x - 1] === b[y - 1]) x--, y--
        bd[off + d] = x
        if (!odd && fmin <= d && d <= fmax && x <= fd[off + d]) return [x, y]
      }
      if (c >= cap) {
        let best = -1
        let bx = x0
        for (let d = fmax; d >= fmin; d -= 2) {
          let x = Math.min(fd[off + d], xl)
          let y = x - d
          if (yl < y) (x = yl + d), (y = yl)
          if (x + y > best) (best = x + y), (bx = x)
        }
        let worst = 0x7fffffff
        let wx = xl
        for (let d = bmax; d >= bmin; d -= 2) {
          let x = Math.max(x0, bd[off + d])
          let y = x - d
          if (y < y0) (x = y0 + d), (y = y0)
          if (x + y < worst) (worst = x + y), (wx = x)
        }
        return xl + yl - worst < best - (x0 + y0) ? [bx, best - bx] : [wx, worst - wx]
      }
    }
  }
}
