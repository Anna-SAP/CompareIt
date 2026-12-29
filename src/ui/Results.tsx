import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Block, Change, Row } from '../core/types'
import type { T } from '../i18n'
import type { Compared } from '../load'
import { indexMarks, mergedPieces, pieces, sections, type Marks, type Piece } from './marks'

interface Props {
  data: Compared
  mode: 'split' | 'inline'
  fold: boolean
  current: number
  onPick: (id: number) => void
  t: T
}

export function Results({ data, mode, fold, current, onPick, t }: Props) {
  const { a, b, result } = data
  const marks = useMemo(() => indexMarks(result.changes), [result])
  const parts = useMemo(
    () => (fold ? sections(result.rows, 2, 4) : [{ kind: 'rows' as const, from: 0, to: result.rows.length }]),
    [result, fold],
  )
  const [open, setOpen] = useState<Set<number>>(new Set())
  useEffect(() => setOpen(new Set()), [result, fold])
  const picked = useRef(onPick)
  picked.current = onPick
  return (
    <div
      className={`doc ${mode}`}
      onClick={(e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>('[data-c]')?.dataset.c
        if (id && !window.getSelection()?.toString()) picked.current(Number(id))
      }}
    >
      {parts.map((p) =>
        p.kind === 'fold' && !open.has(p.from) ? (
          <button key={p.from} className="fold" onClick={() => setOpen(new Set(open).add(p.from))}>
            {t.unfold(p.to - p.from)}
          </button>
        ) : (
          <Rows key={p.from} from={p.from} to={p.to} rows={result.rows} a={a.blocks} b={b.blocks} marks={marks} changes={result.changes} mode={mode} />
        ),
      )}
      <style>{current >= 0 ? `.doc [data-c="${current}"]{outline:2px solid var(--focus);outline-offset:1px;border-radius:2px}` : ''}</style>
    </div>
  )
}

interface RowsProps {
  from: number
  to: number
  rows: Row[]
  a: Block[]
  b: Block[]
  marks: Marks
  changes: Change[]
  mode: 'split' | 'inline'
}

const CHUNK = 400

/** Very long documents are added in steps so that the first screen is there at once. */
const Rows = memo(function Rows(p: RowsProps) {
  const [shown, setShown] = useState(CHUNK)
  const n = p.to - p.from
  useEffect(() => {
    if (shown >= n) return
    const id = setTimeout(() => setShown((s) => s + CHUNK * 2), 30)
    return () => clearTimeout(id)
  }, [shown, n])
  return p.rows.slice(p.from, Math.min(p.to, p.from + shown)).map((row, k) => <OneRow key={p.from + k} index={p.from + k} row={row} {...p} />)
})

const OneRow = memo(function OneRow({ row, index, a, b, marks, changes, mode }: RowsProps & { row: Row; index: number }) {
  const cls = `row${row.changed ? ' changed' : ''}`
  if (mode === 'split')
    return (
      <div className={cls} data-row={index}>
        <div className="cell">{row.a.map((i) => <Para key={i} block={a[i]} pieces={pieces(a[i].text, marks.a.get(i), 1, changes)} />)}</div>
        <div className="cell">{row.b.map((i) => <Para key={i} block={b[i]} pieces={pieces(b[i].text, marks.b.get(i), 2, changes)} />)}</div>
      </div>
    )
  const gone = row.b.length ? [] : row.a
  return (
    <div className={cls} data-row={index}>
      <div className="cell">
        {gone.map((i) => <Para key={`a${i}`} block={a[i]} pieces={pieces(a[i].text, marks.a.get(i), 1, changes)} />)}
        {row.b.map((i, k) => <Para key={i} block={b[i]} pieces={mergedPieces(row, k, a, b, marks, changes)} />)}
      </div>
    </div>
  )
})

function Para({ block, pieces }: { block: Block; pieces: Piece[] }) {
  return (
    <p className={`k-${block.kind}`}>
      {pieces.map((p, i) =>
        p.tone === 0 ? (
          p.text
        ) : p.tone === 1 ? (
          <del key={i} data-c={p.id}>{p.text}</del>
        ) : (
          <ins key={i} data-c={p.id}>{p.text}</ins>
        ),
      )}
    </p>
  )
}
