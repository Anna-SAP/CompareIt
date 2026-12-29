import { useEffect, useMemo, useRef, useState } from 'react'
import type { T } from '../i18n'
import type { Compared } from '../load'
import type { PageSource } from '../pdf/source'
import { boxesOf, type Box } from './marks'
import { FOCUS, follow, makeKnots, sharedPlaces, type Knot, type Place } from './scrollSync'

interface Props {
  data: Compared
  sources: { a: PageSource; b: PageSource }
  current: number
  jump: number
  onPick: (id: number) => void
  narrow: boolean
  /** Scroll both panels together. */
  sync: boolean
  t: T
}

type Mark = Box & { id: number }

export function Pages({ data, sources, current, jump, onPick, narrow, sync, t }: Props) {
  const [side, setSide] = useState<'a' | 'b'>('b')
  const boxes = useMemo(() => {
    const of = (s: 'a' | 'b'): Mark[] => data.result.changes.flatMap((c) => boxesOf(data[s].blocks, c[s]).map((x) => ({ ...x, id: c.id })))
    return { a: of('a'), b: of('b') }
  }, [data])
  const cols = { a: useRef<HTMLDivElement>(null), b: useRef<HTMLDivElement>(null) }

  const topOf = (s: 'a' | 'b', { page, y }: Place) => {
    const el = cols[s].current?.querySelector<HTMLElement>(`[data-page="${page}"]`)
    return el ? el.offsetTop + (y * el.clientWidth) / sources[s].pages[page].width - cols[s].current!.clientHeight * FOCUS : null
  }

  const places = useMemo(() => sharedPlaces(data), [data])
  const knots = useRef<{ key: string; places: typeof places; list: Knot[] }>(null)
  /** Where this panel was put by the other one. A scroll event at that position is only its echo. */
  const placed = useRef<{ a: number | null; b: number | null }>({ a: null, b: null })
  const lead = useRef<'a' | 'b'>('a')

  /** Brings the other panel to the passage that `from` shows. */
  const align = (from: 'a' | 'b') => {
    const [a, b] = [cols.a.current, cols.b.current]
    if (!a || !b) return
    const key = [a, b].map((c) => [c.clientWidth, c.clientHeight, c.scrollHeight]).join()
    if (knots.current?.key !== key || knots.current.places !== places) {
      const pairs = places.map((p) => [topOf('a', p.a) ?? 0, topOf('b', p.b) ?? 0] as Knot)
      knots.current = { key, places, list: makeKnots(pairs, a.scrollHeight - a.clientHeight, b.scrollHeight - b.clientHeight) }
    }
    const to = from === 'a' ? 'b' : 'a'
    const other = cols[to].current!
    other.scrollTop = follow(knots.current.list, from, cols[from].current!.scrollTop)
    // Read it back, because the browser may round it.
    placed.current[to] = other.scrollTop
  }

  const onScroll = (s: 'a' | 'b') => {
    const at = placed.current[s]
    if (sync && at !== null && Math.abs(cols[s].current!.scrollTop - at) < 1) return
    placed.current[s] = null
    lead.current = s
    if (sync) align(s)
  }

  useEffect(() => {
    placed.current = { a: null, b: null }
    if (!sync || !cols.a.current) return
    // Runs at once, and again when the panels change size.
    const ro = new ResizeObserver(() => align(lead.current))
    ro.observe(cols.a.current)
    align(lead.current)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync, places, narrow])

  useEffect(() => {
    if (current < 0) return
    // On a phone, show the side where the change can be seen.
    if (narrow && !boxes[side].some((x) => x.id === current)) return setSide(side === 'a' ? 'b' : 'a')
    const show = (s: 'a' | 'b') => {
      const own = boxes[s].find((x) => x.id === current) ?? nearest(boxes[s], current)
      const top = own && topOf(s, own)
      if (top != null) cols[s].current!.scrollTo({ top, behavior: 'smooth' })
    }
    if (sync && !narrow) {
      // One panel leads and the other follows it, as when the reader scrolls.
      const s = boxes.b.some((x) => x.id === current) ? 'b' : 'a'
      align(s)
      show(s)
    } else {
      show('a')
      show('b')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, jump, side, boxes])

  return (
    <div className="pages">
      {narrow && (
        <div className="seg" role="group">
          <button aria-pressed={side === 'a'} onClick={() => setSide('a')}>{t.showA}</button>
          <button aria-pressed={side === 'b'} onClick={() => setSide('b')}>{t.showB}</button>
        </div>
      )}
      <div className="cols">
        {(['a', 'b'] as const).map((s) =>
          narrow && s !== side ? null : (
            <div key={s} className="col" ref={cols[s]} onScroll={() => onScroll(s)} tabIndex={0} aria-label={s === 'a' ? t.versionA : t.versionB}>
              {sources[s].pages.map((_, i) => (
                <PageView key={i} source={sources[s]} page={i} marks={boxes[s].filter((x) => x.page === i)} tone={s === 'a' ? 'del' : 'ins'} current={current} onPick={onPick} />
              ))}
            </div>
          ),
        )}
      </div>
    </div>
  )
}

const nearest = (boxes: Mark[], id: number) => boxes.findLast((x) => x.id < id) ?? boxes[0]

function PageView({ source, page, marks, tone, current, onPick }: { source: PageSource; page: number; marks: Mark[]; tone: string; current: number; onPick: (id: number) => void }) {
  const { width, height } = source.pages[page]
  const strips = Math.max(1, Math.ceil(height / width / 1.5))
  const pct = (v: number, of: number) => `${(v / of) * 100}%`
  return (
    <div className="page" data-page={page} style={{ aspectRatio: `${width} / ${height}` }}>
      {Array.from({ length: strips }, (_, i) => <Strip key={i} source={source} page={page} i={i} n={strips} />)}
      {marks.map((m, i) => (
        <button
          key={i}
          className={`mark ${tone}${m.id === current ? ' on' : ''}`}
          style={{ left: pct(m.x, width), top: pct(m.y, height), width: pct(m.w, width), height: pct(m.h, height) }}
          onClick={() => onPick(m.id)}
          aria-label={`${m.id + 1}`}
        />
      ))}
    </div>
  )
}

/** Tall pages are drawn in strips, and only the ones near the screen. */
function Strip({ source, page, i, n }: { source: PageSource; page: number; i: number; n: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!
    let state = 0
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && state === 0) {
          state = 1
          const w = c.parentElement!.clientWidth * Math.min(2, devicePixelRatio || 1)
          const scale = w / source.pages[page].width
          const h = Math.round(source.pages[page].height * scale)
          source.draw(page, scale, Math.round((h * i) / n), Math.round((h * (i + 1)) / n), c).catch(() => (state = 0))
        } else if (!e.isIntersecting && state === 1) {
          state = 0
          c.width = c.height = 1
        }
      },
      { rootMargin: '1200px 0px' },
    )
    io.observe(c)
    return () => io.disconnect()
  }, [source, page, i, n])
  return <canvas ref={ref} width={1} height={1} style={{ top: `${(i / n) * 100}%`, height: `${100 / n}%` }} />
}
