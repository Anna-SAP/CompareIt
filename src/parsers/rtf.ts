import type { Block, Notice } from '../core/types'
import { Builder } from './common'

const CHARSET: Record<number, string> = {
  77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 134: 'gb18030', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254',
  163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250',
}
const CODEPAGE: Record<number, string> = {
  932: 'shift_jis', 936: 'gb18030', 949: 'euc-kr', 950: 'big5', 874: 'windows-874', 10000: 'macintosh', 65001: 'utf-8', 54936: 'gb18030',
}
const SKIP = new Set(
  'fonttbl colortbl stylesheet listtable listoverridetable rsidtbl info pict object themedata colorschememapping latentstyles datastore xmlnstbl generator fldinst listtext pntext nonshppict filetbl revtbl userprops operator background template bkmkstart bkmkend atnid atnauthor annotation atnref atndate atntime sp do ftnsep ftnsepc aftnsep aftnsepc'.split(' '),
)
const CHARS: Record<string, string> = {
  emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', tab: '\t', line: '\n',
  emspace: ' ', enspace: ' ', qmspace: ' ', softline: '\n',
}

interface State {
  skip: boolean
  uc: number
  font: number
  deleted: boolean
  hidden: boolean
  sink: 'main' | 'note'
  heading: boolean
  inTable: boolean
}

