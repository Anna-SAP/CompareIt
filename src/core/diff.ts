import { diffInts } from './lcs'
import { guessLocale, isNoSpace, PUNCT, tokenize, WORD, wordSplitter, type Tokens } from './tokenize'
import type { Block, Change, ChangeClass, DiffOptions, DiffResult, Range, Row } from './types'

export interface DiffInput {
  a: Block[]
  b: Block[]
  opts: DiffOptions
  /** Line breaks are layout in at least one version, so do not report them. */
  layoutBreaks?: boolean
}

interface Hunk {
  a0: number
  a1: number
  b0: number
  b1: number
  /** Characters at either end that both sides share although word borders differ. */
  pre?: number
  post?: number
}

export function diffBlocks({ a, b, opts, layoutBreaks }: DiffInput): DiffResult {
  const split = wordSplitter(guessLocale(joinSample(a), joinSample(b)))
  const ta = tokenize(a, split, opts)
  const tb = tokenize(b, split, opts)
  const ids = new Map<string, number>()
  const intern = (t: Tokens) =>
    Int32Array.from(t.key, (k) => {
      let id = ids.get(k)
      if (id === undefined) ids.set(k, (id = ids.size))
      return id
    })
  const ka = intern(ta)
  const kb = intern(tb)

  const { delA, insB } = alignTokens(ka, kb, ta, tb)
  dropWeakLinks(delA, insB, ta, tb)
  let hunks = toHunks(delA, insB)
  hunks = mergeChoppy(hunks, ta, tb)
  hunks = splitAtParagraphs(hunks, ka, kb, ta, tb)
  hunks = settleBorders(hunks, ta, tb, a, b)
  slide(hunks, ka, kb, ta, tb)

  let changes = hunks.map((h) => toChange(h, ta, tb, a, b))
  const spaces = spacing(hunks, ta, tb, a, b, !!layoutBreaks)
  if (opts.compareSpace)
    changes = [...changes, ...spaces].sort((x, y) => x.anchor.block - y.anchor.block || x.anchor.at - y.anchor.at)
  changes.forEach((c, id) => (c.id = id))
  const rows = buildRows(hunks, ta, tb, a.length, b.length, changes)
  const words = (t: Tokens) => t.type.reduce((s, x) => s + (x === WORD ? 1 : 0), 0)
  return {
    changes,
    rows,
    aWords: words(ta),
    bWords: words(tb),
    insWords: changes.reduce((s, c) => s + c.bWords, 0),
    delWords: changes.reduce((s, c) => s + c.aWords, 0),
    spaceOnly: opts.compareSpace || layoutBreaks ? 0 : spaces.length,
  }
}

const joinSample = (bs: Block[]) => {
  let s = ''
  for (const b of bs) {
    s += b.text + '\n'
    if (s.length > 20000) break
  }
  return s
}

/* ---------- alignment ---------- */

/** Pins down paragraphs that occur once in both versions, then diffs the gaps. */
function alignTokens(ka: Int32Array, kb: Int32Array, ta: Tokens, tb: Tokens) {
  const ba = blockSpans(ta)
  const bb = blockSpans(tb)
  const sig = (k: Int32Array, [s, e]: [number, number]) => k.subarray(s, e).join(',')
  const seen = new Map<string, { a: number; b: number; na: number; nb: number }>()
  ba.forEach((sp, i) => {
    if (sp[1] - sp[0] < 4) return
    const key = sig(ka, sp)
    const r = seen.get(key)
    if (r) r.na++
    else seen.set(key, { a: i, b: -1, na: 1, nb: 0 })
  })
  bb.forEach((sp, i) => {
    if (sp[1] - sp[0] < 4) return
    const r = seen.get(sig(kb, sp))
    if (r) (r.b = i), r.nb++
  })
  const pairs = [...seen.values()].filter((r) => r.na === 1 && r.nb === 1).sort((x, y) => x.a - y.a)
  const anchors = heaviestIncreasing(
    pairs.map((p) => p.b),
    pairs.map((p) => ba[p.a][1] - ba[p.a][0]),
    bb.length,
  ).map((i) => pairs[i])

  const delA = new Uint8Array(ka.length)
  const insB = new Uint8Array(kb.length)
  let pa = 0
  let pb = 0
  const gap = (a1: number, b1: number) => {
    const r = diffInts(ka.subarray(pa, a1), kb.subarray(pb, b1))
    delA.set(r.delA, pa)
    insB.set(r.insB, pb)
  }
  for (const p of anchors) {
    gap(ba[p.a][0], bb[p.b][0])
    pa = ba[p.a][1]
    pb = bb[p.b][1]
  }
  gap(ka.length, kb.length)
  return { delA, insB }
}

