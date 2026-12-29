import { useEffect, useRef } from 'react'
import type { Block, Range } from '../core/types'
import type { PageSource } from '../pdf/source'
import { boxesOf } from './marks'

/** The part of the original picture a change was read from. */
export function Evidence({ source, blocks, ranges, tone, label, onOpen }: { source: PageSource; blocks: Block[]; ranges: Range[]; tone: 'del' | 'ins'; label: string; onOpen?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const all = boxesOf(blocks, ranges)
  const page = all[0]?.page
  const boxes = all.filter((b) => b.page === page).slice(0, 6)
  const key = boxes.map((b) => [b.x, b.y, b.w].map(Math.round).join()).join()
  useEffect(() => {
    if (!boxes.length || !ref.current) return
    let live = true
    const { width, height } = source.pages[page]
    const lineH = boxes[0].h
    let x0 = Math.min(...boxes.map((b) => b.x)) - lineH * 2.5
    let x1 = Math.max(...boxes.map((b) => b.x + b.w)) + lineH * 2.5
    const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - lineH * 0.35)
    const y1 = Math.min(height, Math.max(...boxes.map((b) => b.y + b.h)) + lineH * 0.35)
    if (x1 - x0 < lineH * 9) (x0 -= (lineH * 9 - x1 + x0) / 2), (x1 = x0 + lineH * 9)
    if (x0 < 0) (x1 = Math.min(width, x1 - x0)), (x0 = 0)
    if (x1 > width) (x0 = Math.max(0, x0 - (x1 - width))), (x1 = width)
    const scale = Math.min(4, Math.max(1, 640 / (x1 - x0)))
    void source
      .draw(page, scale, Math.round(y0 * scale), Math.round(y1 * scale))
      .then((full) => {
        const c = ref.current
        if (!live || !c) return
        // Scale to the size on screen here; the browser's own scaling loses thin strokes.
        const dpr = Math.min(3, window.devicePixelRatio || 1)
        c.width = Math.round((c.clientWidth || 290) * dpr)
        const k = c.width / ((x1 - x0) * scale)
        c.height = Math.round(full.height * k)
        const ctx = c.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(full, x0 * scale, 0, (x1 - x0) * scale, full.height, 0, 0, c.width, c.height)
        ctx.lineWidth = 2 * dpr
        ctx.strokeStyle = tone === 'del' ? '#d1382a' : '#0b8574'
        for (const b of boxes) ctx.strokeRect((b.x - x0) * scale * k, (b.y - y0) * scale * k, b.w * scale * k, b.h * scale * k)
      })
      .catch(() => {})
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, page, key, tone])
  return boxes.length ? (
    <button className="evidence" onClick={onOpen} disabled={!onOpen} aria-label={label} title={label}>
      <canvas ref={ref} />
    </button>
  ) : null
}
