import type { Block, Change, DiffResult, Range, Row } from '../core/types'

export interface Piece {
  text: string
  /** 0 unchanged, 1 deleted, 2 added */
  tone: 0 | 1 | 2
  id: number
  /** First piece of a change, which carries the element to jump to. */
  first?: boolean
}

export interface Marks {
  a: Map<number, { r: Range; id: number }[]>
  b: Map<number, { r: Range; id: number }[]>
  /** Deleted text to show inside version B, by the block it belongs to. */
  dels: Map<number, { at: number; id: number }[]>
}

export function indexMarks(changes: Change[]): Marks {
  const m: Marks = { a: new Map(), b: new Map(), dels: new Map() }
  const put = <V>(map: Map<number, V[]>, k: number, v: V) => {
    const l = map.get(k)
    if (l) l.push(v)
    else map.set(k, [v])
  }
  for (const c of changes) {
    for (const r of c.a) put(m.a, r.block, { r, id: c.id })
    for (const r of c.b) put(m.b, r.block, { r, id: c.id })
    if (c.a.length) put(m.dels, c.anchor.block, { at: c.anchor.at, id: c.id })
  }
  return m
}

/** Makes blanks visible where they are the change. */
const show = (s: string) => (s ? s.replace(/ /g, '␣').replace(/\t/g, '⇥').replace(/\n/g, '↵\n') : '↵')

export function pieces(text: string, marks: { r: Range; id: number }[] | undefined, tone: 1 | 2, changes: Change[]): Piece[] {
  if (!marks?.length) return [{ text, tone: 0, id: -1 }]
  const out: Piece[] = []
  let at = 0
  for (const { r, id } of marks) {
    if (r.start > at) out.push({ text: text.slice(at, r.start), tone: 0, id: -1 })
    const s = text.slice(r.start, r.end)
    out.push({ text: changes[id].cls === 'space' ? show(s) : s, tone, id, first: true })
    at = Math.max(at, r.end)
  }
  if (at < text.length) out.push({ text: text.slice(at), tone: 0, id: -1 })
  return out
}

/** Version B with the deleted text put back where it was. */
export function mergedPieces(row: Row, i: number, a: Block[], b: Block[], m: Marks, changes: Change[]): Piece[] {
  const block = row.b[i]
  const text = b[block].text
  const inRow = new Set(row.a)
  const cuts = [
    ...(m.b.get(block) ?? []).map((x) => ({ at: x.r.start, end: x.r.end, id: x.id, ins: true })),
    ...(m.dels.get(block) ?? []).map((x) => ({ at: x.at, end: x.at, id: x.id, ins: false })),
  ].sort((x, y) => x.at - y.at || Number(x.ins) - Number(y.ins))
  const out: Piece[] = []
  let at = 0
  for (const c of cuts) {
    if (c.at > at) out.push({ text: text.slice(at, c.at), tone: 0, id: -1 })
    const space = changes[c.id].cls === 'space'
    if (c.ins) out.push({ text: space ? show(text.slice(c.at, c.end)) : text.slice(c.at, c.end), tone: 2, id: c.id })
    else {
      const gone = changes[c.id].a.filter((r) => inRow.has(r.block)).map((r) => a[r.block].text.slice(r.start, r.end))
      if (gone.length) out.push({ text: space ? show(gone.join('')) : gone.join('\n'), tone: 1, id: c.id })
    }
    at = Math.max(at, c.end)
  }
  if (at < text.length) out.push({ text: text.slice(at), tone: 0, id: -1 })
  const seen = new Set<number>()
  for (const p of out) if (p.id >= 0 && !seen.has(p.id)) (p.first = true), seen.add(p.id)
  return out
}

export function rowChanges(row: Row, m: Marks): number[] {
  const ids = new Set<number>()
  for (const x of row.a) for (const k of m.a.get(x) ?? []) ids.add(k.id)
  for (const x of row.b) for (const k of m.b.get(x) ?? []) ids.add(k.id)
  return [...ids].sort((x, y) => x - y)
}

export type Section = { kind: 'rows'; from: number; to: number } | { kind: 'fold'; from: number; to: number }

/** Splits the rows into stretches to show and stretches to fold away. */
export function sections(rows: Row[], context: number, minFold: number): Section[] {
  const keep = new Uint8Array(rows.length)
  rows.forEach((r, i) => {
    if (r.changed) keep.fill(1, Math.max(0, i - context), Math.min(rows.length, i + context + 1))
  })
  const out: Section[] = []
  for (let i = 0; i < rows.length; ) {
    let j = i
    while (j < rows.length && keep[j] === keep[i]) j++
    const fold = !keep[i] && j - i >= minFold
    const p = out[out.length - 1]
    if (!fold && p?.kind === 'rows') p.to = j
    else out.push({ kind: fold ? 'fold' : 'rows', from: i, to: j })
    i = j
  }
  return out
}

export function snippet(blocks: Block[], ranges: Range[], max = 60): string {
  const s = ranges.map((r) => blocks[r.block].text.slice(r.start, r.end)).join(' ¶ ').replace(/\s+/g, ' ')
  return s.length > max ? s.slice(0, max * 0.65) + ' … ' + s.slice(-max * 0.3) : s
}

export const countBy = (r: DiffResult) => ({
  ins: r.changes.filter((c) => c.kind === 'ins').length,
  del: r.changes.filter((c) => c.kind === 'del').length,
})

export interface Box {
  page: number
  x: number
  y: number
  w: number
  h: number
}

/** Where a range of text sits on the page. */
export function boxesOf(blocks: Block[], ranges: Range[]): Box[] {
  const out: Box[] = []
  for (const r of ranges)
    for (const s of blocks[r.block]?.segs ?? []) {
      const from = Math.max(r.start, s.start) - s.start
      const to = Math.min(r.end, s.end) - s.start
      if (from >= to) continue
      const x0 = s.xs?.[from] ?? s.x
      const x1 = s.xs?.[to] ?? s.x + s.w
      out.push({ page: s.page, x: x0, y: s.y, w: Math.max(2, x1 - x0), h: s.h })
    }
  return out
}
