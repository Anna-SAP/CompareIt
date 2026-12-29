export type BlockKind = 'p' | 'h' | 'li' | 'row' | 'code' | 'note'

/** A stretch of text on one line of a rendered page. Coordinates are in page units. */
export interface Seg {
  start: number
  end: number
  page: number
  x: number
  y: number
  w: number
  h: number
  /** Left edge of every character plus the right edge of the last one. */
  xs?: number[]
}

export interface Block {
  text: string
  kind: BlockKind
  /** Line breaks in front of this block in a plain-text source. */
  breaks?: number
  segs?: Seg[]
}

export type NoticeCode =
  | 'ocr' | 'ocrPartial' | 'encoding' | 'revisions' | 'headers' | 'wrongExt'
  | 'imagesIgnored' | 'scriptUnsupported' | 'formulas'

export interface Notice {
  code: NoticeCode
  args?: Record<string, string | number>
}

export interface PageInfo {
  width: number
  height: number
}

export interface ParsedDoc {
  name: string
  format: string
  blocks: Block[]
  notices: Notice[]
  pages?: PageInfo[]
  /** Line breaks in the source are layout, not content (PDF, images). */
  layoutBreaks?: boolean
  ocr?: boolean
  encoding?: string
}

export interface DiffOptions {
  ignoreCase: boolean
  ignorePunct: boolean
  ignoreWidth: boolean
  compareSpace: boolean
}

export const defaultOptions: DiffOptions = {
  ignoreCase: false,
  ignorePunct: false,
  ignoreWidth: false,
  compareSpace: false,
}

export interface Range {
  block: number
  start: number
  end: number
}

export type ChangeKind = 'ins' | 'del' | 'rep'
export type ChangeClass = 'text' | 'punct' | 'space'

export interface Change {
  id: number
  kind: ChangeKind
  cls: ChangeClass
  a: Range[]
  b: Range[]
  /** Where the deleted text belongs in version B. */
  anchor: { block: number; at: number }
  aWords: number
  bWords: number
}

export interface Row {
  a: number[]
  b: number[]
  changed: boolean
}

export interface DiffResult {
  changes: Change[]
  rows: Row[]
  aWords: number
  bWords: number
  insWords: number
  delWords: number
  /** Differences in spacing or line breaks that were not counted as changes. */
  spaceOnly: number
}
