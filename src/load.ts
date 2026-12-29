import type { Block, Change, DiffOptions, DiffResult, Notice, ParsedDoc, Range } from './core/types'
import { looksSame, LineCache, readPages, type OcrLine, type OcrRecord } from './ocr/reader'
import { dropFurniture, linesToBlocks, readingOrder, type TextLine } from './ocr/layout'
import { OcrPool } from './ocr/pool'
import { ParseError, type ParseErrorCode } from './parsers/common'
import { textBlocks } from './parsers/text'
import type { PageSource, PdfSource } from './pdf/source'
import type { ParseReply } from './workers/parse.worker'

export interface Loaded {
  doc: ParsedDoc
  source?: PageSource
  ocr?: OcrRecord
}

export type Phase = 'reading' | 'models' | 'ocr' | 'diff'
export type Progress = (phase: Phase, fraction: number) => void

export const MAX_FILE = 200 * 1024 * 1024
const PARSE_TIMEOUT = 60_000

const pool = new OcrPool(import.meta.env.BASE_URL)
const cache = new LineCache()

export interface LoadOptions {
  encoding?: string
  /** Read PDF pages as pictures even if they have a text layer. */
  forceOcr?: boolean
  ref?: OcrRecord | null
  signal: AbortSignal
  onProgress: Progress
}

export function loadText(text: string, name: string): Loaded {
  return { doc: { name, format: 'text', blocks: textBlocks(text), notices: [] } }
}

export async function loadFile(file: File, o: LoadOptions): Promise<Loaded> {
  if (file.size > MAX_FILE) throw new ParseError('tooLarge')
  o.onProgress('reading', 0)
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!bytes.length) throw new ParseError('empty')
  const r = await parseInWorker(bytes, file.name, o.encoding, o.signal)
  if ('error' in r) throw new ParseError(r.error as ParseErrorCode, r.detail)
  if ('doc' in r) return { doc: r.doc }
  const loaded = r.defer === 'pdf' ? await loadPdf(bytes, file.name, o) : await loadImage(bytes, file.name, o)
  loaded.doc.notices.unshift(...r.notices)
  return loaded
}

function parseInWorker(bytes: Uint8Array, name: string, encoding: string | undefined, signal: AbortSignal): Promise<ParseReply> {
  return new Promise((done, fail) => {
    const w = new Worker(new URL('./workers/parse.worker.ts', import.meta.url), { type: 'module' })
    const end = (f: () => void) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      w.terminate()
      f()
    }
    const stop = () => end(() => fail(signal.reason))
    const timer = setTimeout(() => end(() => fail(new ParseError('timeout'))), PARSE_TIMEOUT)
    signal.addEventListener('abort', stop)
    w.onmessage = (e: MessageEvent<ParseReply>) => end(() => done(e.data))
    w.onerror = (e) => end(() => fail(new ParseError('damaged', e.message)))
    w.postMessage({ bytes, name, encoding })
  })
}

async function loadPdf(bytes: Uint8Array, name: string, o: LoadOptions): Promise<Loaded> {
  const { openPdf, pictureCover } = await import('./pdf/source')
  const { textLines } = await import('./pdf/textlayer')
  const source: PdfSource = await openPdf(bytes)
  try {
    const lines: TextLine[] = []
    const scan: number[] = []
    let withPictures = 0
    for (let i = 0; i < source.pages.length; i++) {
      o.signal.throwIfAborted()
      const page = await source.doc.getPage(i + 1)
      const t = await textLines(page, i)
      const pictures = o.forceOcr || t.chars < 400 ? await pictureCover(page) : 0
      const unreadable = t.odd > 0.2 * t.chars
      if (o.forceOcr || (t.chars < 24 && pictures > 0) || (t.chars > 0 && unreadable)) scan.push(i)
      else {
        lines.push(...t.lines)
        if (pictures > 0.3) withPictures++
      }
      o.onProgress('reading', (i + 1) / source.pages.length)
      page.cleanup()
    }
    const doc: ParsedDoc = { name, format: 'pdf', blocks: [], notices: [], pages: source.pages, layoutBreaks: true }
    let ocr: OcrRecord | undefined
    if (scan.length) {
      ocr = await recognize(source, scan, o)
      lines.push(...order(ocr.lines))
      lines.sort((a, b) => a.page - b.page) // stable: keeps the order within a page
      doc.ocr = true
      doc.notices.push(
        scan.length === source.pages.length ? { code: 'ocr' } : { code: 'ocrPartial', args: { n: scan.length, total: source.pages.length } },
      )
    }
    if (withPictures) doc.notices.push({ code: 'imagesIgnored', args: { n: withPictures } })
    finish(doc, lines, ocr)
    return { doc, source, ocr }
  } catch (e) {
    source.close()
    throw e
  }
}

