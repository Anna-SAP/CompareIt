import { describe, expect, it } from 'vitest'
import { diffBlocks } from '../../src/core/diff'
import { diffInts } from '../../src/core/lcs'
import { defaultOptions, type Block, type DiffOptions, type Range } from '../../src/core/types'

const blocks = (s: string): Block[] => s.split('\n').filter(Boolean).map((text) => ({ text, kind: 'p' }))
const run = (a: string, b: string, o: Partial<DiffOptions> = {}) => {
  const A = blocks(a)
  const B = blocks(b)
  const r = diffBlocks({ a: A, b: B, opts: { ...defaultOptions, ...o } })
  const pick = (bl: Block[], rs: Range[]) => rs.map((x) => bl[x.block].text.slice(x.start, x.end)).join('¶')
  return { r, list: r.changes.map((c) => [pick(A, c.a), pick(B, c.b)]), cls: r.changes.map((c) => c.cls) }
}

describe('word-level diff', () => {
  it('reports whole words in English', () => {
    expect(run('The quick brown fox jumps.', 'The quick red fox jumped.').list).toEqual([
      ['brown', 'red'],
      ['jumps', 'jumped'],
    ])
  })

  it('segments Chinese into words and keeps shared text out of the change', () => {
    const { list } = run(
      '周末我们去了海边，她拍下一张照片——\n「海风很轻，日落很慢。」\n然后大家一起回家。',
      '周末我们去了海边，她拍下这样三张照片——\n「海风很轻，日落很慢，云在天上写信，等潮水等潮水……」\n然后大家一起回家。',
    )
    expect(list).toHaveLength(2)
    expect(list[1]).toEqual(['。', '，云在天上写信，等潮水等潮水……'])
  })

  it('handles Japanese and Thai without spaces', () => {
    expect(run('私は昨日東京へ行きました。', '私は今日東京へ行きました。').list).toEqual([['昨日', '今日']])
    const th = run('ฉันชอบกินข้าวผัด', 'ฉันชอบกินก๋วยเตี๋ยว').list
    expect(th).toHaveLength(1)
    expect(th[0][0]).not.toContain('ฉัน')
  })

  it('is empty for identical text and counts spacing separately', () => {
    expect(run('a b c', 'a b c').list).toEqual([])
    const s = run('one two  three four', 'one two three\nfour')
    expect(s.list).toEqual([])
    expect(s.r.spaceOnly).toBe(2)
    const on = run('one two  three four', 'one two three\nfour', { compareSpace: true })
    expect(on.cls).toEqual(['space', 'space'])
  })

  it('classifies punctuation-only changes and can ignore them', () => {
    expect(run('Wait, what?', 'Wait; what?').cls).toEqual(['punct'])
    expect(run('Wait, what?', 'Wait what!', { ignorePunct: true }).list).toEqual([])
  })

  it('honours case and width options', () => {
    expect(run('Hello World', 'hello world').list).toHaveLength(1)
    expect(run('Hello World', 'hello world', { ignoreCase: true }).list).toEqual([])
    expect(run('价格（含税）：１００', '价格(含税):100', { ignoreWidth: true }).list).toEqual([])
  })

  it('treats a word hyphenated at a line end as the same word', () => {
    expect(run('a well\u00adknown example', 'a well-known example').list).toEqual([])
    expect(run('an exam\u00adple here', 'an example here').list).toEqual([])
  })

  it('pairs paragraphs, including split and inserted ones', () => {
    const a = 'First paragraph about cats and dogs.\nSecond paragraph about the weather today. It rains a lot.\nLast words here for everyone.'
    const b = 'First paragraph about cats and dogs.\nA completely new block nobody saw.\nSecond paragraph about the weather today.\nIt rains a lot.\nLast words here for everyone.'
    const { r, list } = run(a, b)
    expect(list).toEqual([['', 'A completely new block nobody saw.']])
    expect(r.rows).toEqual([
      { a: [0], b: [0], changed: false },
      { a: [], b: [1], changed: true },
      { a: [1], b: [2, 3], changed: false },
      { a: [2], b: [4], changed: false },
    ])
  })

  it('accepts a short last line split off as its own paragraph', () => {
    expect(run('第一天来了四十二位客人，汤在下午两点就卖完\n了。\n菜单有八样。', '第一天来了四十二位客人，汤在下午两点就卖完了。\n菜单有八样。').list).toEqual([])
  })

  it('separates a changed sentence from a paragraph added or removed after it', () => {
    const a = '电脑可以带，但请不要接打电话。\n周六有故事会。'
    const b = '电脑可以带，但请把手机调成静音。\n新开的咖啡角在一楼。\n周六有故事会。'
    expect(run(a, b).list).toEqual([['不要接打电话', '把手机调成静音'], ['', '新开的咖啡角在一楼。']])
    expect(run(b, a).list).toEqual([['把手机调成静音', '不要接打电话'], ['新开的咖啡角在一楼。', '']])
  })

  it('does not stitch unrelated paragraphs together through common words', () => {
    const { list } = run('The committee will meet on Friday to review the budget.', 'Our dog ate the homework, so nothing was handed in on time.')
    expect(list).toHaveLength(1)
  })

  it('handles an empty side', () => {
    const { r, list } = run('', 'only here')
    expect(list).toEqual([['', 'only here']])
    expect(r.rows).toHaveLength(1)
    expect(run('', '').list).toEqual([])
  })

  it('covers every paragraph exactly once in the rows', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const vocab = 'alpha beta gamma delta river stone light green paper window 你好 世界 今天 天气'.split(' ')
    for (let t = 0; t < 200; t++) {
      const mk = () => Array.from({ length: rnd(8) }, () => Array.from({ length: 1 + rnd(9) }, () => vocab[rnd(vocab.length)]).join(' ')).join('\n')
      const a = mk()
      const b = rnd(2) ? mk() : a.replace(/beta|river/g, 'NEW')
      const { r } = run(a, b)
      expect(r.rows.flatMap((x) => x.a)).toEqual(blocks(a).map((_, i) => i))
      expect(r.rows.flatMap((x) => x.b)).toEqual(blocks(b).map((_, i) => i))
      // Dropping the marked ranges must leave the same words on both sides.
      const rest = (s: Block[], side: 'a' | 'b') =>
        s.map((x, i) => {
          const cut = r.changes.flatMap((c) => c[side]).filter((q) => q.block === i)
          return [...x.text].filter((_, k) => !cut.some((q) => k >= q.start && k < q.end)).join('')
        }).join('').replace(/\s/g, '')
      expect(rest(blocks(a), 'a')).toBe(rest(blocks(b), 'b'))
    }
  })
})

