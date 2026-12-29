import { diffBlocks, type DiffInput } from '../core/diff'

self.onmessage = (e: MessageEvent<DiffInput & { id: number }>) => {
  try {
    self.postMessage({ id: e.data.id, result: diffBlocks(e.data) })
  } catch (err) {
    self.postMessage({ id: e.data.id, error: String(err) })
  }
}
