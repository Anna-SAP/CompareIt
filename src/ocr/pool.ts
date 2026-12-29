import type { Found, OcrRequest, OcrResponse } from '../workers/ocr.worker'
import type { RecResult } from './engine'
import type { Pixels } from './geometry'

type Body<T> = T extends { id: number } ? Omit<T, 'id'> : never
type Request = Body<OcrRequest>

interface Job {
  msg: Request
  transfer: Transferable[]
  done: (r: OcrResponse) => void
  fail: (e: Error) => void
}

/** A few single-threaded workers; GitHub Pages cannot send the headers WebAssembly threads need. */
export class OcrPool {
  private workers: { w: Worker; job: Job | null }[] = []
  private queue: Job[] = []
  private ready: Promise<void> | null = null
  private seq = 0

  constructor(private base: string) {}

  load(onProgress: (loaded: number, total: number) => void): Promise<void> {
    return (this.ready ??= this.start(onProgress).catch((e) => {
      this.stop()
      throw e
    }))
  }

  stop() {
    for (const { w, job } of this.workers) w.terminate(), job?.fail(new DOMException('stopped', 'AbortError'))
    for (const j of this.queue) j.fail(new DOMException('stopped', 'AbortError'))
    this.workers = []
    this.queue = []
    this.ready = null
  }

  /** Drops work that has not started yet. */
  clear() {
    for (const j of this.queue.splice(0)) j.fail(new DOMException('stopped', 'AbortError'))
  }

  private async start(onProgress: (loaded: number, total: number) => void) {
    const sizes = [9_929_594, 21_234_383]
    const got = [0, 0]
    const total = sizes[0] + sizes[1]
    const get = async (name: string, i: number) => {
      const r = await fetch(`${this.base}ocr/${name}`)
      if (!r.ok || !r.body) throw new Error(`${name}: ${r.status}`)
      const parts: Uint8Array[] = []
      const reader = r.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        parts.push(value)
        got[i] += value.length
        onProgress(Math.min(total, got[0] + got[1]), total)
      }
      const out = new Uint8Array(got[i])
      let o = 0
      for (const p of parts) out.set(p, o), (o += p.length)
      return out
    }
    const [det, rec, chars] = await Promise.all([
      get('det.onnx', 0),
      get('rec.onnx', 1),
      fetch(`${this.base}ocr/chars.json`).then((r) => r.json() as Promise<string[]>),
    ])
    const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 4
    const count = Math.max(1, Math.min(Math.floor((navigator.hardwareConcurrency || 2) * 0.75), memory < 4 ? 1 : memory < 8 ? 3 : 6))
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('../workers/ocr.worker.ts', import.meta.url), { type: 'module' })
      const slot = { w, job: null as Job | null }
      w.onmessage = (e: MessageEvent<OcrResponse>) => {
        const job = slot.job
        slot.job = null
        if (e.data.error) job?.fail(new Error(e.data.error))
        else job?.done(e.data)
        this.pump()
      }
      w.onerror = (e) => {
        const job = slot.job
        slot.job = null
        job?.fail(new Error(e.message || 'worker failed'))
      }
      this.workers.push(slot)
    }
    await Promise.all(
      this.workers.map(
        (slot) =>
          new Promise<void>((done, fail) => {
            slot.job = { msg: { op: 'init', det, rec, chars }, transfer: [], done: () => done(), fail }
            slot.w.postMessage({ id: -1, ...slot.job.msg })
          }),
      ),
    )
  }

  private pump() {
    for (const slot of this.workers) {
      if (slot.job || !this.queue.length) continue
      slot.job = this.queue.shift()!
      slot.w.postMessage({ id: this.seq++, ...slot.job.msg }, slot.job.transfer)
    }
  }

  private run(msg: Request, transfer: Transferable[], first = false): Promise<OcrResponse> {
    return new Promise((done, fail) => {
      const job = { msg, transfer, done, fail }
      if (first) this.queue.unshift(job)
      else this.queue.push(job)
      this.pump()
    })
  }

  /** Number of tiles worth keeping in flight. */
  get width() {
    return this.workers.length + 1
  }

  async detect(img: ImageData, scale: number): Promise<Found[]> {
    return (await this.run({ op: 'detect', rgba: img.data as Uint8ClampedArray, w: img.width, h: img.height, scale }, [img.data.buffer as ArrayBuffer])).found!
  }

  async recognize(crop: Pixels): Promise<RecResult> {
    return (await this.run({ op: 'recognize', crop }, [], true)).rec!
  }
}
