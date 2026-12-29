import type { ParsedDoc } from '../core/types'
import { extensionNotice, parseBytes, sniff, type Kind } from '../parsers'
import { ParseError } from '../parsers/common'

// Spreadsheet files are read by a library with a known prototype-pollution
// issue. This worker handles one file and is then thrown away, and nothing in it
// can add to shared prototypes.
Object.preventExtensions(Object.prototype)
Object.preventExtensions(Array.prototype)

export interface ParseRequest {
  bytes: Uint8Array
  name: string
  encoding?: string
}
export type ParseReply = { doc: ParsedDoc } | { defer: Kind; notices: ParsedDoc['notices'] } | { error: string; detail: string }

self.onmessage = (e: MessageEvent<ParseRequest>) => {
  const { bytes, name, encoding } = e.data
  try {
    const kind = sniff(bytes, name)
    if (kind === 'pdf' || kind === 'image')
      self.postMessage({ defer: kind, notices: extensionNotice(kind, name) } satisfies ParseReply)
    else self.postMessage({ doc: parseBytes(bytes, name, kind, encoding) } satisfies ParseReply)
  } catch (err) {
    const known = err instanceof ParseError
    self.postMessage({ error: known ? err.code : 'damaged', detail: known ? err.detail : String(err) } satisfies ParseReply)
  }
}