export function parseRtf(bytes: Uint8Array): { blocks: Block[]; notices: Notice[] } {
  const s = new TextDecoder('latin1').decode(bytes) // windows-1252 in practice; bytes are re-read below
  const main = new Builder()
  const notes = new Builder('note')
  let ansi = 'windows-1252'
  const fonts: Record<number, string> = {}
  let fontTable = 0
  let defFont = 0
  let revisions = false
  let st: State = { skip: false, uc: 1, font: -1, deleted: false, hidden: false, sink: 'main', heading: false, inTable: false }
  const stack: State[] = []
  const text = { main: '', note: '' }
  let row = false
  let pending: number[] = []
  let ignore = 0

  const visible = () => !st.skip && !st.deleted && !st.hidden
  const flushBytes = () => {
    if (!pending.length) return
    const enc = fonts[st.font] ?? ansi
    text[st.sink] += new TextDecoder(enc).decode(Uint8Array.from(pending))
    pending = []
  }
  const put = (t: string) => {
    flushBytes()
    if (visible()) text[st.sink] += t
  }
  const endPara = () => {
    flushBytes()
    if (st.sink === 'note') notes.add(text.note), (text.note = '')
    else {
      if (st.inTable && !row) main.openRow(), (row = true)
      else if (!st.inTable && row) main.closeRow(), (row = false)
      main.add(text.main, st.heading ? 'h' : 'p')
      text.main = ''
    }
  }

  let i = 0
  const n = s.length
  while (i < n) {
    const c = s[i]
    if (c === '{') {
      flushBytes()
      stack.push({ ...st })
      i++
      if (fontTable) fontTable++
      if (s.startsWith('\\*\\', i)) {
        const word = /^[a-z]+/i.exec(s.slice(i + 3, i + 40))?.[0] ?? ''
        if (!['ud', 'shppict'].includes(word)) st.skip = true
        else st.skip = word !== 'ud'
        i += 2
      }
    } else if (c === '}') {
      flushBytes()
      if (stack.length && stack[stack.length - 1].sink === 'main' && st.sink === 'note') endPara()
      st = stack.pop() ?? st
      ignore = 0
      if (fontTable) fontTable--
      i++
    } else if (c === '\\') {
      const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(s.slice(i, i + 48))
      if (m) {
        i += m[0].length
        const num = m[2] === undefined ? undefined : Number(m[2])
        if (m[1] === 'bin') i += num ?? 0
        else control(m[1], num)
      } else {
        const x = s[i + 1]
        if (x === "'") {
          const b = parseInt(s.slice(i + 2, i + 4), 16)
          i += 4
          if (ignore > 0) ignore--
          else if (visible() && !Number.isNaN(b)) pending.push(b)
        } else {
          i += 2
          if (x === '~') put(' ')
          else if (x === '_') put('-')
          else if (x === '-') flushBytes()
          else if (x === '\n' || x === '\r') endPara()
          else if (x === '*') st.skip = true
          else if (x) ignore > 0 ? ignore-- : put(x)
        }
      }
    } else if (c === '\r' || c === '\n') i++
    else {
      i++
      if (ignore > 0) ignore--
      else if (visible()) {
        const code = bytes[i - 1]
        // Trail bytes of double-byte characters may be written as plain ASCII.
        if (code >= 0x80 || (pending.length && isLead(pending, fonts[st.font] ?? ansi))) pending.push(code)
        else put(c)
      }
    }
  }
  endPara()
  if (row) main.closeRow()

  function control(w: string, num?: number) {
    ignore = 0
    if (w === 'u') {
      flushBytes()
      let code = num ?? 0
      if (code < 0) code += 65536
      if (visible()) text[st.sink] += String.fromCharCode(code)
      ignore = st.uc
      return
    }
    if (w === 'uc') st.uc = num ?? 1
    else if (w === 'ansicpg') ansi = CODEPAGE[num ?? 0] ?? (num && num >= 1250 && num <= 1258 ? `windows-${num}` : 'windows-1252')
    else if (w === 'mac') ansi = 'macintosh'
    else if (w === 'deff') defFont = num ?? 0
    else if (w === 'fonttbl') (fontTable = 1), (st.skip = true)
    else if (w === 'fcharset' && fontTable) {
      if (num && CHARSET[num]) fonts[st.font] = CHARSET[num]
    } else if (w === 'f') {
      flushBytes()
      st.font = num ?? 0
    } else if (w === 'plain') {
      flushBytes()
      Object.assign(st, { deleted: false, hidden: false, font: defFont })
    } else if (w === 'upr') {
      // {\upr{ansi}{\*\ud{unicode}}}: read only the Unicode half.
      const close = matching(s, s.indexOf('{', i))
      if (close > 0) i = close + 1
    } else if (SKIP.has(w)) st.skip = true
    else if (/^(header|footer)[lrf]?$/.test(w) || w === 'footnote') {
      flushBytes()
      st.sink = 'note'
      Object.assign(st, { inTable: false, heading: false })
    } else if (w === 'deleted') {
      flushBytes()
      st.deleted = num !== 0
      revisions ||= st.deleted
    } else if (w === 'revised') revisions ||= num !== 0
    else if (w === 'v') {
      flushBytes()
      st.hidden = num !== 0
    } else if (w === 'pard') Object.assign(st, { heading: false, inTable: false })
    else if (w === 'outlinelevel') st.heading = (num ?? 9) < 9
    else if (w === 'intbl') st.inTable = true
    else if (st.skip) return
    else if (w === 'par' || w === 'sect' || w === 'page') endPara()
    else if (w === 'cell') {
      st.inTable = true
      endPara()
      main.closeCell()
    } else if (w === 'row') {
      if (row) main.closeRow()
      row = false
    } else if (w === 'nestcell') put('\t')
    else if (CHARS[w]) put(CHARS[w])
  }

  return { blocks: [...main.blocks, ...notes.blocks], notices: revisions ? [{ code: 'revisions' }] : [] }
}

function matching(s: string, open: number): number {
  let depth = 0
  for (let i = open; i >= 0 && i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === '{') depth++
    else if (s[i] === '}' && --depth === 0) return i
  }
  return -1
}

/** True if the bytes collected so far end in the first half of a double-byte character. */
function isLead(b: number[], enc: string): boolean {
  if (!/gb18030|big5|shift_jis|euc-kr/.test(enc)) return false
  let i = 0
  while (i < b.length) {
    const lead = b[i] >= 0x81 && !(enc === 'shift_jis' && b[i] >= 0xa1 && b[i] <= 0xdf)
    if (lead && i + 1 >= b.length) return true
    i += lead ? 2 : 1
  }
  return false
}
