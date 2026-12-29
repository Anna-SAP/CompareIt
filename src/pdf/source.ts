import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { ParseError } from '../parsers/common'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Something with pages that can be drawn: a PDF or a picture. */
export interface PageSource {
  pages: { width: number; height: number }[]
  /** Draws rows y0…y1 (in output pixels) of a page at the given scale. */
  draw(page: number, scale: number, y0: number, y1: number, canvas?: HTMLCanvasElement): Promise<HTMLCanvasElement>
  /** Scale at which recognition should look at the page. */
  readScale(page: number): Promise<number>
  close(): void
}

export interface PdfSource extends PageSource {
  doc: pdfjs.PDFDocumentProxy
}

const base = import.meta.env.BASE_URL

export async function openPdf(bytes: Uint8Array): Promise<PdfSource> {
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: abs('pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: abs('pdfjs/standard_fonts/'),
    wasmUrl: abs('pdfjs/wasm/'),
    iccUrl: abs('pdfjs/iccs/'),
    enableXfa: false,
  })
  let doc: pdfjs.PDFDocumentProxy
  try {
    doc = await task.promise
  } catch (e) {
    const name = (e as Error).name
    if (name === 'PasswordException') throw new ParseError('encrypted')
    throw new ParseError('damaged', String(e))
  }
  const pages: PageSource['pages'] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const v = (await doc.getPage(i)).getViewport({ scale: 1 })
    pages.push({ width: v.width, height: v.height })
  }
  // pdf.js allows one drawing at a time on a page.
  let queue: Promise<unknown> = Promise.resolve()
  return {
    doc,
    pages,
    draw(page, scale, y0, y1, canvas) {
      const run = async () => {
        const p = await doc.getPage(page + 1)
        const viewport = p.getViewport({ scale })
        const c = canvas ?? document.createElement('canvas')
        c.width = Math.max(1, Math.round(viewport.width))
        c.height = Math.max(1, y1 - y0)
        const ctx = c.getContext('2d', { willReadFrequently: !canvas, alpha: false })!
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, c.width, c.height)
        await p.render({ canvas: c, canvasContext: ctx, viewport, transform: [1, 0, 0, 1, 0, -y0], background: '#fff' }).promise
        return c
      }
      const r = queue.then(run, run)
      queue = r.catch(() => {})
      return r
    },
    async readScale(page) {
      const p = await doc.getPage(page + 1)
      const native = await imageScale(p)
      const width = pages[page].width
      const px = native ? Math.min(2600, Math.max(900, native * width)) : Math.max(1200, Math.min(2200, width * 2.2))
      // Stay exactly on the pixel grid of a scan if its resolution is used as is.
      return native && px === native * width ? native : px / width
    },
    close() {
      void task.destroy()
    },
  }
}

const abs = (p: string) => new URL(base + p, location.href).href

/** Pixels per page unit of the largest picture on a page; 0 without a sizeable one. */
async function imageScale(page: pdfjs.PDFPageProxy): Promise<number> {
  const p = await pictures(page)
  return p.largest > 0.2 ? p.scale : 0
}

/** Share of the page covered by pictures, or 0.01 if there are only drawn shapes. */
export async function pictureCover(page: pdfjs.PDFPageProxy): Promise<number> {
  const p = await pictures(page)
  return Math.min(1, p.sum) || (p.shapes > 20 ? 0.01 : 0)
}

async function pictures(page: pdfjs.PDFPageProxy) {
  const ops = await page.getOperatorList()
  const { OPS } = pdfjs
  let m = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  const mul = (a: number[], b: number[]) => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ]
  let best = 0
  let scale = 0
  let sum = 0
  let shapes = 0
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i]
    if (fn === OPS.save) stack.push(m)
    else if (fn === OPS.restore) m = stack.pop() ?? m
    else if (fn === OPS.transform) m = mul(m, a)
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(m)
      if (a?.[0]) m = mul(m, a[0])
    } else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      const w = typeof a[1] === 'number' ? a[1] : (a[0]?.width ?? 0)
      const wide = Math.hypot(m[0], m[1])
      const high = Math.hypot(m[2], m[3])
      sum += wide * high
      if (w && wide * high > best) (best = wide * high), (scale = w / wide)
    } else if (fn === OPS.constructPath) shapes++
  })
  const v = page.getViewport({ scale: 1 })
  const area = v.width * v.height
  return { largest: best / area, sum: sum / area, scale, shapes }
}

export async function openImage(bytes: Uint8Array): Promise<PageSource> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
  } catch {
    throw new ParseError('imageFormat')
  }
  return {
    pages: [{ width: bmp.width, height: bmp.height }],
    async draw(_, scale, y0, y1, canvas) {
      const c = canvas ?? document.createElement('canvas')
      c.width = Math.max(1, Math.round(bmp.width * scale))
      c.height = Math.max(1, y1 - y0)
      const ctx = c.getContext('2d', { willReadFrequently: !canvas, alpha: false })!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(bmp, 0, y0 / scale, bmp.width, (y1 - y0) / scale, 0, 0, c.width, c.height)
      return c
    },
    async readScale() {
      return bmp.width > 2600 ? 2600 / bmp.width : bmp.width < 700 ? Math.min(3, 1000 / bmp.width) : 1
    },
    close: () => bmp.close(),
  }
}
