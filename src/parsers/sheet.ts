import * as XLSX from 'xlsx'
import type { Block, Notice } from '../core/types'
import { ParseError, unzip, utf8 } from './common'

/** Excel (.xlsx, .xlsm, .xlsb, .xls), WPS .et and OpenDocument .ods. Runs in a throw-away worker. */
export function parseSheet(bytes: Uint8Array): { blocks: Block[]; notices: Notice[] } {
  if (bytes[0] === 0x50 && /encryption-data/.test(utf8(unzip(bytes, (n) => n === 'META-INF/manifest.xml')['META-INF/manifest.xml'])))
    throw new ParseError('encrypted')
  let wb: XLSX.WorkBook
  try {
    wb = XLSX.read(bytes, { type: 'array', cellHTML: false, cellFormula: true, cellText: true, cellDates: false, sheetStubs: false })
  } catch (e) {
    if (/password|encrypt/i.test(String(e))) throw new ParseError('encrypted')
    throw new ParseError('damaged', String(e))
  }
  const blocks: Block[] = []
  let formulas = false
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    if (wb.SheetNames.length > 1) blocks.push({ text: name, kind: 'h' })
    const rows = new Map<number, Map<number, string>>()
    for (const ref of Object.keys(ws)) {
      if (ref[0] === '!') continue
      const cell = ws[ref] as XLSX.CellObject
      if (cell.f) formulas = true
      const text = String(cell.w ?? cell.v ?? '').replace(/[\t\r]+/g, ' ').trim()
      if (!text) continue
      const { r, c } = XLSX.utils.decode_cell(ref)
      if (!rows.has(r)) rows.set(r, new Map())
      rows.get(r)!.set(c, text)
    }
    for (const [, cells] of [...rows].sort((x, y) => x[0] - y[0])) {
      const cols = [...cells].sort((x, y) => x[0] - y[0])
      blocks.push({ text: cols.map((c) => c[1]).join('\t'), kind: 'row' })
    }
  }
  return { blocks, notices: formulas ? [{ code: 'formulas' }] : [] }
}