async function loadImage(bytes: Uint8Array, name: string, o: LoadOptions): Promise<Loaded> {
  const { openImage } = await import('./pdf/source')
  const source = await openImage(bytes)
  try {
    const ocr = await recognize(source, [0], o)
    const doc: ParsedDoc = {
      name, format: 'image', blocks: [], notices: [{ code: 'ocr' }], pages: source.pages, layoutBreaks: true, ocr: true,
    }
    finish(doc, order(ocr.lines), ocr)
    return { doc, source, ocr }
  } catch (e) {
    source.close()
    throw e
  }
}

const order = (lines: OcrLine[]) => {
  const pages = new Map<number, OcrLine[]>()
  for (const l of lines) (pages.get(l.page) ?? pages.set(l.page, []).get(l.page)!).push(l)
  return [...pages.keys()].sort((a, b) => a - b).flatMap((p) => readingOrder(pages.get(p)!))
}

async function recognize(source: PageSource, pages: number[], o: LoadOptions): Promise<OcrRecord> {
  try {
    o.onProgress('models', 0)
    await pool.load((n, t) => o.onProgress('models', n / t))
    o.signal.throwIfAborted()
    o.onProgress('ocr', 0)
    return await readPages(source, pages, pool, cache, o.ref ?? null, (f) => o.onProgress('ocr', f), o.signal)
  } catch (e) {
    if (o.signal.aborted) {
      pool.clear()
      throw e
    }
    throw new ParseError('ocrFailed', String(e))
  }
}

function finish(doc: ParsedDoc, lines: TextLine[], ocr?: OcrRecord) {
  const f = dropFurniture(lines, doc.pages!)
  if (f.dropped) doc.notices.push({ code: 'headers', args: { n: f.dropped } } satisfies Notice)
  doc.blocks = linesToBlocks(f.lines)
  if (ocr && hasUnsupportedScript(ocr)) doc.notices.push({ code: 'scriptUnsupported' })
}

/** Many low-confidence characters usually mean a script the model does not know. */
function hasUnsupportedScript(ocr: OcrRecord): boolean {
  const c = ocr.lines.flatMap((l) => l.conf)
  return c.length > 40 && c.filter((v) => v < 0.6).length > 0.3 * c.length
}

/* ---------- comparing ---------- */

let diffWorker: Worker | null = null
let seq = 0

function runDiff(a: Block[], b: Block[], opts: DiffOptions, layoutBreaks: boolean, signal: AbortSignal): Promise<DiffResult> {
  diffWorker ??= new Worker(new URL('./workers/diff.worker.ts', import.meta.url), { type: 'module' })
  const w = diffWorker
  const id = ++seq
  const plain = (bs: Block[]) => bs.map(({ text, kind, breaks }) => ({ text, kind, breaks }))
  return new Promise((done, fail) => {
    const stop = () => {
      w.terminate()
      if (diffWorker === w) diffWorker = null
      fail(signal.reason)
    }
    signal.addEventListener('abort', stop, { once: true })
    const on = (e: MessageEvent<{ id: number; result?: DiffResult; error?: string }>) => {
      if (e.data.id !== id) return
      w.removeEventListener('message', on)
      signal.removeEventListener('abort', stop)
      if (e.data.result) done(e.data.result)
      else fail(new Error(e.data.error))
    }
    w.addEventListener('message', on)
    w.postMessage({ id, a: plain(a), b: plain(b), opts, layoutBreaks })
  })
}

