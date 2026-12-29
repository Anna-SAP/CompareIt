import { Parser } from 'htmlparser2'
import type { Block, BlockKind } from '../core/types'
import { Builder, ParseError, resolvePath, unzip, utf8 } from './common'
import { readRels } from './docx'

export function parsePptx(bytes: Uint8Array): Block[] {
  const zip = unzip(bytes, (n) => /^(_rels\/|ppt\/(presentation|slides\/|notesSlides\/|_rels\/))/.test(n) && /\.(xml|rels)$/.test(n))
  const top = Object.values(readRels(utf8(zip['_rels/.rels'])))
  const main = top.find((r) => r.type.endsWith('/officeDocument'))?.target.replace(/^\//, '') ?? 'ppt/presentation.xml'
  if (!zip[main]) throw new ParseError('damaged', main)
  const relsOf = (part: string) => readRels(utf8(zip[part.replace(/([^/]+)$/, '_rels/$1.rels')]))
  const rels = relsOf(main)
  const order: string[] = []
  new Parser(
    {
      onopentag(name, at) {
        if (name === 'p:sldId' && at['r:id'] && rels[at['r:id']]) order.push(resolvePath(main, rels[at['r:id']].target))
      },
    },
    { xmlMode: true },
  ).end(utf8(zip[main]))
  const blocks: Block[] = []
  for (const slide of order) {
    if (!zip[slide]) continue
    blocks.push(...readSlide(utf8(zip[slide])))
    for (const r of Object.values(relsOf(slide)))
      if (r.type.endsWith('/notesSlide')) blocks.push(...readSlide(utf8(zip[resolvePath(slide, r.target)]), 'note'))
  }
  return blocks
}

function readSlide(xml: string, forced?: BlockKind): Block[] {
  const out = new Builder(forced)
  let text: string | null = null
  let inT = false
  let kind: BlockKind = 'p'
  let skipShape = false
  let skip = 0
  new Parser(
    {
      onopentag(name, at) {
        if (name === 'mc:Fallback' || (name === 'a:fld' && at.type === 'slidenum')) skip++
        if (skip) return
        if (name === 'p:sp') (kind = 'p'), (skipShape = false)
        else if (name === 'p:ph') {
          if (/title/i.test(at.type ?? '')) kind = 'h'
          // Slide thumbnails, numbers and dates on notes pages are not content.
          if (/^(sldNum|sldImg|hdr|dt)$/.test(at.type ?? '')) skipShape = true
        } else if (name === 'a:p') text = ''
        else if (name === 'a:t') inT = true
        else if (name === 'a:br' && text !== null) text += '\n'
        else if (name === 'a:tab' && text !== null) text += '\t'
        else if (name === 'a:tr') out.openRow()
      },
      ontext(s) {
        if (inT && !skip && text !== null) text += s
      },
      onclosetag(name) {
        if (name === 'a:fld' && skip) {
          skip--
          return
        }
        if (name === 'mc:Fallback') skip--
        if (skip) return
        if (name === 'a:t') inT = false
        else if (name === 'a:p') {
          if (text !== null && !skipShape) out.add(text.replace(/\u000b/g, '\n'), kind)
          text = null
        } else if (name === 'a:tc') out.closeCell()
        else if (name === 'a:tr') out.closeRow()
      },
    },
    { xmlMode: true },
  ).end(xml)
  return out.blocks
}
