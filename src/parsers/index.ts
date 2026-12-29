import type { Notice, ParsedDoc } from '../core/types'
import { hasStream, openCfb } from './cfb'
import { ParseError, unzip, utf8, zipNames } from './common'
import { parseDoc } from './doc'
import { parseDocx } from './docx'
import { htmlBlocks, parseEpub } from './html'
import { parseOdf } from './odf'
import { parsePpt } from './ppt'
import { parsePptx } from './pptx'
import { parseRtf } from './rtf'
import { parseSheet } from './sheet'
import { decodeText, parseText } from './text'

export type Kind =
  | 'pdf' | 'image' | 'docx' | 'pptx' | 'xlsx' | 'odt' | 'odp' | 'ods' | 'epub' | 'doc' | 'ppt' | 'xls' | 'rtf' | 'html' | 'text'

const starts = (b: Uint8Array, sig: string, at = 0) => {
  for (let i = 0; i < sig.length; i++) if (b[at + i] !== sig.charCodeAt(i)) return false
  return true
}

/** Goes by what is in the file; the extension only decides between kinds of plain text. */
export function sniff(b: Uint8Array, name: string): Kind {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''
  if (!b.length) throw new ParseError('empty')
  if (starts(b, '\x89PNG') || starts(b, '\xff\xd8\xff') || starts(b, 'GIF8') || (starts(b, 'RIFF') && starts(b, 'WEBP', 8))) return 'image'
  if (starts(b, 'BM') && ext === 'bmp') return 'image'
  if (starts(b, 'ftyp', 4)) {
    if (/^(avif|avis|heic|heix|mif1|heif)/.test(utf8(b.subarray(8, 12)))) return 'image'
    throw new ParseError('unsupported', ext)
  }
  if (starts(b, 'II*\0') || starts(b, 'MM\0*')) throw new ParseError('imageFormat', 'TIFF')
  const head = new TextDecoder('latin1').decode(b.subarray(0, 1024))
  if (head.includes('%PDF-')) return 'pdf'
  if (/^\s*\{\\rtf/.test(head)) return 'rtf'
  if (starts(b, 'PK\x03\x04') || starts(b, 'PK\x05\x06')) {
    const names = zipNames(b)
    const has = (r: RegExp) => names.some((n) => r.test(n))
    if (names.includes('mimetype')) {
      const mime = utf8(unzip(b, (n) => n === 'mimetype').mimetype)
      if (/epub/.test(mime)) return 'epub'
      if (/opendocument\.text/.test(mime)) return 'odt'
      if (/opendocument\.presentation/.test(mime)) return 'odp'
      if (/opendocument\.spreadsheet/.test(mime)) return 'ods'
    }
    if (has(/^word\/document.*\.xml$/)) return 'docx'
    if (has(/^ppt\/presentation.*\.xml$/)) return 'pptx'
    if (has(/^xl\/workbook\.(xml|bin)$/)) return 'xlsx'
    if (has(/^META-INF\/container\.xml$/)) return 'epub'
    if (has(/\.iwa$/) || has(/^Index\.zip$/) || has(/^index\.(xml|apxl)/)) throw new ParseError('iwork')
    throw new ParseError('unsupported', ext || 'zip')
  }
  if (starts(b, '\xd0\xcf\x11\xe0')) {
    const c = openCfb(b)
    if (hasStream(c, 'EncryptedPackage')) throw new ParseError('encrypted')
    if (hasStream(c, 'WordDocument')) return 'doc'
    if (hasStream(c, 'PowerPoint Document')) return 'ppt'
    if (hasStream(c, 'Workbook') || hasStream(c, 'Book')) return 'xls'
    throw new ParseError('unsupported', ext)
  }
  if (/^(x?html?|xht)$/.test(ext) || /^\ufeff?\s*(<!doctype html|<html)/i.test(utf8(b.subarray(0, 512)))) return 'html'
  // Known binary formats that would otherwise be reported as damaged text.
  if (/^(pages|numbers|key)$/.test(ext)) throw new ParseError('iwork')
  return 'text'
}

/** Extensions a kind normally goes by, to tell the user when the name says otherwise. */
const USUAL: Record<Kind, RegExp> = {
  pdf: /^pdf$/, image: /^(png|jpe?g|jfif|gif|webp|bmp|avif|hei[cf])$/, docx: /^(docx|docm|dotx|dotm)$/, pptx: /^(pptx|pptm|ppsx|potx)$/,
  xlsx: /^(xlsx|xlsm|xlsb|xltx)$/, odt: /^(odt|ott|fodt)$/, odp: /^(odp|otp)$/, ods: /^(ods|ots)$/, epub: /^epub$/,
  doc: /^(doc|dot|wps|wpt)$/, ppt: /^(ppt|pps|pot|dps)$/, xls: /^(xls|xlt|et|ett)$/, rtf: /^(rtf|doc)$/, html: /^(x?html?|xht)$/, text: /./,
}
const OFFICE = /^(pdf|docx?|pptx?|xlsx?|od[tps]|epub|rtf|png|jpe?g|wps|et|dps)$/

export function extensionNotice(kind: Kind, name: string): Notice[] {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()
  if (!ext) return []
  const odd = kind === 'text' ? OFFICE.test(ext) : !USUAL[kind].test(ext)
  return odd ? [{ code: 'wrongExt', args: { ext, format: kind } }] : []
}

export function parseBytes(b: Uint8Array, name: string, kind: Kind, encoding?: string): ParsedDoc {
  const doc: ParsedDoc = { name, format: kind, blocks: [], notices: [] }
  const take = (r: { blocks: ParsedDoc['blocks']; notices: Notice[]; encoding?: string }) => Object.assign(doc, r)
  switch (kind) {
    case 'docx': take(parseDocx(b)); break
    case 'doc': take(parseDoc(openCfb(b))); break
    case 'pptx': doc.blocks = parsePptx(b); break
    case 'ppt': doc.blocks = parsePpt(openCfb(b)); break
    case 'xlsx': case 'xls': case 'ods': take(parseSheet(b)); break
    case 'odt': case 'odp': take(parseOdf(b)); break
    case 'epub': doc.blocks = parseEpub(b); break
    case 'rtf': take(parseRtf(b)); break
    case 'html': {
      const declared = /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(b.subarray(0, 4096)))?.[1]
      const d = decodeText(b, encoding ?? validEncoding(b, declared))
      doc.blocks = htmlBlocks(d.text)
      doc.encoding = d.encoding
      if (d.guessed || encoding) doc.notices.push({ code: 'encoding', args: { encoding: d.encoding } })
      break
    }
    case 'text': take(parseText(b, name, encoding)); break
    default: throw new ParseError('unsupported', kind)
  }
  doc.notices.unshift(...extensionNotice(kind, name))
  return doc
}

function validEncoding(b: Uint8Array, label?: string): string | undefined {
  if (!label) return undefined
  try {
    new TextDecoder(label, { fatal: true }).decode(b)
    return new TextDecoder(label).encoding
  } catch {
    return undefined
  }
}
