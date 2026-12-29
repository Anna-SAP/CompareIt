import { Parser } from 'htmlparser2'
import type { Block, BlockKind, Notice } from '../core/types'
import { Builder, ParseError, unzip, utf8 } from './common'

/** OpenDocument text and presentations (.odt, .odp and their templates). */
export function parseOdf(bytes: Uint8Array): { blocks: Block[]; notices: Notice[] } {
  const zip = unzip(bytes, (n) => n === 'content.xml' || n === 'styles.xml' || n === 'META-INF/manifest.xml')
  if (/encryption-data/.test(utf8(zip['META-INF/manifest.xml']))) throw new ParseError('encrypted')
  if (!zip['content.xml']) throw new ParseError('damaged', 'content.xml')
  const out = new Builder()
  const notes = new Builder('note')
  const paras: { text: string; kind: BlockKind }[] = []
  let skip = 0
  let note = 0
  let list = 0
  let revisions = false
  let repeat = 1
  let title = false
  const SKIP = new Set(['text:tracked-changes', 'office:annotation', 'text:note-citation', 'text:page-number', 'office:styles', 'office:automatic-styles', 'text:table-of-content-source', 'text:index-title-template'])
  const put = (s: string) => {
    if (paras.length) paras[paras.length - 1].text += s
  }
  new Parser(
    {
      onopentag(name, at) {
        if (SKIP.has(name)) {
          if (name === 'text:tracked-changes') revisions = true
          skip++
        }
        if (skip) return
        if (name === 'text:p' || name === 'text:h')
          paras.push({ text: '', kind: name === 'text:h' || title || /title/i.test(at['text:style-name'] ?? '') ? 'h' : list ? 'li' : 'p' })
        else if (name === 'text:s') put(' '.repeat(Math.min(200, Number(at['text:c'] ?? 1))))
        else if (name === 'text:tab') put('\t')
        else if (name === 'text:line-break') put('\n')
        else if (name === 'text:list') list++
        else if (name === 'text:note' || name === 'presentation:notes') note++
        else if (name === 'draw:frame') title = /^(title|subtitle)$/.test(at['presentation:class'] ?? '')
        else if (name === 'table:table-row') (note ? notes : out).openRow()
        else if (name === 'table:table-cell') repeat = Number(at['table:number-columns-repeated'] ?? 1)
      },
      ontext(s) {
        if (!skip) put(s.replace(/[\t\n\r ]+/g, ' '))
      },
      onclosetag(name) {
        if (SKIP.has(name)) skip--
        if (skip) return
        const to = note ? notes : out
        if (name === 'text:p' || name === 'text:h') {
          const p = paras.pop()
          if (p) to.add(p.text, p.kind)
        } else if (name === 'text:list') list--
        else if (name === 'table:table-cell' || name === 'table:covered-table-cell') {
          to.closeCell(name === 'table:table-cell' ? repeat : 1)
          repeat = 1
        } else if (name === 'table:table-row') to.closeRow()
        else if (name === 'text:note') note--
        else if (name === 'presentation:notes') {
          note--
          out.blocks.push(...notes.blocks.splice(0))
        }
      },
    },
    { xmlMode: true },
  ).end(utf8(zip['content.xml']))
  return { blocks: [...out.blocks, ...notes.blocks, ...headerBlocks(utf8(zip['styles.xml']))], notices: revisions ? [{ code: 'revisions' }] : [] }
}

function headerBlocks(xml: string): Block[] {
  const seen = new Set<string>()
  let depth = 0
  let text: string | null = null
  new Parser(
    {
      onopentag(name) {
        if (/^style:(header|footer)(-left|-first)?$/.test(name)) depth++
        else if (depth && (name === 'text:p' || name === 'text:h')) text = ''
        else if (name === 'text:tab' && text !== null) text += '\t'
        else if (name === 'text:s' && text !== null) text += ' '
      },
      ontext(s) {
        if (text !== null) text += s
      },
      onclosetag(name) {
        if (/^style:(header|footer)(-left|-first)?$/.test(name)) depth--
        else if (text !== null && (name === 'text:p' || name === 'text:h')) {
          if (text.trim()) seen.add(text.trim())
          text = null
        }
      },
    },
    { xmlMode: true },
  ).end(xml)
  return [...seen].map((t) => ({ text: t, kind: 'note' }))
}
