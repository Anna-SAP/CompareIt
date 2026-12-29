import * as ort from 'onnxruntime-web/wasm'
import { boxesFromMap, cropQuad, resize, type Pixels, type Quad } from './geometry'

export interface RecResult {
  text: string
  /** Probability of every character. */
  conf: number[]
  /** Centre of every character as a fraction of the line width. */
  pos: number[]
}

export class Engine {
  private constructor(
    private det: ort.InferenceSession | null,
    private rec: ort.InferenceSession | null,
    private chars: string[],
  ) {}

  static async create(files: { det: Uint8Array; rec: Uint8Array; chars: string[] }): Promise<Engine> {
    const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
    const det = await ort.InferenceSession.create(files.det, opts)
    const rec = await ort.InferenceSession.create(files.rec, opts)
    return new Engine(det, rec, files.chars)
  }

  /** Finds text lines. Coordinates come back in pixels of the given image. */
  async detect(img: Pixels, scale: number): Promise<Quad[]> {
    const w = Math.max(32, Math.round((img.w * scale) / 32) * 32)
    const h = Math.max(32, Math.round((img.h * scale) / 32) * 32)
    const small = resize(img, w, h)
    const out = await this.det!.run({ x: tensor(small, w) })
    const t = Object.values(out)[0]
    const boxes = boxesFromMap(t.data as Float32Array, w, h)
    const kx = img.w / w
    const ky = img.h / h
    for (const b of boxes) b.p = b.p.map(([x, y]) => [x * kx, y * ky])
    return boxes
  }

  async recognize(img: Pixels, quad: Quad['p']): Promise<RecResult> {
    const line = cropQuad(img, quad, 48)
    // Lines are read one at a time: padding from a longer neighbour in a batch
    // could change the result, and equal pictures must give equal text.
    const width = Math.max(320, Math.ceil(line.w / 8) * 8)
    const out = await this.rec!.run({ x: tensor(line, width) })
    const t = Object.values(out)[0]
    const [, steps, classes] = t.dims
    const p = t.data as Float32Array
    const r: RecResult = { text: '', conf: [], pos: [] }
    let prev = 0
    for (let s = 0; s < steps; s++) {
      let k = 0
      let v = -1
      for (let c = s * classes, e = c + classes, i = 0; c < e; c++, i++) if (p[c] > v) (v = p[c]), (k = i)
      if (k && k !== prev) {
        const ch = k <= this.chars.length ? this.chars[k - 1] : ' '
        r.text += ch
        for (let u = 0; u < ch.length; u++) r.conf.push(v), r.pos.push(Math.min(1, ((s + 0.5) / steps) * (width / line.w)))
      }
      prev = k
    }
    return r
  }
}

/** BGR, scaled to [-1, 1], padded on the right with zeros. */
function tensor(img: Pixels, width: number): ort.Tensor {
  const n = width * img.h
  const d = new Float32Array(n * 3)
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const i = (y * img.w + x) * 3
      const o = y * width + x
      d[o] = img.data[i + 2] / 127.5 - 1
      d[n + o] = img.data[i + 1] / 127.5 - 1
      d[2 * n + o] = img.data[i] / 127.5 - 1
    }
  return new ort.Tensor('float32', d, [1, 3, img.h, width])
}
