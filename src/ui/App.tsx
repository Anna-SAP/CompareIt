import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { defaultOptions, type DiffOptions, type Notice } from '../core/types'
import { dict, fmt, type Lang, type T } from '../i18n'
import { compare, loadFile, loadText, type Compared, type Loaded, type Phase } from '../load'
import { ParseError, type ParseErrorCode } from '../parsers/common'
import { ENCODINGS } from '../parsers/text'
import { ChangeList } from './ChangeList'
import { Pages } from './Pages'
import { Results } from './Results'

type SideId = 'a' | 'b'
interface Side {
  text: string
  file: File | null
  encoding?: string
}
type Mode = 'split' | 'inline' | 'pages'
type Status =
  | { s: 'edit' }
  | { s: 'work'; side: SideId | null; phase: Phase; f: number }
  | { s: 'done'; data: Compared }

const EMPTY: Side = { text: '', file: null }
const REPO = 'https://github.com/Anna-SAP/CompareIt'
const ACCEPT =
  '.doc,.docx,.docm,.dot,.dotx,.pdf,.md,.markdown,.txt,.rtf,.odt,.ott,.ppt,.pptx,.pps,.ppsx,.odp,.xls,.xlsx,.xlsm,.xlsb,.ods,.csv,.tsv,.wps,.et,.dps,.epub,.html,.htm,.xhtml,.json,.xml,.yaml,.yml,.srt,.vtt,.log,.tex,.xlf,.xliff,.properties,.po,.ini,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,.heic,text/*'

const useMedia = (q: string) => {
  const [on, set] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const f = () => set(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [q])
  return on
}

const cacheKey = (s: Side, force: boolean) =>
  s.file ? [s.file.name, s.file.size, s.file.lastModified, s.encoding, force && /\.pdf$/i.test(s.file.name)].join('|') : 'text|' + s.text

