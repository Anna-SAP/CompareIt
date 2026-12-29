import type { Block, DiffOptions } from './types'

export const WORD = 0
export const PUNCT = 1

export interface Tokens {
  n: number
  key: string[]
  block: number[]
  start: number[]
  end: number[]
  type: number[]
}

/** Scripts written without spaces between words. */
const NO_SPACE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
export const isNoSpace = (s: string) => NO_SPACE.test(s)

const BLANK = /[\s\u200b\u2060\ufeff\u00ad]/
const FALLBACK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]\p{M}*|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}])[\p{L}\p{N}\p{M}_])+(?:['’.][\p{L}\p{N}]+)*|[^]/gu

export function guessLocale(...texts: string[]): string {
  const sample = texts.map((t) => t.slice(0, 20000)).join(' ')
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(sample)) return 'ja'
  if (/\p{Script=Thai}/u.test(sample)) return 'th'
  if (/\p{Script=Han}/u.test(sample)) return 'zh'
  return 'en'
}

type Splitter = (text: string) => Iterable<{ segment: string; index: number }>

export function wordSplitter(locale: string): Splitter {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(locale, { granularity: 'word' })
    return (t) => seg.segment(t)
  }
  return function* (t) {
    for (const m of t.matchAll(FALLBACK)) yield { segment: m[0], index: m.index }
  }
}

export function makeKey(opts: DiffOptions): (s: string) => string {
  return (s) => {
    let k = s.includes('\u00ad') ? s.replace(/\u00ad/g, '') : s
    k = k.normalize(opts.ignoreWidth ? 'NFKC' : 'NFC')
    if (opts.ignoreWidth) k = k.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'")
    return opts.ignoreCase ? k.toLowerCase() : k
  }
}

export function tokenize(blocks: Block[], split: Splitter, opts: DiffOptions): Tokens {
  const t: Tokens = { n: 0, key: [], block: [], start: [], end: [], type: [] }
  const keyOf = makeKey(opts)
  const push = (block: number, start: number, end: number, type: number, key: string) => {
    t.key.push(key)
    t.block.push(block)
    t.start.push(start)
    t.end.push(end)
    t.type.push(type)
    t.n++
  }
  blocks.forEach((b, bi) => {
    const text = b.text
    for (const { segment, index } of split(text)) {
      if (/[\p{L}\p{N}]/u.test(segment)) {
        push(bi, index, index + segment.length, WORD, keyOf(segment))
        continue
      }
      // Punctuation and symbols: one token per run of the same character.
      let i = 0
      while (i < segment.length) {
        const ch = String.fromCodePoint(segment.codePointAt(i)!)
        const at = index + i
        if (BLANK.test(ch)) {
          i += ch.length
          continue
        }
        let j = i + ch.length
        while (segment.startsWith(ch, j)) j += ch.length
        while (j < segment.length && /[\p{M}\u200d\ufe0f]/u.test(segment[j])) j++
        if (!opts.ignorePunct) {
          // The segmenter may hand "……" over in two pieces.
          const p = t.n - 1
          const k = keyOf(segment.slice(i, j))
          if (p >= 0 && t.type[p] === PUNCT && t.block[p] === bi && t.end[p] === at &&
            t.key[p].startsWith(k[0]) && t.key[p].endsWith(k[k.length - 1]) && k[0] === k[k.length - 1]) {
            t.end[p] = index + j
            t.key[p] += k
          } else push(bi, at, index + j, PUNCT, k)
        }
        i = j
      }
    }
  })
  return t
}