function blockSpans(t: Tokens): [number, number][] {
  const r: [number, number][] = []
  for (let i = 0; i < t.n; ) {
    let j = i
    while (j < t.n && t.block[j] === t.block[i]) j++
    r.push([i, j])
    i = j
  }
  return r
}

function heaviestIncreasing(seq: number[], weight: number[], max: number): number[] {
  const bestAt = new Int32Array(max + 2).fill(-1)
  const total: number[] = []
  const prev: number[] = []
  let top = -1
  seq.forEach((v, i) => {
    let p = -1
    for (let k = v; k > 0; k -= k & -k) if (bestAt[k] >= 0 && (p < 0 || total[bestAt[k]] > total[p])) p = bestAt[k]
    total[i] = weight[i] + (p < 0 ? 0 : total[p])
    prev[i] = p
    for (let k = v + 1; k <= max + 1; k += k & -k) if (bestAt[k] < 0 || total[bestAt[k]] < total[i]) bestAt[k] = i
    if (top < 0 || total[i] > total[top]) top = i
  })
  const out: number[] = []
  for (let i = top; i >= 0; i = prev[i]) out.push(i)
  return out.reverse()
}

const weightOf = (t: Tokens, i: number) =>
  t.type[i] === WORD ? Math.min(6, 1 + t.end[i] - t.start[i]) : 0.5

/** Calls fn for every matched token pair, in order. */
function eachMatch(delA: Uint8Array, insB: Uint8Array, fn: (i: number, j: number) => void) {
  let i = 0
  let j = 0
  for (;;) {
    while (i < delA.length && delA[i]) i++
    while (j < insB.length && insB[j]) j++
    if (i >= delA.length || j >= insB.length) return
    fn(i++, j++)
  }
}

function blockWeights(t: Tokens) {
  const w: number[] = []
  for (let i = 0; i < t.n; i++) w[t.block[i]] = (w[t.block[i]] ?? 0) + weightOf(t, i)
  return w
}

/** A few stray common words do not make two paragraphs versions of each other. */
function dropWeakLinks(delA: Uint8Array, insB: Uint8Array, ta: Tokens, tb: Tokens) {
  const wa = blockWeights(ta)
  const wb = blockWeights(tb)
  const runs: { pairs: [number, number][]; weight: number }[] = []
  eachMatch(delA, insB, (i, j) => {
    let r = runs[runs.length - 1]
    if (!r || ta.block[r.pairs[0][0]] !== ta.block[i] || tb.block[r.pairs[0][1]] !== tb.block[j]) runs.push((r = { pairs: [], weight: 0 }))
    r.pairs.push([i, j])
    r.weight += weightOf(ta, i)
  })
  const follows = (p?: [number, number], q?: [number, number]) => !!p && !!q && p[0] + 1 === q[0] && p[1] + 1 === q[1]
  const drops: [number, number][] = []
  runs.forEach(({ pairs, weight }, n) => {
    const [i, j] = pairs[0]
    const x = wa[ta.block[i]]
    const y = wb[tb.block[j]]
    if (weight >= 0.25 * Math.min(x, y) && (weight >= 5 || weight >= 0.3 * Math.max(x, y))) return
    // A short last line that is a paragraph of its own on one side only.
    const whole = weight >= 0.9 * Math.min(x, y)
    if (whole && (follows(runs[n - 1]?.pairs.at(-1), pairs[0]) || follows(pairs.at(-1), runs[n + 1]?.pairs[0]))) return
    drops.push(...pairs)
  })
  for (const [i, j] of drops) (delA[i] = 1), (insB[j] = 1)
}

