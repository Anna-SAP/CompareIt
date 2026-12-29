import { unzipSync } from 'fflate'
import type { Block, BlockKind } from '../core/types'

export type ParseErrorCode =
  | 'encrypted' | 'damaged' | 'empty' | 'unsupported' | 'binary' | 'iwork' | 'oldWord' | 'imageFormat'
  | 'tooLarge' | 'timeout' | 'ocrFailed'

export class ParseError extends Error {
  constructor(
    public code: ParseErrorCode,
    public detail = '',
  ) {
    super(`${code} ${detail}`)
  }
}

const MAX_UNZIPPED = 400 * 1024 * 1024

export type Zip = Record<string, Uint8Array>

export function unzip(bytes: Uint8Array, want: (name: string) => boolean): Zip {
  let total = 0
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        if (!want(f.name)) return false
        total += f.originalSize
        if (total > MAX_UNZIPPED) throw new ParseError('tooLarge')
        return true
      },
    })
  } catch (e) {
    if (e instanceof ParseError) throw e
    throw new ParseError('damaged', String(e))
  }
}

export function zipNames(bytes: Uint8Array): string[] {
  const names: string[] = []
  try {
    unzipSync(bytes, { filter: (f) => (names.push(f.name), false) })
  } catch (e) {
    throw new ParseError('damaged', String(e))
  }
  return names
}

export const utf8 = (b: Uint8Array | undefined) => {
  if (!b) return ''
  const enc = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8'
  return new TextDecoder(enc).decode(b)
}

export const tidy = (s: string) =>
  s.replace(/[\u0000-\u0008\u000e-\u001f]/g, '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').trim()

/**
 * Collects paragraphs and table rows while a reader walks through a document.
 * Paragraphs inside a table end up as one block per row, cells split by tabs.
 */
export class Builder {
  blocks: Block[] = []
  private rows: { cells: string[]; cur: string[] | null }[] = []
  constructor(public forced?: BlockKind) {}

  add(text: string, kind: BlockKind = 'p') {
    const t = tidy(text)
    const row = this.rows[this.rows.length - 1]
    if (row) {
      if (t) (row.cur ??= []).push(t)
      return
    }
    if (t) this.blocks.push({ text: t, kind: this.forced ?? kind })
  }
  openRow() {
    this.rows.push({ cells: [], cur: null })
  }
  closeCell(repeat = 1) {
    const row = this.rows[this.rows.length - 1]
    if (!row) return
    const text = (row.cur ?? []).join('\n')
    for (let i = 0; i < (text ? Math.min(repeat, 200) : Math.min(repeat, 50)); i++) row.cells.push(text)
    row.cur = null
  }
  closeRow() {
    const row = this.rows.pop()
    if (!row) return
    if (row.cur) row.cells.push(row.cur.join('\n'))
    while (row.cells.length && !row.cells[row.cells.length - 1]) row.cells.pop()
    if (!row.cells.length) return
    const parent = this.rows[this.rows.length - 1]
    if (parent) (parent.cur ??= []).push(row.cells.filter(Boolean).join(' '))
    else if (row.cells.length === 1) for (const p of row.cells[0].split('\n')) this.blocks.push({ text: p, kind: this.forced ?? 'p' })
    else this.blocks.push({ text: row.cells.map((c) => c.replace(/\t/g, ' ')).join('\t'), kind: 'row' })
  }
}

/** Resolves a relationship target against the folder of the part that names it. */
export function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const p of target.split('/')) {
    if (p === '..') parts.pop()
    else if (p !== '.') parts.push(p)
  }
  return parts.join('/')
}