export interface Compared {
  a: ParsedDoc
  b: ParsedDoc
  result: DiffResult
  /** Changes that rest on characters the recognizer was unsure about. */
  doubtful: Set<number>
}

export async function compare(a: Loaded, b: Loaded, opts: DiffOptions, signal: AbortSignal): Promise<Compared> {
  const layout = !!(a.doc.layoutBreaks || b.doc.layoutBreaks)
  const A = a.doc
  let B = b.doc
  let result = await runDiff(A.blocks, B.blocks, opts, layout, signal)
  if (a.ocr && b.ocr) {
    const fixed = settleReadings(A.blocks, a.ocr, B.blocks, b.ocr, result.changes)
    if (fixed) {
      B = { ...B, blocks: fixed }
      result = await runDiff(A.blocks, B.blocks, opts, layout, signal)
    }
  }
  const doubtful = new Set<number>()
  for (const c of result.changes)
    if ((a.ocr && unsure(A.blocks, a.ocr, c.a)) || (b.ocr && unsure(B.blocks, b.ocr, c.b))) doubtful.add(c.id)
  return { a: A, b: B, result, doubtful }
}

function lineAt(blocks: Block[], ocr: OcrRecord, r: Range): { line: OcrLine; s: number; e: number } | null {
  const seg = blocks[r.block].segs?.find((s) => s.start <= r.start && r.end <= s.end)
  if (!seg) return null
  const line = ocr.lines.find((l) => l.page === seg.page && l.x >= seg.x - 0.01 && l.y >= seg.y - 0.01 && l.y + l.h <= seg.y + seg.h + 0.01 &&
    blocks[r.block].text.slice(r.start, r.end) === l.text.slice(r.start - seg.start - offsetIn(seg, l), r.end - seg.start - offsetIn(seg, l)))
  if (!line) return null
  const off = seg.start + offsetIn(seg, line)
  return { line, s: r.start - off, e: r.end - off }
}

/** A seg can hold several recognized pieces of one row; find where this one starts. */
function offsetIn(seg: { xs?: number[] }, l: OcrLine): number {
  const i = seg.xs?.findIndex((x) => Math.abs(x - l.xs[0]) < 0.01) ?? 0
  return Math.max(0, i)
}

/** Where A and B differ only in how the same picture of a character was read, takes A's reading. */
function settleReadings(a: Block[], oa: OcrRecord, b: Block[], ob: OcrRecord, changes: Change[]): Block[] | null {
  let out: Block[] | null = null
  for (const c of changes) {
    if (c.kind !== 'rep' || c.a.length !== 1 || c.b.length !== 1) continue
    const [ra, rb] = [c.a[0], c.b[0]]
    const n = ra.end - ra.start
    if (n !== rb.end - rb.start || n > 8) continue
    const x = lineAt(a, oa, ra)
    const y = lineAt(b, ob, rb)
    if (!x || !y) continue
    let same = true
    for (let i = 0; i < n && same; i++) {
      if (x.line.text[x.s + i] === y.line.text[y.s + i]) continue
      same = looksSame(x.line, x.s + i, x.s + i + 1, y.line, y.s + i, y.s + i + 1)
    }
    if (!same) continue
    out ??= [...b]
    const old = out[rb.block]
    out[rb.block] = { ...old, text: old.text.slice(0, rb.start) + a[ra.block].text.slice(ra.start, ra.end) + old.text.slice(rb.end) }
  }
  return out
}

function unsure(blocks: Block[], ocr: OcrRecord, ranges: Range[]): boolean {
  let low = 0
  for (const r of ranges)
    for (const seg of blocks[r.block].segs ?? []) {
      const s = Math.max(r.start, seg.start)
      const e = Math.min(r.end, seg.end)
      if (s >= e) continue
      const at = lineAt(blocks, ocr, { block: r.block, start: s, end: e })
      if (at) for (let i = at.s; i < at.e; i++) if (at.line.conf[i] < 0.6) low++
    }
  return low > 0
}