function toHunks(delA: Uint8Array, insB: Uint8Array): Hunk[] {
  const out: Hunk[] = []
  let i = 0
  let j = 0
  while (i < delA.length || j < insB.length) {
    const a0 = i
    const b0 = j
    while (i < delA.length && delA[i]) i++
    while (j < insB.length && insB[j]) j++
    if (i > a0 || j > b0) out.push({ a0, a1: i, b0, b1: j })
    else i++, j++
  }
  return out
}

/* ---------- making the result readable ---------- */

/** "one [的] two [，] three" reads better as a single change. */
function mergeChoppy(hunks: Hunk[], ta: Tokens, tb: Tokens): Hunk[] {
  const size = (h: Hunk) => {
    let x = 0
    let y = 0
    for (let i = h.a0; i < h.a1; i++) x += weightOf(ta, i)
    for (let j = h.b0; j < h.b1; j++) y += weightOf(tb, j)
    return Math.max(x, y)
  }
  const out: Hunk[] = []
  for (const h of hunks) {
    const p = out[out.length - 1]
    if (p) {
      let eq = 0
      for (let i = p.a1; i < h.a0; i++) eq += weightOf(ta, i)
      const sameBlock =
        (p.a1 === h.a0 || ta.block[p.a1] === ta.block[h.a0 - 1]) &&
        tb.block[p.b1] === tb.block[Math.max(p.b1, h.b0 - 1)] &&
        (h.a1 === h.a0 || ta.block[h.a0] === ta.block[Math.max(0, h.a0 - 1)]) &&
        (h.b1 === h.b0 || tb.block[h.b0] === tb.block[Math.max(0, h.b0 - 1)])
      // One lone character between two changes: 九点 → 八点半, not 九 → 八 and + 半.
      const i = p.a1
      const lone = h.a0 - i === 1 && ta.type[i] === WORD && ta.end[i] - ta.start[i] === 1 && isNoSpace(ta.key[i])
      if (sameBlock && (lone || (eq <= 4 && eq < 0.6 * Math.min(size(p), size(h))))) {
        p.a1 = h.a1
        p.b1 = h.b1
        continue
      }
    }
    out.push({ ...h })
  }
  return out
}

/**
 * "old words." → "new words.¶ A whole new paragraph." comes out of the diff as
 * one change, because the last full stop is what matched. Reads better as a
 * change in the sentence plus an added paragraph; same for removed ones.
 */
function splitAtParagraphs(hunks: Hunk[], ka: Int32Array, kb: Int32Array, ta: Tokens, tb: Tokens): Hunk[] {
  const out: Hunk[] = []
  hunks.forEach((h, n) => {
    const next = hunks[n + 1]
    // The same characters cut into words differently are no change at all.
    if (joined(ta, h.a0, h.a1)?.s === joined(tb, h.b0, h.b1)?.s && h.a0 < h.a1 && h.b0 < h.b1) return void out.push(h)
    /** x: the side that stays in one paragraph, y: the side with more of them. */
    const cut = (kx: Int32Array, tx: Tokens, x0: number, x1: number, xLimit: number, ky: Int32Array, ty: Tokens, y0: number, y1: number) => {
      if (x0 === x1 || y0 === y1 || tx.block[x0] !== tx.block[x1 - 1]) return null
      const first = ty.block[y0]
      if (first === ty.block[y1 - 1]) return null
      let tail = 0
      while (x1 + tail < tx.n && tx.block[x1 + tail] === tx.block[x0]) tail++
      if (tail > 3 || x1 + tail > xLimit) return null
      let end = y0
      while (end < y1 && ty.block[end] === first) end++
      if (end - tail <= y0 || (y1 + tail < ty.n && ty.block[y1 + tail] === ty.block[y1 - 1])) return null
      for (let i = 0; i < tail; i++) if (kx[x1 + i] !== ky[end - tail + i]) return null
      return { tail, end }
    }
    const b = cut(ka, ta, h.a0, h.a1, next?.a0 ?? ta.n, kb, tb, h.b0, h.b1)
    if (b) {
      out.push({ a0: h.a0, a1: h.a1, b0: h.b0, b1: b.end - b.tail })
      out.push({ a0: h.a1 + b.tail, a1: h.a1 + b.tail, b0: b.end, b1: h.b1 + b.tail })
      return
    }
    const a = cut(kb, tb, h.b0, h.b1, next?.b0 ?? tb.n, ka, ta, h.a0, h.a1)
    if (a) {
      out.push({ a0: h.a0, a1: a.end - a.tail, b0: h.b0, b1: h.b1 })
      out.push({ a0: a.end, a1: h.a1 + a.tail, b0: h.b1 + a.tail, b1: h.b1 + a.tail })
      return
    }
    out.push(h)
  })
  return out
}