export function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('lang')
    return saved === 'en' || saved === 'zh' ? saved : navigator.language.startsWith('zh') ? 'zh' : 'en'
  })
  const t: T = dict[lang]
  const [sides, setSides] = useState<Record<SideId, Side>>({ a: EMPTY, b: EMPTY })
  const [status, setStatus] = useState<Status>({ s: 'edit' })
  const [errors, setErrors] = useState<Partial<Record<SideId | 'all', string>>>({})
  const [opts, setOpts] = useState<DiffOptions>(defaultOptions)
  const [forceOcr, setForceOcr] = useState(false)
  const narrow = useMedia('(max-width: 760px)')
  const [chosen, setChosen] = useState<Mode | null>(null)
  const [fold, setFold] = useState(true)
  const [sync, setSync] = useState(() => localStorage.getItem('sync') !== '0')
  const [current, setCurrent] = useState(-1)
  const [jump, setJump] = useState(0)
  const [drag, setDrag] = useState(false)
  const loaded = useRef<Partial<Record<SideId, { key: string; file: File | null; value: Loaded }>>>({})
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
    document.title = lang === 'zh' ? 'CompareIt · 单词级文档比对' : 'CompareIt · word-level document comparison'
    localStorage.setItem('lang', lang)
  }, [lang])

  const run = useCallback(
    async (s: Record<SideId, Side>, o: DiffOptions, force: boolean) => {
      abort.current?.abort()
      const ctl = new AbortController()
      abort.current = ctl
      setErrors({})
      const got: Partial<Record<SideId, Loaded>> = {}
      const failed: Partial<Record<SideId | 'all', string>> = {}
      let last = 0
      for (const id of ['a', 'b'] as const) {
        const side = s[id]
        const key = cacheKey(side, force)
        const had = loaded.current[id]
        if (had && had.key === key && had.file === side.file) {
          got[id] = had.value
          continue
        }
        const name = side.file?.name ?? (id === 'a' ? t.versionA : t.versionB)
        try {
          setStatus({ s: 'work', side: id, phase: 'reading', f: 0 })
          const value = side.file
            ? await loadFile(side.file, {
                encoding: side.encoding,
                forceOcr: force,
                ref: (id === 'b' ? got.a : loaded.current.b?.value)?.ocr ?? null,
                signal: ctl.signal,
                onProgress: (phase, f) => {
                  const now = performance.now()
                  if (now - last < 80 && f < 1) return
                  last = now
                  if (!ctl.signal.aborted) setStatus({ s: 'work', side: id, phase, f })
                },
              })
            : loadText(side.text, name)
          if (ctl.signal.aborted) return
          had?.value.source?.close()
          loaded.current[id] = { key, file: side.file, value }
          got[id] = value
        } catch (e) {
          if (ctl.signal.aborted) return
          failed[id] = e instanceof ParseError ? t.error[e.code as ParseErrorCode] : t.crash
          console.error(e)
        }
      }
      if (!got.a || !got.b) {
        setErrors(failed)
        setStatus({ s: 'edit' })
        return
      }
      try {
        setStatus({ s: 'work', side: null, phase: 'diff', f: 0 })
        const data = await compare(got.a, got.b, o, ctl.signal)
        if (ctl.signal.aborted) return
        setCurrent(-1)
        setStatus({ s: 'done', data })
      } catch (e) {
        if (ctl.signal.aborted) return
        console.error(e)
        setErrors({ all: t.crash })
        setStatus({ s: 'edit' })
      }
    },
    [t],
  )

  const put = (id: SideId, patch: Partial<Side>, go = false) => {
    const next = { ...sides, [id]: { ...sides[id], ...patch } }
    setSides(next)
    setErrors((e) => ({ ...e, [id]: undefined, all: undefined }))
    if (go && next.a.file && next.b.file) void run(next, opts, forceOcr)
  }

  const addFiles = (id: SideId, files: File[]) => {
    if (!files.length) return
    if (files.length > 1) {
      const next = { a: { text: '', file: files[0] }, b: { text: '', file: files[1] } }
      setSides(next)
      setErrors({})
      void run(next, opts, forceOcr)
    } else put(id, { file: files[0], encoding: undefined }, true)
  }

  const example = async (kind: 'text' | 'scan') => {
    if (kind === 'text') {
      const [a, b] = await Promise.all(['a', 'b'].map((x) => fetch(`./examples/${lang}-${x}.md`).then((r) => r.text())))
      const next = { a: { text: a, file: null }, b: { text: b, file: null } }
      setSides(next)
      void run(next, opts, forceOcr)
    } else {
      const [a, b] = await Promise.all(
        ['a', 'b'].map(async (x) => new File([await (await fetch(`./examples/scan-${x}.pdf`)).blob()], `scan-${x}.pdf`)),
      )
      const next = { a: { text: '', file: a }, b: { text: '', file: b } }
      setSides(next)
      void run(next, opts, forceOcr)
    }
  }

  const stop = () => {
    abort.current?.abort()
    setStatus({ s: 'edit' })
  }

  // Files can be dropped anywhere on the page.
  useEffect(() => {
    let depth = 0
    const has = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => has(e) && (depth++, setDrag(true))
    const leave = (e: DragEvent) => has(e) && --depth <= 0 && ((depth = 0), setDrag(false))
    const over = (e: DragEvent) => has(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      if (!has(e)) return
      e.preventDefault()
      depth = 0
      setDrag(false)
      const side = (e.target as HTMLElement).closest?.<HTMLElement>('[data-side]')?.dataset.side as SideId | undefined
      dropRef.current(side, [...(e.dataTransfer?.files ?? [])])
    }
    addEventListener('dragenter', enter)
    addEventListener('dragleave', leave)
    addEventListener('dragover', over)
    addEventListener('drop', drop)
    return () => {
      removeEventListener('dragenter', enter)
      removeEventListener('dragleave', leave)
      removeEventListener('dragover', over)
      removeEventListener('drop', drop)
    }
  }, [])
  const dropRef = useRef<(side: SideId | undefined, files: File[]) => void>(() => {})
  dropRef.current = (side, files) => {
    const free: SideId = !sides.a.file && !sides.a.text ? 'a' : 'b'
    addFiles(side ?? free, files)
  }

  const data = status.s === 'done' ? status.data : null
  const sources = data && loaded.current.a?.value.source && loaded.current.b?.value.source
    ? { a: loaded.current.a.value.source, b: loaded.current.b.value.source }
    : null
  const mode: Mode = chosen === 'pages' && !sources ? (narrow ? 'inline' : 'split') : (chosen ?? (narrow ? 'inline' : 'split'))
  const total = data?.result.changes.length ?? 0

  const goTo = useCallback((id: number) => {
    setCurrent(id)
    setJump((j) => j + 1)
  }, [])
  const step = useCallback(
    (d: number) => {
      if (total) goTo(current < 0 ? (d > 0 ? 0 : total - 1) : (current + d + total) % total)
    },
    [current, total, goTo],
  )

  useEffect(() => {
    if (current < 0 || mode === 'pages') return
    const els = [...document.querySelectorAll<HTMLElement>(`.doc [data-c="${current}"]`)]
    const el = els.find((x) => x.tagName === 'INS') ?? els[0]
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [current, jump, mode])

  useEffect(() => {
    if (!data) return
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches?.('input:not([type=checkbox]), textarea, select')) return
      if (e.key === 'n' || e.key === 'j') step(1)
      else if (e.key === 'p' || e.key === 'k') step(-1)
      else return
      e.preventDefault()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [data, step])

  const change = (o: DiffOptions, force = forceOcr) => {
    setOpts(o)
    setForceOcr(force)
    if (status.s === 'done') void run(sides, o, force)
  }

  const ready = (s: Side) => !!s.file || !!s.text.trim()
  const canRun = ready(sides.a) && ready(sides.b)
  const flipTheme = () => {
    const now = document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    const next = now === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('theme', next)
  }

  return (
    <>
      <header className="top">
        <a className="mark-logo" href="./" aria-label="CompareIt">
          Compare<del aria-hidden="true">This</del><ins>It</ins>
        </a>
        <nav>
          <button className="quiet" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t.langSwitch}</button>
          <button className="quiet icon" onClick={flipTheme} aria-label={t.theme} title={t.theme}>
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor" /></svg>
          </button>
          <a className="quiet" href={REPO} target="_blank" rel="noreferrer">{t.source}</a>
        </nav>
      </header>

      <main>
        {status.s !== 'done' && (
          <section className="input">
            <h1>{t.tagline}</h1>
            <div className="sides">
              <Pane id="a" title={t.versionA} side={sides.a} error={errors.a} t={t} busy={status.s === 'work'} onChange={(p) => put('a', p)} onFiles={(f) => addFiles('a', f)} onGo={() => canRun && run(sides, opts, forceOcr)} />
              <button className="swap" onClick={() => setSides({ a: sides.b, b: sides.a })} aria-label={t.swap} title={t.swap} disabled={status.s === 'work'}>
                <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 7h13m-4-4 4 4-4 4M17 13H4m4-4-4 4 4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              <Pane id="b" title={t.versionB} side={sides.b} error={errors.b} t={t} busy={status.s === 'work'} onChange={(p) => put('b', p)} onFiles={(f) => addFiles('b', f)} onGo={() => canRun && run(sides, opts, forceOcr)} />
            </div>
            {errors.all && <p className="error" role="alert">{errors.all}</p>}
            {status.s === 'work' ? (
              <div className="work" role="status">
                <span>
                  {t.working[status.phase]}
                  {status.side && status.phase !== 'models' ? ` · ${status.side === 'a' ? t.versionA : t.versionB}` : ''}
                </span>
                <progress max={1} value={status.phase === 'diff' ? undefined : status.f} />
                <button onClick={stop}>{t.stop}</button>
              </div>
            ) : (
              <div className="go">
                <button className="primary" disabled={!canRun} onClick={() => run(sides, opts, forceOcr)}>{t.compare}</button>
                <span className="try">
                  {t.tryLabel}
                  <button className="link" onClick={() => example('text')}>{t.tryText}</button>
                  <button className="link" onClick={() => example('scan')}>{t.tryScan}</button>
                </span>
              </div>
            )}
            <About t={t} />
          </section>
        )}

        {data && (
          <section className="result">
            <div className="bar">
              <div className="files">
                <span className="fname a" title={data.a.name}>{data.a.name}</span>
                <svg viewBox="0 0 20 10" width="20" height="10" aria-hidden="true"><path d="M1 5h16m-4-4 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
                <span className="fname b" title={data.b.name}>{data.b.name}</span>
                <button className="link" onClick={() => setStatus({ s: 'edit' })}>{t.edit}</button>
              </div>
              <Summary data={data} opts={opts} t={t} />
            </div>

            <Notices data={data} sides={sides} t={t} lang={lang} onEncoding={(id, encoding) => {
              const next = { ...sides, [id]: { ...sides[id], encoding } }
              setSides(next)
              void run(next, opts, forceOcr)
            }} onSpaces={() => change({ ...opts, compareSpace: true })} />

            <div className="tools">
              <div className="nav">
                <button onClick={() => step(-1)} disabled={!total} aria-label={t.prev} title={`${t.prev} (P)`}>↑</button>
                <output>{total ? `${current < 0 ? '–' : current + 1} / ${total}` : '0'}</output>
                <button onClick={() => step(1)} disabled={!total} aria-label={t.next} title={`${t.next} (N)`}>↓</button>
              </div>
              <div className="seg" role="group">
                <button aria-pressed={mode === 'split'} onClick={() => setChosen('split')}>{t.split}</button>
                <button aria-pressed={mode === 'inline'} onClick={() => setChosen('inline')}>{t.inline}</button>
                {sources && <button aria-pressed={mode === 'pages'} onClick={() => setChosen('pages')}>{t.pages}</button>}
              </div>
              {mode !== 'pages' && (
                <label className="check"><input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} />{t.fold}</label>
              )}
              {mode === 'pages' && !narrow && (
                <label className="check"><input type="checkbox" checked={sync} onChange={(e) => {
                  setSync(e.target.checked)
                  localStorage.setItem('sync', e.target.checked ? '1' : '0')
                }} />{t.syncScroll}</label>
              )}
              <details className="menu">
                <summary>{t.options}</summary>
                <div>
                  {(['ignoreCase', 'ignorePunct', 'ignoreWidth', 'compareSpace'] as const).map((k) => (
                    <label key={k} className="check"><input type="checkbox" checked={opts[k]} onChange={(e) => change({ ...opts, [k]: e.target.checked })} />{t[k]}</label>
                  ))}
                  {(data.a.format === 'pdf' || data.b.format === 'pdf') && (
                    <label className="check"><input type="checkbox" checked={forceOcr} onChange={(e) => change(opts, e.target.checked)} />{t.forceOcr}</label>
                  )}
                </div>
              </details>
            </div>

            <div className="body">
              <div className="main">
                {mode === 'pages' && sources ? (
                  <Pages data={data} sources={sources} current={current} jump={jump} onPick={goTo} narrow={narrow} sync={sync} t={t} />
                ) : (
                  <Results data={data} mode={mode as 'split' | 'inline'} fold={fold} current={current} onPick={setCurrent} t={t} />
                )}
              </div>
              {total > 0 && <ChangeList data={data} loaded={{ a: loaded.current.a?.value, b: loaded.current.b?.value }} current={current} onPick={goTo} narrow={narrow} t={t} onOpen={sources ? (id) => { setChosen('pages'); goTo(id) } : undefined} />}
              {total > 0 && mode !== 'pages' && <Minimap data={data} onPick={goTo} current={current} />}
            </div>
          </section>
        )}
      </main>
      {drag && <div className="dropping"><p>{t.dropTwo}</p></div>}
    </>
  )
}

