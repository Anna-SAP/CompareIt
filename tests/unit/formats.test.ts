import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { diffBlocks } from '../../src/core/diff'
import { defaultOptions, type Block, type Range } from '../../src/core/types'
import { parseBytes, sniff } from '../../src/parsers'
import { ParseError } from '../../src/parsers/common'
import { decodeText } from '../../src/parsers/text'

const file = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)))
const read = (n: string) => {
  const b = file(n)
  return parseBytes(b, n, sniff(b, n))
}
const changes = (x: string, y: string) => {
  const [a, b] = [read(x).blocks, read(y).blocks]
  const pick = (bl: Block[], rs: Range[]) => rs.map((r) => bl[r.block].text.slice(r.start, r.end)).join('¶')
  return diffBlocks({ a, b, opts: defaultOptions }).changes.map((c) => [pick(a, c.a), pick(b, c.b)])
}

describe('document formats', () => {
  const DOC = [
    ['five', 'ten'],
    ['九点', '八点半'],
    ['', 'A new café corner is open on the ground floor.'],
    ['闭馆', '开放半天'],
  ]
  for (const ext of ['docx', 'doc', 'odt', 'rtf', 'html', 'epub'])
    it(`finds the same changes in .${ext}`, () => expect(changes(`doc-a.${ext}`, `doc-b.${ext}`)).toEqual(DOC))

  for (const ext of ['pptx', 'ppt', 'odp'])
    it(`finds the same changes in .${ext}`, () => expect(changes(`slides-a.${ext}`, `slides-b.${ext}`)).toEqual([['清理', '加固'], ['300', '450']]))

  for (const ext of ['xlsx', 'xls', 'ods'])
    it(`finds the same changes in .${ext}`, () => expect(changes(`sheet-a.${ext}`, `sheet-b.${ext}`)).toEqual([['12', '15']]))

  for (const ext of ['doc', 'odt', 'rtf'])
    it(`reads .docx and .${ext} of one document alike`, () => expect(changes('doc-a.docx', `doc-a.${ext}`)).toEqual([]))

  it('keeps tables as rows and reads dates as shown', () => {
    expect(read('sheet-a.xlsx').blocks.map((b) => b.text)).toEqual(['Stock', 'Item\tQty\tDate\t备注', 'Tea\t12\t2026-03-05\t新茶', 'Cups\t3.5\t2026-11-20', 'Second', '第二张表'])
    expect(read('doc-a.doc').blocks.filter((b) => b.kind === 'row').map((b) => b.text)).toEqual(['Day\tOpen\t备注', 'Monday\t9:00', '星期日\t\t闭馆'])
  })

  it('accepts tracked changes and says so', () => {
    for (const ext of ['docx', 'doc', 'odt', 'rtf']) {
      const d = read(`doc-a.${ext}`)
      expect(d.notices.map((n) => n.code)).toContain('revisions')
      expect(d.blocks.map((b) => b.text)).toContain('Tracked edits: keep accepted words here.')
    }
  })
})

describe('files that need care', () => {
  const code = (b: Uint8Array, n: string) => {
    try {
      parseBytes(b, n, sniff(b, n))
      return 'ok'
    } catch (e) {
      return e instanceof ParseError ? e.code : String(e)
    }
  }
  const bytes = (s: string) => new TextEncoder().encode(s)

  it('names the reason a file cannot be read', () => {
    expect(code(file('locked.docx'), 'locked.docx')).toBe('encrypted')
    expect(code(new Uint8Array(), 'a.txt')).toBe('empty')
    expect(code(file('doc-a.docx').slice(0, 9000), 'cut.docx')).toBe('damaged')
    expect(code(file('doc-a.doc').slice(0, 3000), 'cut.doc')).toBe('damaged')
    expect(code(new Uint8Array([0, 1, 2, 3, 0, 0, 9, 200, 0, 7]), 'a.bin')).toBe('binary')
    expect(code(bytes('II*\0rest'), 'a.tif')).toBe('imageFormat')
  })

  it('goes by content when the extension is wrong', () => {
    const b = file('doc-a.docx')
    expect(sniff(b, 'report.pdf')).toBe('docx')
    expect(parseBytes(b, 'report.pdf', 'docx').notices[0]).toMatchObject({ code: 'wrongExt', args: { ext: 'pdf', format: 'docx' } })
    expect(sniff(bytes('just words'), 'x.doc')).toBe('text')
    expect(sniff(bytes('{\\rtf1 hi}'), 'x.doc')).toBe('rtf')
  })

  it('recognizes common text encodings', () => {
    // "图书馆每天早上九点开门，读者可以借书。" in GB18030, "図書館は毎日開いています。" in Shift_JIS
    const gb = Uint8Array.from([0xcd, 0xbc, 0xca, 0xe9, 0xb9, 0xdd, 0xc3, 0xbf, 0xcc, 0xec, 0xd4, 0xe7, 0xc9, 0xcf, 0xbe, 0xc5, 0xb5, 0xe3, 0xbf, 0xaa, 0xc3, 0xc5, 0xa3, 0xac, 0xb6, 0xc1, 0xd5, 0xdf, 0xbf, 0xc9, 0xd2, 0xd4, 0xbd, 0xe8, 0xca, 0xe9, 0xa1, 0xa3])
    expect(decodeText(gb)).toMatchObject({ text: '图书馆每天早上九点开门，读者可以借书。', encoding: 'gb18030', guessed: true })
    const sj = Uint8Array.from([0x90, 0x7d, 0x8f, 0x91, 0x8a, 0xd9, 0x82, 0xcd, 0x96, 0x88, 0x93, 0xfa, 0x8a, 0x4a, 0x82, 0xa2, 0x82, 0xc4, 0x82, 0xa2, 0x82, 0xdc, 0x82, 0xb7, 0x81, 0x42])
    expect(decodeText(sj)).toMatchObject({ text: '図書館は毎日開いています。', encoding: 'shift_jis' })
    const u16 = new Uint8Array(new Uint16Array([...'plain words'].map((c) => c.charCodeAt(0))).buffer)
    expect(decodeText(u16)).toMatchObject({ text: 'plain words', encoding: 'utf-16le' })
    expect(decodeText(bytes('naïve 图'))).toMatchObject({ encoding: 'utf-8', guessed: false })
    expect(decodeText(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x6e, 0x6f, 0x69, 0x72])).text).toBe('café noir')
  })
})