/**
 * Word borders in Chinese, Japanese or Thai depend on the neighbours, so the
 * same characters can be cut differently in A and B. Characters both sides
 * share at the ends of a change are not part of it when at least one side has
 * a word border there.
 */
function settleBorders(hunks: Hunk[], ta: Tokens, tb: Tokens, a: Block[], b: Block[]): Hunk[] {
  return hunks.filter((h) => {
    if (h.a0 === h.a1 || h.b0 === h.b1) return true
    const raw = (t: Tokens, bl: Block[], from: number, to: number) => {
      let r = ''
      for (let i = from; i < to && r.length < 400; i++) r += bl[t.block[i]].text.slice(t.start[i], t.end[i])
      return r
    }
    const ra = raw(ta, a, h.a0, h.a1)
    const rb = raw(tb, b, h.b0, h.b1)
    const bare = (r: string) => r.replace(/[-\u2010\u2011\u00ad]/g, '')
    if ((ra + rb).includes('\u00ad') && bare(ra) === bare(rb)) return false
    const x = joined(ta, h.a0, h.a1)
    const y = joined(tb, h.b0, h.b1)
    if (!x || !y) return true
    if (x.s === y.s) return false

    const max = Math.min(x.s.length, y.s.length)
    let p = 0
    while (p < max && x.s[p] === y.s[p]) p++
    while (p > 0 && !borderOk(x, p, y, p)) p--
    let q = 0
    while (q < max - p && x.s[x.s.length - 1 - q] === y.s[y.s.length - 1 - q]) q++
    while (q > 0 && !borderOk(x, x.s.length - q, y, y.s.length - q)) q--
    h.pre = p
    h.post = q
    return true
  })
}

interface Joined {
  s: string
  borders: Set<number>
}

function joined(t: Tokens, from: number, to: number): Joined | null {
  let s = ''
  const borders = new Set([0])
  for (let i = from; i < to; i++) {
    // Offsets into keys are used as offsets into the text, so lengths must agree.
    if (t.key[i].length !== t.end[i] - t.start[i]) return null
    s += t.key[i]
    borders.add(s.length)
    if (s.length > 4000) return null
  }
  return { s, borders }
}

const splittable = (x: Joined, at: number) =>
  x.borders.has(at) || (isNoSpace(x.s[at - 1] ?? '') && isNoSpace(x.s[at] ?? ''))

const borderOk = (x: Joined, i: number, y: Joined, j: number) =>
  (x.borders.has(i) || y.borders.has(j)) && splittable(x, i) && splittable(y, j)