function Pane({ id, title, side, error, busy, onChange, onFiles, onGo, t }: { id: SideId; title: string; side: Side; error?: string; busy: boolean; onChange: (p: Partial<Side>) => void; onFiles: (f: File[]) => void; onGo: () => void; t: T }) {
  const input = useRef<HTMLInputElement>(null)
  const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`)
  return (
    <div className={`pane ${id}`} data-side={id}>
      <div className="pane-head">
        <h2>{title}</h2>
        <button onClick={() => input.current?.click()} disabled={busy}>{t.choose}</button>
        <input ref={input} type="file" multiple hidden accept={ACCEPT} data-testid={`file-${id}`} onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }} />
      </div>
      {side.file ? (
        <div className="file">
          <strong>{side.file.name}</strong>
          <span>{size(side.file.size)}</span>
          <button onClick={() => onChange({ file: null, encoding: undefined })} disabled={busy}>{t.remove}</button>
        </div>
      ) : (
        <textarea aria-label={title} placeholder={t.paste} value={side.text} disabled={busy} spellCheck={false} onChange={(e) => onChange({ text: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onGo()} />
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

function Summary({ data, opts, t }: { data: Compared; opts: DiffOptions; t: T }) {
  const { result: r, a, b } = data
  const n = r.changes.length
  if (!n) {
    const text = !r.aWords && !r.bWords ? t.nothing : opts.ignoreCase || opts.ignorePunct || opts.ignoreWidth ? t.sameOpt : t.same
    return <p className="sum" role="status"><strong className={r.aWords ? 'ok' : ''}>{text}</strong></p>
  }
  const blank = !a.blocks.length ? a.name : !b.blocks.length ? b.name : ''
  return (
    <p className="sum" role="status">
      <strong>{t.changes(n)}</strong>
      <span><del>{t.removed}</del> {t.words(r.delWords)}</span>
      <span><ins>{t.added}</ins> {t.words(r.insWords)}</span>
      {blank && <span className="error">{t.noTextIn(blank)}</span>}
    </p>
  )
}

function Notices({ data, sides, t, lang, onEncoding, onSpaces }: { data: Compared; sides: Record<SideId, Side>; t: T; lang: Lang; onEncoding: (id: SideId, e: string) => void; onSpaces: () => void }) {
  const items: { id: SideId | null; n: Notice }[] = []
  const same = (x: Notice, y: Notice) => x.code === y.code && JSON.stringify(x.args) === JSON.stringify(y.args)
  for (const n of data.a.notices) items.push({ id: n.code !== 'encoding' && data.b.notices.some((m) => same(n, m)) ? null : 'a', n })
  for (const n of data.b.notices) if (n.code === 'encoding' || !data.a.notices.some((m) => same(n, m))) items.push({ id: 'b', n })
  if (!items.length && !data.result.spaceOnly) return null
  return (
    <ul className="notices">
      {items.map(({ id, n }, i) => (
        <li key={i}>
          {id && <b>{id === 'a' ? t.versionA : t.versionB}</b>}
          {t.notice[n.code](n.args ?? {})}
          {n.code === 'encoding' && id && sides[id].file && (
            <select value={String(n.args?.encoding)} onChange={(e) => onEncoding(id, e.target.value)} aria-label={fmt(lang, 'text')}>
              {[...new Set([String(n.args?.encoding), ...ENCODINGS])].map((x) => <option key={x} value={x}>{x.toUpperCase()}</option>)}
            </select>
          )}
        </li>
      ))}
      {data.result.spaceOnly > 0 && (
        <li>{t.spaceOnly(data.result.spaceOnly)} <button className="link" onClick={onSpaces}>{t.showThem}</button></li>
      )}
    </ul>
  )
}

/** A strip along the edge of the window with a tick for every change. */
function Minimap({ data, onPick, current }: { data: Compared; onPick: (id: number) => void; current: number }) {
  const ticks = useMemo(() => {
    const { a, b, result } = data
    const size = (bs: typeof a.blocks) => {
      const at: number[] = []
      let n = 0
      for (const x of bs) at.push(n), (n += x.text.length + 20)
      return { at, n: n || 1 }
    }
    const [sa, sb] = [size(a.blocks), size(b.blocks)]
    return result.changes.map((c) => {
      const top = c.b.length ? (sb.at[c.b[0].block] + c.b[0].start) / sb.n : (sa.at[c.a[0]?.block ?? 0] + (c.a[0]?.start ?? 0)) / sa.n
      return { id: c.id, kind: c.kind, top }
    })
  }, [data])
  if (ticks.length > 1500) return null
  return (
    <div className="map" aria-hidden="true">
      {ticks.map((k) => (
        <i key={k.id} className={`${k.kind}${k.id === current ? ' on' : ''}`} style={{ top: `${1 + k.top * 97}%` }} onClick={() => onPick(k.id)} />
      ))}
    </div>
  )
}

function About({ t }: { t: T }) {
  return (
    <div className="about">
      <div>
        <h2>{t.formatsTitle}</h2>
        <dl>
          {t.formats.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      </div>
      <div>
        <h2>{t.privacyTitle}</h2>
        <p>{t.privacy}</p>
        <p>{t.scope}</p>
        <p><a href="./third-party.txt">{t.licences}</a></p>
      </div>
    </div>
  )
}
