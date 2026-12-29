import type { Block, Notice } from '../core/types'
import { type Container, stream, view } from './cfb'
import { Builder, ParseError } from './common'

/**
 * Word 97–2003 binary documents (.doc, .dot, and WPS .wps, which uses the same
 * layout), following [MS-DOC]: the piece table gives the text, the formatting
 * pages tell deleted revisions, table rows and headings apart.
 */
export function parseDoc(cfb: Container): { blocks: Block[]; notices: Notice[] } {
  const main = stream(cfb, 'WordDocument')
  if (!main || main.length < 0x200) throw new ParseError('damaged', 'WordDocument')
  const v = view(main)
  if (v.getUint16(0, true) !== 0xa5ec) throw new ParseError(v.getUint8(0) === 0xdc ? 'oldWord' : 'damaged')
  const nFib = v.getUint16(2, true)
  if (nFib < 0xc0) throw new ParseError('oldWord')
  const flags = v.getUint16(0x0a, true)
  if (flags & 0x0100) throw new ParseError('encrypted')
  const table = stream(cfb, flags & 0x0200 ? '1Table' : '0Table')
  if (!table) throw new ParseError('damaged', 'Table')
  const tv = view(table)

  // Characters of the document, and the file offset each one is stored at.
  const chars: string[] = []
  const fcs: number[] = []
  let p = v.getUint32(0x1a2, true)
  const end = p + v.getUint32(0x1a6, true)
  while (p < end && table[p] === 1) p += 3 + tv.getUint16(p + 1, true)
  if (p >= end || table[p] !== 2) throw new ParseError('damaged', 'Clx')
  const lcb = tv.getUint32(p + 1, true)
  p += 5
  const n = (lcb - 4) / 12
  const cp1252 = new TextDecoder('windows-1252')
  for (let i = 0; i < n; i++) {
    const count = tv.getUint32(p + 4 * i + 4, true) - tv.getUint32(p + 4 * i, true)
    const fc = tv.getUint32(p + 4 * (n + 1) + 8 * i + 2, true)
    if (fc & 0x40000000) {
      const at = (fc & 0x3fffffff) / 2
      const s = cp1252.decode(main.subarray(at, at + count))
      for (let k = 0; k < s.length; k++) chars.push(s[k]), fcs.push(at + k)
    } else {
      for (let k = 0; k < count && fc + 2 * k + 1 < main.length; k++)
        chars.push(String.fromCharCode(v.getUint16(fc + 2 * k, true))), fcs.push(fc + 2 * k)
    }
  }

  const deleted = runs(main, v, tv, 0xfa, chrProps)
  const paras = runs(main, v, tv, 0x102, parProps)
  let revisions = false

  const builder = new Builder()
  const story = (from: number, to: number, out: Builder) => {
    let text = ''
    let row = false
    const fields: boolean[] = [] // true while inside the instruction part
    for (let i = from; i < to && i < chars.length; i++) {
      const c = chars[i]
      const code = c.charCodeAt(0)
      if (code === 0x13) fields.push(true)
      else if (code === 0x14) fields[fields.length - 1] = false
      else if (code === 0x15) fields.pop()
      if (code >= 0x13 && code <= 0x15) continue
      const isEnd = code === 0x0d || code === 0x07 || code === 0x0c
      const props = deleted(fcs[i])
      if (props?.del) {
        revisions = true
        if (!isEnd || code === 0x0d) continue
      }
      if (props?.ins) revisions = true
      if (!isEnd) {
        if (fields.includes(true)) continue
        if (code === 0x0b) text += '\n'
        else if (code === 0x1e) text += '-'
        else if (code === 0x1f || code === 1 || code === 2 || code === 5 || code === 8) continue
        else text += c
        continue
      }
      const pap = paras(fcs[i])
      if (pap?.inTable && !row && !pap.rowEnd) out.openRow(), (row = true)
      if (pap?.rowEnd) {
        if (row) out.closeRow()
        row = false
      } else {
        if (row && !pap?.inTable && code !== 0x07) out.closeRow(), (row = false)
        out.add(text, pap?.heading ? 'h' : 'p')
        if (code === 0x07) out.closeCell()
      }
      text = ''
    }
    if (text) out.add(text)
    if (row) out.closeRow()
  }

  const len = (o: number) => v.getInt32(o, true)
  const [text, ftn, hdd, mcr, atn, edn, txbx] = [0x4c, 0x50, 0x54, 0x58, 0x5c, 0x60, 0x64].map(len)
  story(0, text, builder)
  const extra = new Builder('note')
  let at = text
  story(at, at + ftn, extra)
  at += ftn
  const head = new Builder('note')
  story(at, at + hdd, head)
  at += hdd + mcr + atn
  story(at, at + edn, extra)
  at += edn
  const boxes = new Builder()
  story(at, at + txbx, boxes)
  const seen = new Set<string>()
  const headers = head.blocks.filter((b) => !seen.has(b.text) && seen.add(b.text))
  return {
    blocks: [...builder.blocks, ...boxes.blocks, ...extra.blocks, ...headers],
    notices: revisions ? [{ code: 'revisions' }] : [],
  }
}

