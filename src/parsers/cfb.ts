import * as CFB from 'cfb'
import { ParseError } from './common'

export type Container = CFB.CFB$Container

export function openCfb(bytes: Uint8Array): Container {
  try {
    return CFB.read(bytes, { type: 'array' })
  } catch (e) {
    throw new ParseError('damaged', String(e))
  }
}

export function stream(c: Container, name: string): Uint8Array | null {
  const e = c.FileIndex.find((f, i) => f.type === 2 && (f.name === name || c.FullPaths[i]?.endsWith('/' + name)))
  return e?.content ? Uint8Array.from(e.content as ArrayLike<number>) : null
}

export const hasStream = (c: Container, name: string) => c.FileIndex.some((f) => f.type === 2 && f.name === name)
export const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
