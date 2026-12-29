import chardet from 'chardet'
import type { Block, Notice } from '../core/types'
import { ParseError } from './common'

export const ENCODINGS = [
  'utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis', 'euc-jp', 'iso-2022-jp', 'euc-kr',
  'windows-1252', 'windows-1250', 'windows-1251', 'windows-1253', 'windows-1254', 'windows-1255', 'windows-1256', 'windows-874',
]

const FROM_CHARDET: Record<string, string> = {
  'ISO-8859-1': 'windows-1252', 'ISO-8859-2': 'windows-1250', 'ISO-8859-5': 'iso-8859-5', 'ISO-8859-6': 'iso-8859-6',
  'ISO-8859-7': 'windows-1253', 'ISO-8859-8': 'windows-1255', 'ISO-8859-9': 'windows-1254', 'EUC-KR': 'euc-kr',
  'EUC-JP': 'euc-jp', Shift_JIS: 'shift_jis', Big5: 'big5', GB18030: 'gb18030', 'ISO-2022-JP': 'iso-2022-jp',
  'KOI8-R': 'koi8-r', 'windows-1250': 'windows-1250', 'windows-1251': 'windows-1251', 'windows-1252': 'windows-1252',
  'windows-1253': 'windows-1253', 'windows-1254': 'windows-1254', 'windows-1255': 'windows-1255', 'windows-1256': 'windows-1256',
}

export function decodeText(bytes: Uint8Array, forced?: string): { text: string; encoding: string; guessed: boolean } {
  const done = (encoding: string, guessed: boolean) => ({
    text: new TextDecoder(encoding).decode(bytes),
    encoding,
    guessed,
  })
  if (forced) return done(forced, false)
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return done('utf-8', false)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return done('utf-16le', false)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return done('utf-16be', false)

  const head = bytes.subarray(0, 64 * 1024)
  let even = 0
  let odd = 0
  let ctrl = 0
  for (let i = 0; i < head.length; i++) {
    if (head[i] === 0) i % 2 ? odd++ : even++
    else if (head[i] < 9 || (head[i] > 13 && head[i] < 32 && head[i] !== 27)) ctrl++
  }
  if (odd > head.length * 0.2 && even < odd / 8) return done('utf-16le', true)
  if (even > head.length * 0.2 && odd < even / 8) return done('utf-16be', true)
  if (even + odd > 0 || ctrl > head.length * 0.02) {
    if (even + odd > 0 || ctrl > 8) throw new ParseError('binary')
  }
  // ISO-2022-JP is pure ASCII bytes, so it would pass as UTF-8.
  if (head.includes(27) && /\x1b\$[@B]/.test(new TextDecoder('latin1').decode(head))) return done('iso-2022-jp', true)
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8', guessed: false }
  } catch {
    /* not UTF-8 */
  }
  const ranked = chardet.analyse(head)
  const asian = likelyAsian(bytes.subarray(0, 64 * 1024), bytes.length > 64 * 1024)
  if (asian) return done(asian, true)
  for (const m of ranked) {
    const enc = FROM_CHARDET[m.name]
    if (!enc) continue
    try {
      new TextDecoder(enc, { fatal: true }).decode(bytes)
      return done(enc, true)
    } catch {
      /* try the next candidate */
    }
  }
  return done(FROM_CHARDET[ranked[0]?.name] ?? 'windows-1252', true)
}

const COMMON = new Set(
  '的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间知世什两次使身者被高已亲其进此话常与活正感書书本文字版改早晚每请請這個們來時為說國著裡後會過對學麼發當沒樣還種開總從無現動經長兒愛給間兩進話與，。、；：？！「」（）“”のはをにがでとたしてるいますなれこそらりも이다는에의을를가고하지기사'.split(''),
)

/**
 * Double-byte encodings overlap so much that short texts decode without error
 * in several of them; the right one yields everyday characters.
 */
function likelyAsian(b: Uint8Array, cut: boolean): string | null {
  let best: string | null = null
  let top = 0.12
  for (const enc of ['gb18030', 'big5', 'shift_jis', 'euc-jp', 'euc-kr']) {
    let text: string
    try {
      text = new TextDecoder(enc, { fatal: true }).decode(b, { stream: cut })
    } catch {
      continue
    }
    let wide = 0
    let hits = 0
    for (const c of text) {
      if (c < '\u0080') continue
      wide++
      if (COMMON.has(c) || (enc === 'euc-kr' && c >= '\uac00' && c <= '\ud7a3')) hits++
    }
    if (wide >= 4 && hits / wide > top) (top = hits / wide), (best = enc)
  }
  return best
}

const CODE = /\.(json|jsonl|ya?ml|toml|ini|cfg|conf|env|xml|xlf|xliff|tmx|resx|strings|properties|po|pot|csv|tsv|log|sql|sh|bat|ps1|css|scss|less|jsx?|tsx?|mjs|cjs|vue|svelte|py|rb|php|java|kt|swift|c|h|cc|cpp|hpp|cs|go|rs|lua|r|pl|tex|bib|srt|vtt|ass|diff|patch)$/i

export function textBlocks(text: string, name = ''): Block[] {
  const kind = CODE.test(name) ? 'code' : 'p'
  const blocks: Block[] = []
  let breaks = 0
  for (const line of text.replace(/^\ufeff/, '').split(/\r\n|\r|\n|\u2028|\u2029/)) {
    breaks++
    if (!line.trim()) continue
    blocks.push({
      text: line.trimEnd(),
      kind: kind === 'p' && /^#{1,6}\s/.test(line) ? 'h' : kind,
      breaks: blocks.length ? breaks : 1,
    })
    breaks = 0
  }
  return blocks
}

export function parseText(bytes: Uint8Array, name: string, forced?: string) {
  const { text, encoding, guessed } = decodeText(bytes, forced)
  const notices: Notice[] = guessed || forced ? [{ code: 'encoding', args: { encoding } }] : []
  return { blocks: textBlocks(text, name), notices, encoding }
}