describe('lcs', () => {
  const lcsLen = (a: number[], b: number[]) => {
    const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1])
    return d[a.length][b.length]
  }
  it('is optimal on random input', () => {
    for (let t = 0; t < 500; t++) {
      const a = Array.from({ length: (t * 7) % 40 }, (_, i) => (i * i * (t + 3)) % 5)
      const b = Array.from({ length: (t * 11) % 40 }, (_, i) => (i * (t + 5) + (i >> 1)) % 5)
      const { delA, insB } = diffInts(Int32Array.from(a), Int32Array.from(b))
      const x = a.filter((_, i) => !delA[i])
      expect(x).toEqual(b.filter((_, i) => !insB[i]))
      expect(x.length).toBe(lcsLen(a, b))
    }
  })
  it('stays fast and valid on large unrelated input', () => {
    const n = 120_000
    const a = Int32Array.from({ length: n }, (_, i) => (i * 7919) % 4001)
    const b = Int32Array.from({ length: n }, (_, i) => (i * 104729) % 4001)
    const t = performance.now()
    const { delA, insB } = diffInts(a, b)
    expect(performance.now() - t).toBeLessThan(8000)
    expect(a.filter((_, i) => !delA[i])).toEqual(b.filter((_, i) => !insB[i]))
  })
})
