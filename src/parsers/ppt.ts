import type { Block, BlockKind } from '../core/types'
import { type Container, stream, view } from './cfb'
import { Builder, ParseError } from './common'

/**
 * PowerPoint 97–2003 (.ppt), following [MS-PPT]. The user edit chain gives the
 * current version of every object, so text left over from earlier saves is not
 * picked up.
 */
export function parsePpt(cfb: Container): Block[] {
  const d = stream(cfb, 'PowerPoint Document')
  const cu = stream(cfb, 'Current User')
  if (!d || !cu || cu.length < 20) throw new ParseError('damaged', 'PowerPoint Document')
  const v = view(d)
  if (view(cu).getUint32(12, true) === 0xf3d1c4df) throw new ParseError('encrypted')
  const objects = new Map<number, number>()
  let docId = 0
  for (let edit = view(cu).getUint32(16, true), hops = 0; edit && edit + 28 < d.length && hops < 1000; hops++) {
    if (v.getUint16(edit + 2, true) !== 0x0ff5) break
    docId ||= v.getUint32(edit + 8 + 16, true)
    let p = v.getUint32(edit + 8 + 12, true)
    const end = p + 8 + v.getUint32(p + 4, true)
    p += 8
    while (p < end) {
      const head = v.getUint32(p, true)
      p += 4
      for (let i = 0; i < head >>> 20; i++, p += 4) {
        const id = (head & 0xfffff) + i
        if (!objects.has(id)) objects.set(id, v.getUint32(p, true))
      }
    }
    edit = v.getUint32(edit + 8 + 8, true)
  }
  const docAt = objects.get(docId)
  if (docAt === undefined) throw new ParseError('damaged', 'document')

  interface Rec {
    type: number
    inst: number
    at: number
    len: number
  }
  const at = (p: number): Rec => ({ inst: v.getUint16(p, true) >> 4, type: v.getUint16(p + 2, true), at: p + 8, len: v.getUint32(p + 4, true) })
  const isContainer = (p: number) => (v.getUint16(p, true) & 15) === 15
  const children = function* (r: Rec): Generator<[Rec, boolean]> {
    for (let p = r.at; p + 8 <= r.at + r.len && p + 8 <= d.length; ) {
      const c = at(p)
      yield [c, isContainer(p)]
      p = c.at + c.len
    }
  }
  const latin = new TextDecoder('windows-1252')
  const utf16 = new TextDecoder('utf-16le')
  const textOf = (r: Rec) => {
    const b = d.subarray(r.at, r.at + r.len)
    if (r.type === 0x0fa0) return utf16.decode(b)
    // Text bytes are the low halves of UTF-16 units, i.e. Latin-1.
    return latin.decode(b)
  }

  interface Outline {
    persist: number
    notes: number
    texts: { type: number; text: string }[]
  }
  const slides: Outline[] = []
  const notesOf = new Map<number, number>()
  for (const [r] of children(at(docAt))) {
    if (r.type !== 0x0ff0) continue
    if (r.inst === 0) {
      let kind = 1
      for (const [c] of children(r)) {
        if (c.type === 0x03f3) slides.push({ persist: v.getUint32(c.at, true), notes: 0, texts: [] })
        else if (c.type === 0x0f9f) kind = v.getUint32(c.at, true)
        else if (c.type === 0x0fa0 || c.type === 0x0fa8) slides[slides.length - 1]?.texts.push({ type: kind, text: textOf(c) })
      }
    } else if (r.inst === 2) for (const [c] of children(r)) if (c.type === 0x03f3) notesOf.set(v.getUint32(c.at + 12, true), v.getUint32(c.at, true))
  }

  const blocks: Block[] = []
  const emit = (text: string, kind: BlockKind) => {
    const b = new Builder()
    for (const para of text.split('\r')) b.add(para.replace(/\u000b/g, '\n'), kind)
    blocks.push(...b.blocks)
  }
  const collect = (r: Rec, outline: Outline | null, note: boolean) => {
    let kind = 1
    for (const [c, sub] of children(r)) {
      if (c.type === 0x0f9f) kind = v.getUint32(c.at, true)
      else if (c.type === 0x0fa0 || c.type === 0x0fa8) {
        const s = textOf(c)
        if (s.trim() && !/^\*$/.test(s.trim())) emit(s, note ? 'note' : kind === 0 || kind === 6 ? 'h' : 'p')
      } else if (c.type === 0x0f9e && outline) {
        const o = outline.texts[v.getUint32(c.at, true)]
        if (o) emit(o.text, o.type === 0 || o.type === 6 ? 'h' : 'p')
      } else if (sub || c.type === 0xf00d) collect(c, outline, note)
    }
  }
  for (const s of slides) {
    const pos = objects.get(s.persist)
    if (pos === undefined) continue
    collect(at(pos), s, false)
    for (const [c] of children(at(pos)))
      if (c.type === 0x03ef) {
        const np = objects.get(notesOf.get(v.getUint32(c.at + 16, true)) ?? -1)
        if (np !== undefined) collect(at(np), null, true)
      }
  }
  return blocks
}
