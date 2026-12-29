import { Parser } from 'htmlparser2'
import type { Block, BlockKind } from '../core/types'
import { Builder, ParseError, resolvePath, unzip, utf8 } from './common'

const BLOCK = new Set(
  'address article aside blockquote body caption center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html legend li main nav ol optgroup option p pre section summary table tbody tfoot thead title ul'.split(' '),
)
const SKIP = new Set('script style noscript template svg math head object iframe canvas audio video select textarea'.split(' '))
SKIP.delete('math')

export function htmlBlocks(html: string, xhtml = false): Block[] {
  const out = new Builder()
  let text = ''
  let skip = 0
  let pre = 0
  const kinds: BlockKind[] = ['p']
  const flush = () => {
    const kind = kinds[kinds.length - 1]
    if (pre) for (const l of text.split('\n')) out.add(l, 'code')
    else out.add(text.replace(/ *\n */g, '\n'), kind)
    text = ''
  }
  const p = new Parser(
    {
      onopentag(name) {
        name = name.toLowerCase().replace(/^\w+:/, '')
        if (SKIP.has(name)) skip++
        if (skip) return
        if (name === 'br') text += '\n'
        else if (name === 'tr') flush(), out.openRow()
        else if (name === 'td' || name === 'th') text = ''
        else if (BLOCK.has(name)) {
          flush()
          kinds.push(/^h[1-6]$/.test(name) ? 'h' : name === 'li' ? 'li' : name === 'pre' ? 'code' : kinds[kinds.length - 1])
          if (name === 'pre') pre++
        }
      },
      ontext(s) {
        if (skip) return
        if (pre) text += s
        else {
          s = s.replace(/[\s\u200b]+/g, ' ')
          if (!text || /\s$/.test(text)) s = s.replace(/^ /, '')
          text += s
        }
      },
      onclosetag(name) {
        name = name.toLowerCase().replace(/^\w+:/, '')
        if (SKIP.has(name)) {
          skip--
          return
        }
        if (skip) return
        if (name === 'td' || name === 'th') flush(), out.closeCell()
        else if (name === 'tr') out.closeRow()
        else if (BLOCK.has(name)) {
          flush()
          if (kinds.length > 1) kinds.pop()
          if (name === 'pre') pre--
        }
      },
    },
    { xmlMode: xhtml, decodeEntities: true, recognizeSelfClosing: true },
  )
  p.end(html)
  flush()
  return out.blocks
}

export function parseEpub(bytes: Uint8Array): Block[] {
  const zip = unzip(bytes, (n) => /\.(xml|opf|x?html?)$/i.test(n))
  if (zip['META-INF/encryption.xml'] && /EncryptedData[^]*?(kindle|adept|lcp|fairplay)/i.test(utf8(zip['META-INF/encryption.xml'])))
    throw new ParseError('encrypted')
  let opf = ''
  new Parser({ onopentag: (n, at) => void (n.endsWith('rootfile') && !opf && (opf = at['full-path'] ?? '')) }, { xmlMode: true }).end(
    utf8(zip['META-INF/container.xml']),
  )
  if (!zip[opf]) throw new ParseError('damaged', 'opf')
  const items: Record<string, string> = {}
  const spine: string[] = []
  new Parser(
    {
      onopentag(n, at) {
        n = n.replace(/^\w+:/, '')
        if (n === 'item' && at.id) items[at.id] = at.href ?? ''
        if (n === 'itemref' && at.idref) spine.push(at.idref)
      },
    },
    { xmlMode: true },
  ).end(utf8(zip[opf]))
  return spine.flatMap((id) => {
    const file = items[id] && zip[decodeURIComponent(resolvePath(opf, items[id]))]
    return file ? htmlBlocks(utf8(file), true) : []
  })
}
