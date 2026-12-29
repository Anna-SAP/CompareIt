import { Parser } from 'htmlparser2'
import type { Block, BlockKind, Notice } from '../core/types'
import { Builder, ParseError, resolvePath, unzip, utf8 } from './common'

export interface Rel {
  target: string
  type: string
}

export function readRels(xml: string): Record<string, Rel> {
  const out: Record<string, Rel> = {}
  const p = new Parser(
    {
      onopentag(name, at) {
        if (name.endsWith('Relationship') && at.Id) out[at.Id] = { target: at.Target ?? '', type: at.Type ?? '' }
      },
    },
    { xmlMode: true },
  )
  p.end(xml)
  return out
}

const SYMBOLS: Record<string, string> = { f0fe: '☑', f0a8: '☐', f06f: '☐', f0fc: '✓', f0fb: '✗', f0b7: '•', f0a7: '▪' }

export function parseDocx(bytes: Uint8Array): { blocks: Block[]; notices: Notice[] } {
  const zip = unzip(bytes, (n) => /\.(xml|rels)$/i.test(n) && !/^(customXml|docProps)\//.test(n))
  const top = Object.values(readRels(utf8(zip['_rels/.rels'])))
  const main = top.find((r) => r.type.endsWith('/officeDocument'))?.target.replace(/^\//, '') ?? 'word/document.xml'
  if (!zip[main]) throw new ParseError('damaged', main)
  const rels = Object.values(readRels(utf8(zip[main.replace(/([^/]+)$/, '_rels/$1.rels')])))
  const part = (kind: string) =>
    rels.filter((r) => r.type.endsWith('/' + kind)).map((r) => utf8(zip[resolvePath(main, r.target)]))
  const headings = headingStyles(part('styles')[0] ?? '')
  const state = { revisions: false }
  const blocks = readStory(utf8(zip[main]), headings, state)
  for (const kind of ['footnotes', 'endnotes']) for (const xml of part(kind)) blocks.push(...readStory(xml, headings, state, 'note'))
  const seen = new Set<string>()
  for (const kind of ['header', 'footer'])
    for (const xml of part(kind)) {
      const bs = readStory(xml, headings, state, 'note')
      const key = bs.map((b) => b.text).join('\n')
      if (key && !seen.has(key)) blocks.push(...bs)
      seen.add(key)
    }
  return { blocks, notices: state.revisions ? [{ code: 'revisions' }] : [] }
}

function headingStyles(xml: string): Set<string> {
  const ids = new Set<string>()
  let id = ''
  const p = new Parser(
    {
      onopentag(name, at) {
        if (name === 'w:style') id = at['w:styleId'] ?? ''
        else if (name === 'w:name' && /^(heading \d|title|subtitle)$/i.test(at['w:val'] ?? '')) ids.add(id)
      },
    },
    { xmlMode: true },
  )
  p.end(xml)
  return ids
}

function readStory(xml: string, headings: Set<string>, state: { revisions: boolean }, forced?: BlockKind): Block[] {
  const out = new Builder(forced)
  const paras: { text: string; kind: BlockKind }[] = []
  let skip = 0
  let inText = false
  const SKIP = new Set(['w:del', 'w:moveFrom', 'mc:Fallback', 'w:rPrChange', 'w:pPrChange', 'w:sectPr', 'w:txbxFallback'])
  const separator = (at: Record<string, string>) => /separator|continuation/i.test(at['w:type'] ?? '')
  const noteSkips: boolean[] = []
  const put = (s: string) => {
    if (paras.length) paras[paras.length - 1].text += s
  }
  const parser = new Parser(
    {
      onopentag(name, at) {
        if (SKIP.has(name)) {
          if (name === 'w:del' || name === 'w:moveFrom') state.revisions = true
          skip++
          return
        }
        if (name === 'w:footnote' || name === 'w:endnote') {
          noteSkips.push(separator(at))
          if (separator(at)) skip++
          return
        }
        if (skip) return
        switch (name) {
          case 'w:p':
            paras.push({ text: '', kind: 'p' })
            break
          case 'w:pStyle':
            if (paras.length && headings.has(at['w:val'] ?? '')) paras[paras.length - 1].kind = 'h'
            break
          case 'w:numPr':
            if (paras.length && paras[paras.length - 1].kind === 'p') paras[paras.length - 1].kind = 'li'
            break
          case 'w:t':
          case 'm:t':
            inText = true
            break
          case 'w:tab':
            // Also used for tab stops inside w:tabs, which sit before any text.
            if (!('w:pos' in at)) put('\t')
            break
          case 'w:br':
          case 'w:cr':
            if (at['w:type'] !== 'page' && at['w:type'] !== 'column') put('\n')
            break
          case 'w:noBreakHyphen':
            put('-')
            break
          case 'w:sym':
            put(SYMBOLS[(at['w:char'] ?? '').toLowerCase()] ?? '□')
            break
          case 'w:ins':
          case 'w:moveTo':
            state.revisions = true
            break
          case 'w:tr':
            out.openRow()
            break
        }
      },
      ontext(s) {
        if (inText && !skip) put(s)
      },
      onclosetag(name) {
        if (SKIP.has(name)) {
          skip--
          return
        }
        if (name === 'w:footnote' || name === 'w:endnote') {
          if (noteSkips.pop()) skip--
          return
        }
        if (skip) return
        if (name === 'w:t' || name === 'm:t') inText = false
        else if (name === 'w:p') {
          const p = paras.pop()!
          out.add(p.text, p.kind)
        } else if (name === 'w:tc') out.closeCell()
        else if (name === 'w:tr') out.closeRow()
      },
    },
    { xmlMode: true, decodeEntities: true },
  )
  parser.end(xml)
  return out.blocks
}
