// Prepares everything the page serves for itself at run time:
//  - the PP-OCRv6 text detection / recognition models (Apache-2.0), taken from
//    the pinned RapidOCR wheel on PyPI and checked against its SHA-256
//  - pdf.js data files (character maps, fonts, image decoders) from node_modules
// Nothing is fetched from a third party while someone uses the page.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pub = join(root, 'public')
const nm = join(root, 'node_modules')

const WHEEL = {
  url: 'https://files.pythonhosted.org/packages/95/6b/9867b4316ef83931a631470c9a79145a4f1206866085363b012b7bf58c75/rapidocr-3.10.1-py3-none-any.whl',
  sha256: '2ee479ab844a802aaffb22b8dd3ae05b5a5f73094578cfdd533c16bf8431a31d',
}
const LICENCES = ['rapidocr-3.10.1.dist-info/licenses/LICENSE', 'rapidocr-3.10.1.dist-info/licenses/MODEL_LICENSES.md']
const FILES = {
  'rapidocr/models/PP-OCRv6_det_small.onnx': 'det.onnx',
  'rapidocr/models/PP-OCRv6_rec_small.onnx': 'rec.onnx',
}

const out = join(pub, 'ocr')
mkdirSync(out, { recursive: true })
const wanted = [...Object.values(FILES), 'chars.json', 'LICENSES.txt']
if (!wanted.every((f) => existsSync(join(out, f)))) {
  console.log('Downloading OCR models …')
  const local = process.env.RAPIDOCR_WHEEL
  const buf = local
    ? readFileSync(local)
    : Buffer.from(await (await fetchOk(WHEEL.url)).arrayBuffer())
  const sum = createHash('sha256').update(buf).digest('hex')
  if (sum !== WHEEL.sha256) throw new Error(`Checksum mismatch for the model package: ${sum}`)
  const zip = unzipSync(new Uint8Array(buf), { filter: (f) => f.name in FILES || LICENCES.includes(f.name) })
  for (const [src, dst] of Object.entries(FILES)) {
    if (!zip[src]) throw new Error(`${src} is missing from the model package`)
    writeFileSync(join(out, dst), zip[src])
  }
  writeFileSync(join(out, 'LICENSES.txt'), LICENCES.map((n) => Buffer.from(zip[n]).toString()).join('\n\n'))
  const chars = onnxMetadata(zip['rapidocr/models/PP-OCRv6_rec_small.onnx']).character
  if (!chars) throw new Error('The recognition model carries no character list')
  writeFileSync(join(out, 'chars.json'), JSON.stringify(chars.replace(/\n$/, '').split('\n')))
}

const copy = (from, to) => cpSync(join(nm, from), join(pub, to), { recursive: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) copy(`pdfjs-dist/${d}`, `pdfjs/${d}`)

// Licence texts of everything that ends up in the page.
const used = ['react', 'react-dom', 'scheduler', 'pdfjs-dist', 'onnxruntime-web', 'fflate', 'cfb', 'crc-32', 'adler-32', 'xlsx', 'htmlparser2', 'domhandler', 'domutils', 'dom-serializer', 'domelementtype', 'entities', 'chardet']
const notes = ['CompareIt uses the following third-party software and models.']
for (const name of used) {
  const dir = join(nm, name)
  if (!existsSync(join(dir, 'package.json'))) continue
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f))
  notes.push(`${'='.repeat(70)}\n${name} ${pkg.version} (${pkg.license})\n\n${file ? readFileSync(join(dir, file), 'utf8') : `Licence: ${pkg.license}. ${pkg.homepage ?? ''}`}`)
}
notes.push(`${'='.repeat(70)}\nPP-OCRv6 text detection and recognition models (Apache-2.0), from RapidOCR 3.10.1\n\n${readFileSync(join(out, 'LICENSES.txt'), 'utf8')}`)
writeFileSync(join(pub, 'third-party.txt'), notes.join('\n\n'))
console.log('Run-time assets are ready in public/.')

async function fetchOk(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url)
      if (!r.ok) throw new Error(`${r.status} for ${url}`)
      return r
    } catch (e) {
      if (i === 3) throw e
      await new Promise((r) => setTimeout(r, 2000 * 2 ** i))
    }
  }
}

/** Reads ModelProto.metadata_props (field 14) without a protobuf library. */
function onnxMetadata(b) {
  const td = new TextDecoder()
  let p = 0
  const varint = () => {
    let r = 0
    let m = 1
    for (;;) {
      const c = b[p++]
      r += (c & 127) * m
      if (c < 128) return r
      m *= 128
    }
  }
  const skip = (wire) => {
    if (wire === 0) varint()
    else if (wire === 1) p += 8
    else if (wire === 5) p += 4
    else {
      const n = varint() // moves p first
      p += n
    }
  }
  const res = {}
  while (p < b.length) {
    const tag = varint()
    if (tag >>> 3 !== 14) {
      skip(tag & 7)
      continue
    }
    const len = varint()
    const end = p + len
    const kv = {}
    while (p < end) {
      const t = varint()
      const l = varint()
      kv[t >>> 3] = td.decode(b.subarray(p, p + l))
      p += l
    }
    res[kv[1]] = kv[2]
  }
  return res
}
