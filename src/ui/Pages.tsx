import { useEffect, useMemo, useRef, useState } from 'react'
import type { T } from '../i18n'
import type { Compared } from '../load'
import type { PageSource } from '../pdf/source'
import { boxesOf, type Box } from './marks'

interface Props {
  data: Compared
  sources: { a: PageSource; b: PageSource }
  current: number
  jump: number
  onPick: (id: number) => void
  narrow: boolean
  t: T
}

type Mark = Box & { id: number }

export function Pages({ data, sources, current, jump, onPick, narrow, t }: Props) {
  const [side, setSide] = useState<'a' | 'b'>('b')
  const boxes = useMemo(() => {
    const of = (s: 'a' | 'b'): Mark[] => data.result.changes.flatMap((c) => boxesOf(data[s].blocks, c[s]).map((x) => ({ ...x, id: c.id })))
    return { a: of('a'), b: of('b') }
  }, [data])
  const cols = { a: useRef<HTMLDivElement>(null), b: useRef<HTMLDivElement>(null) }

  useEffect(() => {
    if (current < 0) return
    // On a phone, show the side where the change can be seen.
    if (narrow && !boxes[side].some((x) => x.id === current)) return setSide(side === 'a' ? 'b' : 'a')
    for (const s of ['a', 'b'] as const) {
      const col = cols[s].current
      if (!col) continue
      const own = boxes[s].find((x) => x.id === current) ?? nearest(boxes[s], current)
      const page = own && col.querySelector<HTMLElement>(`[data-page="${own.page}"]`)
      if (!own || !page) continue
      const k = page.clientWidth / sources[s].pages[own.page].width
      col.scrollTo({ top: page.offsetTop + own.y * k - col.clientHeight * 0.4, behavior: 'smooth' })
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
            <div key={s} className="col" ref={cols[s]} tabIndex={0} aria-label={s === 'a' ? t.versionA : t.versionB}>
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
