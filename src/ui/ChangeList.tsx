import { useEffect, useRef, useState } from 'react'
import type { T } from '../i18n'
import type { Compared, Loaded } from '../load'
import { Evidence } from './Evidence'
import { snippet } from './marks'

interface Props {
  data: Compared
  loaded: { a?: Loaded; b?: Loaded }
  current: number
  onPick: (id: number) => void
  narrow: boolean
  /** Shows a change on the original pages, if both versions have some. */
  onOpen?: (id: number) => void
  t: T
}

const STEP = 150

export function ChangeList({ data, loaded, current, onPick, onOpen, narrow, t }: Props) {
  const { a, b, result, doubtful } = data
  const [shown, setShown] = useState(STEP)
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => setShown(STEP), [result])
  useEffect(() => {
    if (current >= shown) setShown(current + STEP)
    const ol = list.current
    const li = ol?.querySelector<HTMLElement>(`[data-i="${current}"]`)
    if (ol && li && (li.offsetTop < ol.scrollTop || li.offsetTop + li.offsetHeight > ol.scrollTop + ol.clientHeight))
      ol.scrollTo({ top: li.offsetTop - 40, behavior: 'smooth' })
  }, [current, shown])
  const few = result.changes.length <= 6
  const body = (
    <ol ref={list}>
      {result.changes.slice(0, shown).map((c) => {
        const open = few || c.id === current
        const pic = (['a', 'b'] as const).filter((s) => data[s].ocr && loaded[s]?.source && c[s].length)
        return (
          <li key={c.id} data-i={c.id} className={c.id === current ? 'on' : ''}>
            <button onClick={() => onPick(c.id)}>
              <span className="no">{c.id + 1}</span>
              <span className="what">
                {c.a.length > 0 && <del>{c.cls === 'space' ? t.only.space : snippet(a.blocks, c.a)}</del>}
                {c.b.length > 0 && <ins>{c.cls === 'space' ? t.only.space : snippet(b.blocks, c.b)}</ins>}
                {c.cls === 'punct' && <small>{t.only.punct}</small>}
                {doubtful.has(c.id) && <small className="doubt">{t.doubtful}</small>}
              </span>
            </button>
            {open && pic.map((s) => (
              <Evidence key={s} source={loaded[s]!.source!} blocks={data[s].blocks} ranges={c[s]} tone={s === 'a' ? 'del' : 'ins'} onOpen={onOpen && (() => onOpen(c.id))} label={`${t.original} · ${s === 'a' ? t.versionA : t.versionB}`} />
            ))}
          </li>
        )
      })}
      {shown < result.changes.length && (
        <li><button className="link" onClick={() => setShown(shown + STEP * 2)}>{t.more(result.changes.length - shown)}</button></li>
      )}
    </ol>
  )
  if (narrow) return <details className="list" open={few}><summary>{t.list}</summary>{body}</details>
  return <aside className="list"><h2>{t.list}</h2>{body}</aside>
}