/** Moves a pure insertion or deletion to the most natural of its equivalent places. */
function slide(hunks: Hunk[], ka: Int32Array, kb: Int32Array, ta: Tokens, tb: Tokens) {
  hunks.forEach((h, n) => {
    const ins = h.a0 === h.a1
    if (!ins && h.b0 !== h.b1) return
    const [k, t] = ins ? [kb, tb] : [ka, ta]
    const lo = ins ? h.b0 : h.a0
    const hi = ins ? h.b1 : h.a1
    const prev = hunks[n - 1]
    const next = hunks[n + 1]
    const min = Math.max(prev ? (ins ? prev.b1 : prev.a1) : 0, lo - 400)
    const max = Math.min(next ? (ins ? next.b0 : next.a0) : k.length, hi + 400)
    const score = (s: number, e: number) => {
      const border = (i: number) =>
        i === 0 || i === t.n || t.block[i] !== t.block[i - 1]
          ? 4
          : /[.!?。！？…；;]$/.test(t.key[i - 1])
            ? 2.5
            : t.type[i - 1] === PUNCT
              ? 1.5
              : t.start[i] > t.end[i - 1]
                ? 0.5
                : 0
      return border(s) + border(e)
    }
    let best = 0
    let bestScore = score(lo, hi)
    for (let d = 1; lo - d >= min && k[lo - d] === k[hi - d]; d++) {
      const v = score(lo - d, hi - d)
      if (v > bestScore) (bestScore = v), (best = -d)
    }
    for (let d = 1; hi + d <= max && k[lo + d - 1] === k[hi + d - 1]; d++) {
      const v = score(lo + d, hi + d)
      if (v > bestScore) (bestScore = v), (best = d)
    }
    h.a0 += best
    h.a1 += best
    h.b0 += best
    h.b1 += best
  })
}

/* ---------- output ---------- */

function toChange(h: Hunk, ta: Tokens, tb: Tokens, a: Block[], b: Block[]): Change {
  const ra = ranges(ta, h.a0, h.a1, h.pre ?? 0, h.post ?? 0)
  const rb = ranges(tb, h.b0, h.b1, h.pre ?? 0, h.post ?? 0)
  const hasWord = (bl: Block[], rs: Range[]) =>
    rs.some((r) => /[\p{L}\p{N}]/u.test(bl[r.block].text.slice(r.start, r.end)))
  const cls: ChangeClass = hasWord(a, ra) || hasWord(b, rb) ? 'text' : 'punct'
  const words = (t: Tokens, rs: Range[], from: number, to: number) => {
    let n = 0
    for (let i = from; i < to; i++)
      if (t.type[i] === WORD && rs.some((r) => r.block === t.block[i] && r.start < t.end[i] && r.end > t.start[i])) n++
    return n
  }
  let anchor = { block: 0, at: 0 }
  if (rb.length) anchor = { block: rb[0].block, at: rb[0].start }
  else if (h.b1 > h.b0) anchor = { block: tb.block[h.b0], at: tb.start[h.b0] + (h.pre ?? 0) }
  else {
    // Nothing on side B: stay with the neighbour that shares the paragraph in A.
    const left = h.b0 - 1
    const right = h.b0
    const sticksLeft = h.a0 > 0 && ta.block[h.a0 - 1] === ta.block[h.a0]
    if (left >= 0 && (sticksLeft || right >= tb.n)) anchor = { block: tb.block[left], at: tb.end[left] }
    else if (right < tb.n) anchor = { block: tb.block[right], at: tb.start[right] }
  }
  return {
    id: 0,
    kind: !ra.length ? 'ins' : !rb.length ? 'del' : 'rep',
    cls,
    a: ra,
    b: rb,
    anchor,
    aWords: words(ta, ra, h.a0, h.a1),
    bWords: words(tb, rb, h.b0, h.b1),
  }
}

function ranges(t: Tokens, from: number, to: number, pre: number, post: number): Range[] {
  const out: Range[] = []
  for (let i = from; i < to; i++) {
    const p = out[out.length - 1]
    if (p && p.block === t.block[i]) p.end = t.end[i]
    else out.push({ block: t.block[i], start: t.start[i], end: t.end[i] })
  }
  // pre/post count characters of tokens; skip the blanks between them.
  const trim = (n: number, dir: 1 | -1) => {
    let i = dir === 1 ? from : to - 1
    while (n > 0 && i >= from && i < to) {
      const len = t.end[i] - t.start[i]
      const r = dir === 1 ? out.find((x) => x.block === t.block[i])! : out.findLast((x) => x.block === t.block[i])!
      const k = Math.min(n, len)
      if (dir === 1) {
        r.start = t.start[i] + k
        if (k === len && i + 1 < to && t.block[i + 1] === t.block[i]) r.start = t.start[i + 1]
      } else {
        r.end = t.end[i] - k
        if (k === len && i - 1 >= from && t.block[i - 1] === t.block[i]) r.end = t.end[i - 1]
      }
      n -= k
      i += dir
    }
  }
  trim(pre, 1)
  trim(post, -1)
  return out.filter((r) => r.end > r.start || (pre === 0 && post === 0))
}