interface Props {
  del?: boolean
  ins?: boolean
  inTable?: boolean
  rowEnd?: boolean
  heading?: boolean
}

function chrProps(d: Uint8Array, at: number): Props {
  const cb = d[at]
  const r: Props = {}
  sprms(d, at + 1, at + 1 + cb, (op, val) => {
    if (op === 0x0800) r.del = val === 1
    if (op === 0x0801) r.ins = val === 1
  })
  return r
}

function parProps(d: Uint8Array, at: number): Props {
  let cb = d[at]
  let p = at + 1
  if (cb === 0) (cb = d[p] * 2), p++
  else cb = cb * 2 - 1
  const istd = d[p] | (d[p + 1] << 8)
  const r: Props = { heading: istd >= 1 && istd <= 9 }
  sprms(d, p + 2, p + cb, (op, val) => {
    if (op === 0x2416) r.inTable = val === 1
    if (op === 0x2417) r.rowEnd = val === 1
  })
  return r
}

function sprms(d: Uint8Array, p: number, end: number, fn: (op: number, val: number) => void) {
  while (p + 2 < end) {
    const op = d[p] | (d[p + 1] << 8)
    p += 2
    fn(op, d[p])
    const size = [1, 1, 2, 4, 2, 2, 0, 3][op >> 13]
    if (size) p += size
    else if (op === 0xd608) p += (d[p] | (d[p + 1] << 8)) + 1
    else p += d[p] + 1
  }
}

/** Looks up the formatting of a file offset in the 512-byte formatted disk pages. */
function runs(
  main: Uint8Array,
  v: DataView,
  tv: DataView,
  fib: number,
  read: (d: Uint8Array, at: number) => Props,
): (fc: number) => Props | null {
  const fc = v.getUint32(fib, true)
  const lcb = v.getUint32(fib + 4, true)
  const starts: number[] = []
  const ends: number[] = []
  const props: (Props | null)[] = []
  const n = (lcb - 4) / 8
  const isPar = read === parProps
  for (let i = 0; i < n; i++) {
    if (fc + 4 * (n + 1) + 4 * i + 4 > tv.byteLength) break
    const page = (tv.getUint32(fc + 4 * (n + 1) + 4 * i, true) & 0x3fffff) * 512
    if (page + 512 > main.length) continue
    const crun = main[page + 511]
    for (let r = 0; r < crun; r++) {
      starts.push(v.getUint32(page + 4 * r, true))
      ends.push(v.getUint32(page + 4 * r + 4, true))
      const off = main[page + 4 * (crun + 1) + r * (isPar ? 13 : 1)] * 2
      props.push(off ? read(main, page + off) : null)
    }
  }
  const order = starts.map((_, i) => i).sort((x, y) => starts[x] - starts[y])
  let last = 0
  return (pos) => {
    const hit = (k: number) => k >= 0 && k < order.length && starts[order[k]] <= pos && pos < ends[order[k]]
    if (hit(last)) return props[order[last]]
    let lo = 0
    let hi = order.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[order[mid]] <= pos) lo = mid
      else hi = mid - 1
    }
    if (!hit(lo)) return null
    last = lo
    return props[order[lo]]
  }
}
