import * as ort from 'onnxruntime-web/wasm'
import { Engine, type RecResult } from '../ocr/engine'
import { cropQuad, reachDashes, type Pixels, type Quad } from '../ocr/geometry'

export type OcrRequest =
  | { id: number; op: 'init'; det: Uint8Array; rec: Uint8Array; chars: string[] }
  | { id: number; op: 'detect'; rgba: Uint8ClampedArray; w: number; h: number; scale: number }
  | { id: number; op: 'recognize'; crop: Pixels }

export interface Found {
  quad: Quad['p']
  crop: Pixels
}
export type OcrResponse = { id: number; error?: string; found?: Found[]; rec?: RecResult }

let engine: Engine | null = null

const answer = async (m: OcrRequest): Promise<OcrResponse> => {
  switch (m.op) {
    case 'init':
      ort.env.wasm.numThreads = 1
      ort.env.logLevel = 'error'
      engine = await Engine.create(m)
      return { id: m.id }
    case 'detect': {
      const data = new Uint8Array(m.w * m.h * 3)
      for (let i = 0, o = 0; i < m.rgba.length; i += 4) {
        data[o++] = m.rgba[i]
        data[o++] = m.rgba[i + 1]
        data[o++] = m.rgba[i + 2]
      }
      const img = { data, w: m.w, h: m.h }
      const found: Found[] = []
      for (const { p } of await engine!.detect(img, m.scale)) {
        let quad = p
        if (Math.abs(p[0][1] - p[1][1]) < 0.01) {
          // Whole pixels: the crop is then an exact copy.
          const x0 = Math.max(0, Math.floor(p[0][0])), y0 = Math.max(0, Math.floor(p[0][1]))
          const x1 = Math.min(m.w, Math.ceil(p[2][0])), y1 = Math.min(m.h, Math.ceil(p[2][1]))
          if (x1 - x0 < 4 || y1 - y0 < 4) continue
          const [l, r] = reachDashes(img, x0, y0, x1, y1)
          quad = [[l, y0], [r, y0], [r, y1], [l, y1]]
        }
        found.push({ quad, crop: cropQuad(img, quad) })
      }
      return { id: m.id, found }
    }
    case 'recognize': {
      const { w, h } = m.crop
      return { id: m.id, rec: await engine!.recognize(m.crop, [[0, 0], [w, 0], [w, h], [0, h]]) }
    }
  }
}

self.onmessage = async (e: MessageEvent<OcrRequest>) => {
  try {
    const r = await answer(e.data)
    self.postMessage(r, { transfer: (r.found ?? []).map((f) => f.crop.data.buffer as ArrayBuffer) })
  } catch (err) {
    self.postMessage({ id: e.data.id, error: String(err) } satisfies OcrResponse)
  }
}