function buildRows(hunks: Hunk[], ta: Tokens, tb: Tokens, na: number, nb: number, changes: Change[]): Row[] {
  const linkLast: number[] = [] // for block i of A: last matching block of B
  const linkFirst: number[] = []
  const walk = (a0: number, a1: number, b0: number) => {
    for (let i = a0; i < a1; i++) {
      const x = ta.block[i]
      const y = tb.block[b0 + i - a0]
      linkFirst[x] ??= y
      linkLast[x] = y
    }
  }
  let pa = 0
  let pb = 0
  for (const h of hunks) {
    walk(pa, h.a0, pb)
    pa = h.a1
    pb = h.b1
  }
  walk(pa, ta.n, pb)
  const touchedA = new Set<number>()
  const touchedB = new Set<number>()
  for (const c of changes) {
    c.a.forEach((r) => touchedA.add(r.block))
    c.b.forEach((r) => touchedB.add(r.block))
  }
  const rows: Row[] = []
  const emit = (a: number[], b: number[]) => {
    if (a.length || b.length)
      rows.push({
        a,
        b,
        changed: a.some((x) => touchedA.has(x)) || b.some((x) => touchedB.has(x)),
      })
  }
  const list = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k)
  let i = 0
  let j = 0
  while (i < na || j < nb) {
    let ni = i
    while (ni < na && linkFirst[ni] === undefined) ni++
    const nj = ni < na ? linkFirst[ni] : nb
    // Unmatched paragraphs in between sit side by side, in order.
    for (let k = 0; k < Math.max(ni - i, nj - j); k++)
      emit(i + k < ni ? [i + k] : [], j + k < nj ? [j + k] : [])
    if (ni >= na) break
    let endA = ni + 1
    let endB = linkLast[ni] + 1
    for (;;) {
      let k = endA
      while (k < na && linkFirst[k] === undefined) k++
      if (k < na && linkFirst[k] < endB) {
        endA = k + 1
        endB = Math.max(endB, linkLast[k] + 1)
      } else break
    }
    emit(list(ni, endA), list(Math.max(nj, j), endB))
    i = endA
    j = endB
  }
  return rows
}

/** Neighbouring words that match in both versions but are spaced differently. */
function spacing(hunks: Hunk[], ta: Tokens, tb: Tokens, a: Block[], b: Block[], layout: boolean): Change[] {
  const out: Change[] = []
  const gap = (t: Tokens, bl: Block[], i: number): [string, Range] => {
    const x = t.block[i]
    const y = t.block[i + 1]
    if (x === y) return [bl[x].text.slice(t.end[i], t.start[i + 1]), { block: x, start: t.end[i], end: t.start[i + 1] }]
    let n = 0
    for (let k = x + 1; k <= y; k++) n += bl[k].breaks ?? 1
    return ['\n'.repeat(n), { block: y, start: 0, end: 0 }]
  }
  const walk = (a0: number, a1: number, b0: number) => {
    for (let i = a0; i + 1 < a1; i++) {
      const j = b0 + i - a0
      if (layout && (ta.block[i] !== ta.block[i + 1] || tb.block[j] !== tb.block[j + 1])) continue
      const [x, rx] = gap(ta, a, i)
      const [y, ry] = gap(tb, b, j)
      if (x === y) continue
      out.push({
        id: 0,
        kind: !x ? 'ins' : !y ? 'del' : 'rep',
        cls: 'space',
        a: x ? [rx] : [],
        b: y ? [ry] : [],
        anchor: { block: ry.block, at: ry.start },
        aWords: 0,
        bWords: 0,
      })
    }
  }
  let pa = 0
  let pb = 0
  for (const h of hunks) {
    walk(pa, h.a0, pb)
    pa = h.a1
    pb = h.b1
  }
  walk(pa, ta.n, pb)
  return out
}
